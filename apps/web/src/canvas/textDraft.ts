// What the editor of a text with styles holds while the user writes, and what each action does to it. Positions
// count characters (code points), as `text.runs` does.
import {
  MAX_RUNS_PER_TEXT,
  baseFace,
  charLength,
  MAX_LIST_LEVEL,
  MAX_LIST_START,
  carryListItems,
  charToUtf16,
  formatList,
  formatRuns,
  isItalicFamily,
  linkError,
  normalizeListItems,
  paragraphCount,
  reconcileRuns,
  runFace,
  spliceListItems,
  spliceRuns,
  textSegments,
  tidyRuns,
  utf16ToChar,
  wholeCharacters,
  type ProjectFont,
  type StyledRange,
  type TextCase,
  type TextColor,
  type TextFormat,
  type TextListFormat,
  type TextListItem,
  type TextPosition,
  type TextRunStyle,
} from "@layouthero/core";

export interface TextDraft {
  characters: string;
  runs: StyledRange[];
  /** The paragraphs that are list items (`text.lists.1`); absent: none. */
  items?: TextListItem[];
}

export interface TextSelection {
  start: number;
  end: number;
}

/** The face the text is set in before any range, and what else there is to choose from. */
export interface DraftFaces {
  text: { font_id?: string };
  typography: { font_family: string; font_weight: number } | null;
  fonts?: readonly ProjectFont[] | undefined;
}

/** `characters` of the draft from `start` to `end` replaced by `inserted`. */
export function replaceRange(draft: TextDraft, start: number, end: number, inserted: string): TextDraft {
  const characters =
    draft.characters.slice(0, charToUtf16(draft.characters, start)) + inserted + draft.characters.slice(charToUtf16(draft.characters, end));
  const runs = spliceRuns(draft.runs, start, end - start, charLength(inserted));
  const from = charToUtf16(draft.characters, start);
  const items = spliceListItems(draft.characters, from, charToUtf16(draft.characters, end) - from, inserted, draft.items ?? []);
  return withItems({ characters, runs: tidyRuns(characters, runs) }, items);
}

/** A draft with these list items; none leaves the key out. */
export function withItems(draft: TextDraft, items: TextListItem[]): TextDraft {
  const { items: _, ...rest } = draft;
  return items.length > 0 ? { ...rest, items } : rest;
}

/** The draft after the browser changed the characters on its own (IME, dictation). */
export function changedCharacters(draft: TextDraft, characters: string): TextDraft {
  const runs = tidyRuns(characters, reconcileRuns(draft.characters, characters, draft.runs));
  return withItems({ characters, runs }, carryListItems(draft.characters, characters, draft.items ?? []));
}

export function formatDraft(draft: TextDraft, selection: TextSelection, format: TextFormat): TextDraft {
  const [start, end] = wholeCharacters(draft.characters, selection.start, selection.end);
  return { ...draft, runs: formatRuns(draft.characters, draft.runs, start, end, format) };
}

// ── Lists ────────────────────────────────────────────────────────────────────

/** The paragraph of a caret and where it begins and ends, in characters. */
export function paragraphAt(characters: string, position: number): { paragraph: number; start: number; end: number } {
  const at = charToUtf16(characters, position);
  const before = characters.slice(0, at);
  const from = before.lastIndexOf("\n") + 1;
  const feed = characters.indexOf("\n", at);
  return {
    paragraph: before.split("\n").length - 1,
    start: utf16ToChar(characters, from),
    end: utf16ToChar(characters, feed < 0 ? characters.length : feed),
  };
}

const itemOf = (draft: TextDraft, paragraph: number) => draft.items?.find((item) => item.paragraph === paragraph);

/** The draft with the paragraphs `from` to `to` (included) made what `list` says; null: plain text. */
export function listDraft(draft: TextDraft, from: number, to: number, list: TextListFormat | null): TextDraft {
  return withItems(draft, formatList(draft.characters, draft.items ?? [], from, to + 1, list));
}

/** One level up, or out of the list from the outermost one. */
function outdented(draft: TextDraft, paragraph: number, level: number): TextDraft {
  return listDraft(draft, paragraph, paragraph, level > 0 ? { level: level - 1 } : null);
}

/** Enter in an empty item leaves its level instead of making another one; null: an ordinary Enter. */
export function enterInList(draft: TextDraft, selection: TextSelection): TextDraft | null {
  if (selection.start !== selection.end) return null;
  const { paragraph, start, end } = paragraphAt(draft.characters, selection.start);
  const item = itemOf(draft, paragraph);
  return item && start === end ? outdented(draft, paragraph, item.level ?? 0) : null;
}

