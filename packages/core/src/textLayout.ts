// Paragraphs of a text layer: spacing, indent, justification, vertical alignment, vertical trim, a line
// limit and the way lines wrap (`text.paragraph.2`), and the two settings of its lists (`text.lists.1`; the items are in `textLists.ts`).
//
// Every key of `TextBody` here is optional. `format_version` stays 1 and a document that uses one declares
// the feature. An older file may carry a value nobody checked: it stays in the file without an effect, and
// commands refuse to write one.
// Rules: docs/production-plan/evidence/V5-F03/DESIGN.md. Mirrors `text_layout.rs`.
import type { FontVerticalMetrics } from "./fontFile";
import type { Node, TextBody } from "./index";
import { listItemsOf } from "./textLists";

export const TEXT_LAYOUT_FEATURE = "text.paragraph.2";
/** Largest paragraph spacing and indent in px. */
export const MAX_PARAGRAPH_PX = 1000;
/** Most lines a text may be limited to. */
export const MAX_LINE_LIMIT = 100;
/** A forced line break inside a paragraph, in a text whose paragraphs are blocks. */
export const LINE_BREAK = "\u2028";
/** `wrap: "pretty"` keeps the last two words of a paragraph together when it has at least this many words */
const PRETTY_WORDS = 4;
/** and the two, with the space between them, are at most this many characters. */
const PRETTY_PAIR = 24;

export type TextVerticalAlign = "middle" | "bottom";
export type TextTrim = "cap";
/** Lines of much the same length, or no word alone on the last one. */
export type TextWrap = "balance" | "pretty";
export type TextLayoutKey =
  | "paragraph_spacing"
  | "paragraph_indent"
  | "justify"
  | "vertical_align"
  | "trim"
  | "list_spacing"
  | "hanging_bullets"
  | "line_limit"
  | "wrap";
/** The keys above that belong to lists, under their own feature. */
const LIST_LAYOUT_KEYS: readonly string[] = ["list_spacing", "hanging_bullets"];

type RawText = Record<string, unknown> | TextBody | null | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const paragraphPx = (value: unknown) => typeof value === "number" && value > 0 && value <= MAX_PARAGRAPH_PX;

const RULES: Record<TextLayoutKey, [(value: unknown) => boolean, string]> = {
  paragraph_spacing: [paragraphPx, `a number of px over 0 and at most ${MAX_PARAGRAPH_PX}`],
  paragraph_indent: [paragraphPx, `a number of px over 0 and at most ${MAX_PARAGRAPH_PX}`],
  justify: [(value) => value === true, "true"],
  vertical_align: [(value) => value === "middle" || value === "bottom", "middle or bottom"],
  trim: [(value) => value === "cap", "cap"],
  list_spacing: [
    (value) => typeof value === "number" && value >= 0 && value <= MAX_PARAGRAPH_PX,
    `a number of px from 0 to ${MAX_PARAGRAPH_PX}`,
  ],
  hanging_bullets: [(value) => value === true, "true"],
  line_limit: [
    (value) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_LINE_LIMIT,
    `a whole number of lines from 1 to ${MAX_LINE_LIMIT}`,
  ],
  wrap: [(value) => value === "balance" || value === "pretty", "balance or pretty"],
};

export const TEXT_LAYOUT_KEYS = Object.keys(RULES) as TextLayoutKey[];

/** Null when `value` may be the text value `key`; `null` is the absent value. */
export function textLayoutValueError(key: TextLayoutKey, value: unknown): string | null {
  const [usable, expected] = RULES[key];
  return value === null || usable(value) ? null : `text.${key} must be ${expected}`;
}

const usableValue = (body: RawText, key: TextLayoutKey): unknown => {
  const value = isRecord(body) ? body[key] : undefined;
  return value != null && textLayoutValueError(key, value) === null ? value : undefined;
};

/** Px between two paragraphs; undefined: none. */
export const textParagraphSpacingOf = (body: RawText) => usableValue(body, "paragraph_spacing") as number | undefined;
/** Px the first line of each paragraph starts further in. */
export const textParagraphIndentOf = (body: RawText) => usableValue(body, "paragraph_indent") as number | undefined;
export const textJustified = (body: RawText) => usableValue(body, "justify") === true;
/** Where the lines stand in a box higher than they are; undefined: at its top. */
export const textVerticalAlignOf = (body: RawText) =>
  usableValue(body, "vertical_align") as TextVerticalAlign | undefined;
/** `"cap"`: the box runs from the cap height of the first line to the baseline of the last. */
export const textTrimOf = (body: RawText) => usableValue(body, "trim") as TextTrim | undefined;

