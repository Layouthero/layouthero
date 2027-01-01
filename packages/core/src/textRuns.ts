// Several styles in one text, and links (`text.runs.1`).
//
// `text.characters` stays the plain text; `text.runs` is an optional list of ranges over it. A position counts
// Unicode scalar values, as the engine does, not UTF-16 units. Normal form: sorted, no overlaps, no empty ranges,
// every range says something, equal neighbours merged. `format_version` stays 1.
// Design: docs/production-plan/evidence/V5-F02/DESIGN.md. Mirrors `text_runs.rs`.
import { parseLinkTarget } from "./links";
import { textListsIssue } from "./textLists";
import type { TextBody } from "./index";
import type { ProjectFont } from "./projectFonts";
import { BUNDLED_FACES, bundledFace, drawnFace, isInter, styleFace, type DrawnFace } from "./textWeight";

export const TEXT_RUNS_FEATURE = "text.runs.1";
export const MAX_RUNS_PER_TEXT = 1000;
export const MAX_RUNS_PER_DOCUMENT = 20_000;
export { MAX_LINK_CHARS } from "./links";
const MAX_RUN_FAMILY_CHARS = 80;
const MAX_RUN_SIZE = 1_000_000_000;
export const MAX_UNDERLINE = 1000;
/** What only an underline has. */
const UNDERLINE_LOOK = ["underline_thickness", "underline_offset", "underline_color"] as const;

export interface TextColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** What a range can say. A key that is not there leaves the text style or the layer to decide. */
export interface TextRunStyle {
  font_family?: string;
  font_weight?: number;
  italic?: boolean;
  font_size?: number;
  color?: TextColor;
  underline?: true;
  strikethrough?: true;
  /** Letter case as it is drawn; the characters stay as typed. */
  case?: TextCase;
  /** Superscript or subscript: smaller, and off the baseline. */
  position?: TextPosition;
  /** Of the underline, in px; without it, it follows from the size. */
  underline_thickness?: number;
  /** From the baseline down to the top of the underline, in px. */
  underline_offset?: number;
  underline_color?: TextColor;
  link?: string;
  /** A new tab holds the link; only beside an address link. */
  link_new_tab?: true;
}

export type TextCase = "upper" | "lower" | "title";
export type TextPosition = "super" | "sub";

export interface StyledRange extends TextRunStyle {
  start: number;
  end: number;
}

/** The properties to set on a selection; `null` (and `false` for a line) removes one. */
export interface TextFormat {
  font_family?: string | null;
  font_weight?: number | null;
  italic?: boolean | null;
  font_size?: number | null;
  color?: TextColor | null;
  underline?: boolean | null;
  strikethrough?: boolean | null;
  case?: TextCase | null;
  position?: TextPosition | null;
  underline_thickness?: number | null;
  underline_offset?: number | null;
  underline_color?: TextColor | null;
  link?: string | null;
  link_new_tab?: boolean | null;
}

export const TEXT_STYLE_KEYS = [
  "font_family",
  "font_weight",
  "italic",
  "font_size",
  "color",
  "underline",
  "strikethrough",
  "case",
  "position",
  "underline_thickness",
  "underline_offset",
  "underline_color",
  "link",
  "link_new_tab",
] as const satisfies readonly (keyof TextRunStyle)[];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// ── Positions ────────────────────────────────────────────────────────────────

export function charLength(text: string): number {
  let length = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.codePointAt(i)! > 0xffff) i += 1;
    length += 1;
  }
  return length;
}

/** The character position of a UTF-16 offset. An offset inside a surrogate pair counts the whole character. */
export function utf16ToChar(text: string, offset: number): number {
  return charLength(text.slice(0, offset));
}

export function charToUtf16(text: string, position: number): number {
  let offset = 0;
  for (let left = position; left > 0 && offset < text.length; left -= 1) {
    offset += text.codePointAt(offset)! > 0xffff ? 2 : 1;
  }
  return offset;
}