/** Backspace at the start of an item leaves its level instead of joining the line above; null: an ordinary one. */
export function backspaceInList(draft: TextDraft, selection: TextSelection): TextDraft | null {
  if (selection.start !== selection.end) return null;
  const { paragraph, start } = paragraphAt(draft.characters, selection.start);
  const item = itemOf(draft, paragraph);
  return item && selection.start === start ? outdented(draft, paragraph, item.level ?? 0) : null;
}

/**
 * Tab and Shift+Tab move the items of the selection a level; null: the key leaves the field, as outside a list
 * and on Shift+Tab in the outermost level.
 */
export function tabInList(draft: TextDraft, selection: TextSelection, outward: boolean): TextDraft | null {
  const first = paragraphAt(draft.characters, selection.start).paragraph;
  const last = paragraphAt(draft.characters, selection.end).paragraph;
  const levels = (draft.items ?? [])
    .filter((item) => item.paragraph >= first && item.paragraph <= last)
    .map((item) => ({ paragraph: item.paragraph, level: item.level ?? 0 }));
  if (levels.length === 0 || (outward && levels.every((item) => item.level === 0))) return null;
  return levels.reduce(
    (next, { paragraph, level }) =>
      listDraft(next, paragraph, paragraph, { level: Math.max(0, Math.min(MAX_LIST_LEVEL, level + (outward ? -1 : 1))) }),
    draft,
  );
}

/**
 * The pasted items, placed on the paragraphs the pasted text made: `draft` holds it already, from `at` on. The
 * first pasted paragraph takes its item only at the start of a line, an empty last one none.
 */
export function pasteItems(draft: TextDraft, at: number, pasted: string, items: readonly TextListItem[]): TextDraft {
  const { paragraph, start } = paragraphAt(draft.characters, at);
  const pieces = pasted.split("\n");
  const taken = (index: number) => (index > 0 || at === start) && (index < pieces.length - 1 || pieces[index] !== "");
  const next = new Map((draft.items ?? []).map((item) => [item.paragraph, item]));
  pieces.forEach((_, index) => {
    if (!taken(index)) return;
    const item = items.find((one) => one.paragraph === index);
    if (item) next.set(paragraph + index, { ...item, paragraph: paragraph + index });
    else next.delete(paragraph + index);
  });
  return withItems(draft, normalizeListItems([...next.values()], paragraphCount(draft.characters)));
}

/**
 * "- ", "* " or "3. " typed at the start of a plain paragraph starts a list: the draft without those signs.
 * `selection` is the caret right after the space. Null: nothing to make.
 */
export function autoList(draft: TextDraft, selection: TextSelection): { draft: TextDraft; selection: TextSelection } | null {
  if (selection.start !== selection.end) return null;
  const { paragraph, start } = paragraphAt(draft.characters, selection.start);
  if (itemOf(draft, paragraph)) return null;
  const typed = draft.characters.slice(charToUtf16(draft.characters, start), charToUtf16(draft.characters, selection.start));
  const found = /^(?:[-*]|(\d{1,6})\.) $/.exec(typed);
  if (!found || (found[1] !== undefined && Number(found[1]) > MAX_LIST_START)) return null;
  const without = replaceRange(draft, start, selection.start, "");
  const list: TextListFormat = found[1] === undefined ? { kind: "bullet" } : { kind: "number", start: Number(found[1]) };
  return { draft: listDraft(without, paragraph, paragraph, list), selection: { start, end: start } };
}

/** Removes every style and the link of the selection. */
export const CLEAR_FORMAT: TextFormat = {
  font_family: null,
  font_weight: null,
  italic: null,
  font_size: null,
  color: null,
  underline: null,
  strikethrough: null,
  case: null,
  position: null,
  underline_thickness: null,
  underline_offset: null,
  underline_color: null,
  link: null,
};

/** The style the next letter typed at `position` takes: that of the letter before it, without its link. */
export function caretStyle(draft: TextDraft, position: number): TextRunStyle {
  const at = Math.max(0, position - 1);
  const run = draft.runs.find((item) => item.start <= at && at < item.end);
  if (!run) return {};
  const { start: _start, end: _end, link: _link, ...style } = run;
  return style;
}

/** The styles of the selected characters, piece by piece; a piece without one says nothing. */
function selected(draft: TextDraft, { start, end }: TextSelection): TextRunStyle[] {
  if (start === end) return [caretStyle(draft, start)];
  return textSegments(draft.characters, draft.runs)
    .filter((segment) => segment.start < end && segment.end > start)
    .map((segment) => segment.style ?? {});
}

const same = <T>(values: T[]): T | "mixed" => (values.every((value) => JSON.stringify(value) === JSON.stringify(values[0])) ? values[0]! : "mixed");

