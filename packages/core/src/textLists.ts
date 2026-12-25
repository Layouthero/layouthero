// Bulleted and numbered lists of a text layer (`text.lists.1`).
//
// `characters` stays the plain text; `list_items` says which of its paragraphs (what stands between line feeds)
// are items. The list is sparse and in one normal form: a file in another form is refused, and every command
// writes this one. Rules: docs/production-plan/evidence/V5-F03/DESIGN.md. Mirrors `text_lists.rs`; both are
// tested with `__fixtures__/text-lists-cases.json`.

export const TEXT_LISTS_FEATURE = "text.lists.1";
export const MAX_LIST_LEVEL = 4;
export const MAX_LIST_ITEMS_PER_TEXT = 1000;
export const MAX_LIST_ITEMS_PER_DOCUMENT = 20_000;
export const MAX_LIST_START = 100_000;
export const MAX_BULLET_CHARS = 4;
export const MAX_AFFIX_CHARS = 8;
/** The bullet of each level when a list says none. */
const BULLETS = ["•", "◦", "▪"];
const BEFORE_MARKER_EM = 0.6;
const AROUND_MARKER_EM = 0.4;
const LEAST_INDENT_EM = 1.5;

export type TextListKind = "bullet" | "number";

export interface TextListItem {
  /** Number of the paragraph, from 0. */
  paragraph: number;
  kind: TextListKind;
  /** 0 to 4; left out: 0. */
  level?: number;
  /** Numbers only: the number of the first item; left out: 1. */
  start?: number;
  /** Bullets only: the sign; left out: that of the level. */
  bullet?: string;
  /** Numbers only: what stands before and after the number; left out: nothing, and a full stop. */
  prefix?: string;
  suffix?: string;
}

/** What `FormatList` says about its paragraphs: a key left out is left as it is, `null` puts the default back. */
export interface TextListFormat {
  kind?: TextListKind;
  level?: number;
  start?: number | null;
  bullet?: string | null;
  prefix?: string | null;
  suffix?: string | null;
}

/** What one whole list shares; the first of its items says it. */
const SHARED = ["start", "bullet", "prefix", "suffix"] as const;
const OF_KIND: Record<TextListKind, readonly (typeof SHARED)[number][]> = { bullet: ["bullet"], number: ["start", "prefix", "suffix"] };
const FORMAT_KEYS = ["kind", "level", ...SHARED];
const ITEM_KEYS = ["paragraph", "kind", "level", ...SHARED];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isInteger = (value: unknown, from: number, to: number) => Number.isInteger(value) && (value as number) >= from && (value as number) <= to;
/** Characters without controls and line breaks, `from` to `to` of them. */
const isSign = (value: unknown, from: number, to: number) =>
  typeof value === "string" && !/[\p{Cc}\u2028\u2029]/u.test(value) && [...value].length >= from && [...value].length <= to;

const CHECKS: Record<"kind" | "level" | (typeof SHARED)[number], (value: unknown) => boolean> = {
  kind: (value) => value === "bullet" || value === "number",
  level: (value) => isInteger(value, 0, MAX_LIST_LEVEL),
  start: (value) => isInteger(value, 0, MAX_LIST_START),
  bullet: (value) => isSign(value, 1, MAX_BULLET_CHARS),
  prefix: (value) => isSign(value, 0, MAX_AFFIX_CHARS),
  suffix: (value) => isSign(value, 0, MAX_AFFIX_CHARS),
};

export const paragraphCount = (characters: string): number => characters.split("\n").length;

const bulletOfLevel = (level: number) => BULLETS[level % BULLETS.length]!;

const defaultOf = (key: (typeof SHARED)[number], level: number): string | number =>
  key === "start" ? 1 : key === "bullet" ? bulletOfLevel(level) : key === "prefix" ? "" : ".";

/** Whether a raw value has the form of list items, so that it must be in normal form or refused. */
export const listItemsShaped = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.length > 0 && value.every((item) => isRecord(item) && isInteger(item["paragraph"], 0, Number.MAX_SAFE_INTEGER));

type RawText = { characters?: unknown; list_items?: unknown } | null | undefined;

/** The list items the text is drawn with: none unless they are in their normal form. */
export function listItemsOf(body: RawText): TextListItem[] {
  const items = body?.list_items;
  return listItemsShaped(items) && typeof body!.characters === "string" && listItemsError(items, body!.characters) === null
    ? (items as unknown as TextListItem[])
    : [];
}

