// V5-E03 (0.3.10): the command line draws Japanese and Korean with the fonts fetched by script.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CJK_FONTS, PINNED_FONT_ID, cjkFontFile, parseId, type Document } from "@layouthero/core";
import { keepCjkFont, openRustRenderer } from "../../renderer/src/index";
import { readCjkFont } from "./cjkFont";

const ROOT = path.join(__dirname, "../../..");
const FOLDER = path.join(ROOT, "apps/web/public/fonts");
const WASM = path.join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const absent = CJK_FONTS.some((font) => !existsSync(path.join(FOLDER, cjkFontFile(font))));

const layer = (id: string, y: number, characters: string, extra: Record<string, unknown> = {}) => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y, width: 600, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: { characters, font_size: 20, font_id: PINNED_FONT_ID, ...extra },
});

const document = {
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [parseId("a"), parseId("b"), parseId("c")], nodes: [
      layer("a", 0, "吾輩は猫である。名前はまだ無い。「ヴ」々ー"),
      layer("b", 40, "모든 인간은 태어날 때부터 자유롭다."),
      layer("c", 80, "東京の天気　晴れ", { font_id: "inter-bold-4.0" }),
    ] }],
    active_branch: null, revision: 1, required_features: ["text.cjk.1"],
  },
  tokens: [], components: [], script_fonts: { cjk: "ja" },
} as unknown as Document;

const codes = async (): Promise<string[]> => {
  const engine = await openRustRenderer(new Uint8Array(readFileSync(WASM)));
  try {
    return engine.projectShapes(document, 600, 200).diagnostics.map((item) => item.code);
  } finally {
    engine.dispose();
  }
};

describe("the Japanese and Korean fonts on the command line", () => {
  it("takes no other file for a pinned one, and says what to run", () => {
    const warned = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(readCjkFont(CJK_FONTS[0], path.join(ROOT, "packages/core/src/__fixtures__/fonts"))).toBeNull();
    expect(warned.mock.calls.join(" ")).toContain("Japanese Regular");
    expect(warned.mock.calls.join(" ")).toContain("scripts/fonts/fetch-emoji-font.mts");
    warned.mockRestore();
  });

  it.skipIf(absent)("draws Japanese and Korean without a box (needs the fetched fonts: node scripts/fonts/fetch-emoji-font.mts)", async () => {
    // Before the files are handed over, each missing one is named.
    expect(await codes()).toEqual(expect.arrayContaining(["CJK_FONT_MISSING", "MISSING_GLYPH"]));
    for (const font of CJK_FONTS) keepCjkFont(font, readCjkFont(font)!);
    const after = await codes();
    expect(after).not.toContain("CJK_FONT_MISSING");
    expect(after).not.toContain("MISSING_GLYPH");
  }, 120_000);

  it.skipIf(absent)("draws Chinese of both forms without a box", async () => {
    for (const font of CJK_FONTS) keepCjkFont(font, readCjkFont(font)!);
    const chinese = {
      ...document,
      script_fonts: { cjk: "zh-Hans" },
      manifest: {
        ...document.manifest,
        required_features: ["text.cjk.1", "text.cjk.2"],
        pages: [{ ...document.manifest.pages[0]!, nodes: [layer("a", 0, "这个网页很好，爱。"), layer("b", 40, "這個網頁很好，愛。", { language: "zh-Hant" }), layer("c", 80, "“简体”……——", { font_id: "inter-bold-4.0" })] }],
      },
    } as unknown as Document;
    const engine = await openRustRenderer(new Uint8Array(readFileSync(WASM)));
    try {
      const found = engine.projectShapes(chinese, 600, 200).diagnostics.map((item) => item.code);
      expect(found).not.toContain("CJK_FONT_MISSING");
      expect(found).not.toContain("MISSING_GLYPH");
    } finally {
      engine.dispose();
    }
  }, 120_000);
});
