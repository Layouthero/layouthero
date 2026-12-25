/**
 * @vitest-environment node
 *
 * PF22: large image layers decode off the main thread in real Chromium.
 *
 * Several large PNGs are generated here (no external assets) and painted through the real
 * decode service, `supplyImageLayers` and engine by a harness page served from the Vite dev server. The page
 * records long tasks (>50 ms), the animation-frame gap, the decode events (thumbnail before final)
 * and canvas pixels. The same run is repeated in `legacy` mode (plain <img>, the product before
 * PF22) for a before/after comparison. Skips with a reason when Chromium cannot launch.
 *
 * `PF22_WRITE=1` writes the measurements to docs/production-plan/evidence/PF22/measurements.json.
 * `LH_HARD_LONGTASKS=1` also requires that no task of the page takes more than 50 ms. Off by default: run it on a
 * quiet Mac before a release.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { chromium, type Browser, type Page } from "playwright";
import type { HarnessLayer, HarnessResult } from "../test/browser/pf22.entry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), 8 + data.length);
  return out;
}

/** Smooth gradient with checker stripes: compresses well, still costs real decode time. */
function gradientPng(width: number, height: number, seed: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const at = row + 1 + x * 4;
      const checker = ((x >> 6) ^ (y >> 6)) & 1;
      raw[at] = ((x * 255) / width + seed * 40) & 255;
      raw[at + 1] = ((y * 255) / height + seed * 70) & 255;
      raw[at + 2] = checker ? 200 : 60;
      raw[at + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let server: ViteDevServer | null = null;
let browser: Browser | null = null;
let skipReason = "";
let baseUrl = "";
const layers: HarnessLayer[] = [];
const sizes: Array<[number, number]> = [];

beforeAll(async () => {
  try {
    // Four 12 MP photos shown small, one 1 MP shown 1:1 (needs the original), two outside the canvas.
    const specs = [
      { w: 4000, h: 3000, x: 0, y: 0, dw: 380, dh: 285 },
      { w: 4000, h: 3000, x: 400, y: 0, dw: 380, dh: 285 },
      { w: 4000, h: 3000, x: 800, y: 0, dw: 380, dh: 285 },
      { w: 4000, h: 3000, x: 1200, y: 0, dw: 380, dh: 285 },
      { w: 1200, h: 900, x: 50, y: 300, dw: 1200, dh: 900 },
      { w: 4000, h: 3000, x: 4000, y: 0, dw: 380, dh: 285 },
      { w: 4000, h: 3000, x: 4500, y: 0, dw: 380, dh: 285 },
    ];
    specs.forEach((spec, index) => {
      const png = gradientPng(spec.w, spec.h, index + 1);
      layers.push({
        nodeId: `n${index}`,
        sha256: String(index).repeat(64).slice(0, 64),
        url: `data:image/png;base64,${png.toString("base64")}`,
        x: spec.x,
        y: spec.y,
        width: spec.dw,
        height: spec.dh,
      });
      sizes.push([spec.w, spec.h]);
    });
    server = await createServer({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      server: { port: 0, host: "127.0.0.1", strictPort: false },
    });
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("no dev server address");
    baseUrl = `http://127.0.0.1:${address.port}`;
    browser = await chromium.launch({ headless: true, args: process.env.PF22_GPU === "1" ? [] : ["--disable-gpu"] });
  } catch (error) {
    skipReason = `cannot start: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openHarness(): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width: 1600, height: 1300 } });
  // Count what goes to the decode worker: every post copies the text it carries. And count what draws or decodes
  // an image on the thread of the page itself; the engine puts its picture there with putImageData, which is neither.
  await page.addInitScript(() => {
    const here = window as unknown as { __imageWork: number; createImageBitmap: (...args: unknown[]) => Promise<ImageBitmap> };
    here.__imageWork = 0;
    for (const context of [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype]) {
      const draw = context.drawImage as (...args: unknown[]) => void;
      context.drawImage = function (this: unknown, ...args: unknown[]) {
        here.__imageWork += 1;
        draw.apply(this, args);
      } as typeof context.drawImage;
    }
    const decode = here.createImageBitmap.bind(window);
    here.createImageBitmap = (...args) => {
      here.__imageWork += 1;
      return decode(...args);
    };
    const posts: string[] = [];
    (window as unknown as { __posts: string[] }).__posts = posts;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, message: { url?: string; urls?: string[] }, ...rest: unknown[]) {
      for (const url of [...(message?.url ? [message.url] : []), ...(message?.urls ?? [])]) posts.push(url);
      return (post as (...args: unknown[]) => void).call(this, message, ...rest);
    } as typeof post;
  });
  await page.goto(`${baseUrl}/src/test/browser/pf22.html`, { waitUntil: "load" });
  await page.waitForFunction(() => Boolean((window as unknown as { __pf22?: unknown }).__pf22), null, { timeout: 120_000 });
  return page;
}

async function measure(mode: "queue" | "legacy"): Promise<{ result: HarnessResult; closed: unknown; imageWork: number }> {
  const page = await openHarness();
  try {
    const out = await page.evaluate(
      async ({ mode: m, layers: l }) => {
        const api = (window as unknown as { __pf22: { run: (m: string, l: unknown) => Promise<unknown>; closeDocument: (l: unknown) => Promise<unknown> } }).__pf22;
        const result = await api.run(m, l);
        const imageWork = (window as unknown as { __imageWork: number }).__imageWork;
        const closed = await api.closeDocument(l);
        return { result, closed, imageWork };
      },
      { mode, layers },
    );
    return out as { result: HarnessResult; closed: unknown; imageWork: number };
  } finally {
    await page.close();
  }
}

describe("PF22 image decode in Chromium", () => {
  it("decodes large images off the main thread: thumbnails first, the page not held up", async (ctx) => {
    if (skipReason) return ctx.skip();
    const load1 = os.loadavg()[0]!;
    const before = await measure("legacy");
    const after = await measure("queue");
    const load2 = os.loadavg()[0]!;
    const r = after.result;
    const proofs = await previewProof();
    // Decoding does not run on the thread of the page: the old way draws every visible image there, the queue none.
    expect(before.imageWork).toBeGreaterThanOrEqual(5);
    expect(after.imageWork).toBe(0);
    // And it does not block the page: the long tasks add up to at most half of those of the old way, timed in this
    // run. A number of ms would say more about the machine than about where the work runs.
    const held = (tasks: number[]) => tasks.reduce((sum, ms) => sum + ms, 0);
    expect(held(r.longTasks), `long tasks ${JSON.stringify(r.longTasks)}, the old way ${JSON.stringify(before.result.longTasks)}`).toBeLessThanOrEqual(held(before.result.longTasks) / 2);
    // The requirement itself: no task of the page over 50 ms. A measurement for a quiet Mac, not for a shared runner.
    if (process.env.LH_HARD_LONGTASKS === "1") expect(r.maxLongTaskMs, `long tasks ${JSON.stringify(r.longTasks)}`).toBeLessThanOrEqual(50);

    // The thumbnail is on the canvas (not the background) while the final of that layer is not decoded yet.
    for (const layer of layers.slice(0, 5)) {
      const proof = proofs[layer.nodeId];
      expect(proof, `${layer.nodeId} preview proof`).toBeTruthy();
      expect(proof!.pixel[0] === 250 && proof!.pixel[1] === 250 && proof!.pixel[2] === 250, `${layer.nodeId} preview painted`).toBe(false);
      expect(proof!.finalDecodedBefore, `${layer.nodeId} final not decoded yet`).toBe(false);
    }

    // Thumbnails appear before the finals, for every visible layer.
    const decoded = r.events.filter((event) => event.type === "decoded");
    for (const layer of layers.slice(0, 5)) {
      const mine = decoded.filter((event) => event.url === layer.url);
      const preview = mine.find((event) => event.stage === "preview");
      const final = mine.find((event) => event.stage === "final");
      expect(preview, `${layer.nodeId} preview`).toBeTruthy();
      expect(final, `${layer.nodeId} final`).toBeTruthy();
      expect(preview!.atMs).toBeLessThan(final!.atMs);
      expect(preview!.kind).toBe("thumbnail");
      expect(preview!.width).toBeLessThanOrEqual(256);
    }
    // The 1200x900 layer is shown 1:1, so its final is the original.
    const big = decoded.find((event) => event.url === layers[4]!.url && event.stage === "final");
    expect([big?.kind, big?.width, big?.height]).toEqual(["original", 1200, 900]);
    // Small layers never decode the 12 MP original.
    const small = decoded.find((event) => event.url === layers[0]!.url && event.stage === "final");
    expect([small?.kind, small?.width, small?.height]).toEqual(["thumbnail", 380, 285]);

    // Pixels: the final canvas matches the source gradient at each layer centre (opaque, not the background).
    for (const layer of layers.slice(0, 5)) {
      const final = r.finalPixels[layer.nodeId]!;
      expect(final[3]).toBe(255);
      expect(final[0] === 250 && final[1] === 250 && final[2] === 250, `${layer.nodeId} still background`).toBe(false);
    }

    // Bounded parallelism and memory; layers outside the canvas never decode.
    expect(r.cacheStats.queue.peakParallel).toBeLessThanOrEqual(2);
    expect(r.cacheStats.cachedBytes).toBeLessThanOrEqual(r.cacheStats.maxBytes);
    for (const layer of layers.slice(5)) {
      expect(decoded.some((event) => event.url === layer.url)).toBe(false);
    }
    expect(r.cacheStats.queue.started).toBe(decoded.length);

    // Closing the document releases every bitmap.
    const closed = after.closed as { cachedEntries: number; cachedBytes: number; inflight: number };
    expect(closed.cachedEntries).toBe(0);
    expect(closed.cachedBytes).toBe(0);
    expect(closed.inflight).toBe(0);

    const summary = {
      host: {
        platform: `${os.type()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model,
        cores: os.cpus().length,
        loadAvgBefore: Number(load1.toFixed(2)),
        loadAvgAfter: Number(load2.toFixed(2)),
      },
      chromium: browser!.version(),
      images: sizes.map(([w, h], index) => ({ id: layers[index]!.nodeId, source: `${w}x${h}`, shownAs: `${layers[index]!.width}x${layers[index]!.height}`, onCanvas: index < 5 })),
      before_legacy_img: pick(before.result),
      after_queue: { ...pick(after.result), peakParallel: r.cacheStats.queue.peakParallel, cachedBytes: r.cacheStats.cachedBytes, decodes: decoded.length },
    };
    console.log(`PF22 ${JSON.stringify(summary)}`);
    if (process.env.PF22_WRITE === "1") {
      const dir = path.join(repoDir, "docs/production-plan/evidence/PF22");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "measurements.json"), `${JSON.stringify(summary, null, 2)}\n`);
    }
  }, 300_000);
});