/** Why the list items of a raw `text` value must not be loaded or written; a value of another form is let be. */
export function textListsIssue(text: unknown): string | null {
  if (!isRecord(text) || !listItemsShaped(text["list_items"]) || typeof text["characters"] !== "string") return null;
  return listItemsError(text["list_items"], text["characters"]);
}

/**
 * Moves the items of `before` to the characters of `next` unless the write brings its own: leaving the key out
 * keeps them, an empty list or `null` takes them away.
 */
export function keepListItems(before: RawText, next: { characters: string; list_items?: unknown }): void {
  const given = next.list_items;
  if (given === null || (Array.isArray(given) && given.length === 0)) {
    delete next.list_items;
    return;
  }
  const old = listItemsOf(before);
  if (old.length === 0 || (given !== undefined && JSON.stringify(given) !== JSON.stringify(before!.list_items))) return;
  const moved = carryListItems(before!.characters as string, next.characters, old);
  if (moved.length === 0) delete next.list_items;
  else next.list_items = moved;
}

/** The items of a list of one level and kind, up to a shallower item or a plain paragraph. */
function listsOf<T extends { paragraph: number; kind: TextListKind; level?: number }>(items: readonly T[]): T[][] {
  const lists: T[][] = [];
  const open: (T[] | undefined)[] = [];
  let previous = -2;
  for (const item of items) {
    const level = item.level ?? 0;
    if (item.paragraph !== previous + 1) open.length = 0;
    previous = item.paragraph;
    open.length = Math.min(open.length, level + 1);
    const found = open[level];
    if (found && found[0]!.kind === item.kind) found.push(item);
    else lists.push((open[level] = [item]));
  }
  return lists;
}

/** Sorted items with levels no deeper than the rules allow. */
function clamped(items: readonly TextListItem[], paragraphs: number): TextListItem[] {
  const byParagraph = new Map<number, TextListItem>();
  for (const item of items) if (item.paragraph >= 0 && item.paragraph < paragraphs) byParagraph.set(item.paragraph, item);
  const out: TextListItem[] = [];
  for (const item of [...byParagraph.values()].sort((a, b) => a.paragraph - b.paragraph)) {
    const above = out.at(-1);
    const deepest = above && above.paragraph === item.paragraph - 1 ? (above.level ?? 0) + 1 : 0;
    out.push({ ...item, level: Math.min(item.level ?? 0, deepest, MAX_LIST_LEVEL) });
  }
  return out;
}

/** The normal form of `items` over a text of `paragraphs` paragraphs. */
export function normalizeListItems(items: readonly TextListItem[], paragraphs: number): TextListItem[] {
  const out = clamped(items, paragraphs);
  for (const list of listsOf(out)) {
    const first = list[0]!;
    for (const item of list) {
      for (const key of SHARED) {
        const value = OF_KIND[item.kind].includes(key) ? first[key] : undefined;
        if (value === undefined || value === defaultOf(key, item.level!)) delete item[key];
        else item[key] = value as never;
      }
    }
  }
  return out.map((item) => {
    const { paragraph, kind, level, ...rest } = item;
    return { paragraph, kind, ...(level ? { level } : {}), ...rest };
  });
}

/** Why `items` is not the normal form of list items over `characters`; null: it is. */
export function listItemsError(items: unknown, characters: string): string | null {
  if (!Array.isArray(items) || items.length === 0) return "text.list_items must be a list of items";
  if (items.length > MAX_LIST_ITEMS_PER_TEXT) return `text.list_items has more than ${MAX_LIST_ITEMS_PER_TEXT} items`;
  const paragraphs = paragraphCount(characters);
  for (const [index, item] of items.entries()) {
    const at = `text.list_items[${index}]`;
    if (!isRecord(item)) return `${at} must be an object`;
    if (!isInteger(item["paragraph"], 0, paragraphs - 1)) return `${at}.paragraph must be a paragraph of the text`;
    if (!CHECKS.kind(item["kind"])) return `${at}.kind must be bullet or number`;
    for (const [key, value] of Object.entries(item)) {
      if (!ITEM_KEYS.includes(key)) return `${at}.${key} is not a part of a list item this version knows`;
      if (key !== "paragraph" && !CHECKS[key as keyof typeof CHECKS](value)) return `${at}.${key} is not valid`;
    }
  }
  const given = items as TextListItem[];
  const normal = normalizeListItems(given, paragraphs);
  const same = normal.length === given.length && normal.every((item, index) => sameItem(item, given[index]!));
  return same ? null : "text.list_items is not in its normal form (order, levels, one start and sign per list, no defaults)";
}

