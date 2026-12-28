// @vitest-environment node
// V5-F14: what holds for every export holds for an SVG: a file that a browser reads as it is, that says nothing
// of the design's ids or of this computer, that runs nothing, and that needs no font of its reader for emoji.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { readPictureRequest, type Document, type SvgSettings } from "@layouthero/core";
import { pictureFile } from "@layouthero/export";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { HAS_EMOJI_FONT } from "./svgLooks.fixtures.test.util.ts";
import { design, text } from "./svgPicture.fixtures.test.util.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const engine = process.env.LH_ENGINE === "firefox" ? firefox : process.env.LH_ENGINE === "webkit" ? webkit : chromium;
const ready = fs.existsSync(wasmPath) || process.env.CI;

async function svgOf(document: Document, svg: Partial<SvgSettings>, emoji = false): Promise<string> {
  if (emoji) {
    const { keepEmojiFont } = await import("@layouthero/renderer");
    const { EMOJI_FONT, EMOJI_FONT_FILE } = await import("@layouthero/core/src/emojiFont.ts");
    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(fs.readFileSync(path.resolve(here, "../../public/fonts", EMOJI_FONT_FILE))));
  }
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, format: "svg", outside: false, svg });
    if (!read.ok) throw new Error(read.message);
    const file = await pictureFile({ document, renderer, imageProblem: () => null, request: read.request });
    if (!file.ok) throw new Error(file.message);
    return new TextDecoder().decode(file.bytes);
  } finally {
    renderer.dispose();
  }
}

(ready ? describe : describe.skip)("the rules of every export, in an SVG", () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await engine.launch({ headless: true });
    page = await browser.newPage();
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  });

  /** The file as a browser's XML reader has it: its elements, attributes and words. */
  const parsed = (svg: string) =>
    page.evaluate((source) => {
      const read = new DOMParser().parseFromString(source, "image/svg+xml");
      const all = [...read.querySelectorAll("*")];
      return {
        broken: read.getElementsByTagName("parsererror").length,
        elements: [...new Set(all.map((element) => element.localName))],
        attributes: all.flatMap((element) => [...element.attributes].map((attribute) => [attribute.name, attribute.value] as const)),
        words: [...read.querySelectorAll("text")].map((element) => element.textContent!),
      };
    }, svg);

  it.each([{ layer_ids: true, text: "text" as const }, { layer_ids: true, text: "outlines" as const }])(
    "takes hostile names and words as words ($text)",
    { timeout: 120_000 },
    async (settings) => {
      const nasty = `"><script>alert(1)</script> & ]]> <a href="http://example.org" onload="x()">\u0001\u0007`;
      const document = design([{ ...text("a", [8, 8, 184, 100], nasty, 14, [0, 0, 0]), name: nasty }]);
      const found = await parsed(await svgOf(document, settings));
      expect(found.broken).toBe(0);
      for (const name of ["script", "a", "foreignObject", "style"]) expect(found.elements).not.toContain(name);
      expect(found.attributes.filter(([name]) => /^on/i.test(name))).toEqual([]);
      expect(found.attributes.filter(([name, value]) => /href$/.test(name) && !/^(data:|#)/.test(value))).toEqual([]);
    },
  );

  it("holds no id of the design or of a layer, and no path of this computer", { timeout: 120_000 }, async () => {
    const named = { ...text("secret-layer-id-9f3", [8, 8, 184, 40], "Plain words", 18, [0, 0, 0]), name: "Title" };
    const document = design([named]);
    for (const settings of [{}, { layer_ids: true, text: "text" as const }]) {
      const svg = await svgOf(document, settings);
      expect(svg).not.toContain("secret-layer-id-9f3");
      expect(svg).not.toContain(document.manifest.document_id.value);
      expect(svg).not.toContain(document.manifest.pages[0]!.id.value);
      expect(svg).not.toMatch(/\/Users\/|\/home\/|file:|\\\\/);
    }
  });

  it.skipIf(!HAS_EMOJI_FONT)("writes emoji as shapes where text is kept as text: no file asks for the reader's emoji font", { timeout: 120_000 }, async () => {
    const said = "Fresh 😀 bread ❤️ 👩‍👧 👍🏽 1️⃣ 🇵🇱 today";
    const document = { ...design([text("a", [8, 8, 184, 120], said, 18, [20, 20, 20])]), script_fonts: { emoji: true } } as Document;
    const svg = await svgOf(document, { text: "text" }, true);
    const { words } = await parsed(svg);
    expect(words.join(" ")).not.toMatch(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\ufe0f|\u20e3/u);
    // The letters around them are still text.
    for (const word of ["Fresh", "bread", "today"]) expect(words.join(" ")).toContain(word);
    // Each sign is in the file as shapes of its own colours.
    expect((svg.match(/<path /g) ?? []).length).toBeGreaterThan(6);
  });
});
