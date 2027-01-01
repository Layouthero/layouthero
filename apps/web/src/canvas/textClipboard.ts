// Copy and paste of letters with their styles and list items. Our own kinds carry them as the document keeps
// them; of a page from elsewhere only bold, italic, lines, superscript, subscript, safe links and lists are taken.
// The characters always come from the plain text of the clipboard, less the markers a page wrote into it.
import {
  LINE_BREAK,
  MAX_LIST_ITEMS_PER_TEXT,
  MAX_LIST_LEVEL,
  MAX_LIST_START,
  MAX_RUNS_PER_TEXT,
  charLength,
  parseLinkTarget,
  listItemsError,
  listItemsShaped,
  normalizeListItems,
  paragraphCount,
  runsShaped,
  textFormatError,
  textSegments,
  utf16ToChar,
  type StyledRange,
  type TextListItem,
  type TextRunStyle,
} from "@layouthero/core";
import { paragraphAt, type TextDraft, type TextSelection } from "./textDraft.ts";

export const STYLED_TEXT_KIND = "application/x-layouthero-text";
/** Which line feeds of the plain text are forced breaks inside a paragraph, by their character positions. */
export const BREAKS_KIND = "application/x-layouthero-breaks";
/** The list items of the copied paragraphs, counted from the first one. */
export const LISTS_KIND = "application/x-layouthero-lists";

/** The selected letters for the clipboard: as plain text, and with their ranges for another of our texts. */
export function writeStyled(data: DataTransfer, draft: TextDraft, { start, end }: TextSelection): void {
  const text = [...draft.characters].slice(start, end).join("");
  const runs = draft.runs
    .filter((run) => run.start < end && run.end > start)
    .map((run) => ({ ...run, start: Math.max(run.start, start) - start, end: Math.min(run.end, end) - start }));
  // Other programs get an ordinary line break where the text has a forced one.
  data.setData("text/plain", text.replaceAll(LINE_BREAK, "\n"));
  const breaks = [...text].flatMap((letter, at) => (letter === LINE_BREAK ? [at] : []));
  if (breaks.length > 0) data.setData(BREAKS_KIND, JSON.stringify(breaks));
  if (runs.length > 0) data.setData(STYLED_TEXT_KIND, JSON.stringify(runs));
  const items = copiedItems(draft, { start, end });
  if (items.length > 0) data.setData(LISTS_KIND, JSON.stringify(items));
}

/** The items of the paragraphs that were copied; the first one only when it was copied whole. */
function copiedItems(draft: TextDraft, { start, end }: TextSelection): TextListItem[] {
  const first = paragraphAt(draft.characters, start);
  const last = paragraphAt(draft.characters, end).paragraph;
  const whole = start === first.start && end >= first.end;
  return (draft.items ?? [])
    .filter((item) => item.paragraph <= last && item.paragraph >= first.paragraph + (whole ? 0 : 1))
    .map((item) => ({ ...item, paragraph: item.paragraph - first.paragraph }));
}

export interface PastedText {
  text: string;
  runs: StyledRange[];
  items?: TextListItem[];
}

/**
 * What a paste brings; null: no text. `plain`: without the styles of where it was copied from. A tab, as between
 * the cells of a spreadsheet, comes as the space it is drawn as: one letter for one, so the ranges stay.
 */
export function readStyled(data: DataTransfer, plain: boolean): PastedText | null {
  const read = readWritten(data, plain);
  return read && { ...read, text: read.text.replaceAll("\t", " ") };
}

function readWritten(data: DataTransfer, plain: boolean): PastedText | null {
  const written = data.getData("text/plain").replace(/\r\n?/g, "\n");
  if (!written) return null;
  if (plain) return { text: written, runs: [] };
  let text = withBreaks(written, data.getData(BREAKS_KIND));
  const own = data.getData(STYLED_TEXT_KIND);
  const lists = data.getData(LISTS_KIND);
  const ownKind = own !== "" || lists !== "" || data.getData(BREAKS_KIND) !== "";
  const html = ownKind ? "" : data.getData("text/html");
  let items = lists ? ownItems(lists, text) : [];
  if (html) ({ text, items } = htmlList(html, text));
  const runs = own ? ownRuns(own, charLength(text)) : html ? htmlRuns(html, text) : [];
  return { text, runs: runs.length > MAX_RUNS_PER_TEXT ? [] : runs, ...(items.length > 0 ? { items } : {}) };
}

/** Items another of our editors wrote. Anything a command would refuse drops the list, not the letters. */
function ownItems(json: string, text: string): TextListItem[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!listItemsShaped(value) || value.length > MAX_LIST_ITEMS_PER_TEXT) return [];
  // A part of a list may begin deeper than a list may.
  const items = normalizeListItems(value as unknown as TextListItem[], paragraphCount(text));
  return items.length > 0 && listItemsError(items, text) === null ? items : [];
}

/** A bullet or a number a program writes before an item in the plain text. */
const WRITTEN_MARKER = /^[\t ]*(?:[•◦▪‣·*–-]|\d{1,6}[.)]|[a-z][.)])[\t ]+/u;
const collapsed = (text: string) => text.replace(/\s+/g, " ").trim();

