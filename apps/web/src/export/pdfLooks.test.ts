// @vitest-environment node
// V5-F14: a PDF, drawn by PDFKit, beside the engine's own picture, for everything the SVG tests compare: every
// acceptance set of the V4.1 features (a set that joins is compared by itself), what no set draws, and the rows of
// the SVG design. The limits are those of "near" for an SVG: inside areas within 6 levels, at most 0.5 % of the
// pixels off by more than 32. PDF_EVIDENCE=<dir> keeps the files of what does not fit.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readPictureRequest, type Document, type PictureRequest } from "@layouthero/core";
import { drawPicture, pictureFile } from "@layouthero/export";
import { encodePng } from "@layouthero/export/src/tiles";
import type { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { openFeature, openSet, sets, shownRoots, wasmPath } from "./looks.test.util.ts";
import { hasPdfKit, pdfKit } from "./pdfKit.test.util.ts";
import { compared } from "./pictureCompare.test.util.ts";
import { FEATURES, HAS_EMOJI_FONT } from "./svgLooks.fixtures.test.util.ts";
import { squares } from "./svgMeasure.test.util.ts";
import { design, FIXTURES, IMAGE } from "./svgPicture.fixtures.test.util.ts";

const ready = hasPdfKit && fs.existsSync(wasmPath);
type Renderer = Awaited<ReturnType<typeof openCanvasRenderer>>;

/** The px of the design from the whole px where the engine draws to where the page starts, as the file has it. */
function pageStart(bytes: Uint8Array): { x: number; y: number } {
  const text = Buffer.from(bytes).toString("latin1");
  const high = Number(/\/MediaBox \[0 0 [\d.]+ ([\d.]+)\]/.exec(text)![1]);
  for (const found of text.matchAll(/\/Subtype \/Form[^\n]*?\/Length (\d+) >>\nstream\n/g)) {
    const from = found.index + found[0].length;
    const [sx, , , negated, e, f] = inflateSync(bytes.subarray(from, from + Number(found[1]))).toString("latin1").split("\n")[0]!.split(" ").map(Number) as number[];
    return { x: -e! / sx!, y: (f! - high) / -negated! };
  }
  throw new Error("the file draws nothing");
}

/**
 * The rows whose edges PDFKit smooths in another way than the engine: many thin lines, or edges on a part of a px. Both
 * sides are also drawn 8 times as large and made smaller, so that a px of an edge counts as what covers it (measured:
 * no pixel is off then; at 1x up to 1.2 % are, with every inside area within 2 levels). The limits stay.
 */
const SMOOTHED = new Set(["pictures and strokes on letters", "shadows of a path", "v41-kinds/kinds.lhproj", "v41-styles-corners/styles-corners.lhproj"]);

(ready ? describe : describe.skip)("a PDF shows what the engine's picture shows", () => {
  let dir: string;
  let draw: ReturnType<typeof pdfKit>;
  let png: Uint8Array;
  let sha: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-pdf-looks-"));
    draw = pdfKit(dir);
    png = await squares();
    sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", png as Uint8Array<ArrayBuffer>))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }, 180_000);
  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Null when the PDF fits the engine's picture, or neither can be made; otherwise what differs. */
  async function compare(label: string, document: Document, assets: Record<string, Uint8Array>, renderer: Renderer, ask: Record<string, unknown>, smoothed = false): Promise<unknown> {
    const read = readPictureRequest({ ...ask, format: "pdf" });
    if (!read.ok) throw new Error(read.message);
    const input = { document, renderer, imageProblem: () => null, originals: assets };
    const { pdf: _settings, ...settings } = read.request;
    const drawn = await drawPicture({ ...input, request: { ...settings, format: "png" } as PictureRequest });
    const file = await pictureFile({ ...input, request: read.request });
    if (!drawn.ok) return !file.ok && file.message === drawn.message ? null : { png: drawn.message, pdf: file.ok ? "made" : file.message };
    if (!file.ok) return { pdf: file.message };
    // The page is as large as the layers are, to a part of a px; the picture of pixels has whole px of the design.
    const scale = (ask.size as { value: number }).value;
    const start = pageStart(file.bytes);
    const over = [drawn.width - start.x * scale - file.width, drawn.height - start.y * scale - file.height];
    if (over.some((more) => more < -0.02 || more >= scale)) return { picture: [drawn.width, drawn.height], pdf: [file.width, file.height], start };
    // So the page is laid on the picture's pixels, a px of the page on one of them, not stretched over them.
    const place = (times: number) => ({ perPt: times / 0.75, left: start.x * scale * times, top: start.y * scale * times });
    const shown = draw(file.bytes, drawn.width, drawn.height, place(1));
    // Past the page there is nothing to compare: the picture of pixels has its last px whole.
    const paged = (rgba: Uint8Array, width: number, times: number): Uint8Array => {
      const [left, top] = [start.x * scale * times, start.y * scale * times];
      const [right, bottom] = [left + file.width * times, top + file.height * times];
      const out = rgba.slice();
      for (let at = 0; at < out.length; at += 4) {
        const [x, y] = [(at / 4) % width, Math.floor(at / 4 / width)];
        if (x < Math.floor(left + 0.01) + (left % 1 > 0.01 ? 1 : 0) || y < Math.floor(top + 0.01) + (top % 1 > 0.01 ? 1 : 0) || x >= Math.floor(right + 0.01) || y >= Math.floor(bottom + 0.01)) out.fill(0, at, at + 4);
      }
      return out;
    };
    expect(shown.warnings, label).toBe("");
    // Letters are shapes: no viewer finds text in the file, and the export says so where it has any.
    expect(shown.text, label).toBe("");
    expect([shown.pages, shown.width, shown.height], label).toEqual([1, expect.closeTo(file.width * 0.75, 2), expect.closeTo(file.height * 0.75, 2)]);
    const result = compared(paged(drawn.rgba, drawn.width, 1), paged(shown.rgba, drawn.width, 1), drawn.width, drawn.height, 1, true);
    if (smoothed) {
      const size = ask.size as { by: string; value: number };
      const large = readPictureRequest({ ...ask, format: "png", size: { by: size.by, value: size.value * 8 } });
      if (!large.ok) throw new Error(large.message);
      const big = await drawPicture({ ...input, request: large.request });
      if (!big.ok) return { png: big.message };
      const eight = draw(file.bytes, big.width, big.height, place(8)).rgba;
      const smooth = compared(paged(big.rgba, big.width, 8), paged(eight, big.width, 8), drawn.width, drawn.height, 8, true);
      // The edges as both cover them; inside, the worse of the two.
      result.inside = Math.max(result.inside, smooth.inside);
      result.far = smooth.far;
    }
    // What is left out is named, so it may differ; nothing in these designs is to be left out.
    const gone = (file.losses ?? []).filter((loss) => !loss.picture && !loss.shapes && loss.what !== "link").map((loss) => `${loss.name}: ${loss.what}`);
    const fits = result.inside <= 6 && result.far <= 0.5;
    if (process.env.PDF_EVIDENCE && !fits) {
      const base = path.join(process.env.PDF_EVIDENCE, label.replace(/[^a-zA-Z0-9]+/g, "-"));
      fs.writeFileSync(`${base}.pdf`, file.bytes);
      for (const [name, rgba] of [["", drawn.rgba], ["-pdfkit", shown.rgba]] as const) {
        async function* rows() {
          yield rgba;
        }
        fs.writeFileSync(`${base}${name}.png`, await encodePng(drawn.width, drawn.height, rows()));
      }
    }
    return fits && gone.length === 0 ? null : { ...result, ...(gone.length ? { gone } : {}) };
  }

  const root = (document: Document, scale: number) => ({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, size: { by: "scale", value: scale }, outside: false });

  // Made smaller from 8 times as large, a PDF that is one px off is still seen.
  it("the comparison at 8 times the size sees a PDF that is a px off", { timeout: 120_000 }, async () => {
    const square = (x: number) =>
      design([
        {
          id: "square", kind: "rect", name: "square", parent_id: "root", children: [], visible: true, locked: false,
          geometry: { x, y: 10, width: 100, height: 100, rotation: 0 }, min: [0, 0], max: [10000, 10000],
          layout: "none", size_mode: ["fixed", "fixed"], paint: { solid: { r: 0, g: 0, b: 0, a: 255 } }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, surface: {},
        },
      ]);
    const { renderer } = await openFeature({ name: "square", document: () => design([]) }, sha, png);
    try {
      const made = async (x: number, value: number, format: "png" | "pdf") => {
        const document = square(x);
        const read = readPictureRequest({ ...root(document, value), outside: false, format });
        if (!read.ok) throw new Error(read.message);
        const input = { document, renderer, imageProblem: () => null, originals: {} };
        if (format === "pdf") return pictureFile({ ...input, request: read.request });
        return drawPicture({ ...input, request: read.request as PictureRequest });
      };
      const file = await made(10, 1, "pdf");
      const same = await made(10, 8, "png");
      const off = await made(11, 8, "png");
      if (!file.ok || !("bytes" in file) || !same.ok || !("rgba" in same) || !off.ok || !("rgba" in off)) throw new Error("not drawn");
      const shown = draw(file.bytes, same.width, same.height).rgba;
      expect(compared(same.rgba, shown, file.width, file.height, 8, true).far).toBe(0);
      expect(compared(off.rgba, shown, file.width, file.height, 8, true).far).toBeGreaterThan(0.5);
    } finally {
      renderer.dispose();
    }
  });

  it.each(sets)("%s: the whole page, at 1x and 2x", { timeout: 600_000 }, async (name) => {
    const { document, assets, renderer } = await openSet(name, dir);
    const different: Record<string, unknown> = {};
    try {
      for (const item of document.manifest.pages) {
        const roots = shownRoots(item);
        if (roots.length === 0) continue;
        for (const scale of [1, 2]) {
          const found = await compare(`${name} ${item.name} ${scale}x`, document, assets, renderer, { page_id: item.id.value, source: { kind: "layers", layer_ids: roots }, size: { by: "scale", value: scale }, outside: false }, SMOOTHED.has(name));
          if (found) different[`${item.name} ${scale}x`] = found;
        }
      }
    } finally {
      renderer.dispose();
    }
    expect(different).toEqual({});
  });

  it.each(sets)("%s: each layer alone, at 2x, with what reaches outside it", { timeout: 900_000 }, async (name) => {
    const { document, assets, renderer } = await openSet(name, dir);
    const different: Record<string, unknown> = {};
    try {
      for (const item of document.manifest.pages) {
        for (const layer of item.nodes.filter((node) => !node.parent_id && node.visible)) {
          const found = await compare(`${name} ${item.name} ${layer.name}`, document, assets, renderer, { page_id: item.id.value, source: { kind: "layers", layer_ids: [layer.id.value] }, size: { by: "scale", value: 2 } }, SMOOTHED.has(name));
          if (found) different[`${item.name} / ${layer.name}`] = found;
        }
      }
    } finally {
      renderer.dispose();
    }
    expect(different).toEqual({});
  });

  it.each(FEATURES.filter((feature) => HAS_EMOJI_FONT || !feature.emoji))("$name", { timeout: 300_000 }, async (feature) => {
    const { document, assets, renderer } = await openFeature(feature, sha, png);
    const different: Record<string, unknown> = {};
    try {
      for (const scale of [1, 2]) {
        const found = await compare(`${feature.name} ${scale}x`, document, assets, renderer, root(document, scale), SMOOTHED.has(feature.name));
        if (found) different[`${scale}x`] = found;
      }
    } finally {
      renderer.dispose();
    }
    expect(different).toEqual({});
  });

  it.each(FIXTURES)("$name", { timeout: 300_000 }, async (fixture) => {
    const document = JSON.parse(JSON.stringify(fixture.document()).replaceAll(`"${IMAGE}"`, `"${sha}"`)) as Document;
    const { renderer } = await openFeature({ name: fixture.name, document: () => design([]) }, sha, png);
    const different: Record<string, unknown> = {};
    try {
      for (const scale of [1, 2]) {
        const found = await compare(`${fixture.name} ${scale}x`, document, { [sha]: png }, renderer, root(document, scale));
        if (found) different[`${scale}x`] = found;
      }
    } finally {
      renderer.dispose();
    }
    expect(different).toEqual({});
  });
});
