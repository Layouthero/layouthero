// V5-E03 (0.3.10): Japanese and Korean in the code exports: the language on the text, lines that break as in the
// editor, and the files cut to the letters with their license.
import { describe, expect, it } from "vitest";
import { CJK_FONTS, cjkFontFile, fromJson, parseId, toJson, type CjkFont, type Document, type Node, type TextBody } from "@layouthero/core";
import { cjkFontsOf, exportHtml, exportReact, exportTailwind, fontNotice } from "./index";

const node = (id: string, parent: string | null, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: parent ? "text" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function doc(texts: Array<Record<string, unknown>>, cjk: "ja" | "ko" | undefined): Document {
  const children = texts.map((text, i) => node(`t${i}`, "root", { text: { font_size: 20, font_id: "inter-regular-4.0", ...text } as TextBody }));
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [node("root", null, { children: children.map((child) => child.id) }), ...children], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
      required_features: ["text.runs.1", ...(cjk ? ["text.cjk.1"] : [])],
    },
    tokens: [], components: [], ...(cjk ? { script_fonts: { cjk } } : {}),
  } as unknown as Document));
}

const [JA, , KO] = CJK_FONTS;
const text = (out: ReturnType<typeof exportHtml>) => out.files.map((file) => file.content).join("\n");
const outputs = (document: Document, fonts: CjkFont[] = [JA!, KO!]) => {
  const options = { format: "html" as const, cjkFonts: fonts };
  const [html, react, tailwind] = [exportHtml(document, options), exportReact(document, { ...options, format: "react" }), exportTailwind(document, options)];
  return { html: text(html), react: text(react), tailwind: text(tailwind), rules: html.diagnostics.map((entry) => entry.ruleId) };
};
const TEXTS = [{ characters: "日本語 text 1" }, { characters: "한국어" }, { characters: "Latin only" }];

