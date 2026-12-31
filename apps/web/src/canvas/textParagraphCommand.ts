// Font, alignment, own line height and letter spacing of text layers as one atomic batch.
import {
  MAX_COORDINATE,
  MAX_LINE_LIMIT,
  MAX_PARAGRAPH_PX,
  MIN_LINE_HEIGHT,
  PINNED_FONT_ID,
  charLength,
  drawnFace,
  effectiveArtworkTheme,
  familyFaces,
  formatRuns,
  resolveNodeTypography,
  runsOf,
  textAlignError,
  textAlignOf,
  textLetterSpacingError,
  textLetterSpacingOf,
  textLineHeightError,
  textLineHeightOf,
  textLineLimitOf,
  textWrapOf,
  type TextWrap,
  textParagraphIndentOf,
  textParagraphSpacingOf,
  textHangingBullets,
  textJustified,
  textListSpacingOf,
  formatList,
  listFormatError,
  listItemsOf,
  paragraphCount,
  type TextListFormat,
  type TextLanguage,
  type TextListKind,
  textTrimOf,
  textTrimOfFace,
  textVerticalAlignOf,
  usesTextBlocks,
  BUNDLED_FONT_METRICS,
  tidyRuns,
  fontVerticalMetrics,
  type FontVerticalMetrics,
  parseProjectFace,
  type Component,
  type Document,
  type Node,
  type Operation,
  type TextAlign,
  type TextBody,
  type TextRunStyle,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { updateComponentCommand, type ComponentCommandResult } from "./componentCommand.ts";
import { DEFAULT_TEXT_FONT_SIZE } from "./frameCommand.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";
import { describeSelectionBlock, selectionBlock } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";
import { tabInList } from "./textDraft.ts";

/** Height of a line of Inter without a line height of its own, as a multiple of the font size. */
export const FONT_LINE_RATIO = 2478 / 2048;

/** The vertical metrics of each font file of the project, read once and kept. `null`: read, and it states no cap height. */
const projectFontMetrics = new Map<string, FontVerticalMetrics | null>();

/** Reads a font file's metrics once, by its SHA-256. A file read again is not read twice. */
export function primeProjectFontMetrics(sha256: string, bytes: Uint8Array): void {
  if (projectFontMetrics.has(sha256)) return;
  projectFontMetrics.set(sha256, fontVerticalMetrics(bytes) ?? null);
}

/** Reads a font file's metrics from a data URL, once. */
export function primeProjectFontMetricsFromDataUrl(sha256: string, dataUrl: string): void {
  if (projectFontMetrics.has(sha256)) return;
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0 || !dataUrl.slice(0, comma).includes(";base64")) return;
  try {
    const binary = atob(dataUrl.slice(comma + 1));
    primeProjectFontMetrics(sha256, Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    // A data URL that is not base64 is not a font file: the text opens untrimmed.
  }
}

export type TextParagraphChange =
  /** A side ends justification. */
  | { align: TextAlign | null }
  /** The lines reach both sides; the last line of a paragraph stays where the alignment puts it. */
  | { justify: true }
  | { vertical_align: "middle" | "bottom" | null }
  /** 0 takes the value of the layer away. */
  | { paragraph_spacing: number }
  | { paragraph_indent: number }
  | { paragraph_spacing_delta: number }
  | { paragraph_indent_delta: number }
  | { trim: boolean }
  /** Every line an item of this kind; null: plain lines again. */
  | { list: TextListKind | null }
  /** Every item a level deeper or back, as far as the item above lets it. */
  | { list_level_delta: 1 | -1 }
  /** The start and the signs of every list of their kind; null: the usual one. */
  | { list_format: Pick<TextListFormat, "start" | "bullet" | "prefix" | "suffix"> }
  /** The space between items; the space between paragraphs takes the key away. */
  | { list_spacing: number }
  | { list_spacing_delta: number }
  | { hanging_bullets: boolean }
  /** 0 shows all lines again. */
  | { line_limit: number }
  /** From the limit of each layer; one without starts at none. */
  | { line_limit_delta: number }
  | { wrap: TextWrap | null }
  | { line_height: number | null }
  /** The language of Han, kana and Hangul of the layer; null: as the project and the letters say. */
  | { language: TextLanguage | null }
  /** Every layer from its own value; one without starts at the height of its font. */
  | { line_height_delta: number }
  /** 0 takes the value of the layer away. */
  | { letter_spacing: number | null }
  | { letter_spacing_delta: number }
  | { font_size: number }
  /** Every layer from its own size. */
  | { font_size_delta: number }
  /** What is left out stays as it is; a family without the weight gives the nearest it has. */
  | { family?: string; weight?: number };

/** What the engine draws a text layer with: its text style where it has one, else its own values. */
export function drawnText(
  document: Document,
  node: Node,
): {
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  align?: TextAlign;
  fontId?: string;
  fontWeight?: number;
  ownLine?: boolean;
  justify?: boolean;
  verticalAlign?: "middle" | "bottom";
  /** Paragraphs are blocks: the space between them and the indent of their first lines, in document px. */
  blocks?: { spacing: number; indent: number };
  /** Lines of a paragraph are of much the same length. */
  balance?: boolean;
  /** The settings of lists: the space between items (document px) and hanging bullets. */
  list?: { spacing?: number; hanging?: boolean };
  /** Document px of the first line box above the capitals and of the last below its baseline. */
  trim?: { top: number; bottom: number };
} {
  const style = resolveNodeTypography(document, node, effectiveArtworkTheme(document));
  const fontSize = style?.font_size ?? node.text?.font_size ?? DEFAULT_TEXT_FONT_SIZE;
  const face = drawnFace(node.text, style, document.fonts);
  const chosenLine = style?.line_height ?? textLineHeightOf(node.text);
  const vertical = textVerticalAlignOf(node.text);
  // A font of the project is trimmed by the metrics read from its file (see primeProjectFontMetrics),
  // kept for the session. Until they are read, and when the file states no cap height, it opens untrimmed.
  const project = face ? parseProjectFace(face.id) : undefined;
  const metrics = !face ? undefined : project ? (projectFontMetrics.get(project.sha256) ?? undefined) : BUNDLED_FONT_METRICS[face.family];
  const trim = textTrimOf(node.text) !== undefined && metrics ? textTrimOfFace(metrics, fontSize, chosenLine) : undefined;
  return {
    ...(textJustified(node.text) ? { justify: true } : {}),
    ...(vertical ? { verticalAlign: vertical } : {}),
    ...(textWrapOf(node.text) === "balance" ? { balance: true } : {}),
    ...(usesTextBlocks(node.text) ? { blocks: { spacing: textParagraphSpacingOf(node.text) ?? 0, indent: textParagraphIndentOf(node.text) ?? 0 } } : {}),
    ...(trim ? { trim: { top: trim.top, bottom: trim.bottom } } : {}),
    ...(textListSpacingOf(node.text) !== undefined || textHangingBullets(node.text)
      ? { list: { spacing: textListSpacingOf(node.text), hanging: textHangingBullets(node.text) } }
      : {}),
    fontSize,
    fontId: face?.id,
    fontWeight: face?.weight,
    lineHeight: chosenLine ?? fontSize * FONT_LINE_RATIO,
    // With no chosen height the engine takes the one of the font file. Only the browser knows it here, not the ratio of Inter.
    ...(chosenLine === undefined && parseProjectFace(face?.id) ? { ownLine: true } : {}),
    letterSpacing: style?.letter_spacing ?? textLetterSpacingOf(node.text) ?? 0,
    align: textAlignOf(node.text),
  };
}

/** The line height a text style sets for the layer, or null when the layer's own value counts. */
export function styleLineHeight(document: Document, node: Node): number | null {
  return resolveNodeTypography(document, node, effectiveArtworkTheme(document))?.line_height ?? null;
}

/** The letter spacing a text style sets for the layer, or null when the layer's own value counts. */
export function styleLetterSpacing(document: Document, node: Node): number | null {
  return resolveNodeTypography(document, node, effectiveArtworkTheme(document))?.letter_spacing ?? null;
}

const clampedSize = (size: number): number => Math.min(MAX_COORDINATE, Math.max(1, Math.round(size * 1e6) / 1e6));

/**
 * The body without these styles of single letters: what is set for the whole layer is then seen on all of them.
 * An empty list removes the ranges; the same object is returned when no range states any of the keys.
 */
export function withoutRunStyles(text: TextBody, keys: readonly (keyof TextRunStyle)[]): TextBody {
  const runs = runsOf(text);
  if (!runs.some((run) => keys.some((key) => run[key] !== undefined))) return text;
  const format = Object.fromEntries(keys.map((key) => [key, null]));
  return { ...text, runs: formatRuns(text.characters, runs, 0, charLength(text.characters), format) };
}

function changedText(node: Node, change: TextParagraphChange, fonts: Document["fonts"]): TextBody {
  const next: TextBody = node.text
    ? { ...node.text }
    : { characters: "", font_size: DEFAULT_TEXT_FONT_SIZE, font_id: PINNED_FONT_ID };
  if ("align" in change) {
    if (change.align === null) delete next.align;
    else next.align = change.align;
    delete next.justify;
    return next;
  }
  if ("justify" in change) {
    next.justify = true;
    return next;
  }
  if ("vertical_align" in change) {
    if (change.vertical_align === null) delete next.vertical_align;
    else next.vertical_align = change.vertical_align;
    return next;
  }
  if ("trim" in change) {
    if (change.trim) next.trim = "cap";
    else delete next.trim;
    return next;
  }
  if ("list" in change || "list_level_delta" in change || "list_format" in change) return withListChange(next, change);
  if ("list_spacing" in change || "list_spacing_delta" in change) {
    const between = textParagraphSpacingOf(next) ?? 0;
    const px = "list_spacing" in change ? change.list_spacing : (textListSpacingOf(next) ?? between) + change.list_spacing_delta;
    const clamped = Math.min(MAX_PARAGRAPH_PX, Math.max(0, Math.round(px * 1e6) / 1e6));
    if (clamped === between) delete next.list_spacing;
    else next.list_spacing = clamped;
    return next;
  }
  if ("hanging_bullets" in change) {
    if (change.hanging_bullets) next.hanging_bullets = true;
    else delete next.hanging_bullets;
    return next;
  }
  if ("line_limit" in change || "line_limit_delta" in change) {
    const lines = "line_limit" in change ? change.line_limit : (textLineLimitOf(next) ?? 0) + change.line_limit_delta;
    const clamped = Math.min(MAX_LINE_LIMIT, Math.round(lines));
    if (clamped > 0) next.line_limit = clamped;
    else delete next.line_limit;
    return next;
  }
  if ("language" in change) {
    if (change.language) next.language = change.language;
    else delete next.language;
    return next;
  }
  if ("wrap" in change) {
    if (change.wrap) next.wrap = change.wrap;
    else delete next.wrap;
    return next;
  }
  if ("paragraph_spacing" in change || "paragraph_spacing_delta" in change) {
    const px = "paragraph_spacing" in change ? change.paragraph_spacing : (textParagraphSpacingOf(next) ?? 0) + change.paragraph_spacing_delta;
    setParagraphPx(next, "paragraph_spacing", px);
    return next;
  }
  if ("paragraph_indent" in change || "paragraph_indent_delta" in change) {
    const px = "paragraph_indent" in change ? change.paragraph_indent : (textParagraphIndentOf(next) ?? 0) + change.paragraph_indent_delta;
    setParagraphPx(next, "paragraph_indent", px);
    return next;
  }
  if ("family" in change || "weight" in change) {
    const own = drawnFace(next, null, fonts);
    const faces = familyFaces(change.family ?? own?.family ?? "Inter", fonts);
    const weight = change.weight ?? own?.weight ?? 400;
    if (faces.length === 0) return next;
    next.font_id = faces.reduce((best, face) => (Math.abs(face.weight - weight) < Math.abs(best.weight - weight) ? face : best), faces[0]!).id;
    return withoutRunStyles(next, [...(change.family === undefined ? [] : ["font_family" as const]), ...(change.weight === undefined ? [] : ["font_weight" as const])]);
  }
  if ("font_size" in change || "font_size_delta" in change) {
    const size = "font_size" in change ? change.font_size : next.font_size + change.font_size_delta;
    next.font_size = clampedSize(size);
    if ("font_size" in change) return withoutRunStyles(next, ["font_size"]);
    // A step moves every size there is, each from its own.
    const runs = runsOf(next);
    if (!runs.some((run) => run.font_size !== undefined)) return next;
    const moved = runs.map((run) => (run.font_size === undefined ? run : { ...run, font_size: clampedSize(run.font_size + change.font_size_delta) }));
    return { ...next, runs: tidyRuns(next.characters, moved) };
  }
  if ("letter_spacing" in change || "letter_spacing_delta" in change) {
    const moved =
      "letter_spacing" in change
        ? (change.letter_spacing ?? 0)
        : Math.round(((textLetterSpacingOf(next) ?? 0) + change.letter_spacing_delta) * 1e6) / 1e6;
    if (moved === 0) delete next.letter_spacing;
    else next.letter_spacing = Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, moved));
    return next;
  }
  let height = "line_height" in change ? change.line_height : null;
  if ("line_height_delta" in change) {
    const own = textLineHeightOf(next) ?? Math.round(next.font_size * FONT_LINE_RATIO);
    const moved = Math.round((own + change.line_height_delta) * 1e6) / 1e6;
    height = Math.min(MAX_COORDINATE, Math.max(MIN_LINE_HEIGHT, moved));
  }
  if (height === null) delete next.line_height;
  else next.line_height = height;
  return next;
}

