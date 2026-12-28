// V5-E03: fonts the app fetches for signs its bundled fonts do not have. A document says which it uses;
// it names no font file. Without the key a design keeps its bytes and its drawing. Mirrors `script_fonts.rs`.

/** A document that draws emoji in color. */
export const TEXT_EMOJI_FEATURE = "text.emoji.1";
/** A document that draws Japanese or Korean letters, or a text that states its language. */
export const TEXT_CJK_FEATURE = "text.cjk.1";

/** The languages whose letters this version draws. `zh-Hans` and `zh-Hant` come with their fonts. */
export const TEXT_LANGUAGES = ["ja", "ko"] as const;
export type TextLanguage = (typeof TEXT_LANGUAGES)[number];
const LATER_LANGUAGES: readonly string[] = ["zh-Hans", "zh-Hant"];

export interface ScriptFonts {
  /** Emoji are drawn with the color emoji font (`text.emoji.1`). */
  emoji?: true;
  /** Han, kana and Hangul are drawn with the fonts of this language, where a layer says nothing else. */
  cjk?: TextLanguage;
}

/** Why `value` of `field` is no language to draw with; `null` is the absent value. */
export function textLanguageError(value: unknown, field = "text.language"): string | null {
  if (value === null || TEXT_LANGUAGES.includes(value as TextLanguage)) return null;
  return LATER_LANGUAGES.includes(value as string)
    ? `${field} ${value as string} is not available yet: this version draws ja and ko`
    : `${field} must be zh-Hans, zh-Hant, ja or ko`;
}

/** Whether a kept value names a language of a later version; anything else that is not one has no effect. */
export const isLaterTextLanguage = (value: unknown): boolean => typeof value === "string" && LATER_LANGUAGES.includes(value);

/** Why `document.script_fonts` cannot be taken, or null. An absent key is fine. */
export function scriptFontsError(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "script_fonts must be an object";
  const keys = Object.keys(value);
  const unknown = keys.find((key) => key !== "emoji" && key !== "cjk");
  if (unknown !== undefined) return `script_fonts has an unknown key: ${unknown}`;
  if (keys.length === 0) return "script_fonts must not be empty";
  const { emoji, cjk } = value as { emoji?: unknown; cjk?: unknown };
  if (emoji !== undefined && emoji !== true) return "script_fonts.emoji can only be true";
  if (cjk === undefined) return null;
  return textLanguageError(cjk === null ? "" : cjk, "script_fonts.cjk");
}

const scriptFontsOf = (document: { script_fonts?: unknown }): ScriptFonts =>
  typeof document.script_fonts === "object" && document.script_fonts !== null ? (document.script_fonts as ScriptFonts) : {};

/** Whether a raw document draws emoji in color. */
export function documentUsesEmojiFont(document: { script_fonts?: unknown }): boolean {
  return scriptFontsOf(document).emoji === true;
}

/** The language a raw document draws Han, kana and Hangul with; undefined: it draws none. */
export function documentCjkLanguage(document: { script_fonts?: unknown }): TextLanguage | undefined {
  const { cjk } = scriptFontsOf(document);
  return TEXT_LANGUAGES.includes(cjk as TextLanguage) ? cjk : undefined;
}