// The same list as `is_cluster_extension` in `text_runs.rs`.
const EXTENSIONS: readonly (readonly [number, number])[] = [
  [0x0300, 0x036f], [0x0483, 0x0489], [0x0591, 0x05bd], [0x05bf, 0x05bf], [0x05c1, 0x05c2], [0x05c4, 0x05c5],
  [0x05c7, 0x05c7], [0x0610, 0x061a], [0x064b, 0x065f], [0x0670, 0x0670], [0x06d6, 0x06dc], [0x06df, 0x06e4],
  [0x06e7, 0x06e8], [0x06ea, 0x06ed], [0x0711, 0x0711], [0x0730, 0x074a], [0x07a6, 0x07b0], [0x07eb, 0x07f3],
  [0x0900, 0x0903], [0x093a, 0x093c], [0x093e, 0x094f], [0x0951, 0x0957], [0x0962, 0x0963], [0x0981, 0x0983],
  [0x09bc, 0x09bc], [0x09be, 0x09cd], [0x0a01, 0x0a03], [0x0a3c, 0x0a51], [0x0a81, 0x0a83], [0x0abc, 0x0abc],
  [0x0abe, 0x0acd], [0x0b01, 0x0b03], [0x0b3c, 0x0b3c], [0x0b3e, 0x0b57], [0x0bbe, 0x0bcd], [0x0c00, 0x0c04],
  [0x0c3e, 0x0c56], [0x0c81, 0x0c83], [0x0cbc, 0x0cbc], [0x0cbe, 0x0cd6], [0x0d00, 0x0d03], [0x0d3b, 0x0d3c],
  [0x0d3e, 0x0d4d], [0x0d82, 0x0d83], [0x0dca, 0x0ddf], [0x0e31, 0x0e31], [0x0e34, 0x0e3a], [0x0e47, 0x0e4e],
  [0x0eb1, 0x0eb1], [0x0eb4, 0x0ebc], [0x0ec8, 0x0ecd], [0x1ab0, 0x1aff], [0x1dc0, 0x1dff], [0x200c, 0x200d],
  [0x2060, 0x2060], [0x20d0, 0x20ff], [0x3099, 0x309a], [0xfe00, 0xfe0f], [0xfe20, 0xfe2f], [0x1f3fb, 0x1f3ff],
  [0xe0020, 0xe007f], [0xe0100, 0xe01ef],
];

const extends_ = (code: number): boolean => EXTENSIONS.some(([low, high]) => code >= low && code <= high);
const regional = (code: number): boolean => code >= 0x1f1e6 && code <= 0x1f1ff;

/** Whether a range may start or end before the character at `position`. */
function isBoundary(codes: readonly number[], position: number): boolean {
  if (position <= 0 || position >= codes.length) return true;
  const next = codes[position]!;
  const before = codes[position - 1]!;
  if (extends_(next) || before === 0x200d || (before === 0x0d && next === 0x0a)) return false;
  if (regional(next) && regional(before)) {
    let count = 0;
    while (position - 1 - count >= 0 && regional(codes[position - 1 - count]!)) count += 1;
    return count % 2 === 0;
  }
  return true;
}

const codesOf = (text: string): number[] => Array.from(text, (letter) => letter.codePointAt(0)!);

function floorBoundary(codes: readonly number[], position: number): number {
  let at = position;
  while (!isBoundary(codes, at)) at -= 1;
  return at;
}

function ceilBoundary(codes: readonly number[], position: number): number {
  let at = position;
  while (!isBoundary(codes, at)) at += 1;
  return at;
}

/** A selection widened so that it cuts no letter from its marks and no emoji in two. */
export function wholeCharacters(text: string, start: number, end: number): [number, number] {
  const codes = codesOf(text);
  return [floorBoundary(codes, start), ceilBoundary(codes, end)];
}

// ── Values ───────────────────────────────────────────────────────────────────

