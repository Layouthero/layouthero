// Font, alignment, own line height and letter spacing of text layers as one atomic batch.
import {
  MAX_COORDINATE,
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
  tidyRuns,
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

/** Height of a line of Inter without a line height of its own, as a multiple of the font size. */
export const FONT_LINE_RATIO = 2478 / 2048;

export type TextParagraphChange =
  | { align: TextAlign | null }
  | { line_height: number | null }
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
): { fontSize: number; lineHeight: number; letterSpacing: number; align?: TextAlign; fontId?: string; fontWeight?: number; ownLine?: boolean } {
  const style = resolveNodeTypography(document, node, effectiveArtworkTheme(document));
  const fontSize = style?.font_size ?? node.text?.font_size ?? DEFAULT_TEXT_FONT_SIZE;
  const face = drawnFace(node.text, style, document.fonts);
  const chosenLine = style?.line_height ?? textLineHeightOf(node.text);
  return {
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

/** Change one of the values on every given text layer; layers that have it already are left out. */
export function updateNodesTextCommand(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  change: TextParagraphChange;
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
  const operations: Operation[] = [];
  for (const id of new Set(input.ids)) {
    const node = page.nodes.find((item) => item.id.value === id);
    if (!node || node.kind !== "text") {
      return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id }) };
    }
    const block = selectionBlock(page, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
    const text = changedText(node, change, document.fonts);
    if (text.align === node.text?.align && text.line_height === node.text?.line_height && text.letter_spacing === node.text?.letter_spacing && text.font_size === node.text?.font_size && text.font_id === node.text?.font_id && text.runs === node.text?.runs) continue;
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