describe("text.cjk.1 in the export", () => {
  it("states the language of each such text and breaks its lines as the editor does", () => {
    const { html, react, tailwind, rules } = outputs(doc(TEXTS, "ja"));
    for (const [id, language] of [["t0", "ja"], ["t1", "ko"]]) {
      expect(html).toMatch(new RegExp(`lang="${language}"[^>]*class="[^"]*lh-${id}\\b|class="[^"]*lh-${id}\\b[^"]*"[^>]*lang="${language}"`));
      expect(html).toMatch(new RegExp(`\\.lh-${id} \\{[^}]*font-family: "Inter",[^;]*"LayoutHero CJK ${language}", sans-serif;[^}]*line-break: strict;`));
    }
    expect(html).not.toMatch(/\.lh-t2 \{[^}]*CJK/);
    expect(react).toContain('lang: "ja"');
    expect(react).toContain('lineBreak: "strict"');
    expect(tailwind).toContain('lang="ko"');
    expect(tailwind).toContain("LayoutHero CJK ja");
    expect(rules).not.toContain("CJK_FONT_NOT_EMBEDDED");
    // Kana move closer to the stop after them, as in the engine: Firefox does that only when it is asked.
    expect(html).toMatch(/\.lh-t0 \{[^}]*font-feature-settings: "kern" 1, "palt" 0;/);
  });

  it("speaks of other line breaks only where a browser breaks and the editor does not", () => {
    const said = (characters: string, cjk?: "ja" | "ko") => outputs(doc([{ characters }], cjk)).rules.includes("EDITOR_TEXT_BREAK");
    // Drawn: both sides follow the same rules, but for a Latin letter after a sign.
    for (const characters of ["毎日の器と、秋の新作。", "器-新作 A", "aa-器", "キャッシュー", "え！ 器"]) expect(said(characters, "ja"), characters).toBe(false);
    for (const characters of ["器-aa", "器…aa", "え!aa", "器 aa-bb", "aa-bb"]) expect(said(characters, "ja"), characters).toBe(true);
    expect(said("새로운 그릇", "ko")).toBe(false);
    // Chromium begins a line with a small kana where the text is Korean.
    expect(outputs(doc([{ characters: "한 キャッシュー", language: "ko" }], "ko")).rules).toContain("EDITOR_TEXT_BREAK");
    // Not drawn: such letters go the way of an overlong word.
    expect(said("毎日の器")).toBe(true);
    for (const characters of ["wait…what", "either/or", "a-b-c"]) expect(said(characters), characters).toBe(true);
    for (const characters of ["wow!! ok", "what?! ok", "plain words", "50 % - ok", "(done)."]) expect(said(characters), characters).toBe(false);
  });

  it("names the fonts the package holds, each once", () => {
    const named = (document: Document, options: object) => exportHtml(document, { format: "html", fonts: [{ family: "Inter" }] as never, ...options }).diagnostics.find((entry) => entry.ruleId === "FONT_EMBEDDED")?.message;
    const both = doc([{ characters: "日本語" }, { characters: "日本語", font_id: "inter-bold-4.0" }, { characters: "한국어" }], "ja");
    expect(named(both, { cjkFonts: CJK_FONTS })).toContain("the font Inter, Noto Sans JP, Noto Sans KR. Browsers");
    expect(named(both, { cjkFonts: CJK_FONTS.filter((font) => font.language === "ko") })).toContain("the font Inter, Noto Sans KR. Browsers");
    expect(named(both, {})).toContain("the font Inter. Browsers");
    expect(named(doc([{ characters: "Latin" }], "ja"), { cjkFonts: CJK_FONTS })).toContain("the font Inter. Browsers");
  });

  it("says nothing about a missing font in the React export that brings the files", () => {
    const out = exportReact(doc(TEXTS, "ja"), { format: "react", cjkFonts: [JA!, KO!] });
    expect(out.diagnostics.map((entry) => entry.ruleId)).not.toContain("CJK_FONT_NOT_EMBEDDED");
  });

  it("gives the page the project's language where only its Han letters would say Chinese", () => {
    expect(outputs(doc([{ characters: "日本語" }], "ja")).html).toContain('<html lang="ja">');
    expect(outputs(doc([{ characters: "日本語" }], "ko")).html).toContain('<html lang="ko">');
    expect(outputs(doc([{ characters: "日本語" }], undefined)).html).toContain('<html lang="zh">');
  });

  it("takes the Hangul of a Japanese text from the Korean file, which alone has it", () => {
    const mixed = doc([{ characters: "かな 한글" }], "ja");
    expect(cjkFontsOf(mixed).map(({ font, letters }) => [font.language, letters.includes("한"), letters.includes("か")])).toEqual([["ja", false, true], ["ko", true, false]]);
    const { html } = outputs(mixed);
    expect(html).toContain('lang="ja"');
    expect(html).toMatch(/font-family: "Inter",[^;]*"LayoutHero CJK ja", "LayoutHero CJK ko", sans-serif;/);
    // A project of Korean letters draws such a text whole from the Korean file.
    expect(cjkFontsOf(doc([{ characters: "かな 한글" }], "ko")).map(({ font }) => font.language)).toEqual(["ko"]);
  });

  it("loads the files the caller brings, one face for each weight", () => {
    const { html } = outputs(doc([{ characters: "かな", runs: [] }], "ja"));
    expect(html).toContain(`font-family: "LayoutHero CJK ja"; font-weight: 1 500; font-display: swap; src: url("fonts/${cjkFontFile(JA!)}") format("opentype")`);
    expect(html).not.toContain(cjkFontFile(KO!));
  });

  it("without the files the language is still stated and a finding says so", () => {
    const { html, rules } = outputs(doc(TEXTS, "ja"), []);
    expect(html).toContain('lang="ja"');
    expect(html).not.toContain("@font-face");
    expect(rules).toContain("CJK_FONT_NOT_EMBEDDED");
  });

  it("changes no byte of a design without the switch", () => {
    const plain = doc(TEXTS, undefined);
    expect(outputs(plain)).toEqual(outputs(plain, []));
    expect(outputs(plain).html).not.toMatch(/CJK|line-break|lang="ja"/);
    expect(outputs(plain).rules).not.toContain("CJK_FONT_NOT_EMBEDDED");
  });

  it("gives a part in another typeface the same letters after it", () => {
    const { html } = outputs(doc([{ characters: "かな mono", runs: [{ start: 3, end: 7, font_family: "Amiri" }] }], "ja"));
    expect(html).toMatch(/__r1 \{[^}]*font-family: "Amiri",[^;]*"LayoutHero CJK ja", sans-serif;/);
  });

  it("puts the license beside the files", () => {
    const notice = fontNotice([], [], false, [JA!]);
    expect(notice).toContain(cjkFontFile(JA!));
    expect(notice).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(notice).toContain("Adobe");
  });
});

