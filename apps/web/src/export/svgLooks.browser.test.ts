// @vitest-environment node
// V5-F14: an SVG, opened as an image by a browser, beside the engine's own picture, for what every later format
// feature draws. The designs are the acceptance sets of the V4.1 features, so a feature that joins the sets is
// compared by itself, as packages/cli/src/picture-looks.test.ts does for PNG; after them, what no set draws.
// The limits are those of "near" in svgPicture.browser.test.ts. LH_ENGINE=firefox or webkit runs it in another
// browser; SVG_EVIDENCE=<dir> keeps the files of what does not fit, or of everything with SVG_EVIDENCE_ALL=1.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { readPictureRequest, type Document, type PictureRequest } from "@layouthero/core";
import { drawPicture, pictureFile } from "@layouthero/export";
import { encodePng } from "@layouthero/export/src/tiles";
import type { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { openFeature, openSet, sets, shownRoots, wasmPath } from "./looks.test.util.ts";
import { FEATURES, HAS_EMOJI_FONT, type Feature } from "./svgLooks.fixtures.test.util.ts";
import { measure, squares } from "./svgMeasure.test.util.ts";

const engine = process.env.LH_ENGINE === "firefox" ? firefox : process.env.LH_ENGINE === "webkit" ? webkit : chromium;
/**
 * A dark ring lies over the edge of a fill there, and a browser covers the pixels of that edge in another way than the
 * engine. Both sides are also drawn 8 times as large and made smaller, so a px of an edge counts as what covers it
 * (measured in the three browsers: no pixel is off then; without it 0.5 to 1.3 %, inside at most 2 levels). The limits stay.
 */
const SMOOTHED = new Set(["v41-styles-corners/styles-corners.lhproj"]);
const ready = fs.existsSync(wasmPath) || process.env.CI;

(ready ? describe : describe.skip)("an SVG shows what the engine's picture shows", () => {
  let browser: Browser;
  let page: Page;
  let dir: string;
  let png: Uint8Array;
  let sha: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-svg-looks-"));
    browser = await engine.launch({ headless: true });
    page = await browser.newPage();
    png = await squares();
    sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", png as Uint8Array<ArrayBuffer>))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Null when the SVG fits the engine's picture, or neither can be made; otherwise what differs. */
  async function compare(label: string, document: Document, assets: Record<string, Uint8Array>, renderer: Awaited<ReturnType<typeof openCanvasRenderer>>, ask: Record<string, unknown>, smoothed = false): Promise<unknown> {
    const read = readPictureRequest({ ...ask, format: "svg" });
    if (!read.ok) throw new Error(read.message);
    const input = { document, renderer, imageProblem: () => null, originals: assets };
    const { svg: _settings, ...settings } = read.request;
    const drawn = await drawPicture({ ...input, request: { ...settings, format: "png" } as PictureRequest });
    const file = await pictureFile({ ...input, request: read.request });
    if (!drawn.ok) return !file.ok && file.message === drawn.message ? null : { png: drawn.message, svg: file.ok ? "made" : file.message };
    if (!file.ok) return { svg: file.message };
    if (drawn.width !== file.width || drawn.height !== file.height) return { picture: [drawn.width, drawn.height], svg: [file.width, file.height] };
    const svg = new TextDecoder().decode(file.bytes);
    const result = await measure(page, svg, drawn.rgba, file.width, file.height);
    if (smoothed) {
      const size = ask.size as { by: string; value: number };
      const large = readPictureRequest({ ...ask, format: "png", size: { by: size.by, value: size.value * 8 } });
      if (!large.ok) throw new Error(large.message);
      const big = await drawPicture({ ...input, request: large.request });
      if (!big.ok) return { png: big.message };
      const smooth = await measure(page, svg, big.rgba, file.width, file.height, 8);
      // The edges as both cover them; inside, the worse of the two.
      result.inside = Math.max(result.inside, smooth.inside);
      result.far = smooth.far;
    }
    const fits = result.inside <= 6 && result.far <= 0.5;
    if (process.env.SVG_EVIDENCE && (!fits || process.env.SVG_EVIDENCE_ALL)) {
      const base = path.join(process.env.SVG_EVIDENCE, label.replace(/[^a-zA-Z0-9]+/g, "-"));
      fs.writeFileSync(`${base}.svg`, svg);
      fs.writeFileSync(`${base}-browser.png`, Buffer.from(result.drawn.split(",")[1]!, "base64"));
      async function* rows() {
        yield (drawn as { rgba: Uint8Array }).rgba;
      }
      fs.writeFileSync(`${base}.png`, await encodePng(drawn.width, drawn.height, rows()));
    }
    // What is left out is named, so it may differ; nothing in these designs is to be left out.
    const gone = (file.losses ?? []).filter((loss) => !loss.picture && !loss.shapes && loss.what !== "link").map((loss) => `${loss.name}: ${loss.what}`);
    return fits && gone.length === 0 ? null : { inside: result.inside, far: result.far, ...(gone.length ? { gone } : {}) };
  }

  it.each(sets)("%s: the whole page", { timeout: 300_000 }, async (name) => {
    const { document, assets, renderer } = await openSet(name, dir);
    const different: Record<string, unknown> = {};
    try {
      for (const item of document.manifest.pages) {
        const roots = shownRoots(item);
        if (roots.length === 0) continue;
        const found = await compare(`${name} ${item.name}`, document, assets, renderer, { page_id: item.id.value, source: { kind: "layers", layer_ids: roots }, size: { by: "scale", value: 1 }, outside: false }, SMOOTHED.has(name));
        if (found) different[item.name] = found;
      }
    } finally {
      renderer.dispose();
    }
    expect(different).toEqual({});
  });

  it.each(sets)("%s: each layer alone, at 2x, with what reaches outside it", { timeout: 600_000 }, async (name) => {
    const { document, assets, renderer } = await openSet(name, dir);
    const different: Record<string, unknown> = {};
    try {
      for (const item of document.manifest.pages) {
        for (const root of item.nodes.filter((node) => !node.parent_id && node.visible)) {
          const found = await compare(`${name} ${item.name} ${root.name}`, document, assets, renderer, { page_id: item.id.value, source: { kind: "layers", layer_ids: [root.id.value] }, size: { by: "scale", value: 2 } }, SMOOTHED.has(name));
          if (found) different[`${item.name} / ${root.name}`] = found;
        }
      }
    } finally {
      renderer.dispose();
    }
    expect(different).toEqual({});
  });

  /** What of `feature` does not fit, at each scale. */
  async function featured(feature: Feature): Promise<Record<string, unknown>> {
    const { document, assets, renderer } = await openFeature(feature, sha, png);
    const found: Record<string, unknown> = {};
    try {
      for (const scale of [1, 2]) {
        const different = await compare(`${feature.name} ${scale}x`, document, assets, renderer, { page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, size: { by: "scale", value: scale }, outside: false }, feature.smoothed === "always" || (feature.smoothed === "webkit" && engine === webkit));
        if (different) found[`${scale}x`] = different;
      }
    } finally {
      renderer.dispose();
    }
    return found;
  }

  // Made smaller from 8 times as large, a drawing that is one px off is still seen.
  it("the comparison at 8 times the size sees a drawing that is a px off", async () => {
    const square = (x: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect x="${x}" y="10" width="20" height="20"/></svg>`;
    const rgba = new Uint8Array(320 * 320 * 4);
    for (let y = 80; y < 240; y += 1) for (let x = 80; x < 240; x += 1) rgba[(y * 320 + x) * 4 + 3] = 255;
    expect((await measure(page, square(10), rgba, 40, 40, 8)).far).toBe(0);
    expect((await measure(page, square(11), rgba, 40, 40, 8)).far).toBeGreaterThan(0.5);
  });

  for (const feature of FEATURES) {
    it.skipIf(feature.emoji && !HAS_EMOJI_FONT)(feature.name, { timeout: 120_000 }, async () => {
      expect(await featured(feature)).toEqual({});
    });
  }
});
