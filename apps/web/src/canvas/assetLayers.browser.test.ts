/**
 * @vitest-environment node
 *
 * ED32: render a frame through the real canvas pipeline in a real browser.
 *
 * Everything runs in headless Chromium (Playwright), bundled from source: the browser decodes the
 * asset, `supplyImageLayers` hands its pixels to the real lh_adapter.wasm, the engine draws the
 * layer, and the pixels are read back from a real 2D canvas with `getImageData`.
 * jsdom has no 2D canvas or image decoder, which is why a browser is used.
 * When Chromium cannot be launched the tests are skipped and say so.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";
import { assetDataUrl } from "./assetLayers.ts";
import type { AssetLayersApi } from "./assetLayers.browser.entry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(here, "../../../..");
const fixturePath = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

const SHA = "c".repeat(64);

/** Solid-color RGBA PNG (width x height), written without any image library. */
function solidPng(width: number, height: number, rgba: [number, number, number, number]): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgba).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", zlib.deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/** Fixture document whose `card` (80x40 at 10,10) is an image layer, renamed to `id`. */
function imageDocument(adjust: Record<string, unknown> | null, id = "card", sha = SHA): string {
  const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8").replaceAll('"card"', JSON.stringify(id)));
  const card = raw.manifest.pages[0].nodes.find((n: { id: string }) => n.id === id);
  card.kind = "image";
  card.asset_ref = sha;
  if (adjust) card.surface = { image_adjust: adjust };
  return JSON.stringify(raw);
}

const adjustWith = (over: Record<string, unknown>) => ({
  exposure: 0,
  saturation: 0,
  contrast: 0,
  decode: "ok",
  last_good: null,
  ...over,
});

interface FramePixels {
  inside: number[];
  outside: number[];
}

let browser: Browser | null = null;
let launchError: string | null = null;
let bundle = "";
let wasm = "";

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    launchError = `missing ${wasmPath}`;
    return;
  }
  wasm = fs.readFileSync(wasmPath).toString("base64");
  try {
    const result = await build({
      root: path.resolve(here, "../.."),
      configFile: false,
      logLevel: "silent",
      // The names of layers come with the texts of the app, and those with React, which reads this at load.
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        write: false,
        minify: false,
        lib: { entry: path.join(here, "assetLayers.browser.entry.ts"), formats: ["iife"], name: "lhAssetLayers" },
      },
    });
    const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string }[] }[];
    bundle = outputs.flatMap((r) => r.output).find((o) => o.type === "chunk")?.code ?? "";
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    launchError = error instanceof Error ? error.message.split("\n")[0]! : String(error);
  }
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

async function browserFrame(json: string, pngBytes: Uint8Array): Promise<FramePixels> {
  const page = await browser!.newPage();
  try {
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ content: bundle });
    return await page.evaluate(
      async ({ wasm, json, sha, url }) => {
        const api = (window as unknown as { __lhAssetLayers: AssetLayersApi }).__lhAssetLayers;
        const stage = await api.openStage(wasm, json, 160, 120);
        const { pixels } = await stage.show({ [sha]: url }, [[30, 25], [150, 100]]);
        return { inside: pixels[0]!, outside: pixels[1]! };
      },
      { wasm, json, sha: SHA, url: assetDataUrl("image/png", pngBytes) },
    );
  } finally {
    await page.close();
  }
}

describe("ED32 image-layer correction in a real browser frame", () => {
  const red = solidPng(2, 2, [255, 0, 0, 255]);

  it("draws the asset in the engine's frame, corrected by saturation -1, with the same pixel as an image fill", async (ctx) => {
    if (!browser) {
      if (process.env.CI) throw new Error(`required in CI: no browser: ${launchError}`);
      ctx.skip(`no browser: ${launchError}`);
    }
    const plain = await browserFrame(imageDocument(null), red);
    const gray = await browserFrame(imageDocument(adjustWith({ saturation: -1 })), red);
    expect(plain.inside).toEqual([255, 0, 0, 255]);
    // round(255 * 0.2126) = 54, the same value the Rust image-fill test reports.
    expect(gray.inside).toEqual([54, 54, 54, 255]);
    // Outside the image the WASM background is untouched.
    expect(gray.outside).toEqual(plain.outside);
    expect(gray.outside).toEqual([240, 240, 240, 255]);
  }, 120_000);

  it("neutral parameters and an interrupted decode behave as the core defines", async (ctx) => {
    if (!browser) {
      if (process.env.CI) throw new Error(`required in CI: no browser: ${launchError}`);
      ctx.skip(`no browser: ${launchError}`);
    }
    const plain = await browserFrame(imageDocument(null), red);
    const neutral = await browserFrame(imageDocument(adjustWith({})), red);
    expect(neutral).toEqual(plain);
    const interrupted = await browserFrame(
      imageDocument(
        adjustWith({ decode: "interrupted", saturation: -1, last_good: { r: 8, g: 8, b: 8, a: 255 } }),
      ),
      red,
    );
    expect(interrupted.inside).toEqual([8, 8, 8, 255]);
  }, 120_000);
});