function setParagraphPx(text: TextBody, key: "paragraph_spacing" | "paragraph_indent", px: number): void {
  const clamped = Math.min(MAX_PARAGRAPH_PX, Math.round(px * 1e6) / 1e6);
  if (clamped > 0) text[key] = clamped;
  else delete text[key];
}

type ListChange = Extract<TextParagraphChange, { list: unknown } | { list_level_delta: unknown } | { list_format: unknown }>;

/** The text with its items changed; no item left is written as an empty list, which takes them away. */
function withListChange(text: TextBody, change: ListChange): TextBody {
  const { characters } = text;
  const before = listItemsOf(text);
  const paragraphs = paragraphCount(characters);
  let items = before;
  if ("list" in change) {
    items = formatList(characters, before, 0, paragraphs, change.list === null ? null : { kind: change.list });
  } else if ("list_level_delta" in change) {
    const all = { start: 0, end: charLength(characters) };
    items = tabInList({ characters, runs: [], items: before }, all, change.list_level_delta < 0)?.items ?? (change.list_level_delta < 0 ? before : []);
  } else {
    const kind = "bullet" in change.list_format ? "bullet" : "number";
    for (const item of before) {
      if (item.kind === kind) items = formatList(characters, items, item.paragraph, item.paragraph + 1, change.list_format);
    }
  }
  return JSON.stringify(items) === JSON.stringify(before) ? text : { ...text, list_items: items };
}