const sameItem = (a: TextListItem, b: TextListItem) =>
  ITEM_KEYS.every((key) => a[key as keyof TextListItem] === b[key as keyof TextListItem]);

/** Why `list` may not be what `FormatList` says; null: it may. */
export function listFormatError(list: unknown): string | null {
  if (list === null) return null;
  if (!isRecord(list)) return "list must be an object or null";
  for (const [key, value] of Object.entries(list)) {
    if (!FORMAT_KEYS.includes(key)) return `list.${key} is not a part of a list this version knows`;
    const clears = value === null && (SHARED as readonly string[]).includes(key);
    if (!clears && value !== undefined && !CHECKS[key as keyof typeof CHECKS](value)) return `list.${key} is not valid`;
  }
  return null;
}

/**
 * The items after the paragraphs `from` to `to` (not included) were made what `list` says; `null`: plain text.
 * A start and the signs belong to a whole list, so they reach every item of the lists the named ones are in.
 */
export function formatList(
  characters: string,
  items: readonly TextListItem[],
  from: number,
  to: number,
  list: TextListFormat | null,
): TextListItem[] {
  const paragraphs = paragraphCount(characters);
  const byParagraph = new Map(items.map((item) => [item.paragraph, { ...item }]));
  const named = (paragraph: number) => paragraph >= from && paragraph < to;
  for (let paragraph = Math.max(0, from); paragraph < Math.min(to, paragraphs); paragraph += 1) {
    if (list === null) {
      byParagraph.delete(paragraph);
      continue;
    }
    const item: TextListItem = byParagraph.get(paragraph) ?? { paragraph, kind: list.kind ?? "bullet" };
    // No deeper than one below the item above; an item of another kind or level leaves what its old list said.
    const above = byParagraph.get(paragraph - 1);
    const level = list.level === undefined ? (item.level ?? 0) : Math.min(list.level, above ? (above.level ?? 0) + 1 : 0);
    if ((list.kind !== undefined && list.kind !== item.kind) || level !== (item.level ?? 0)) {
      for (const key of SHARED) delete item[key];
    }
    if (list.kind !== undefined) item.kind = list.kind;
    item.level = level;
    byParagraph.set(paragraph, item);
  }
  const next = clamped([...byParagraph.values()], paragraphs);
  if (list !== null) {
    for (const group of listsOf(next)) {
      if (!group.some((item) => named(item.paragraph))) continue;
      for (const key of SHARED) {
        const value = list[key];
        if (value === undefined) continue;
        for (const item of group) {
          if (value === null) delete item[key];
          else item[key] = value as never;
        }
      }
    }
  }
  return normalizeListItems(next, paragraphs);
}

/** Line feeds of `text` before `end`. */
function feeds(text: string, from: number, to: number): number {
  let count = 0;
  for (let at = from; at < to; at += 1) if (text[at] === "\n") count += 1;
  return count;
}

/**
 * The one piece in which two texts differ: `removed` letters at `at` became `inserted` ones. A piece that was only
 * removed or only added has several places when letters repeat; whole lines are preferred for a removal, and
 * the end of a line above for an addition.
 */
