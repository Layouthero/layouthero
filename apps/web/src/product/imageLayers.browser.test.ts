/**
 * @vitest-environment node
 *
 * Image layers in the real app (headless Chromium, production build, loopback only): the engine draws
 * them in their place in the stack. A shape above covers the image, a round frame clips it, a turned
 * one is turned, an SVG and an image in a component instance are drawn, a damaged file shows stripes,
 * and nothing is left of an image that moved. The fixture pictures are generated here.
 * IMAGE_LAYERS_SHOTS=<folder> keeps the screenshots.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";
import { FORMAT_VERSION, packArchive, parseId, type Component, type Document, type Node } from "@layouthero/core";
import { encodePng, gridRgba, type Rgba4 } from "../test/pngFixture.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const wasmPath = path.resolve(webDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "image-layers-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html");
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `browser or build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

type Rgb = [number, number, number];
const TL: Rgb = [220, 30, 30];
const TR: Rgb = [30, 170, 60];
const BL: Rgb = [30, 60, 220];
const BR: Rgb = [240, 200, 20];
const COVER: Rgb = [120, 0, 160];
const GROUND: Rgb = [250, 250, 250];
const LOGO: Rgb = [0, 140, 140];

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** Four flat quadrants, so every position check is unambiguous. */
const photo = encodePng(40, 40, gridRgba(40, 40, (x, y): Rgba4 => [...(y < 20 ? (x < 20 ? TL : TR) : x < 20 ? BL : BR), 255]));
const logo = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="rgb(0,140,140)"/></svg>');
const damaged = photo.slice(0, 60);

const solid = ([r, g, b]: Rgb) => ({ kind: "solid" as const, r, g, b, a: 255 });
function layer(id: string, parent: string | null, kind: Node["kind"], g: [number, number, number, number], more: Partial<Node> = {}, rotation = 0): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: g[0], y: g[1], width: g[2], height: g[3], rotation }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [5000, 5000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
  };
}

function project(): Document {
  const image = (bytes: Uint8Array): Partial<Node> => ({ asset_ref: sha(bytes) });
  const inside = [
    layer("under", "ground", "image", [20, 20, 120, 80], image(photo)),
    layer("cover", "ground", "rect", [80, 20, 60, 40], { paint: solid(COVER) }),
    layer("round", "ground", "frame", [180, 20, 80, 80], {
      paint: solid([200, 200, 200]), children: [parseId("clipped")],
      surface: { corners: { radii: [40, 40, 40, 40], smooth: 0, proportion_lock: false } } as Node["surface"],
    }),
    layer("clipped", "round", "image", [0, 0, 120, 120], image(photo)),
    layer("turned", "ground", "image", [300, 20, 80, 80], image(photo), 90),
    layer("logo", "ground", "image", [20, 140, 80, 80], image(logo)),
    layer("inst", "ground", "instance", [180, 140, 80, 80], { component_ref: parseId("card") }),
    layer("damaged", "ground", "image", [300, 140, 80, 80], image(damaged)),
  ];
  const ground = layer("ground", null, "frame", [0, 0, 420, 260], { paint: solid(GROUND), children: inside.filter((n) => n.parent_id!.value === "ground").map((n) => n.id) });
  const card = {
    id: parseId("card"), name: "Card", group: "g", root_node_id: parseId("card-root"), overrides_whitelist: [], variant_axes: [], variants: [],
    nodes: [layer("card-root", null, "frame", [0, 0, 80, 80], { children: [parseId("card-photo")] }), layer("card-photo", "card-root", "image", [0, 0, 80, 80], image(photo))],
  } as Component;
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-image-layers"), project_id: parseId("proj-image-layers"),
      title: "Image layers", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [ground, ...inside], ordered_root_ids: [ground.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [card],
  } as Document;
}