export interface SelectionLook {
  family: string | "mixed";
  weight: number | "mixed";
  italic: boolean;
  /** Undefined: the size of the text. */
  size: number | undefined | "mixed";
  color: TextColor | undefined | "mixed";
  underline: boolean;
  strikethrough: boolean;
  case: TextCase | undefined | "mixed";
  position: TextPosition | undefined | "mixed";
  /** Undefined: as the size of the letters says. */
  underlineThickness: number | undefined | "mixed";
  underlineOffset: number | undefined | "mixed";
  underlineColor: TextColor | undefined | "mixed";
  link: string | undefined | "mixed";
  /** Whether any selected character has a style of its own. */
  styled: boolean;
}

/** What the style bar shows for a selection. */
export function selectionLook(draft: TextDraft, selection: TextSelection, faces: DraftFaces): SelectionLook {
  const styles = selected(draft, selection);
  const base = baseFace(faces.text, faces.typography, faces.fonts);
  return {
    family: same(styles.map((style) => runFace(style, base, faces.fonts).face?.family ?? base.family)),
    weight: same(styles.map((style) => style.font_weight ?? base.weight)),
    italic: styles.length > 0 && styles.every((style) => style.italic ?? isItalicFamily(style.font_family ?? base.family)),
    size: same(styles.map((style) => style.font_size)),
    color: same(styles.map((style) => style.color)),
    underline: styles.length > 0 && styles.every((style) => style.underline),
    strikethrough: styles.length > 0 && styles.every((style) => style.strikethrough),
    case: same(styles.map((style) => style.case)),
    position: same(styles.map((style) => style.position)),
    underlineThickness: same(styles.map((style) => style.underline_thickness)),
    underlineOffset: same(styles.map((style) => style.underline_offset)),
    underlineColor: same(styles.map((style) => style.underline_color)),
    link: same(styles.map((style) => style.link)),
    styled: styles.some((style) => Object.keys(style).length > 0),
  };
}

/**
 * What Bold, Italic or Underline writes. Turned off, a key is removed when the text itself is not bold or italic,
 * so "on, off" gives the text back as it was, also for one set in Light or Medium.
 */
export function toggleFormat(
  draft: TextDraft,
  selection: TextSelection,
  command: "bold" | "italic" | "underline",
  faces: DraftFaces,
  /** Left out: the other of what the selection is now. */
  wanted?: boolean,
): TextFormat {
  const look = selectionLook(draft, selection, faces);
  const base = baseFace(faces.text, faces.typography, faces.fonts);
  if (command === "underline") return { underline: wanted ?? !look.underline };
  if (command === "bold") {
    const own = base.weight >= 600;
    const on = wanted ?? !(look.weight !== "mixed" && look.weight >= 600);
    return { font_weight: on ? (own ? null : 700) : own ? 400 : null };
  }
  const own = isItalicFamily(base.family);
  // A range that names an italic family stays italic without the key.
  const named = selected(draft, selection).some((style) => style.font_family !== undefined && isItalicFamily(style.font_family));
  return { italic: (wanted ?? !look.italic) ? (own ? null : true) : own || named ? false : null };
}

export type FormatRefusal = { reason: "italic" | "upright" | "typeface"; family: string } | { reason: "link" | "tooMany" };

/** Why `format` cannot be given to the selection; null: it can. Nothing is ever slanted in place of an italic. */
export function formatRefusal(draft: TextDraft, selection: TextSelection, format: TextFormat, faces: DraftFaces): FormatRefusal | null {
  if (typeof format.link === "string" && linkError(format.link) !== null) return { reason: "link" };
  const base = baseFace(faces.text, faces.typography, faces.fonts);
  if (format.font_family != null || format.italic != null) {
    for (const style of selected(draft, selection)) {
      const next: TextRunStyle = { ...style };
      if (format.font_family != null) next.font_family = format.font_family;
      if (format.italic != null) next.italic = format.italic;
      const found = runFace(next, base, faces.fonts);
      const family = next.font_family ?? base.family;
      if (found.familyMissing) return { reason: "typeface", family };
      if (found.italicMissing) return { reason: next.italic ? "italic" : "upright", family };
    }
  }
  return formatDraft(draft, selection, format).runs.length > MAX_RUNS_PER_TEXT ? { reason: "tooMany" } : null;
}

export interface DraftState {
  draft: TextDraft;
  selection: TextSelection;
}

/** Undo and redo of one editing session. Letters typed one after another are one step. */
export class DraftHistory {
  private past: DraftState[] = [];
  private future: DraftState[] = [];
  private merging: string | null = null;

  /** `before` is what an edit starts from. Edits with the same non-null `merge` in a row are one step. */
  record(before: DraftState, merge: string | null = null): void {
    if (merge === null || merge !== this.merging) this.past.push(before);
    this.merging = merge;
    this.future = [];
  }

  /** The user moved on: the next edit is a step of its own. */
  settle(): void {
    this.merging = null;
  }

  undo(current: DraftState): DraftState | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(current);
    this.merging = null;
    return previous;
  }

  redo(current: DraftState): DraftState | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    this.merging = null;
    return next;
  }
}