describe("D30 interrupted decode keeps the last good image", () => {
  const green = solidPng(2, 2, [0, 200, 0, 255]);
  const goodUrl = assetDataUrl("image/png", green);
  const corruptUrl = "data:image/png;base64,AAAAAAAAAAAA";

  it("paints the last good image (not a flat colour) when a later decode fails, flags it, and a retry recovers", async (ctx) => {
    if (!browser) {
      if (process.env.CI) throw new Error(`required in CI: no browser: ${launchError}`);
      ctx.skip(`no browser: ${launchError}`);
    }
    const page = await browser!.newPage();
    try {
      let flaky = 0;
      // Same origin as the page, so the canvas is not tainted: the first request is aborted.
      await page.route("http://asset.test/**", (route) => {
        if (route.request().url().endsWith("/flaky.png")) {
          flaky += 1;
          return flaky === 1 ? route.abort() : route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(green) });
        }
        return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body></body></html>" });
      });
      await page.goto("http://asset.test/index.html");
      await page.addScriptTag({ content: bundle });
      const [a, flakySha] = ["a".repeat(64), "f".repeat(64)];
      const result = await page.evaluate(
        async ({ wasm, docs, a, flakySha, good, corrupt }) => {
          const api = (window as unknown as { __lhAssetLayers: AssetLayersApi }).__lhAssetLayers;
          const open = (json: string) => api.openStage(wasm, json, 160, 120);
          const out: Record<string, unknown> = {};

          // 1. a good decode paints the image
          const first = await open(docs.n1);
          out.first = (await first.show({ [a]: good }, [[30, 25]])).pixels[0];
          out.firstStatus = api.getImageDecodeStatus("n1");

          // 2. the asset behind the layer now fails to decode: the last good image stays
          const failed = await first.show({ [a]: corrupt }, [[30, 25]]);
          out.afterFailure = failed.pixels[0];
          out.failureDiagnostics = failed.diagnostics;
          out.failureStatus = api.getImageDecodeStatus("n1");

          // 3. a layer that never decoded shows the engine's placeholder and is not flagged
          const never = await (await open(docs.n2)).show({ [a]: corrupt }, [[30, 25], [36, 25], [42, 25], [150, 100]]);
          out.neverGood = never.pixels;
          out.neverGoodDiagnostics = never.diagnostics;
          out.neverGoodStatus = api.getImageDecodeStatus("n2");

          // 4. a decode that fails once (aborted request) and succeeds after Retry
          const third = await open(docs.n3);
          await third.show({ [flakySha]: good }, []); // n3 has a good image first
          const flakyUrl = "http://asset.test/flaky.png";
          out.flakyFailed = (await third.show({ [flakySha]: flakyUrl }, [[30, 25]])).pixels[0];
          out.flakyFailedStatus = api.getImageDecodeStatus("n3");
          api.retryImageDecode("n3");
          await new Promise((resolve) => setTimeout(resolve, 20));
          const retried = await third.show({ [flakySha]: flakyUrl }, [[30, 25]]);
          out.flakyRetried = retried.pixels[0];
          out.flakyRetriedDiagnostics = retried.diagnostics;
          out.flakyRetriedStatus = api.getImageDecodeStatus("n3");
          return out;
        },
        {
          wasm,
          docs: { n1: imageDocument(null, "n1", a), n2: imageDocument(null, "n2", a), n3: imageDocument(null, "n3", flakySha) },
          a,
          flakySha,
          good: goodUrl,
          corrupt: corruptUrl,
        },
      );
      expect(result.first).toEqual([0, 200, 0, 255]);
      expect(result.firstStatus).toBe("ok");
      expect(result.afterFailure).toEqual([0, 200, 0, 255]);
      expect(result.failureStatus).toBe("interrupted");
      expect(result.failureDiagnostics).toContain("ASSET_UNDECODABLE");
      const [one, two, three, outside] = result.neverGood as number[][];
      for (const [r, g] of [one!, two!, three!]) expect(r! - g!, "red stripes, not a silent gap").toBeGreaterThan(20);
      expect(outside).toEqual([240, 240, 240, 255]);
      expect(result.neverGoodDiagnostics).toContain("ASSET_UNDECODABLE");
      expect(result.neverGoodStatus).toBe("ok");
      expect(result.flakyFailed).toEqual([0, 200, 0, 255]);
      expect(result.flakyFailedStatus).toBe("interrupted");
      expect(result.flakyRetried).toEqual([0, 200, 0, 255]);
      expect(result.flakyRetriedDiagnostics).not.toContain("ASSET_UNDECODABLE");
      expect(result.flakyRetriedStatus).toBe("ok");
      expect(flaky).toBe(2);
    } finally {
      await page.close();
    }
  }, 120_000);

  it("corrects the last good image with the layer's adjust instead of painting the flat last_good colour", async (ctx) => {
    if (!browser) {
      if (process.env.CI) throw new Error(`required in CI: no browser: ${launchError}`);
      ctx.skip(`no browser: ${launchError}`);
    }
    const page = await browser!.newPage();
    try {
      await page.setContent("<!doctype html><html><body></body></html>");
      await page.addScriptTag({ content: bundle });
      const adjust = { exposure: 0, saturation: -1, contrast: 0, last_good: { r: 8, g: 8, b: 8, a: 255 } };
      const pixels = await page.evaluate(
        async ({ wasm, json, sha, good, corrupt }) => {
          const api = (window as unknown as { __lhAssetLayers: AssetLayersApi }).__lhAssetLayers;
          const stage = await api.openStage(wasm, json, 160, 120);
          await stage.show({ [sha]: good }, []);
          return (await stage.show({ [sha]: corrupt }, [[30, 25]])).pixels[0];
        },
        {
          wasm,
          json: imageDocument(adjustWith(adjust), "n9"),
          sha: SHA,
          good: assetDataUrl("image/png", solidPng(2, 2, [255, 0, 0, 255])),
          corrupt: corruptUrl,
        },
      );
      // Saturation -1 of pure red is 54 grey (the same value as the ED32 test), not the flat 8.
      expect(pixels).toEqual([54, 54, 54, 255]);
    } finally {
      await page.close();
    }
  }, 120_000);
});
