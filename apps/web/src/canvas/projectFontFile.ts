// V5-E02: what becomes of a font file the user picks or drops, before anything is stored.
import {
  FONT_LIMITS,
  LICENSE_NOT_STATED,
  MAX_FONT_NAME_CHARS,
  familyForNewFont,
  inspectFontFile,
  projectFontsError,
  sha256Hex,
  type Document,
  type FontSource,
  type ProjectFont,
} from "@layouthero/core";

export type FontRefusal =
  | "too_large"
  | "format"
  | "damaged"
  /** The browser could not give the bytes, so nothing is known about the file. */
  | "unreadable"
  | "not_embeddable"
  /** The project has as many font files as it may hold. */
  | "limit_files"
  | "limit_bytes"
  | "duplicate"
  /** The family already has a file for one of these weights. */
  | "same_weight";

export interface PreparedFont {
  /** The entry as it goes into the document, with the licence still to be stated. */
  font: ProjectFont;
  bytes: Uint8Array;
  mimeType: "font/ttf" | "font/otf";
  /** Polish letters the file has no glyph for; "" when it has them all. */
  missingPolish: string;
  /** The project lists this file already and only its bytes were gone. */
  listed?: true;
}

export type FontPreparation = { ok: true; value: PreparedFont } | { ok: false; reason: FontRefusal; family?: string };

/** Names that can be a font file, for a file button or a drop. What the file is, only its bytes say. */
export const FONT_FILE_NAME = /\.(ttf|otf|ttc|woff2?)$/i;

const CODES = {
  FONT_TOO_LARGE: "too_large",
  FONT_FORMAT: "format",
  FONT_DAMAGED: "damaged",
  FONT_NOT_EMBEDDABLE: "not_embeddable",
} as const;

/** The name of a picked file, without control characters and no longer than the format allows. */
function fileName(name: string): string {
  return [...name.replace(/\p{Cc}/gu, "")].slice(0, MAX_FONT_NAME_CHARS).join("") || "font";
}

/** Where a file that was not picked from this computer comes from, and what its source says about it. */
export interface FontOrigin {
  source: FontSource;
  family: string;
  /** The weight of a static file; a variable one says its own. */
  weight: number;
  license: string;
}

/** `sizes` are the stored bytes of the project's files by their SHA-256. */
export async function prepareProjectFont(
  document: Document,
  file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> },
  sizes: Readonly<Record<string, number>>,
  origin?: FontOrigin,
): Promise<FontPreparation> {
  // Refused by its size before one byte of it is read into memory.
  if (file.size > FONT_LIMITS.maxFileBytes) return { ok: false, reason: "too_large" };
  const bytes = await file.arrayBuffer().then((buffer) => new Uint8Array(buffer), () => null);
  if (!bytes) return { ok: false, reason: "unreadable" };
  const read = inspectFontFile(bytes);
  if (!read.ok) return { ok: false, reason: CODES[read.code] };
  const fonts = document.fonts ?? [];
  const sha256 = await sha256Hex(bytes);
  const present = fonts.find((font) => font.sha256 === sha256);
  const mimeType = read.info.outlines === "cff" ? "font/otf" : "font/ttf";
  if (present) {
    return sizes[sha256] === undefined
      ? { ok: true, value: { font: present, bytes, mimeType, missingPolish: read.info.missingPolish, listed: true } }
      : { ok: false, reason: "duplicate", family: present.family };
  }
  if (fonts.length >= FONT_LIMITS.maxFiles) return { ok: false, reason: "limit_files" };
  const stored = fonts.reduce((total, font) => total + (sizes[font.sha256] ?? 0), 0);
  if (stored + bytes.byteLength > FONT_LIMITS.maxProjectBytes) return { ok: false, reason: "limit_bytes" };
  const { info } = read;
  const name = fileName(file.name);
  const font: ProjectFont = {
    sha256,
    family: familyForNewFont(origin?.family ?? info.family, name, info.italic),
    name,
    weight: info.weightRange ? info.weight : (origin?.weight ?? info.weight),
    ...(info.weightRange ? { weight_range: info.weightRange } : {}),
    license: origin?.license ?? LICENSE_NOT_STATED,
    source: origin?.source ?? { kind: "file" },
  };
  // The one rule left that depends on the other files.
  if (projectFontsError([...fonts, font])) return { ok: false, reason: "same_weight", family: font.family };
  return { ok: true, value: { font, bytes, mimeType, missingPolish: info.missingPolish } };
}
