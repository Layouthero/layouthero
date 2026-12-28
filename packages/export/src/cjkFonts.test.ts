// V5-E03 (0.3.10): which CJK files a design needs, and which letters of each.
import { describe, expect, it } from "vitest";
import { PINNED_FONT_ID, parseId, type Document, type TextLanguage } from "@layouthero/core";
import { cjkFontsOf } from "./cjkFonts";

const layer = (id: string, characters: string, extra: Record<string, unknown> = {}) => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: { characters, font_size: 20, font_id: PINNED_FONT_ID, ...extra },
});

const document = (cjk: TextLanguage | undefined): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [], nodes: [
      layer("a", "Tea 漢字 漢"),
      layer("b", "한글", { font_id: "inter-bold-4.0" }),
      layer("c", "字", { language: "ko" }),
      layer("d", "かな", { runs: [{ start: 1, end: 2, font_weight: 700 }] }),
    ] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [], ...(cjk ? { script_fonts: { cjk } } : {}),
} as unknown as Document);

describe("the CJK files of a design", () => {
  it("are named by language and weight, with their letters", () => {
    expect(cjkFontsOf(document("ja")).map(({ font, letters }) => [`${font.language} ${font.weight}`, letters])).toEqual([
      ["ja 400", "漢字か"], ["ja 700", "な"], ["ko 400", "字"], ["ko 700", "한글"],
    ]);
  });

  const only = (cjk: TextLanguage | undefined, ...layers: ReturnType<typeof layer>[]) => {
    const base = document(cjk);
    return cjkFontsOf({ ...base, manifest: { ...base.manifest, pages: [{ ...base.manifest.pages[0]!, nodes: layers as never }] } }).map(({ font }) => `${font.language} ${font.weight}`);
  };

  it("of a Chinese design are the Chinese ones, with the Korean one for its Hangul", () => {
    expect(only("zh-Hans", layer("a", "汉字 かな 한"))).toEqual(["ko 400", "zh-Hans 400"]);
    expect(only("zh-Hant", layer("a", "漢字", { font_id: "inter-bold-4.0" }))).toEqual(["zh-Hant 700"]);
  });

  it("of a Chinese text with a kana or Hangul in it stay Chinese, but for the Hangul", () => {
    expect(only("zh-Hans", layer("a", "鲜の味"))).toEqual(["zh-Hans 400"]);
    expect(only("zh-Hant", layer("a", "我們用한글寫字"))).toEqual(["ko 400", "zh-Hant 400"]);
  });

  it("of a Japanese project hold no Chinese file, of a Latin one nothing at all", () => {
    expect(only("ja", layer("a", "漢字かな"), layer("b", "汉字 Tea", { font_id: "inter-bold-4.0" }))).toEqual(["ja 400", "ja 700"]);
    expect(only("zh-Hans", layer("a", "Tea & cake"))).toEqual([]);
  });

  it("are none for a design without the switch", () => {
    expect(cjkFontsOf(document(undefined))).toEqual([]);
  });
});

describe("the letters an export cuts a file to", () => {
  const letters = (characters: string) => cjkFontsOf({ ...document("ja"), manifest: { ...document("ja").manifest, pages: [{ ...document("ja").manifest.pages[0]!, nodes: [layer("a", characters) as never] }] } } as Document)[0]!.letters;

  it("hold the other signs of such a text, both cases and what a letter and its mark make", () => {
    const found = letters("Aa ※ か\u3099 ａ");
    for (const sign of ["※", "か", "\u3099", "が", "ａ", "Ａ"]) expect(found).toContain(sign);
    expect(found).not.toContain("A");
  });
});