/** The lists of a copied page as items of the lines of its plain text. */
function htmlList(html: string, text: string): { text: string; items: TextListItem[] } {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const lines = text.split("\n");
  const items: TextListItem[] = [];
  let line = 0;
  for (const element of body.querySelectorAll("li")) {
    const list = element.parentElement;
    const inside = element.cloneNode(true) as HTMLElement;
    for (const nested of inside.querySelectorAll("ul, ol")) nested.remove();
    // The beginning of the item is enough to find its line.
    const own = collapsed(inside.textContent ?? "").slice(0, 24);
    if (!own) continue;
    let found: string | undefined;
    for (; line < lines.length && found === undefined; line += 1) {
      const given = lines[line]!;
      if (collapsed(given).startsWith(own)) found = given.trimStart();
      else if (collapsed(given.replace(WRITTEN_MARKER, "")).startsWith(own)) found = given.replace(WRITTEN_MARKER, "");
    }
    if (found === undefined) break;
    lines[line - 1] = found;
    let level = -1;
    for (let at = element.parentElement; at; at = at.parentElement) if (at.tagName === "UL" || at.tagName === "OL") level += 1;
    const start = list?.tagName === "OL" ? Number(list.getAttribute("start") ?? 1) : 1;
    items.push({
      paragraph: line - 1,
      kind: list?.tagName === "OL" ? "number" : "bullet",
      level: Math.max(0, Math.min(level, MAX_LIST_LEVEL)),
      ...(Number.isInteger(start) && start >= 0 && start <= MAX_LIST_START && start !== 1 ? { start } : {}),
    });
  }
  const written = lines.join("\n");
  return items.length > MAX_LIST_ITEMS_PER_TEXT ? { text, items: [] } : { text: written, items: normalizeListItems(items, lines.length) };
}

/** The plain text with its forced breaks again. */
function withBreaks(text: string, json: string): string {
  if (!json) return text;
  let at: unknown;
  try {
    at = JSON.parse(json);
  } catch {
    return text;
  }
  if (!Array.isArray(at)) return text;
  const breaks = new Set<unknown>(at);
  return [...text].map((letter, index) => (letter === "\n" && breaks.has(index) ? LINE_BREAK : letter)).join("");
}

/** Ranges another of our editors wrote. Anything a command would refuse drops the styles, not the letters. */
function ownRuns(json: string, length: number): StyledRange[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!runsShaped(value)) return [];
  const valid = value.every((run) => {
    const { start, end, ...style } = run;
    return Number.isInteger(start) && Number.isInteger(end) && (start as number) >= 0 && (end as number) <= length && textFormatError(style) === null && !Object.values(style).includes(null);
  });
  return valid ? (value as unknown as StyledRange[]) : [];
}

/** What the elements around a piece of text say, the inner ones over the outer. */
function styleAround(node: Node, root: Node): TextRunStyle {
  const chain: HTMLElement[] = [];
  for (let at = node.parentElement; at && at !== root; at = at.parentElement) chain.unshift(at);
  let bold = false;
  let italic = false;
  let underline = false;
  let strikethrough = false;
  let position: TextRunStyle["position"];
  let link: string | undefined;
  for (const element of chain) {
    const name = element.tagName;
    const { fontWeight, fontStyle, textDecoration, textDecorationLine } = element.style;
    if (name === "B" || name === "STRONG") bold = true;
    if (fontWeight) bold = fontWeight === "bold" || fontWeight === "bolder" || Number(fontWeight) >= 600;
    if (name === "I" || name === "EM") italic = true;
    if (fontStyle) italic = fontStyle === "italic";
    const lines = `${textDecoration} ${textDecorationLine}`;
    if (name === "U" || name === "INS" || lines.includes("underline")) underline = true;
    if (name === "S" || name === "STRIKE" || name === "DEL" || lines.includes("line-through")) strikethrough = true;
    if (name === "SUP") position = "super";
    if (name === "SUB") position = "sub";
    const href = name === "A" ? element.getAttribute("href") : null;
    // Words from outside bring addresses only: `page:` and `node:` name places of a project they never saw.
    const target = href ? parseLinkTarget(href) : null;
    if (href && target?.ok && target.kind === "address") link = href;
  }
  return {
    ...(bold ? { font_weight: 700 } : {}),
    ...(italic ? { italic: true } : {}),
    ...(underline ? { underline: true as const } : {}),
    ...(strikethrough ? { strikethrough: true as const } : {}),
    ...(position ? { position } : {}),
    ...(link ? { link } : {}),
  };
}

/** The styles of a copied page, laid over its plain text piece by piece. A parsed page runs and loads nothing. */
function htmlRuns(html: string, text: string): StyledRange[] {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const runs: StyledRange[] = [];
  let cursor = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest("script, style, title")) continue;
    const piece = node.data.trim();
    if (!piece) continue;
    const found = [piece, piece.replace(/\s+/g, " ")].map((form) => ({ form, at: text.indexOf(form, cursor) })).find(({ at }) => at >= 0);
    if (!found) continue;
    cursor = found.at + found.form.length;
    const style = styleAround(node, body);
    if (Object.keys(style).length > 0) runs.push({ start: utf16ToChar(text, found.at), end: utf16ToChar(text, cursor), ...style });
  }
  // Equal neighbours are one range.
  return runs.length === 0 ? runs : textSegments(text, runs).flatMap((segment) => (segment.style ? [{ start: segment.start, end: segment.end, ...segment.style }] : []));
}
