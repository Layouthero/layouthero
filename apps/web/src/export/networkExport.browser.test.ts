/**
 * @vitest-environment node
 * ED30: the exported network next to the engine's own frame, pixel by pixel. HTML, React (rendered
 * with react-dom/server) and the SVG file are painted by real headless Chromium, the reference by the
 * real lh_adapter.wasm. Edge pixels may differ by anti-aliasing; every other pixel must match.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Document, type NodeSurface, type VectorNetwork } from "@layouthero/core";
import { exportHtml, exportReact } from "@layouthero/export";
import { networkSvgFile } from "@layouthero/export/src/networkSvg.ts";
import { chromium, type Browser, type Page } from "playwright";
import { makeSurfaceDocument, makeSurfaceNode } from "../canvas/surfaceFixture.ts";
import { newStroke } from "../canvas/surfaceEdit.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const W = 300;
const H = 220;

let browser: Browser | null = null;
let page: Page | null = null;
let skipReason = "";
beforeAll(async () => {
  try {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: W, height: H } });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

/** Two regions that share the edge m-l, plus a loose edge n-o. */
const network = (): VectorNetwork => ({
  vertices: [
    { id: "k", x: 10, y: 10 }, { id: "m", x: 100, y: 10 }, { id: "l", x: 10, y: 90 }, { id: "n", x: 150, y: 90 }, { id: "o", x: 190, y: 30 },
  ],
  edges: [
    { id: "km", a: "k", b: "m" }, { id: "ml", a: "m", b: "l" }, { id: "lk", a: "l", b: "k" },
    { id: "mn", a: "m", b: "n" }, { id: "nl", a: "n", b: "l" }, { id: "no", a: "n", b: "o" },
  ],
  regions: [
    { id: "left", edge_ids: ["km", "ml", "lk"], open: false },
    { id: "right", edge_ids: ["mn", "nl", "ml"], open: false },
  ],
});
const color = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const stroke = (over: object = {}) => ({ ...newStroke([]), thickness: 6, color: color(20, 40, 200), ...over });
const solid = { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: color(250, 180, 0) } };
const stops = [{ id: "1", offset: 0, color: color(255, 0, 0) }, { id: "2", offset: 1, color: color(0, 0, 255) }];

const CASES: Array<[string, NodeSurface, number]> = [
  ["fill and centred stroke", { fills: [solid], strokes: [stroke()] }, 0],
  ["one region without fill", { network: { ...network(), regions: network().regions.map((r, i) => ({ ...r, open: i === 0 })) }, fills: [solid], strokes: [stroke()] }, 0],
  ["inner stroke, translucent", { fills: [solid], strokes: [stroke({ align: "inner", color: color(20, 40, 200, 128) })] }, 0],
  ["outer stroke, round joins and caps", { fills: [solid], strokes: [stroke({ align: "outer", join: "round", cap: "round" })] }, 0],
  ["dashes", { strokes: [stroke({ dash: [12, 6] })] }, 0],
  ["linear and radial gradients", {
    fills: [
      { ...solid, paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops } } },
      { ...solid, id: "g", opacity: 0.5, paint: { kind: "gradient", gradient: { kind: "radial", cx: 0.4, cy: 0.5, r: 0.5, stops } } },
    ],
  }, 0],
  ["drop shadow with spread", { fills: [solid], strokes: [stroke()], shadows: [{ id: "s", visible: true, kind: "outer", blur: 0, spread: 2, offset_x: 8, offset_y: 10, color: color(0, 0, 0, 100) }] }, 0],
  ["rotated by 30 degrees with a shadow", { fills: [solid], strokes: [stroke()], shadows: [{ id: "s", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 0, offset_y: 12, color: color(0, 0, 0, 100) }] }, 30],
];

function documentWith(surface: NodeSurface, rotation: number): Document {
  const bg = makeSurfaceNode("bg", { geometry: { x: 0, y: 0, width: W, height: H, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  const net = makeSurfaceNode("net", { geometry: { x: 50, y: 50, width: 200, height: 100, rotation }, paint: { kind: "none" }, surface: { network: network(), ...surface } });
  return makeSurfaceDocument([bg, net]);
}

async function paint(markup: string): Promise<number[]> {
  await page!.setContent(`<!doctype html><style>html,body{margin:0;background:#fff}</style>${markup}`);
  const png = (await page!.screenshot({ clip: { x: 0, y: 0, width: W, height: H } })).toString("base64");
  return page!.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const context = canvas.getContext("2d")!;
    context.drawImage(img, 0, 0);
    return Array.from(context.getImageData(0, 0, img.width, img.height).data);
  }, png);
}

/** Pixels that differ by more than `tolerance` in any channel, not counting pixels next to an edge of the reference. */
function wrongPixels(reference: Uint8Array, actual: number[], tolerance: number): string[] {
  const channel = (x: number, y: number, c: number) => reference[(y * W + x) * 4 + c]!;
  const out: string[] = [];
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      let edge = false;
      let wrong = false;
      for (let c = 0; c < 3; c += 1) {
        const here = channel(x, y, c);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
          if (Math.abs(channel(x + dx, y + dy, c) - here) > 12) edge = true;
        }
        if (Math.abs(actual[(y * W + x) * 4 + c]! - here) > tolerance) wrong = true;
      }
      if (wrong && !edge) out.push(`${x},${y}`);
    }
  }
  return out;
}

/** The React file as markup: its components run through the real react-dom server renderer. */
function reactMarkup(document: Document): string {
  const code = exportReact(document, { format: "react" }).files[0]!.content
    .replace(/^import .*$/gm, "")
    .replace(/^export const TokenContext.*$/gm, "")
    .replace(/^export const /gm, "const ");
  const roots = new Function("React", `${code}\nreturn [LHbg, LHnet];`)(React) as React.FC[];
  return roots.map((Root) => renderToStaticMarkup(React.createElement(Root))).join("");
}

withWasm("ED30 network export matches the engine", () => {
  it.each(CASES)("%s", async (_name, surface, rotation) => {
    if (!page) throw new Error(skipReason);
    const document = documentWith(surface, rotation);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    let reference: Uint8Array;
    try {
      reference = renderer.projectShapes(document, W, H).rgba.slice();
    } finally {
      renderer.dispose();
    }
    const inked = Array.from({ length: W * H }, (_, i) => i).filter((i) => reference[i * 4]! < 250 || reference[i * 4 + 2]! < 250).length;
    expect(inked, "the engine drew something").toBeGreaterThan(500);

    const html = exportHtml(document, { format: "html" });
    expect(html.diagnostics).toEqual([]);
    expect(wrongPixels(reference, await paint(html.files[0]!.content), 6), "HTML").toEqual([]);
    expect(wrongPixels(reference, await paint(reactMarkup(document)), 6), "React").toEqual([]);

    const file = networkSvgFile(document.manifest.pages[0]!.nodes[1]!, (ref) => ref);
    const [vx, vy] = /viewBox="(\S+) (\S+)/.exec(file.content)!.slice(1).map(Number);
    const src = `data:image/svg+xml;base64,${Buffer.from(file.content).toString("base64")}`;
    const placed = `<img src="${src}" style="position:absolute;left:${50 + vx!}px;top:${50 + vy!}px">`;
    expect(wrongPixels(reference, await paint(placed), 6), "SVG file").toEqual([]);
  }, 120_000);
});
