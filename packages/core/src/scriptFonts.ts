// V5-E03: fonts the app fetches for signs its bundled fonts do not have. A document says which it uses;
// it names no font file. Without the key a design keeps its bytes and its drawing. Mirrors `script_fonts.rs`.

/** A document that draws emoji in color. */
export const TEXT_EMOJI_FEATURE = "text.emoji.1";
/** A document that draws Chinese, Japanese or Korean letters, or a text that states its language. */
export const TEXT_CJK_FEATURE = "text.cjk.1";
/** A document with a Chinese value anywhere. 0.3.10 has `text.cjk.1` and draws no Chinese. */
export const TEXT_CHINESE_FEATURE = "text.cjk.2";

/** The languages whose letters this version draws, as a file writes them. */
export const TEXT_LANGUAGES = ["zh-Hans", "zh-Hant", "ja", "ko"] as const;
export type TextLanguage = (typeof TEXT_LANGUAGES)[number];

export const isChineseLanguage = (value: unknown): boolean => value === "zh-Hans" || value === "zh-Hant";

/** The language a tag from outside (a browser, a pasted page) stands for. A file never holds the tag itself. */
export function textLanguageOfTag(tag: string): TextLanguage | undefined {
  const [primary, ...rest] = tag.toLowerCase().split(/[-_]/);
  if (primary === "ja" || primary === "ko") return primary;
  if (primary !== "zh") return undefined;
  const script = rest.find((part) => part === "hans" || part === "hant");
  if (script) return script === "hans" ? "zh-Hans" : "zh-Hant";
  return rest.some((part) => part === "tw" || part === "hk" || part === "mo") ? "zh-Hant" : "zh-Hans";
}

export interface ScriptFonts {
  /** Emoji are drawn with the color emoji font (`text.emoji.1`). */
  emoji?: true;
  /** Han, kana and Hangul are drawn with the fonts of this language, where a layer says nothing else. */
  cjk?: TextLanguage;
}

/** Why `value` of `field` is no language to draw with; `null` is the absent value. */
export function textLanguageError(value: unknown, field = "text.language"): string | null {
  if (value === null || TEXT_LANGUAGES.includes(value as TextLanguage)) return null;
  return `${field} must be zh-Hans, zh-Hant, ja or ko`;
}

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
