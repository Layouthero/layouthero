// Fonts kept in the project (`fonts.project.1`). Mirrors benchmarks/native/core/src/project_fonts.rs.
//
// `document.fonts` lists the files; the bytes are assets of the project under the same SHA-256. A layer
// names a face as `font:<sha256>@<weight>` in `text.font_id`; a text style names a family and a weight.
// `format_version` stays 1 and the key is absent when there are no fonts.

import type { Component, Document, Node, Token } from "./index";
import { baseFace, runFace, runsOf, type BaseFace, type StyledRange } from "./textRuns";
import type { DeepReadonly } from "./snapshot";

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

export interface FontUses {
  /** Layers that name the file: on a page, in a component or in a published release of one. */
  layers: { id: string; name: string }[];
  /** Text styles that are drawn with the file. */
  styles: { id: string; name: string }[];
}

/** Whether anything in `value` is a face id of the file `sha256`. */
function holdsFace(value: unknown, sha256: string): boolean {
  if (typeof value === "string") return parseProjectFace(value)?.sha256 === sha256;
  if (Array.isArray(value)) return value.some((entry) => holdsFace(entry, sha256));
  return isRecord(value) && Object.values(value).some((entry) => holdsFace(entry, sha256));
}

type StyleFace = { font_family: string; font_weight: number };

const styleFaceOf = (value: unknown): StyleFace | null =>
  isRecord(value) && typeof value.font_family === "string" && typeof value.font_weight === "number"
    ? { font_family: value.font_family, font_weight: value.font_weight }
    : null;

/** The family and weight the text style of a layer gives, in every mode; `[null]` when it has none. */
function layerStyles(node: Record<string, unknown>, tokens: DeepReadonly<Token[]>): (StyleFace | null)[] {
  const overrides = isRecord(node.overrides) ? node.overrides : {};
  const local = styleFaceOf(overrides.typography);
  if (local) return [local];
  const bound = overrides["token_bindings.typography"];
  const binding = isRecord(node.token_bindings) ? node.token_bindings.typography : null;
  let id = isRecord(bound) && typeof bound.token_id === "string" ? bound.token_id : isRecord(binding) ? binding.value : undefined;
  let token = tokens.find((entry) => entry.id.value === id);
  for (let hops = 0; token?.alias && hops < tokens.length; hops += 1) {
    id = token.alias.value;
    token = tokens.find((entry) => entry.id.value === id);
  }
  const styles = token ? [token.value, ...Object.values(token.modes ?? {})].flatMap((value) => styleFaceOf(value) ?? []) : [];
  return styles.length > 0 ? styles : [null];
}

/**
 * The files the ranges in `values` are drawn with. A range names a family, a weight or an italic, so it is read
 * against the text of its layer. A range that an override or a property writes lies in no layer of its own and is
 * read against every layer seen.
 */
function rangeFiles(fonts: readonly ProjectFont[] | undefined, values: unknown, tokens: DeepReadonly<Token[]>): Set<string> {
  const found = new Set<string>();
  const bases: BaseFace[] = [baseFace({}, null, fonts)];
  const loose: StyledRange[] = [];
  const read = (runs: StyledRange[], base: BaseFace): void => {
    for (const run of runs) {
      const face = parseProjectFace(runFace(run, base, fonts).face?.id);
      if (face) found.add(face.sha256);
    }
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isRecord(value)) return;
    if (isRecord(value.overrides) && isRecord(value.text)) {
      for (const style of layerStyles(value, tokens)) {
        const base = baseFace(value.text as { font_id?: string }, style, fonts);
        bases.push(base);
        read(runsOf(value.text), base);
      }
      for (const [key, entry] of Object.entries(value)) if (key !== "text") walk(entry);
      return;
    }
    if (typeof value.characters === "string") loose.push(...runsOf(value));
    Object.values(value).forEach(walk);
  };
  walk(values);
  for (const base of bases) read(loose, base);
  return found;
}

/**
 * The files something in `values` names, by a face id or by a range of a text, and those the text styles among
 * `tokens` are drawn with. `known` are the text styles a layer of `values` may be bound to.
 */
export function namedFontFiles(
  fonts: readonly ProjectFont[] | undefined,
  values: unknown,
  tokens: DeepReadonly<Token[]>,
  known: DeepReadonly<Token[]> = tokens,
): string[] {
  const found = rangeFiles(fonts, values, known);
  const walk = (value: unknown): void => {
    const face = typeof value === "string" ? parseProjectFace(value) : undefined;
    if (face) found.add(face.sha256);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (isRecord(value)) Object.values(value).forEach(walk);
  };
  walk(values);
  for (const token of tokens) {
    for (const face of styleFaces(fonts, token)) found.add(parseProjectFace(face.id)!.sha256);
  }
  return [...found];
}

/** The project faces a text style is drawn with, in its default mode and in the others. */
function styleFaces(fonts: readonly ProjectFont[] | undefined, token: DeepReadonly<Token>): ProjectFace[] {
  if (token.kind.kind !== "typography") return [];
  return [token.value, ...Object.values(token.modes ?? {})].flatMap((value) => {
    if (!isRecord(value) || typeof value.font_family !== "string" || typeof value.font_weight !== "number") return [];
    return projectFace(fonts, value.font_family, value.font_weight) ?? [];
  });
}

/** What would stop being drawn as it is if the file were removed. */
export function fontUses(document: DeepReadonly<Document>, sha256: string): FontUses {
  const layers = new Map<string, string>();
  const styles = new Map<string, string>();
  const fonts = document.fonts as ProjectFont[] | undefined;
  const nodes = (list: DeepReadonly<Node[]>): void => {
    for (const node of list) {
      if (holdsFace(node.text?.font_id, sha256) || holdsFace(node.overrides, sha256) || holdsFace(node.width_overrides, sha256) || rangeFiles(fonts, node, document.tokens).has(sha256)) {
        layers.set(node.id.value, node.name);
      }
    }
  };
  const components = (list: DeepReadonly<Component[]>): void => {
    for (const component of list) {
      nodes(component.nodes);
      // A variant or a property default names a face for the whole component, its ranges against its layers.
      const layersUnderneath = component.nodes.map((node) => ({ ...node, text: node.text ? { ...node.text, runs: undefined } : node.text }));
      const written = [layersUnderneath, component.variants, component.properties];
      if (holdsFace(component.variants, sha256) || holdsFace(component.properties, sha256) || rangeFiles(fonts, written, document.tokens).has(sha256)) {
        layers.set(component.id.value, component.name);
      }
    }
  };
  for (const page of document.manifest.pages) nodes(page.nodes);
  components(document.components);
  for (const release of document.library?.releases ?? []) components(release.components);
  for (const token of document.tokens) {
    if (styleFaces(document.fonts as ProjectFont[] | undefined, token).some((face) => parseProjectFace(face.id)!.sha256 === sha256)) {
      styles.set(token.id.value, token.name);
    }
  }
  const entries = (map: Map<string, string>) => [...map].map(([id, name]) => ({ id, name }));
  return { layers: entries(layers), styles: entries(styles) };
}