/** Null when `value` may be a link target: an address, `page:<id>` or `node:<id>`. Everything else is refused. */
export function linkError(value: unknown): string | null {
  const parsed = parseLinkTarget(value);
  return parsed.ok ? null : parsed.error;
}

const channel = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 255;

function colourIsValid(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).length === 4 &&
    channel(value["r"]) &&
    channel(value["g"]) &&
    channel(value["b"]) &&
    channel(value["a"])
  );
}

const CHECKS: Record<(typeof TEXT_STYLE_KEYS)[number], (value: unknown) => boolean> = {
  font_family: (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    [...value].length <= MAX_RUN_FAMILY_CHARS &&
    value.trim() === value &&
    !/[\p{Cc}\p{Cs}"\\<>{};]/u.test(value),
  font_weight: (value) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 1000,
  italic: (value) => typeof value === "boolean",
  font_size: (value) => typeof value === "number" && value > 0 && value <= MAX_RUN_SIZE,
  color: colourIsValid,
  underline: (value) => value === true,
  strikethrough: (value) => value === true,
  case: (value) => value === "upper" || value === "lower" || value === "title",
  position: (value) => value === "super" || value === "sub",
  underline_thickness: (value) => typeof value === "number" && value > 0 && value <= MAX_UNDERLINE,
  underline_offset: (value) => typeof value === "number" && value >= -MAX_UNDERLINE && value <= MAX_UNDERLINE,
  underline_color: colourIsValid,
  link: (value) => linkError(value) === null,
  link_new_tab: (value) => value === true,
};

const isStyleKey = (key: string): key is (typeof TEXT_STYLE_KEYS)[number] => (TEXT_STYLE_KEYS as readonly string[]).includes(key);

/** Why `format` must not be applied; null: it may. */
export function textFormatError(format: unknown): string | null {
  if (!isRecord(format)) return "format must be an object";
  if (Object.keys(format).length === 0) return "format says nothing";
  for (const [key, value] of Object.entries(format)) {
    if (!isStyleKey(key)) return `format.${key} is not a text style`;
    if (value === null || ((key === "underline" || key === "strikethrough") && value === false)) continue;
    if (key === "link") {
      const issue = linkError(value);
      if (issue) return issue;
    } else if (!CHECKS[key](value)) return `format.${key} is not valid`;
  }
  if (format["link_new_tab"] === true && format["link"] !== undefined && format["link"] !== null) {
    const parsed = parseLinkTarget(format["link"]);
    if (!parsed.ok || parsed.kind !== "address") return "format.link_new_tab is only beside an address link";
  }
  return null;
}

/** Whether `value` looks like the list of a build that knows ranges: it must then be fully valid. */
export function runsShaped(value: unknown): value is Record<string, unknown>[] {
  return (
    Array.isArray(value) &&
    value.every((run) => isRecord(run) && typeof run["start"] === "number" && typeof run["end"] === "number")
  );
}

/** The ranges of a text. A value that is no list of ranges has no effect. */
export function runsOf(body: { characters?: unknown; runs?: unknown } | null | undefined): StyledRange[] {
  const runs = body?.runs;
  return runsShaped(runs) ? (runs as unknown as StyledRange[]) : [];
}

function styleOf(run: StyledRange): TextRunStyle {
  const style: Record<string, unknown> = {};
  for (const key of TEXT_STYLE_KEYS) if (run[key] !== undefined) style[key] = run[key];
  return style as TextRunStyle;
}

/** Equal for equal styles, whatever the order of their keys. */
function styleKey(style: TextRunStyle): string {
  const colour = (value: TextColor) => [value.r, value.g, value.b, value.a];
  return JSON.stringify(TEXT_STYLE_KEYS.map((key) => ((key === "color" || key === "underline_color") && style[key] ? colour(style[key]) : style[key] ?? null)));
}

const EMPTY_KEY = styleKey({});

export function sameStyle(a: TextRunStyle, b: TextRunStyle): boolean {
  return styleKey(a) === styleKey(b);
}

/** Why `runs` is not the normal form of ranges over `characters`; null: it is. */
export function runsError(runs: unknown, characters: string): string | null {
  if (!Array.isArray(runs)) return "text.runs must be an array";
  if (runs.length > MAX_RUNS_PER_TEXT) return `text.runs has more than ${MAX_RUNS_PER_TEXT} ranges`;
  const length = charLength(characters);
  let previous: { end: number; key: string } | null = null;
  for (const [index, run] of runs.entries()) {
    const at = `text.runs[${index}]`;
    if (!isRecord(run)) return `${at} must be an object`;
    const { start, end } = run;
    if (!Number.isInteger(start) || !Number.isInteger(end) || (start as number) < 0 || (end as number) <= (start as number) || (end as number) > length) {
      return `${at} must be a range inside the text`;
    }
    for (const [key, value] of Object.entries(run)) {
      if (key === "start" || key === "end") continue;
      if (!isStyleKey(key)) return `${at}.${key} is not a text style this version knows`;
      if (!CHECKS[key](value)) return `${at}.${key} is not valid`;
    }
    if (run["link_new_tab"] === true) {
      const target = typeof run["link"] === "string" ? parseLinkTarget(run["link"]) : null;
      if (!target?.ok || target.kind !== "address") return `${at}.link_new_tab is only beside an address link`;
    }
    if (run["underline"] !== true && UNDERLINE_LOOK.some((look) => run[look] !== undefined)) return `${at} styles an underline it does not have`;
    const key = styleKey(run as unknown as StyledRange);
    if (key === EMPTY_KEY) return `${at} says nothing`;
    if (previous && (start as number) < previous.end) return `${at} overlaps the range before it`;
    if (previous && start === previous.end && key === previous.key) return `${at} repeats the style of the range before it`;
    previous = { end: end as number, key };
  }
  return null;
}

// ── Normal form ──────────────────────────────────────────────────────────────

/** Sorted, without empty ranges and ranges that say nothing, equal neighbours merged. Ranges must not overlap. */
export function normalizeRuns(runs: readonly StyledRange[]): StyledRange[] {
  const out: StyledRange[] = [];
  let lastKey = "";
  for (const run of [...runs].sort((a, b) => a.start - b.start)) {
    const key = styleKey(run);
    if (run.end <= run.start || key === EMPTY_KEY) continue;
    const last = out[out.length - 1];
    if (last && last.end === run.start && lastKey === key) {
      last.end = run.end;
      continue;
    }
    out.push({ start: run.start, end: run.end, ...structuredClone(styleOf(run)) });
    lastKey = key;
  }
  return out;
}

/** Ranges as a command may bring them: whole characters only, then normal form. */
export function tidyRuns(characters: string, runs: readonly StyledRange[]): StyledRange[] {
  const codes = codesOf(characters);
  const out: StyledRange[] = [];
  let taken = 0;
  for (const run of [...runs].sort((a, b) => a.start - b.start)) {
    const start = Math.max(taken, floorBoundary(codes, Math.max(0, Math.min(run.start, codes.length))));
    const end = ceilBoundary(codes, Math.max(0, Math.min(run.end, codes.length)));
    if (end <= start) continue;
    out.push({ ...run, start, end });
    taken = end;
  }
  return normalizeRuns(out);
}

/** The style of every character. */
function perCharacter(length: number, runs: readonly StyledRange[]): TextRunStyle[] {
  const styles = new Array<TextRunStyle>(length);
  const none: TextRunStyle = {};
  styles.fill(none);
  for (const run of runs) styles.fill(styleOf(run), Math.max(0, run.start), Math.min(length, run.end));
  return styles;
}

function fromCharacters(styles: readonly TextRunStyle[]): StyledRange[] {
  const runs: StyledRange[] = [];
  let lastKey = EMPTY_KEY;
  let lastStyle: TextRunStyle | undefined;
  for (let i = 0; i < styles.length; i += 1) {
    const style = styles[i]!;
    const key = style === lastStyle ? lastKey : styleKey(style);
    if (key === lastKey && runs.length > 0 && key !== EMPTY_KEY && runs[runs.length - 1]!.end === i) {
      runs[runs.length - 1]!.end = i + 1;
    } else if (key !== EMPTY_KEY) {
      runs.push({ start: i, end: i + 1, ...structuredClone(style) });
    }
    lastKey = key;
    lastStyle = style;
  }
  return runs;
}

function withFormat(style: TextRunStyle, format: TextFormat): TextRunStyle {
  const next: Record<string, unknown> = { ...style };
  for (const [key, value] of Object.entries(format)) {
    if (value === undefined) continue;
    if (value === null || ((key === "underline" || key === "strikethrough") && value === false)) delete next[key];
    else next[key] = value;
  }
  if (format.link === null || format.link_new_tab === null || format.link_new_tab === false) delete next["link_new_tab"];
  if (next["link_new_tab"] === true) {
    const target = typeof next["link"] === "string" ? parseLinkTarget(next["link"]) : null;
    if (!target?.ok || target.kind !== "address") delete next["link_new_tab"];
  }
  // A look given to an underline draws one; an underline taken away takes its look along.
  const off = format.underline === false || format.underline === null;
  if (!off && UNDERLINE_LOOK.some((look) => format[look] !== undefined && format[look] !== null)) next["underline"] = true;
  if (next["underline"] !== true) for (const look of UNDERLINE_LOOK) delete next[look];
  return next as TextRunStyle;
}

/** `runs` with `format` applied to `[start, end)`, which is widened to whole characters. */
export function formatRuns(characters: string, runs: readonly StyledRange[], start: number, end: number, format: TextFormat): StyledRange[] {
  const [from, to] = wholeCharacters(characters, start, end);
  const styles = perCharacter(charLength(characters), runs);
  const changed = new Map<TextRunStyle, TextRunStyle>();
  for (let i = from; i < to; i += 1) {
    const old = styles[i]!;
    let next = changed.get(old);
    if (!next) changed.set(old, (next = withFormat(old, format)));
    styles[i] = next;
  }
  return fromCharacters(styles);
}

/**
 * `runs` after `removed` characters at `at` were replaced by `inserted` new ones. New text takes the style of the
 * letter before it (at the very start, of the one after it); a replacement that of the first letter it replaces.
 * A link reaches the new text only when the text stands inside it.
 */
export function spliceRuns(runs: readonly StyledRange[], at: number, removed: number, inserted: number): StyledRange[] {
  const length = Math.max(at + removed, ...runs.map((run) => run.end));
  const styles = perCharacter(length, runs);
  const before = at > 0 ? styles[at - 1] : undefined;
  const after = styles[at + removed];
  const source = removed > 0 ? styles[at] : (before ?? after);
  let added: TextRunStyle = { ...source };
  delete added.link;
  delete added.link_new_tab;
  // Two letters of one address are still two links when one opens in a new tab: typed text
  // between them takes no mark of either.
  if (before?.link !== undefined && before.link === after?.link && (before.link_new_tab === true) === (after.link_new_tab === true)) {
    added = { ...added, link: before.link, ...(before.link_new_tab === true ? { link_new_tab: true } : {}) };
  }
  const next = [...styles.slice(0, at), ...new Array<TextRunStyle>(inserted).fill(added), ...styles.slice(at + removed)];
  return fromCharacters(next);
}

/**
 * `runs` after each of `places` (in order, apart) was replaced by `inserted` characters. A new piece takes the style
 * of the first letter it replaces, and its link only when all of the replaced letters stood in that link.
 */
export function replaceInRuns(runs: readonly StyledRange[], places: readonly { start: number; end: number }[], inserted: number): StyledRange[] {
  const styles = perCharacter(Math.max(0, ...runs.map((run) => run.end), ...places.slice(-1).map((place) => place.end)), runs);
  const next: TextRunStyle[] = [];
  let at = 0;
  for (const { start, end } of places) {
    for (; at < start; at += 1) next.push(styles[at]!);
    let style: TextRunStyle = styles[start] ?? {};
    if (style.link !== undefined && styles.slice(start, end).some((letter) => letter.link !== style.link || (letter.link_new_tab === true) !== (style.link_new_tab === true))) {
      style = { ...style };
      delete style.link;
      delete style.link_new_tab;
    }
    for (let i = 0; i < inserted; i += 1) next.push(style);
    at = end;
  }
  for (; at < styles.length; at += 1) next.push(styles[at]!);
  return fromCharacters(next);
}

/** How far back the start of a removal is looked for in a text that repeats itself. */
const REMOVAL_WINDOW = 4096;

/**
 * Where a fragment was removed from. "one two three" without "two " reads the same as without "wo t"; of the
 * places that give the same text, the one that cuts no range is taken, then one at the start of a word, then the
 * last one.
 */
function removalStart(old: readonly number[], next: readonly number[], runs: readonly StyledRange[], latest: number): number {
  const removed = old.length - next.length;
  let shared = 0;
  while (shared < next.length && old[old.length - 1 - shared] === next[next.length - 1 - shared]) shared += 1;
  const earliest = Math.max(0, next.length - shared, latest - REMOVAL_WINDOW);
  const edges = runs.flatMap((run) => [run.start, run.end]);
  let best = latest;
  let bestScore = Infinity;
  for (let at = latest; at >= earliest; at -= 1) {
    const cut = edges.filter((edge) => edge > at && edge < at + removed).length;
    const word = at === 0 || /\s/u.test(String.fromCodePoint(old[at - 1]!));
    const score = cut * 2 + (word ? 0 : 1);
    if (score < bestScore) [best, bestScore] = [at, score];
  }
  return best;
}

/** The ranges of `before` moved to `after`, which differs from it in one piece. */
export function reconcileRuns(before: string, after: string, runs: readonly StyledRange[]): StyledRange[] {
  if (before === after || runs.length === 0) return normalizeRuns(runs);
  const old = codesOf(before);
  const next = codesOf(after);
  const limit = Math.min(old.length, next.length);
  let prefix = 0;
  while (prefix < limit && old[prefix] === next[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < limit - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix += 1;
  // Text that was only removed has several places it may have come from, when the letters repeat.
  const onlyRemoved = next.length < old.length && prefix + suffix === next.length;
  const moved = onlyRemoved
    ? spliceRuns(runs, removalStart(old, next, runs, prefix), old.length - next.length, 0)
    : spliceRuns(runs, prefix, old.length - prefix - suffix, next.length - prefix - suffix);
  // Ranges past the new end cannot come from a valid text; a range list from elsewhere is cut.
  return normalizeRuns(moved.map((run) => ({ ...run, end: Math.min(run.end, next.length) })));
}

export interface TextSegment {
  start: number;
  end: number;
  text: string;
  style?: TextRunStyle;
}

/** The text cut at the ends of the ranges. */
export function textSegments(characters: string, runs: readonly StyledRange[]): TextSegment[] {
  const letters = [...characters];
  const segments: TextSegment[] = [];
  const plain = (start: number, end: number) => {
    if (end > start) segments.push({ start, end, text: letters.slice(start, end).join("") });
  };
  let at = 0;
  for (const run of runs) {
    const end = Math.min(run.end, letters.length);
    if (run.start >= end) continue;
    plain(at, run.start);
    segments.push({ start: run.start, end, text: letters.slice(run.start, end).join(""), style: styleOf(run) });
    at = end;
  }
  plain(at, letters.length);
  return segments;
}

// ── As it is drawn ───────────────────────────────────────────────────────────

/** A line under or through letters of this size, in px. */
export const decorationThickness = (size: number): number => Math.max(1, Math.round(size / 16));
/** From the baseline down to the top of an underline that states no offset. */
export const underlineOffset = (size: number): number => Math.max(1, Math.round(size / 9));

/** The size of superscript or subscript letters and how far their baseline stands above that of the line, in px. */
export function scriptBox(size: number, position: TextPosition): { size: number; rise: number } {
  return {
    size: Math.max(1, Math.round((size * 2) / 3)),
    rise: position === "super" ? Math.max(1, Math.round(size / 3)) : -Math.max(1, Math.round(size / 6)),
  };
}

// The same letters as `starts_word` in `text_runs.rs`.
const WORD_BREAKS = /[\s\-/([{\u2013\u2014\u2018\u201a\u201c\u201e\u00ab"]/u;

/**
 * The ranges as the page writes them: capitalized words become single capital letters, at the same places the
 * engine puts them. Browsers do not agree on where a word starts; this decides it for them.
 */
export function drawnRuns(characters: string, runs: readonly StyledRange[]): StyledRange[] {
  if (!runs.some((run) => run.case === "title")) return [...runs];
  const letters = [...characters];
  const out: StyledRange[] = [];
  for (const run of runs) {
    if (run.case !== "title") {
      out.push(run);
      continue;
    }
    const { case: _title, ...rest } = run;
    for (let at = run.start; at < run.end; at += 1) {
      const starts = at === 0 || WORD_BREAKS.test(letters[at - 1] ?? " ");
      const capital = starts && /\p{L}/u.test(letters[at] ?? "");
      out.push({ ...rest, start: at, end: at + 1, ...(capital ? { case: "upper" as const } : {}) });
    }
  }
  return normalizeRuns(out);
}

// ── Faces ────────────────────────────────────────────────────────────────────

const ITALIC_NAME = /\s(?:italic|oblique)$/i;

/** Whether a family is one of italic files: a project keeps them as families of their own. */
export function isItalicFamily(family: string): boolean {
  return ITALIC_NAME.test(family);
}

/**
 * The family that has the italic (or the upright) of `family`; undefined: there is no such face, and nothing may
 * be slanted in its place. The engine ships no italic.
 */
export function italicFamily(family: string, italic: boolean, fonts?: readonly ProjectFont[]): string | undefined {
  if (isItalicFamily(family) === italic) return family;
  const plain = family.replace(/ \(project\)$/i, "");
  const wanted = italic
    ? [`${family} Italic`, `${family} Oblique`, `${plain} Italic`, `${plain} Oblique`]
    : [family.replace(ITALIC_NAME, ""), `${family.replace(ITALIC_NAME, "")} (project)`];
  for (const name of wanted) {
    const key = name.toLowerCase();
    const found = fonts?.find((font) => font.family.toLowerCase() === key);
    if (found) return found.family;
    if (!italic && styleFace({ font_family: name, font_weight: 400 })) return name;
  }
  return undefined;
}

/** The family and weight a text is set in before any range: its text style, else its own face. */
export interface BaseFace {
  family: string;
  weight: number;
}

export interface RunFace {
  /** Undefined: the face of the text, or one that is not there. */
  face?: DrawnFace;
  /** The range asks for an italic (or upright) that the family does not have. */
  italicMissing?: boolean;
  /** The range names a family that is neither bundled nor in the project. */
  familyMissing?: boolean;
}

/** The face a range is drawn with. Without a family, weight or italic of its own it is that of the text. */
export function runFace(style: TextRunStyle, base: BaseFace, fonts?: readonly ProjectFont[]): RunFace {
  if (style.font_family === undefined && style.font_weight === undefined && style.italic === undefined) return {};
  let family = style.font_family ?? base.family;
  const weight = style.font_weight ?? base.weight;
  let italicMissing = false;
  if (style.italic !== undefined) {
    const found = italicFamily(family, style.italic, fonts);
    if (found === undefined) italicMissing = true;
    else family = found;
  }
  // A range names a bundled family by its name or by the id of a face; `styleFace` knows Inter and the ids.
  const named = BUNDLED_FACES.find((face) => face.family.toLowerCase() === family.trim().toLowerCase());
  const face = styleFace({ font_family: named && !isInter(family) ? named.id : family, font_weight: weight }, fonts);
  const bundled = bundledFace(face?.id);
  return {
    ...(face ? { face: bundled ?? face } : { familyMissing: true }),
    ...(italicMissing ? { italicMissing } : {}),
  };
}

/** The family and weight of a text before its ranges. `typography` is its text style, when it has one. */
export function baseFace(
  text: { font_id?: string },
  typography: { font_family: string; font_weight: number } | null | undefined,
  fonts?: readonly ProjectFont[],
): BaseFace {
  const drawn = drawnFace(text, typography, fonts);
  return { family: drawn?.family ?? typography?.font_family ?? "Inter", weight: typography?.font_weight ?? drawn?.weight ?? 400 };
}

/** Why a range of this text must not get `style`; null: its face is there. */
export function runFaceIssue(
  style: TextRunStyle,
  text: { font_id?: string },
  typography: { font_family: string; font_weight: number } | null | undefined,
  fonts?: readonly ProjectFont[],
): string | null {
  const base = baseFace(text, typography, fonts);
  const found = runFace(style, base, fonts);
  const family = style.font_family ?? base.family;
  if (found.familyMissing && style.font_family !== undefined) return `there is no typeface named "${family}" in the project`;
  if (found.italicMissing) return `"${family}" has no ${style.italic ? "italic" : "upright face"}, and no slanted copy is made`;
  return null;
}

// ── Where ranges are kept ────────────────────────────────────────────────────

const holdsRuns = (text: unknown): boolean => isRecord(text) && runsShaped(text["runs"]) && text["runs"].length > 0;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const inProperties = (properties: unknown): boolean => isRecord(properties) && Object.values(properties).some(holdsRuns);

/** Whether a raw layer needs the feature: its own text or an override on it has ranges. */
export function nodeUsesTextRuns(node: Record<string, unknown>): boolean {
  return holdsRuns(node["text"]) || inProperties(node["overrides"]);
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesTextRuns(component: Record<string, unknown>): boolean {
  return (
    list(component["variants"]).some((variant) => isRecord(variant) && inProperties(variant["properties"])) ||
    list(component["properties"]).some((property) => isRecord(property) && holdsRuns(property["default"]))
  );
}

/**
 * Why a raw `text` value must not be loaded or written, by its ranges or its list items; null: it may.
 */
export function textRunsIssue(text: unknown): string | null {
  const other = textListsIssue(text);
  if (other) return other;
  if (!isRecord(text) || !runsShaped(text["runs"]) || typeof text["characters"] !== "string") return null;
  return runsError(text["runs"], text["characters"]);
}

/** A copy of `text` with the ranges `runs`, or without the key when there are none. */
export function withRuns<T extends TextBody>(text: T, runs: readonly StyledRange[]): T {
  const next = { ...text } as T & { runs?: StyledRange[] };
  if (runs.length === 0) delete next.runs;
  else next.runs = runs as StyledRange[];
  return next;
}

/** Why the ranges a layer holds, in its text or in an override, must not be loaded or written. */
export function nodeRunsIssue(node: Record<string, unknown>): string | null {
  const own = textRunsIssue(node["text"]);
  return own ?? propertiesRunsIssue(node["overrides"]);
}

/** The same for what a component holds apart from its layers. */
export function componentRunsIssue(component: Record<string, unknown>): string | null {
  for (const variant of list(component["variants"])) {
    const issue = isRecord(variant) ? propertiesRunsIssue(variant["properties"]) : null;
    if (issue) return issue;
  }
  for (const property of list(component["properties"])) {
    const issue = isRecord(property) ? textRunsIssue(property["default"]) : null;
    if (issue) return issue;
  }
  return null;
}

function propertiesRunsIssue(properties: unknown): string | null {
  if (!isRecord(properties)) return null;
  for (const value of Object.values(properties)) {
    const issue = textRunsIssue(value);
    if (issue) return issue;
  }
  return null;
}
