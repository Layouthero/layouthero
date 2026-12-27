// Fonts kept in the project (`fonts.project.1`). Mirrors benchmarks/native/core/src/project_fonts.rs.
//
// `document.fonts` lists the files; the bytes are assets of the project under the same SHA-256. A layer
// names a face as `font:<sha256>@<weight>` in `text.font_id`; a text style names a family and a weight.
// `format_version` stays 1 and the key is absent when there are no fonts.
//
// What uses a file is in fontUses.ts: it reads variables and text ranges, and this module stays free of both.

export const PROJECT_FONTS_FEATURE = "fonts.project.1";
export const PROJECT_FACE_PREFIX = "font:";
export const MAX_PROJECT_FONTS = 32;
export const MAX_FAMILY_CHARS = 80;
export const MAX_FONT_NAME_CHARS = 200;
export const MAX_LICENSE_CHARS = 500;
/** What is stored when the user states no licence. */
export const LICENSE_NOT_STATED = "not stated";
/** The families the engine ships; a project font may not take one of these names. */
const BUNDLED_FAMILIES = ["inter", "noto sans hebrew", "amiri"];

export type FontSource =
  /** A file of the user's own. */
  | { kind: "file" }
  /** A file of `google/fonts` at one commit. */
  | { kind: "google_fonts"; commit: string; path: string };

export interface ProjectFont {
  sha256: string;
  family: string;
  /** The file name it came from. */
  name: string;
  /** Weight of a static file, default weight of a variable one. */
  weight: number;
  /** Lowest and highest weight of a variable file. */
  weight_range?: [number, number];
  license: string;
  source: FontSource;
}

export interface ProjectFace {
  id: string;
  family: string;
  weight: number;
}

/** The weight this file draws when `weight` is asked for. */
export function weightFor(font: ProjectFont, weight: number): number {
  const range = font.weight_range;
  return range ? Math.min(Math.max(weight, range[0]), range[1]) : font.weight;
}

/** The hash and the weight a project face id names. */
export function parseProjectFace(fontId: unknown): { sha256: string; weight: number } | undefined {
  if (typeof fontId !== "string") return undefined;
  const match = /^font:([0-9a-f]{64})@([0-9]{1,4})$/.exec(fontId);
  if (!match) return undefined;
  const weight = Number(match[2]);
  return weight >= 1 && weight <= 1000 ? { sha256: match[1]!, weight } : undefined;
}

export function projectFaceId(sha256: string, weight: number): string {
  return `${PROJECT_FACE_PREFIX}${sha256}@${weight}`;
}

/** The face a face id names, when its file is in the list. */
export function projectFaceOfId(fonts: readonly ProjectFont[] | undefined, fontId: unknown): ProjectFace | undefined {
  const parsed = parseProjectFace(fontId);
  const font = parsed && fonts?.find((entry) => entry.sha256 === parsed.sha256);
  return parsed && font ? { id: fontId as string, family: font.family, weight: weightFor(font, parsed.weight) } : undefined;
}

/** The face a family and a weight are drawn with: the nearest weight, halfway the heavier one. */
export function projectFace(fonts: readonly ProjectFont[] | undefined, family: string, weight: number): ProjectFace | undefined {
  const wanted = family.trim().toLowerCase();
  let best: ProjectFace | undefined;
  for (const font of fonts ?? []) {
    if (font.family.toLowerCase() !== wanted) continue;
    const drawn = weightFor(font, weight);
    const gap = Math.abs(drawn - weight);
    const bestGap = best ? Math.abs(best.weight - weight) : Infinity;
    if (gap < bestGap || (gap === bestGap && drawn > best!.weight)) {
      best = { id: projectFaceId(font.sha256, drawn), family: font.family, weight: drawn };
    }
  }
  return best;
}

/** The families of the project, each with the faces it really has. */
export function projectFamilies(fonts: readonly ProjectFont[] | undefined): { family: string; fonts: ProjectFont[] }[] {
  const families = new Map<string, { family: string; fonts: ProjectFont[] }>();
  for (const font of fonts ?? []) {
    const key = font.family.toLowerCase();
    const entry = families.get(key) ?? { family: font.family, fonts: [] };
    entry.fonts.push(font);
    families.set(key, entry);
  }
  return [...families.values()]
    .map((entry) => ({ ...entry, fonts: entry.fonts.sort((a, b) => a.weight - b.weight) }))
    .sort((a, b) => a.family.localeCompare(b.family));
}

const CONTROL = /\p{Cc}/u;
const isPlain = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && [...value].length <= max && !CONTROL.test(value);
const isWeight = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 1000;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key));