function change(before: string, after: string): { at: number; removed: number; inserted: number } {
  const limit = Math.min(before.length, after.length);
  let at = 0;
  while (at < limit && before[at] === after[at]) at += 1;
  let suffix = 0;
  while (suffix < limit - at && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
  const removed = before.length - at - suffix;
  const inserted = after.length - at - suffix;
  if (inserted === 0 && removed > 0) {
    // From the last place to the first: the same letters are gone wherever the window stands.
    for (let start = at; start >= 0; start -= 1) {
      if ((start === 0 || before[start - 1] === "\n") && before[start + removed - 1] === "\n") return { at: start, removed, inserted };
      if (start === 0 || before[start - 1] !== before[start + removed - 1]) break;
    }
  } else if (removed === 0 && inserted > 0) {
    // As far to the left as the same text comes out: a new line then follows the one above it.
    let piece = after.slice(at, at + inserted);
    while (at > 0 && before[at - 1] === piece[piece.length - 1]) {
      piece = before[at - 1]! + piece.slice(0, -1);
      at -= 1;
    }
  }
  return { at, removed, inserted };
}

/** The items after the characters changed from `before` to `after`. */
export function carryListItems(before: string, after: string, items: readonly TextListItem[]): TextListItem[] {
  return carried(before, after, items, () => change(before, after));
}

/** The items after `removed` UTF-16 units at `at` were replaced: an editor knows where its edit was. */
export function spliceListItems(before: string, at: number, removed: number, added: string, items: readonly TextListItem[]): TextListItem[] {
  const after = before.slice(0, at) + added + before.slice(at + removed);
  return carried(before, after, items, () => ({ at, removed, inserted: added.length }));
}

function carried(before: string, after: string, items: readonly TextListItem[], where: () => ReturnType<typeof change>): TextListItem[] {
  if (items.length === 0) return [];
  const { at, removed, inserted } = where();
  if (feeds(before, at, at + removed) === feeds(after, at, at + inserted)) return normalizeListItems(items, paragraphCount(after));
  const paragraph = feeds(before, 0, at);
  const gone = feeds(before, at, at + removed);
  const piece = feeds(after, at, at + inserted);
  // A whole line removed with its feed takes its own item; the line that moves up keeps the one it had.
  const wholeLines = inserted === 0 && (at === 0 || before[at - 1] === "\n") && before[at + removed - 1] === "\n";
  const kept = wholeLines ? paragraph : paragraph + 1;
  const own = items.find((item) => item.paragraph === paragraph);
  const next: TextListItem[] = [];
  for (const item of items) {
    if (item.paragraph < kept) next.push({ ...item });
    else if (item.paragraph >= kept + gone) next.push({ ...item, paragraph: item.paragraph - gone + piece });
  }
  // The new paragraphs are like the one the change began in.
  if (own && !wholeLines) for (let added = 1; added <= piece; added += 1) next.push({ ...own, paragraph: paragraph + added });
  return normalizeListItems(next, paragraphCount(after));
}

/** The number or bullet of an item, and how far its list indents, in em of the text. */
export interface TextListMarker {
  marker: string;
  level: number;
  /** Indent of the item's own list; the lists around it add theirs. */
  indent: number;
  /** Which list of the text the item is in, counted from 0. */
  list: number;
  /** The number of the item; undefined for a bullet. */
  number?: number;
}

/** For each paragraph of a text its marker, or null where the paragraph is no item. */
export function listMarkers(items: readonly TextListItem[], paragraphs: number): (TextListMarker | null)[] {
  const out: (TextListMarker | null)[] = Array.from({ length: paragraphs }, () => null);
  for (const [list, group] of listsOf(items).entries()) {
    const markers = group.map((item, index) => {
      const level = item.level ?? 0;
      if (item.kind === "bullet") return { item, level, marker: item.bullet ?? bulletOfLevel(level) };
      const number = (item.start ?? 1) + index;
      return { item, level, number, marker: `${item.prefix ?? ""}${number}${item.suffix ?? "."}` };
    });
    const letters = Math.max(...markers.map(({ marker }) => [...marker].length));
    const indent = Math.max(LEAST_INDENT_EM, Math.round((BEFORE_MARKER_EM * letters + AROUND_MARKER_EM) * 10) / 10);
    for (const { item, ...marker } of markers) if (item.paragraph < paragraphs) out[item.paragraph] = { ...marker, indent, list };
  }
  return out;
}

/**
 * For each paragraph that is an item: its marker and how many em its text starts further in, the lists around it
 * included. Hanging bullets take the indent of the outermost list off. The engine says the same
 * (`list_places` of `text_lists.rs`).
 */
export function listPlaces(items: readonly TextListItem[], paragraphs: number, hanging: boolean): ({ marker: string; level: number; indent: number } | null)[] {
  let around: number[] = [];
  return listMarkers(items, paragraphs).map((item) => {
    if (!item) {
      around = [];
      return null;
    }
    around.length = item.level;
    const indent = (around.at(-1) ?? 0) + item.indent;
    around.push(indent);
    return { marker: item.marker, level: item.level, indent: Math.round((indent - (hanging ? around[0]! : 0)) * 10) / 10 };
  });
}