/** The keys of a text body that these commands write. */
const WRITTEN = ["align", "line_height", "letter_spacing", "font_size", "font_id", "runs", "justify", "vertical_align", "paragraph_spacing", "paragraph_indent", "trim", "list_items", "list_spacing", "hanging_bullets", "line_limit", "wrap", "language"] as const;

/** Change one of the values on every given text layer; layers that have it already are left out. */
export function updateNodesTextCommand(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  change: TextParagraphChange;
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
}): NodeCommandResult {
  const { change, document } = input;
  const page = document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  if (input.ids.length === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  if ("align" in change && textAlignError(change.align) !== null) {
    return { ok: false, message: translateNow("inspector.error.textAlign") };
  }
  if ("line_height" in change && textLineHeightError(change.line_height) !== null) {
    return { ok: false, message: translateNow("inspector.error.lineHeight", { min: MIN_LINE_HEIGHT }) };
  }
  if ("letter_spacing" in change && textLetterSpacingError(change.letter_spacing) !== null) {
    return { ok: false, message: translateNow("inspector.error.letterSpacing") };
  }
  if ("font_size" in change && !(change.font_size > 0)) return { ok: false, message: translateNow("inspector.error.fontSize") };
  if ("list_format" in change && listFormatError(change.list_format) !== null) {
    return { ok: false, message: translateNow("inspector.error.list") };
  }
  const paragraphPx =
    "paragraph_spacing" in change ? change.paragraph_spacing : "paragraph_indent" in change ? change.paragraph_indent : "list_spacing" in change ? change.list_spacing : 0;
  if (!(paragraphPx >= 0 && paragraphPx <= MAX_PARAGRAPH_PX)) return { ok: false, message: translateNow("inspector.error.paragraphPx") };
  if ("line_limit" in change && !(Number.isInteger(change.line_limit) && change.line_limit >= 0 && change.line_limit <= MAX_LINE_LIMIT)) {
    return { ok: false, message: translateNow("inspector.error.lineLimit") };
  }
  const operations: Operation[] = [];
  for (const id of new Set(input.ids)) {
    const node = page.nodes.find((item) => item.id.value === id);
    if (!node || node.kind !== "text") {
      return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id }) };
    }
    const block = selectionBlock(shownPage(document, page, input.sceneNodes), id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
    const text = changedText(node, change, document.fonts);
    if (WRITTEN.every((key) => text[key] === node.text?.[key])) continue;
    operations.push({ kind: "UpdateNode", id: { value: id }, patch: { text } });
  }
  return { ok: true, batch: { expected_revision: document.manifest.revision, operations } };
}

/** The override keys that let an instance set alignment, line height and letter spacing, for every text layer. */
function paragraphKeys(component: Component): string[] {
  return component.nodes
    .filter((node) => node.kind === "text")
    .flatMap((node) => {
      const prefix = node.id.value === component.root_node_id.value ? "" : `${node.id.value}.`;
      return [`${prefix}text.align`, `${prefix}text.line_height`, `${prefix}text.letter_spacing`];
    });
}

/** Null when the component has no text; otherwise whether its instances may set all three values. */
export function instancesMaySetParagraph(component: Component): boolean | null {
  const keys = paragraphKeys(component);
  return keys.length === 0 ? null : keys.every((key) => component.overrides_whitelist.includes(key));
}

/** Let the instances of a component set alignment, line height and letter spacing of its text layers. */
export function allowInstanceParagraphCommand(document: Document, component: Component): ComponentCommandResult {
  return updateComponentCommand({
    document,
    id: component.id.value,
    patch: { overrides_whitelist: [...new Set([...component.overrides_whitelist, ...paragraphKeys(component)])] },
  });
}
