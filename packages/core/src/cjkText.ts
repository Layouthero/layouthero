// V5-E03 (0.3.10): which letters take the Japanese or Korean font, and which of the two. The same rules as
// the engine (`cjk_text.rs`), with the cases in `__fixtures__/v41-cjk-format/faces.json`.
import type { TextLanguage } from "./scriptFonts";

/** Kana letters and the marks written with them only. */
const KANA = /[\u{3041}-\u{3096}\u{309D}-\u{309F}\u{30A1}-\u{30FA}\u{30FC}-\u{30FF}\u{31F0}-\u{31FF}\u{FF66}-\u{FF9D}\u{1AFF0}-\u{1B16F}]/u;
const HANGUL = /[\u{1100}-\u{11FF}\u{3130}-\u{318F}\u{A960}-\u{A97F}\u{AC00}-\u{D7FF}\u{FFA0}-\u{FFDC}]/u;
/** Han, kana, Hangul, their punctuation, the full-width forms and the circled numbers. */
const CJK = /[\u{1100}-\u{11FF}\u{2460}-\u{24FF}\u{2E80}-\u{2FDF}\u{3000}-\u{4DBF}\u{4E00}-\u{9FFF}\u{A960}-\u{A97F}\u{AC00}-\u{D7FF}\u{F900}-\u{FAFF}\u{FE10}-\u{FE1F}\u{FE30}-\u{FE4F}\u{FF00}-\u{FFEF}\u{1AFF0}-\u{1B16F}\u{20000}-\u{3FFFF}]/u;

/** Whether some letter of `text` takes a CJK font where the text's own face lacks it. */
export const needsCjkFont = (text: string): boolean => CJK.test(text);

export const isHangul = (text: string): boolean => HANGUL.test(text);

/**
 * The files a text of `language` is drawn from, the language's own first. Hangul comes from the Korean file
 * also in a Japanese text: the Japanese file has none, and there are no Japanese shapes to lose.
 */
export const cjkLanguagesOf = (text: string, language: TextLanguage): TextLanguage[] => (language !== "ko" && HANGUL.test(text) ? [language, "ko"] : [language]);

/**
 * The language a layer's letters are drawn in: its own, else by its letters where they say one (kana
 * Japanese, Hangul Korean), else the document's. Letters that say both say nothing, as Han alone.
 */
export function cjkLanguageOf(text: string, layer: TextLanguage | undefined, document: TextLanguage): TextLanguage {
  if (layer) return layer;
  const kana = KANA.test(text);
  if (kana !== HANGUL.test(text)) return kana ? "ja" : "ko";
  return document;
}

/** Weights above 500 take the Bold file. */
export const cjkWeight = (weight: number): 400 | 700 => (weight > 500 ? 700 : 400);
