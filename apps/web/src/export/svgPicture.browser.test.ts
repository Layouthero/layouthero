// @vitest-environment node
// V5-F14: an SVG, opened as an image by a browser, against the engine's own picture of the same design, at 1x and
// 2x. The allowed difference is the one of the design note: inside areas (2 px away from every edge of the engine's
// picture) each channel within 2 for "exact" and 6 for "near"; in all, at most 0.5 % of the pixels off by more
// than 32. LH_ENGINE=firefox or webkit runs it in another browser; SVG_EVIDENCE=<dir> keeps the files.
// Where a row does not fit, the fixture says so and the limit stays: see svgPicture.fixtures.test.util.ts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { readPictureRequest, type Document, type PictureRequest } from "@layouthero/core";
import { drawPicture, pictureFile } from "@layouthero/export";
import { encodePng } from "@layouthero/export/src/tiles";
import type { RustRenderer, ShapeNode, ShapeText } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { design, FIXTURES, IMAGE, text } from "./svgPicture.fixtures.test.util.ts";
import { inkEnds } from "./svgInk.test.util.ts";
import { measure, squares, type Measured } from "./svgMeasure.test.util.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const engine = process.env.LH_ENGINE === "firefox" ? firefox : process.env.LH_ENGINE === "webkit" ? webkit : chromium;
const ready = fs.existsSync(wasmPath) || process.env.CI;

