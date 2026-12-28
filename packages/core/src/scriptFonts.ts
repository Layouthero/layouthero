// V5-E03: fonts the app fetches for signs its bundled fonts do not have. A document says which it uses;
// it names no font file. Without the key a design keeps its bytes and its drawing.

/** A document that draws emoji in color. */
export const TEXT_EMOJI_FEATURE = "text.emoji.1";

export interface ScriptFonts {
  /** Emoji are drawn with the color emoji font (`text.emoji.1`). */
  emoji?: true;
}

/** Why `document.script_fonts` cannot be taken, or null. An absent key is fine. */
export function scriptFontsError(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "script_fonts must be an object";
  const keys = Object.keys(value);
  const unknown = keys.find((key) => key !== "emoji");
  if (unknown !== undefined) return `script_fonts has an unknown key: ${unknown}`;
  if (keys.length === 0) return "script_fonts must not be empty";
  return (value as ScriptFonts).emoji === true ? null : "script_fonts.emoji can only be true";
}

/** Whether a raw document draws emoji in color. */
export function documentUsesEmojiFont(document: { script_fonts?: unknown }): boolean {
  const fonts = document.script_fonts;
  return typeof fonts === "object" && fonts !== null && (fonts as ScriptFonts).emoji === true;
}
