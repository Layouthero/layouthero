/**
 * @vitest-environment node
 */
// V5-E03 (0.3.10): the engine draws the same picture with a cut file as with the whole one.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CJK_FONTS, cjkFontFile, parseId, PINNED_FONT_ID, type CjkFont } from "@layouthero/core";
import { subsetCjkFont } from "@layouthero/export";
import { cjkAsset, openRustRenderer } from "@layouthero/renderer";
import { makeSurfaceDocument, makeSurfaceNode } from "../canvas/surfaceFixture.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wasmPath = path.join(webDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fileOf = (font: CjkFont) => path.join(webDir, "public/fonts", cjkFontFile(font));
/** Skipped without the fetched files (node scripts/fonts/fetch-emoji-font.mts); the CI job that has them runs it. */
const describeWasm = CJK_FONTS.every((font) => fs.existsSync(fileOf(font))) && (fs.existsSync(wasmPath) || process.env.CI) ? describe : describe.skip;

const CASES = [
  // Kana with a combining mark, punctuation that moves, a ligature of the font and a sign only this file has.
  ["ja", "日本語のか\u3099テキスト、「世界」。※ ㍻ ①"],
  ["ko", "한국어 글자, 「세계」。\u1112\u1161\u11ab ※"],
  ["zh-Hans", "简体中文：直骨海角画门，「世界」。※ ㄅㄆ かな"],
  ["zh-Hant", "繁體中文：直骨海角畫門，「世界」。※ ㄓㄨˋ"],
] as const;

describeWasm("a cut CJK file in the engine (V5-E03, 0.3.10)", () => {
  it.each(CASES)("draws %s as the whole file does", async (language, characters) => {
    const wasm = new Uint8Array(fs.readFileSync(wasmPath));
    const font = CJK_FONTS.find((item) => item.language === language && item.weight === 400)!;
    const whole = new Uint8Array(fs.readFileSync(fileOf(font)));
    const node = makeSurfaceNode("t", { kind: "text", text: { characters, font_size: 40, font_id: PINNED_FONT_ID }, geometry: { x: 0, y: 0, width: 420, height: 200, rotation: 0 }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } });
    const document = { ...makeSurfaceDocument([node]), script_fonts: { cjk: language } };
    document.manifest = { ...document.manifest, required_features: language.startsWith("zh") ? ["text.cjk.1", "text.cjk.2"] : ["text.cjk.1"] };
    const draw = async (bytes: Uint8Array) => {
      const engine = await openRustRenderer(wasm);
      try {
        engine.registerAsset!(cjkAsset(font), bytes);
        const scene = engine.projectShapes(document, 420, 200);
        return { png: scene.png!, codes: scene.diagnostics.map((item) => item.code), box: scene.nodes.find((item) => item.id === parseId("t").value) };
      } finally {
        engine.dispose();
      }
    };
    const full = await draw(whole);
    const cut = await draw(subsetCjkFont(whole, characters));
    // The document asks for this font, so it is no news that Inter lacks the letters.
    expect(full.codes).toEqual([]);
    expect(cut.codes).toEqual(full.codes);
    expect(cut.box).toEqual(full.box);
    expect(Buffer.from(cut.png).equals(Buffer.from(full.png))).toBe(true);
  }, 120_000);

  // The Traditional file is a region subset: a letter only Simplified Chinese writes is not in it.
  it("draws a box, and says so, for a letter the region file lacks", async () => {
    const wasm = new Uint8Array(fs.readFileSync(wasmPath));
    const font = CJK_FONTS.find((item) => item.language === "zh-Hant" && item.weight === 400)!;
    const node = makeSurfaceNode("t", { kind: "text", text: { characters: "愛爱", font_size: 40, font_id: PINNED_FONT_ID }, geometry: { x: 0, y: 0, width: 420, height: 200, rotation: 0 }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } });
    const document = { ...makeSurfaceDocument([node]), script_fonts: { cjk: "zh-Hant" as const } };
    document.manifest = { ...document.manifest, required_features: ["text.cjk.1", "text.cjk.2"] };
    const engine = await openRustRenderer(wasm);
    try {
      engine.registerAsset!(cjkAsset(font), new Uint8Array(fs.readFileSync(fileOf(font))));
      const missing = engine.projectShapes(document, 420, 200).diagnostics.filter((item) => item.code === "MISSING_GLYPH");
      expect(missing.map((item) => item.ranges)).toMatchObject([[{ start: 1, end: 2 }]]);
    } finally {
      engine.dispose();
    }
  }, 120_000);
});