(ready ? describe : describe.skip)("an SVG in a browser beside the engine's picture", () => {
  let browser: Browser;
  let page: Page;
  let renderer: RustRenderer;
  let png: Uint8Array;
  let sha: string;
  const results: string[] = [];

  beforeAll(async () => {
    browser = await engine.launch({ headless: true });
    page = await browser.newPage();
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    png = await squares();
    sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", png as Uint8Array<ArrayBuffer>))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    expect(renderer.registerAsset!(sha, png).ok).toBe(true);
  }, 180_000);
  afterAll(async () => {
    renderer?.dispose();
    await browser?.close();
    console.log(`${process.env.LH_ENGINE || "chromium"}\n${results.join("\n")}`);
  });

  const withImage = (document: Document): Document => JSON.parse(JSON.stringify(document).replaceAll(`"${IMAGE}"`, `"${sha}"`)) as Document;

  // The fonts of another computer draw the letters; the runs still start and end where the engine's do.
  it("sets text as text where the engine has it, from the left and from the right", { timeout: 120_000 }, async () => {
    const document = design([
      text("a", [8, 6, 184, 30], "Quick brown fox, 1234!", 18, [20, 20, 20]),
      text("b", [8, 40, 184, 24], "ab \u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd!", 16, [20, 60, 120]),
      // A word whose ends are marks and digits, which say nothing of the way it reads.
      text("d", [8, 116, 184, 24], "\u05e2\u05dd (\u05d6\u05d4) \u05e9\u05dc\u05d5\u05dd, 12!", 16, [20, 90, 60]),
      text("c", [8, 70, 184, 44], "Words that are justified over two lines of this box and one more", 14, [0, 0, 0], { justify: true }),
    ]);
    const flat = (nodes: readonly ShapeNode[]): ShapeText[] => nodes.flatMap((node) => (node.t === "group" ? flat(node.c) : node.t === "text" ? [node] : []));
    const runs = flat(renderer.vectorShapes!(document, 200, 140, { text: true }).nodes);
    expect(runs.some((run) => run.rtl)).toBe(true);
    expect(runs.length).toBeGreaterThan(8);
    const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, format: "svg", outside: false, svg: { text: "text" } });
    if (!read.ok) throw new Error(read.message);
    const file = await pictureFile({ document, renderer, imageProblem: () => null, request: read.request });
    if (!file.ok) throw new Error(file.message);
    if (process.env.SVG_EVIDENCE) fs.writeFileSync(path.join(process.env.SVG_EVIDENCE, "text-as-text.svg"), file.bytes);
    await page.setContent(new TextDecoder().decode(file.bytes).replace("<svg ", '<svg id="made" '));
    const drawn = await page.evaluate(() =>
      [...window.document.querySelectorAll<SVGTextElement>("#made text")].map((element) => {
        // Where the first letter starts and the last one ends; Firefox's box of a text has room around it. A word
        // that reads from the right may stand between the two marks that say so.
        const said = element.textContent!.replace(/[\u202b\u202c]/g, "");
        // Chromium counts the marks among the characters, Firefox does not.
        const first = element.getNumberOfChars() > said.length ? 1 : 0;
        const ends: number[] = [];
        for (let at = first; at < first + said.length; at += 1) ends.push(element.getStartPositionOfChar(at).x, element.getEndPositionOfChar(at).x);
        return { left: Math.min(...ends), right: Math.max(...ends), text: said };
      }),
    );
    expect(drawn.map((item) => item.text)).toEqual(runs.map((run) => run.text));
    // WebKit's position functions leave textLength out (svgBrowsers.browser.test.ts), so there the ink is read: each
    // word is as long as the engine's run, and its ink lies where that of the same word at that length must.
    const lengths = engine === webkit ? await page.evaluate(() => [...window.document.querySelectorAll<SVGTextElement>("#made text")].map((element) => Number(element.getAttribute("textLength")))) : [];
    for (const [at, run] of engine === webkit ? runs.entries() : []) {
      expect.soft(Math.abs(lengths[at]! - run.width), `${run.text}: length`).toBeLessThanOrEqual(0.01);
      expect.soft(Math.abs(drawn[at]!.left - run.x), `${run.text}: left end`).toBeLessThanOrEqual(1.5);
    }
    for (const [at, run] of engine === webkit ? [] : runs.entries()) {
      // Firefox says of a mark that stands alone between the two marks that it is a width away from where it draws it.
      if (run.rtl && /^[^\p{L}\p{N}]$/u.test(run.text)) continue;
      expect.soft(Math.abs(drawn[at]!.left - run.x), `${run.text}: left end`).toBeLessThanOrEqual(1.5);
      expect.soft(Math.abs(drawn[at]!.right - run.x - run.width), `${run.text}: right end`).toBeLessThanOrEqual(1.5);
    }
    // A word between the two marks is drawn as one that says direction=rtl from its right end, punctuation included.
    const shown = await page.screenshot();
    const marked = await page.evaluate(() =>
      [...window.document.querySelectorAll<SVGTextElement>("#made text")].filter((element) => {
        const said = element.textContent!;
        if (!said.startsWith("\u202b")) return false;
        element.setAttribute("x", String(Number(element.getAttribute("x")) + Number(element.getAttribute("textLength"))));
        element.setAttribute("direction", "rtl");
        element.textContent = said.slice(1, -1);
        return true;
      }).length,
    );
    expect(marked).toBeGreaterThan(2);
    expect((await page.screenshot()).equals(shown)).toBe(true);
    if (engine === webkit) {
      await page.setContent(new TextDecoder().decode(file.bytes).replace("<svg ", '<svg id="made" '));
      const inked = await inkEnds(page);
      expect(inked.map((item) => item.seen.text)).toEqual(runs.map((run) => run.text));
      for (const { seen, said } of inked) {
        expect.soft(Math.abs(seen.left - said.left), `${seen.text}: left ink`).toBeLessThanOrEqual(1.5);
        expect.soft(Math.abs(seen.right - said.right), `${seen.text}: right ink`).toBeLessThanOrEqual(1.5);
      }
    }
    await page.goto("about:blank");
  });

  for (const fixture of FIXTURES) {
    it(fixture.name, { timeout: 120_000 }, async () => {
      const document = withImage(fixture.document());
      const found: string[] = [];
      const measured: Measured[] = [];
      for (const scale of [1, 2]) {
        const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, format: "svg", size: { by: "scale", value: scale }, outside: false });
        if (!read.ok) throw new Error(read.message);
        const input = { document, renderer, imageProblem: () => null, originals: { [sha]: png } };
        const file = await pictureFile({ ...input, request: read.request });
        if (!file.ok) throw new Error(file.message);
        const { svg: _settings, ...settings } = read.request;
        const drawn = await drawPicture({ ...input, request: { ...settings, format: "png" } as PictureRequest });
        if (!drawn.ok) throw new Error(drawn.message);
        expect([drawn.width, drawn.height]).toEqual([file.width, file.height]);
        const svg = new TextDecoder().decode(file.bytes);
        const smoothed = engine === webkit && fixture.webkit ? 8 : 1;
        let expected = drawn.rgba;
        if (smoothed > 1) {
          const large = await drawPicture({ ...input, request: { ...settings, format: "png", size: { by: "scale", value: scale * smoothed } } as PictureRequest });
          if (!large.ok) throw new Error(large.message);
          expected = large.rgba;
        }
        const result = await measure(page, svg, expected, file.width, file.height, smoothed);
        measured.push(result);
        found.push(`${scale}x inside ${result.inside}, far ${result.far} %`);
        if (process.env.SVG_EVIDENCE && scale === 2) {
          const base = path.join(process.env.SVG_EVIDENCE, fixture.name.replace(/[^a-z]+/g, "-"));
          fs.writeFileSync(`${base}.svg`, svg);
          fs.writeFileSync(`${base}-browser.png`, Buffer.from(result.drawn.split(",")[1]!, "base64"));
          async function* rows() {
            yield (drawn as { rgba: Uint8Array }).rgba;
          }
          fs.writeFileSync(`${base}.png`, await encodePng(drawn.width, drawn.height, rows()));
        }
      }
      results.push(`${fixture.kind.padEnd(5)} ${fixture.name}: ${found.join("; ")}`);
      for (const result of measured) {
        const inside = (engine === webkit ? fixture.webkit?.inside : undefined) ?? (fixture.kind === "exact" ? 2 : 6);
        expect.soft(result.inside, "inside").toBeLessThanOrEqual(inside);
        expect.soft(result.far, "far pixels, %").toBeLessThanOrEqual(0.5);
      }
    });
  }
});
