// V5-E03 (0.3.10): an export from the command line carries the Japanese file cut to the letters, with its license.
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CJK_FONTS, cjkFontFile, parseId, type Document } from "@layouthero/core";
import { pageFiles } from "./pageFiles";

const [JA] = CJK_FONTS;
const FETCHED = path.join(__dirname, "../../../apps/web/public/fonts", cjkFontFile(JA!));

const document = {
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    pages: [{
      id: parseId("p"), name: "P", ordered_root_ids: [parseId("t")],
      nodes: [{
        id: parseId("t"), kind: "text", name: "t", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
        asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: { characters: "日本語のテキスト", font_size: 20, font_id: "inter-regular-4.0" },
      }],
    }],
    active_branch: null, revision: 1, required_features: ["text.cjk.1"],
  },
  tokens: [], components: [], script_fonts: { cjk: "ja" },
} as unknown as Document;

describe.skipIf(!existsSync(FETCHED))("Japanese on the command line (needs the fetched files)", () => {
  it("writes the file cut to the letters beside the page, with its license", async () => {
    const page = await pageFiles(document, {}, async () => null);
    expect(page.options.cjkFonts).toEqual([JA]);
    const files = page.with([]);
    const font = files.find((file) => file.path === `fonts/${cjkFontFile(JA!)}`)!;
    expect(font.content.length).toBeGreaterThan(0);
    expect(font.content.length).toBeLessThan(600_000);
    expect(files.find((file) => file.path === "fonts/LICENSE.txt")!.content).toContain("SIL OPEN FONT LICENSE");
  }, 60_000);
});

// 0.3.11: two Chinese forms on one page are two files, each cut to the letters of its own texts.
const CHINESE = (["zh-Hans", "zh-Hant"] as const).map((language) => CJK_FONTS.find((font) => font.language === language && font.weight === 400)!);

describe.skipIf(CHINESE.some((font) => !existsSync(path.join(path.dirname(FETCHED), cjkFontFile(font)))))("Chinese on the command line (needs the fetched files)", () => {
  it("writes one cut file for each form, and names both in the license", async () => {
    const text = document.manifest.pages[0]!.nodes[0]!;
    const layers = [["s", 0, "这个网页很好", undefined], ["t", 80, "這個網頁很好", "zh-Hant"]].map(([id, y, characters, language]) => ({
      ...text, id: parseId(id as string), name: id as string, geometry: { ...text.geometry, y: y as number },
      text: { ...text.text!, characters: characters as string, ...(language ? { language: language as "zh-Hant" } : {}) },
    }));
    const two = {
      ...document,
      script_fonts: { cjk: "zh-Hans" },
      manifest: { ...document.manifest, required_features: ["text.cjk.1", "text.cjk.2"], pages: [{ ...document.manifest.pages[0]!, ordered_root_ids: layers.map((layer) => layer.id), nodes: layers }] },
    } as unknown as Document;
    const page = await pageFiles(two, {}, async () => null);
    expect(page.options.cjkFonts).toEqual(CHINESE);
    const files = page.with([]);
    for (const font of CHINESE) {
      const written = files.find((file) => file.path === `fonts/${cjkFontFile(font)}`)!;
      expect(written.content.length).toBeGreaterThan(0);
      // The same bound as the Japanese file: glyph numbers stay in a cut, so the tables of them stay too.
      expect(written.content.length).toBeLessThan(600_000);
    }
    expect(files.find((file) => file.path === "fonts/LICENSE.txt")!.content).toContain("Simplified Chinese and Traditional Chinese letters");
  }, 60_000);
});
