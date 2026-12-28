// V5-E03 (0.3.10): Japanese and Korean texts in an export. Such a text states its language, which picks the
// shapes and the line breaking of the browser, lines end as in the engine, and the family of the cut file
// stands behind the text faces: Latin letters, digits and spaces stay the layer's own, as on the canvas.
import { cjkFontFile, cjkLanguageOf, cjkLanguagesOf, documentCjkLanguage, needsCjkFont, textLanguageOf, type CjkFont, type Document, type Node, type TextLanguage } from "@layouthero/core";
import { cjkFontsOf } from "./cjkFonts";

const NOTO: Record<TextLanguage, string> = { "zh-Hans": "SC", "zh-Hant": "TC", ja: "JP", ko: "KR" };

/** The font behind a face `cjk-<language>-<weight>` of the engine, by the name other programs know it. */
export function cjkFaceByName(id: string): { family: string; weight: number } | undefined {
  const [, language, weight] = /^cjk-(.+)-(\d+)$/.exec(id) ?? [];
  return language && language in NOTO ? { family: `Noto Sans ${NOTO[language as TextLanguage]}`, weight: Number(weight) } : undefined;
}

export const cjkFontFamily = (language: TextLanguage): string => `LayoutHero CJK ${language}`;

/** The declarations of an element that holds such a text, beside its family. Nothing is added between letters. */
// The engine kerns kana before a stop. Firefox leaves that out unless asked, and asked for kerning alone it
// also takes the proportional widths, so those are refused.
export const CJK_STYLE: Record<string, string> = { lineBreak: "strict", wordBreak: "normal", textSpacingTrim: "space-all", textAutospace: "no-autospace", fontSynthesis: "none", fontFeatureSettings: '"kern" 1, "palt" 0' };

/** The language the engine draws the letters of a layer in; undefined: the layer takes no CJK font. */
export function cjkLanguageOfNode(node: Node, document: Document): TextLanguage | undefined {
  const fallback = documentCjkLanguage(document);
  if (!fallback || !node.text || !needsCjkFont(node.text.characters)) return undefined;
  return cjkLanguageOf(node.text.characters, textLanguageOf(node.text), fallback);
}

/** A `font-family` list with the families a text of `language` is drawn from before the generic one. */
export const withCjkFamily = (list: string, language: TextLanguage, characters: string): string =>
  list.replace(/, sans-serif$/, `, ${cjkLanguagesOf(characters, language).map((tag) => JSON.stringify(cjkFontFamily(tag))).join(", ")}, sans-serif`);

/** The files the caller brings that the design is drawn with. */
export function cjkFontsBrought(document: Document, brought: readonly CjkFont[] = []): CjkFont[] {
  return cjkFontsOf(document).flatMap(({ font }) => (brought.includes(font) ? [font] : []));
}

export const cjkFontPath = (font: CjkFont): string => `fonts/${cjkFontFile(font)}`;
