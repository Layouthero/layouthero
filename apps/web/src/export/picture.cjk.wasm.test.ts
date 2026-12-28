/**
 * @vitest-environment node
 *
 * V5-F14 with V5-E03: a picture is not made with boxes where Japanese letters belong because their font did not load.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CJK_FONTS, PINNED_FONT_ID, readPictureRequest, type Document, type TextLanguage } from "@layouthero/core";
import { pictureFile } from "@layouthero/export";
import { keepCjkFont } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const design = (language: TextLanguage = "ja"): Document => ({
  ...documentOf("Japanese", [[
    layer("frame", "Card", [0, 0, 200, 60], { rgb: [255, 255, 255] }),
    layer("text", "Title", [10, 10, 180, 30], { inside: "Card", rgb: [0, 0, 0], text: { characters: "漢字", font_size: 16, font_id: PINNED_FONT_ID } }),
  ]]),
  script_fonts: { cjk: language },
});

describeWasm("pictures with Japanese letters", () => {
  const draw = async (id: string, more: Record<string, unknown> = {}, language: TextLanguage = "ja") => {
    const read = readPictureRequest({ page_id: "page-1", source: { kind: "layers", layer_ids: [id] }, ...more });
    if (!read.ok) throw new Error(read.message);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      return await pictureFile({ document: design(language), request: read.request, renderer, imageProblem: () => null });
    } finally {
      renderer.dispose();
    }
  };

  // The order matters: once a font is kept, this thread has it.
  it.each([["the frame", "Card"], ["the text alone", "Title"]])("is refused in words without their font: %s", async (_, id) => {
    const result = await draw(id);
    expect(result.ok ? "drawn" : result.message).toMatch(/^The picture of \w+ needs the font of its Chinese, Japanese or Korean letters/);
    expect(result.ok ? "drawn" : coreMessageText(result.message, "pl")).toMatch(/^Obraz warstwy \w+ wymaga czcionki znaków chińskich, japońskich lub koreańskich/);
  }, 120_000);

  it("is made once the font is there", async () => {
    const boxes = new Uint8Array(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/fonts/box-cjk.ttf")));
    for (const font of CJK_FONTS.filter((file) => file.language === "ja")) keepCjkFont(font, boxes);
    expect((await draw("Card")).ok).toBe(true);
  }, 120_000);

  it.each<[TextLanguage, string]>([["ja", "JP"], ["ko", "KR"], ["zh-Hans", "SC"], ["zh-Hant", "TC"]])("names the font of the letters in an SVG that keeps its text: %s", async (language, form) => {
    const boxes = new Uint8Array(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/fonts/box-cjk.ttf")));
    for (const font of CJK_FONTS.filter((file) => file.language === language)) keepCjkFont(font, boxes);
    const made = await draw("Card", { format: "svg", svg: { text: "text" } }, language);
    if (!made.ok) throw new Error(made.message);
    const svg = new TextDecoder().decode(made.bytes);
    expect(svg).toMatch(/<text [^>]*font-weight="400"[^>]*>漢字</);
    expect(svg).toContain(`font-family="&apos;Noto Sans ${form}&apos;"`);
  }, 120_000);
});