// 0.3.11: the two Chinese forms stand where Japanese and Korean stand.
const [HANS, HANT] = (["zh-Hans", "zh-Hant"] as const).map((language) => CJK_FONTS.find((font) => font.language === language && font.weight === 400)!);

/** The same switch and feature names as a stored file with a Chinese value has. */
function chinese(texts: Array<Record<string, unknown>>, cjk: "zh-Hans" | "zh-Hant" | "ja"): Document {
  const made = doc(texts, "ja");
  return fromJson(toJson({ ...made, script_fonts: { cjk }, manifest: { ...made.manifest, required_features: ["text.runs.1", "text.cjk.1", "text.cjk.2"] } } as Document));
}

describe("text.cjk.2 in the export", () => {
  const TWO = [{ characters: "这个网页很好 text" }, { characters: "這個網頁很好", language: "zh-Hant" }];
  const made = () => chinese(TWO, "zh-Hans");

  it("states each text's own form and gives each form its own family", () => {
    const { html, react, tailwind, rules } = outputs(made(), [HANS!, HANT!]);
    for (const [id, language] of [["t0", "zh-Hans"], ["t1", "zh-Hant"]]) {
      expect(html).toMatch(new RegExp(`lang="${language}"[^>]*class="[^"]*lh-${id}\\b|class="[^"]*lh-${id}\\b[^"]*"[^>]*lang="${language}"`));
      expect(html).toMatch(new RegExp(`\\.lh-${id} \\{[^}]*font-family: "Inter",[^;]*"LayoutHero CJK ${language}", sans-serif;[^}]*line-break: strict;`));
      expect(react).toContain(`lang: "${language}"`);
      expect(tailwind).toContain(`lang="${language}"`);
      expect(tailwind).toContain(`"LayoutHero CJK ${language}", sans-serif`);
    }
    expect(rules).not.toContain("CJK_FONT_NOT_EMBEDDED");
    expect(html).toContain('<html lang="zh-Hans">');
    expect(outputs(chinese([{ characters: "繁體" }], "zh-Hant"), [HANT!]).html).toContain('<html lang="zh-Hant">');
  });

  it("cuts each file to the letters of its own texts", () => {
    expect(cjkFontsOf(made()).map(({ font, letters }) => [font.language, letters.includes("这"), letters.includes("這")])).toEqual([["zh-Hans", true, false], ["zh-Hant", false, true]]);
  });

  it("names the letters of the files it brings, and the finding names no other language alone", () => {
    const notice = fontNotice([], [], false, [HANS!, HANT!]);
    expect(notice).toContain("the Simplified Chinese and Traditional Chinese letters of this design");
    expect(fontNotice([], [], false, [JA!, KO!])).toContain("the Japanese and Korean letters of this design");
    const message = exportHtml(made(), { format: "html", cjkFonts: [] }).diagnostics.find((entry) => entry.ruleId === "CJK_FONT_NOT_EMBEDDED")!.message;
    expect(message).toContain("Chinese, Japanese or Korean font");
  });
});