/** Px between two items of a list; undefined: the space between paragraphs. */
export const textListSpacingOf = (body: RawText) => usableValue(body, "list_spacing") as number | undefined;
/** The bullets and numbers of the outermost list stand outside the box. */
export const textHangingBullets = (body: RawText) => usableValue(body, "hanging_bullets") === true;

/** Lines the text shows; when more follow, the last one ends with an ellipsis. Undefined: all. */
export const textLineLimitOf = (body: RawText) => usableValue(body, "line_limit") as number | undefined;
/** How lines are broken; undefined: each takes the words that fit. */
export const textWrapOf = (body: RawText) => usableValue(body, "wrap") as TextWrap | undefined;

/**
 * The space `wrap: "pretty"` does not break a line at, as an index of `paragraph`: the one between its
 * last two words. Words are what stands between spaces and forced breaks. Mirrors `pretty_joint`.
 */
export function prettyJoint(paragraph: string): number | null {
  const words = paragraph.split(/[ \u2028]/).filter(Boolean);
  const text = paragraph.replace(/ +$/, "");
  const at = text.lastIndexOf(" ");
  if (words.length < PRETTY_WORDS || at < 0) return null;
  const before = text.slice(0, at);
  const second = before.slice(Math.max(before.lastIndexOf(" "), before.lastIndexOf(LINE_BREAK)) + 1);
  const last = text.slice(at + 1);
  if (second === "" || last.includes(LINE_BREAK)) return null;
  return [...second].length + 1 + [...last].length <= PRETTY_PAIR ? at : null;
}

/** Whether each paragraph is a block of its own. */
export const usesTextBlocks = (body: RawText) =>
  textParagraphSpacingOf(body) !== undefined ||
  textParagraphIndentOf(body) !== undefined ||
  textWrapOf(body) !== undefined ||
  listItemsOf(body ?? undefined).length > 0;

/** The usable paragraph fields of a text body. */
export function textLayoutOf(body: RawText): Partial<Pick<TextBody, TextLayoutKey>> {
  return Object.fromEntries(
    TEXT_LAYOUT_KEYS.flatMap((key) => {
      const value = usableValue(body, key);
      return value === undefined ? [] : [[key, value]];
    }),
  );
}

/** A command that takes a text out of its blocks makes its forced breaks line feeds, so no lines join. */
export function closeTextBlocks(before: RawText, node: Pick<Node, "text">): void {
  const body = node.text;
  if (body && usesTextBlocks(before) && !usesTextBlocks(body) && body.characters.includes(LINE_BREAK)) {
    body.characters = body.characters.replaceAll(LINE_BREAK, "\n");
  }
}

/** Whether a raw `text` value needs `text.paragraph.2`. */
export const holdsTextLayout = (text: unknown) =>
  isRecord(text) && TEXT_LAYOUT_KEYS.some((key) => !LIST_LAYOUT_KEYS.includes(key) && usableValue(text, key) !== undefined);

/** Whether a raw `text` value needs `text.lists.1`. */
export const holdsTextLists = (text: unknown) =>
  isRecord(text) && (listItemsOf(text).length > 0 || LIST_LAYOUT_KEYS.some((key) => usableValue(text, key as TextLayoutKey) !== undefined));

/** Metrics of the families the engine ships, from their files. */
export const BUNDLED_FONT_METRICS: Readonly<Record<string, FontVerticalMetrics>> = {
  Inter: { ascender: 1984 / 2048, descender: 494 / 2048, lineGap: 0, capHeight: 1490 / 2048 },
  "Noto Sans Hebrew": { ascender: 1.068, descender: 0.292, lineGap: 0, capHeight: 0.714 },
  Amiri: { ascender: 1.124, descender: 0.634, lineGap: 0, capHeight: 0.646 },
};

export interface TextTrimBox {
  /** Px of the first line box above the capitals, and of the last below its baseline, as CSS places them. */
  top: number;
  bottom: number;
  /** The line height the two were counted with, in px. */
  lineHeight: number;
}

/** What a trim leaves out of a text of `size` px; `px` is the line height it states, if it states one. */
export function textTrimOfFace(metrics: FontVerticalMetrics, size: number, px: number | undefined): TextTrimBox {
  const content = (metrics.ascender + metrics.descender) * size;
  const lineHeight = px ?? content + metrics.lineGap * size;
  const half = (lineHeight - content) / 2;
  return {
    top: half + (metrics.ascender - metrics.capHeight) * size,
    bottom: half + metrics.descender * size,
    lineHeight,
  };
}