export function isBundledFamily(family: string): boolean {
  const name = family.trim().toLowerCase();
  return BUNDLED_FAMILIES.includes(name) || /^(inter|noto-sans-hebrew|amiri)-[a-z0-9.-]*[0-9]$/.test(name);
}

/**
 * The family a new font is stored under: what the file calls itself, without the characters a style sheet
 * cannot hold, and told apart from the bundled faces.
 */
export function familyForNewFont(named: string, fileName: string, italic: boolean): string {
  const clean = (text: string): string => text.replace(/[\p{Cc}"\\<>{};]/gu, " ").replace(/\s+/g, " ").trim();
  let family = clean(named) || clean(fileName.replace(/\.[^.]*$/, "")) || "Font";
  if (family.toLowerCase().startsWith(PROJECT_FACE_PREFIX)) family = clean(family.slice(PROJECT_FACE_PREFIX.length)) || "Font";
  if (italic && !/\b(italic|oblique)\b/i.test(family)) family = `${family} Italic`;
  family = [...family].slice(0, MAX_FAMILY_CHARS - " (project)".length).join("").trim();
  return isBundledFamily(family) ? `${family} (project)` : family;
}

function sourceIsValid(source: unknown): boolean {
  if (!isRecord(source)) return false;
  if (source.kind === "file") return onlyKeys(source, ["kind"]);
  return (
    source.kind === "google_fonts" &&
    onlyKeys(source, ["kind", "commit", "path"]) &&
    typeof source.commit === "string" &&
    /^[0-9a-f]{40}$/.test(source.commit) &&
    isPlain(source.path, MAX_FONT_NAME_CHARS) &&
    !source.path.includes("..")
  );
}

/** Why a list of fonts is not valid; undefined: it is. */
export function projectFontsError(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) return "document.fonts must be an array";
  if (value.length > MAX_PROJECT_FONTS) return `document.fonts has more than ${MAX_PROJECT_FONTS} entries`;
  const keys = ["sha256", "family", "name", "weight", "weight_range", "license", "source"];
  const seen: { sha256: string; family: string; low: number; high: number }[] = [];
  for (const [index, font] of value.entries()) {
    const at = `document.fonts[${index}]`;
    if (!isRecord(font) || !onlyKeys(font, keys)) return `${at} is not valid`;
    const { sha256, family, name, weight, weight_range: range, license, source } = font;
    const rangeIsValid =
      range === undefined ||
      range === null ||
      (Array.isArray(range) && range.length === 2 && isWeight(range[0]) && isWeight(range[1]) &&
        range[0] < range[1] && isWeight(weight) && weight >= range[0] && weight <= range[1]);
    const field =
      !(typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256)) ? "sha256"
      : !(isPlain(family, MAX_FAMILY_CHARS) && family.trim() === family && !/["\\<>{};]/.test(family) &&
          !isBundledFamily(family) && !family.toLowerCase().startsWith(PROJECT_FACE_PREFIX)) ? "family"
      : !isPlain(name, MAX_FONT_NAME_CHARS) ? "name"
      : !isWeight(weight) ? "weight"
      : !rangeIsValid ? "weight_range"
      : !isPlain(license, MAX_LICENSE_CHARS) ? "license"
      : !sourceIsValid(source) ? "source"
      : undefined;
    if (field) return `${at}.${field} is not valid`;
    const [low, high] = (range as [number, number] | null | undefined) ?? [weight as number, weight as number];
    const entry = { sha256: sha256 as string, family: (family as string).toLowerCase(), low, high };
    for (const other of seen) {
      if (other.sha256 === entry.sha256) return `${at} repeats a file`;
      if (other.family === entry.family && low <= other.high && other.low <= high) {
        return `${at} has a weight of "${family as string}" that another file has`;
      }
    }
    seen.push(entry);
  }
  return undefined;
}

/** A property value that names a project face: the font itself or a whole text body. */
function namesFace(value: unknown): boolean {
  const id = isRecord(value) ? value.font_id : value;
  return typeof id === "string" && id.startsWith(PROJECT_FACE_PREFIX);
}

/** The tests of `fonts.project.1` for the table of added features: a layer and what a component holds apart from its layers. */
export function nodeNamesProjectFace(node: Record<string, unknown>): boolean {
  return (
    (isRecord(node.text) && namesFace(node.text)) ||
    (isRecord(node.overrides) && Object.values(node.overrides).some(namesFace))
  );
}

export function componentNamesProjectFace(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.variants).some(
      (variant) => isRecord(variant) && isRecord(variant.properties) && Object.values(variant.properties).some(namesFace),
    ) || list(component.properties).some((property) => isRecord(property) && namesFace(property.default))
  );
}
