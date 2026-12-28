// V5-E03 (0.3.10, Chinese in 0.3.11): which letters take a CJK font, and the one of which language. The same
// rules as the engine (`cjk_text.rs`), with the cases in `__fixtures__/v41-cjk-format/faces.json`. What the
// letters of a text say about its language (`lettersSay`) is asked by the editor only.
import { SIMPLIFIED_AND_JAPANESE, SIMPLIFIED_ONLY, TRADITIONAL_AND_JAPANESE, TRADITIONAL_ONLY } from "./hanForms";
import { isChineseLanguage, type TextLanguage } from "./scriptFonts";

/** Kana letters and the marks written with them only. */
const KANA = /[\u{3041}-\u{3096}\u{309D}-\u{309F}\u{30A1}-\u{30FA}\u{30FC}-\u{30FF}\u{31F0}-\u{31FF}\u{FF66}-\u{FF9D}\u{1AFF0}-\u{1B16F}]/u;
const HANGUL = /[\u{1100}-\u{11FF}\u{3130}-\u{318F}\u{A960}-\u{A97F}\u{AC00}-\u{D7FF}\u{FFA0}-\u{FFDC}]/u;
/** Han letters, radicals and the two marks that stand for one. */
const HAN = /[\u{2E80}-\u{2FDF}\u{3005}\u{3007}\u{3400}-\u{4DBF}\u{4E00}-\u{9FFF}\u{F900}-\u{FAFF}\u{20000}-\u{3FFFF}]/u;

/** Whether `text` has more Han letters than kana and Hangul. */
function mostlyHan(text: string): boolean {
  let more = 0;
  for (const letter of text) more += HAN.test(letter) ? 1 : KANA.test(letter) || HANGUL.test(letter) ? -1 : 0;
  return more > 0;
}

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
 * Japanese, Hangul Korean), else the document's. Letters that say both say nothing, as Han alone. In a Chinese
 * document a few kana or Hangul among more Han letters leave the text Chinese.
 */
export function cjkLanguageOf(text: string, layer: TextLanguage | undefined, document: TextLanguage): TextLanguage {
  if (layer) return layer;
  if (isChineseLanguage(document) && mostlyHan(text)) return document;
  const kana = KANA.test(text);
  if (kana !== HANGUL.test(text)) return kana ? "ja" : "ko";
  return document;
}

/** Weights above 500 take the Bold file. */
export const cjkWeight = (weight: number): 400 | 700 => (weight > 500 ? 700 : 400);

const BOPOMOFO = /[\u{3105}-\u{312F}\u{31A0}-\u{31BF}]/u;

type ChineseForm = "zh-Hans" | "zh-Hant";
/** Each letter only one Chinese writes: which, and whether Japanese does not write it either. */
let forms: Map<string, { form: ChineseForm; own: boolean }> | undefined;
function formsOfLetters(): Map<string, { form: ChineseForm; own: boolean }> {
  if (forms) return forms;
  forms = new Map();
  for (const [letters, form, own] of [
    [SIMPLIFIED_ONLY, "zh-Hans", true], [SIMPLIFIED_AND_JAPANESE, "zh-Hans", false],
    [TRADITIONAL_ONLY, "zh-Hant", true], [TRADITIONAL_AND_JAPANESE, "zh-Hant", false],
  ] as const) for (const letter of letters) forms.set(letter, { form, own });
  return forms;
}

export interface LetterSigns {
  /** The languages kana, Hangul or bopomofo settle. */
  says?: TextLanguage[];
  /** The one Chinese whose letters the text holds, where it holds those of one only. */
  form?: ChineseForm;
  /** One of those letters is not written in Japanese either. */
  own?: true;
}

/**
 * What the letters of a text say about its language. A few kana or Hangul beside more Chinese letters, one of
 * them not Japanese, leave the text Chinese.
 */
export function lettersSay(text: string): LetterSigns {
  const found = new Set<ChineseForm>();
  let own = false;
  let han = 0;
  let foreign = 0;
  for (const letter of text) {
    if (KANA.test(letter) || HANGUL.test(letter)) foreign += 1;
    else if (HAN.test(letter)) {
      han += 1;
      const known = formsOfLetters().get(letter);
      if (known) {
        found.add(known.form);
        own ||= known.own;
      }
    }
  }
  const [form, second] = [...found];
  const leans: LetterSigns = form && !second ? { form, ...(own ? { own: true as const } : {}) } : {};
  if (foreign > 0 && !(leans.own && foreign < han)) {
    return { says: [...(KANA.test(text) ? (["ja"] as const) : []), ...(HANGUL.test(text) ? (["ko"] as const) : [])] };
  }
  if (foreign === 0 && BOPOMOFO.test(text)) return { says: ["zh-Hant"] };
  return leans;
}