interface Proofs {
  cancelProof: (layers: HarnessLayer[]) => Promise<Record<"waiting" | "started" | "droppedLate" | "active" | "stillWaiting" | "cachedEntries", number> & { decoded: number[] }>;
  exportProof: (layer: HarnessLayer, xs: number[]) => Promise<{ cached: number[]; pixels: number[][] } | null>;
}

describe("PF22 queue in Chromium", () => {
  it("hands every image to the worker once, whatever number of sizes is decoded", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await openHarness();
    try {
      const posts = await page.evaluate(async (l) => {
        const w = window as unknown as { __posts: string[]; __pf22: { run: (m: string, l: unknown) => Promise<unknown>; closeDocument: (l: unknown) => Promise<unknown> } };
        await w.__pf22.run("queue", l);
        await w.__pf22.closeDocument(l);
        return l.map((layer) => w.__posts.filter((url) => url === layer.url).length);
      }, layers);
      expect(posts).toEqual([1, 1, 1, 1, 1, 0, 0]);
    } finally {
      await page.close();
    }
  }, 120_000);

  it("small images decoded in the worker give the same picture as in the page, and never the wrong order", async (ctx) => {
    if (skipReason) return ctx.skip();
    type Small = { hash: string; seen: Record<string, string[]>; paints: number; middle: Record<string, number[]> };
    const page = await openHarness();
    try {
      const draw = (mode: string) =>
        page.evaluate(async (m) => {
          const w = window as unknown as { __posts: string[]; __pf22: { smallImages: (m: string) => Promise<Small> } };
          w.__posts.length = 0;
          const out = await w.__pf22.smallImages(m);
          return { ...out, posted: w.__posts.length, twice: w.__posts.length - new Set(w.__posts).size };
        }, mode);
      const before = await draw("legacy");
      const after = await draw("queue");
      expect(before.posted).toBe(0);
      // JPEG (also turned by EXIF), PNG and WebP with and without see-through parts; a file that is
      // no image is not even sent.
      expect(after.posted).toBeGreaterThanOrEqual(19);
      expect(after.twice).toBe(0);
      expect(after.middle).toEqual(before.middle);
      expect(after.hash).toBe(before.hash);
      // Many images share one drawing.
      expect(after.paints).toBeLessThan(12);
      for (const [id, colours] of Object.entries(after.seen)) {
        const last = colours.at(-1)!;
        // Where two layers overlap: nothing, the lower one, then the finished picture, which stays.
        expect(new Set(colours).size, `${id}: ${colours.join(" | ")}`).toBeLessThanOrEqual(3);
        expect(colours.slice(colours.indexOf(last)).every((colour) => colour === last), `${id}: ${colours.join(" | ")}`).toBe(true);
      }
    } finally {
      await page.close();
    }
  }, 120_000);

  it("a layer that leaves the canvas frees the queue and its late bitmap is dropped", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await openHarness();
    try {
      const out = await page.evaluate((l) => (window as unknown as { __pf22: Proofs }).__pf22.cancelProof(l), layers.slice(0, 5));
      expect(out.waiting).toBe(3);
      // Only the layer that stayed is decoded: its thumbnail and its final; the two running ones came too late.
      expect(out.decoded).toEqual([4]);
      expect(out.started).toBe(4);
      expect(out.droppedLate).toBe(4);
      expect([out.active, out.stillWaiting, out.cachedEntries]).toEqual([0, 0, 2]);
    } finally {
      await page.close();
    }
  }, 120_000);

  it("the export decodes the original although only a thumbnail is ready", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await openHarness();
    try {
      const out = await page.evaluate((l) => (window as unknown as { __pf22: Proofs }).__pf22.exportProof(l, [62, 63, 64, 65]), layers[4]!);
      expect(out!.cached).toEqual([256]);
      // The checker changes between two neighbouring pixels of the source; a thumbnail would smear it.
      expect(out!.pixels.map((pixel) => pixel[2])).toEqual([60, 60, 200, 200]);
    } finally {
      await page.close();
    }
  }, 120_000);
});

async function previewProof(): Promise<Record<string, { pixel: number[]; finalDecodedBefore: boolean }>> {
  const page = await openHarness();
  try {
    return await page.evaluate(
      (l) => (window as unknown as { __pf22: { previewProof: (l: unknown) => Promise<never> } }).__pf22.previewProof(l),
      layers,
    );
  } finally {
    await page.close();
  }
}

function pick(result: HarnessResult) {
  return {
    mode: result.mode,
    maxLongTaskMs: Number(result.maxLongTaskMs.toFixed(1)),
    longTasksMs: result.longTasks.map((value) => Number(value.toFixed(1))),
    maxFrameGapMs: Number(result.maxFrameGapMs.toFixed(1)),
    wallMs: Math.round(result.wallMs),
    paints: result.paints,
  };
}