async function archive(): Promise<Buffer> {
  const files: Array<[Uint8Array, string]> = [[photo, "image/png"], [logo, "image/svg+xml"], [damaged, "image/png"]];
  const packed = await packArchive({
    document: project(),
    assets: Object.fromEntries(files.map(([bytes]) => [sha(bytes), bytes])),
    manifest: { assets: Object.fromEntries(files.map(([bytes, mime_type]) => [sha(bytes), { sha256: sha(bytes), mime_type, byte_size: bytes.length, dimensions: { width: 40, height: 40 } }])) },
  } as never);
  if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
  return Buffer.from(packed.bytes);
}

describe("image layers in the app", () => {
  it("are drawn in the stack, clipped, turned, from SVG and in instances, and leave nothing behind", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pl-PL", serviceWorkers: "block" });
    context.setDefaultTimeout(30_000);
    try {
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(String(error)));
      await page.goto(`${base}/projects`);
      await page.getByLabel("Plik archiwum .lhproj").setInputFiles({ name: "images.lhproj", mimeType: "application/octet-stream", buffer: await archive() });
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();

      /** Colours at world points, from a screenshot of the canvas: what a person sees. */
      const look = async (points: Array<[number, number]>): Promise<Rgb[]> => {
        const [cx, cy, z] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        const b64 = (await canvas.screenshot()).toString("base64");
        return page.evaluate(async ({ b64, at }) => {
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
          context.drawImage(bitmap, 0, 0);
          return at.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data.subarray(0, 3)) as Rgb);
        }, { b64, at: points.map(([x, y]) => [Math.round((x - cx) * z), Math.round((y - cy) * z)] as [number, number]) });
      };
      const expectColours = async (what: string, wanted: Array<[number, number, Rgb]>) => {
        const wrong = async () => {
          const got = await look(wanted.map(([x, y]) => [x, y]));
          return wanted.flatMap(([x, y, colour], i) => (colour.every((v, c) => Math.abs(v - got[i]![c]!) <= 8) ? [] : [`${x},${y}: ${got[i]} instead of ${colour}`]));
        };
        await expect.poll(wrong, { timeout: 15_000, message: what }).toEqual([]);
      };

      const all: Array<[number, number, Rgb]> = [
        [40, 35, TL], [40, 85, BL], [125, 85, BR], // under the shape: the rest of the image
        [90, 30, COVER], [130, 50, COVER], // the shape covers it
        [184, 24, GROUND], [215, 45, TL], [255, 60, TR], // clipped by the round frame
        [320, 40, BL], [360, 40, TL], [360, 80, TR], [320, 80, BR], // turned by 90 degrees
        [60, 180, LOGO],
        [200, 160, TL], [240, 200, BR], // in the instance
      ];
      await expectColours("first paint", all);
      if (process.env.IMAGE_LAYERS_SHOTS) await page.screenshot({ path: path.join(process.env.IMAGE_LAYERS_SHOTS, "app.png") });
      const stripes = await look(Array.from({ length: 16 }, (_, i) => [304 + i * 4, 180]));
      expect(new Set(stripes.map(String)).size, "a damaged image is not a flat gap").toBeGreaterThan(1);
      for (const [r, g] of stripes) expect(r - g, `red stripes, got ${stripes.join(" ")}`).toBeGreaterThan(15);

      // Move the image: the old place shows what was below, nothing twice.
      await page.getByRole("treeitem", { name: /^under, / }).first().click();
      await canvas.focus();
      for (let i = 0; i < 3; i += 1) await page.keyboard.press("Shift+ArrowDown"); // 30 px down
      await expectColours("after the move", [[40, 35, GROUND], [40, 60, TL], [40, 120, BL], [90, 30, COVER], [90, 55, COVER], [90, 80, TR], [60, 180, LOGO]]);
      for (let i = 0; i < 3; i += 1) await page.getByRole("button", { name: "Cofnij", exact: true }).first().click();
      await expectColours("after undo", [...all, [40, 115, GROUND]]);
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
  }, 180_000);
});
