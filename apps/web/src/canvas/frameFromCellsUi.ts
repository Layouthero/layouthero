// Frame from cells, the web side of the one core function: the name of the new frame and the sentence
// for what it did. The core returns facts (what moved, what stayed, why it refused); every sentence
// here goes through the catalog, and no id or raw core message reaches the interface.
import * as React from "react";
import { type CellRectangle, type Document, type FixedTrack, type FrameFromCellsRefusal, type FrameFromCellsResult, type Page } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { localeTag, type I18n, type Locale, type MessageKey } from "../i18n/index.ts";
import { layerWords } from "../i18n/shownName.ts";
import { judgeFrameFromCells } from "./frameFromCellsJudge.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";

/**
 * Marking on the canvas is a mode of its own, shared between the inspector section and the canvas:
 * only while it is on do a press, a drag, Shift + click, the arrows, Enter and Escape mean cells.
 * The marked rectangle lives here too, so the four number fields and the canvas draw the same range.
 */
export type MarkingBlock = "small" | "width";
export interface FrameFromCellsMarking {
  on: boolean;
  gridId: string | null;
  rectangle: CellRectangle | null;
  /**
   * Why no cell can be marked while the mode is on: the grid is too small on the screen, or it is drawn with a
   * layout of its own for this width. Null when cells can be marked.
   */
  blocked: MarkingBlock | null;
}

const MARKING_OFF: FrameFromCellsMarking = { on: false, gridId: null, rectangle: null, blocked: null };
let marking: FrameFromCellsMarking = MARKING_OFF;
const markingListeners = new Set<() => void>();

/** The marking state as it stands now. */
export const getFrameFromCellsMarking = (): FrameFromCellsMarking => marking;

function setMarking(next: FrameFromCellsMarking): void {
  if (next === marking) return;
  marking = next;
  for (const listener of [...markingListeners]) listener();
}

/** Switches the marking mode on for one grid, or off everywhere and takes any mark with it. */
export function setFrameFromCellsMarking(on: boolean, gridId?: string | null): void {
  setMarking(on && gridId ? { on: true, gridId, rectangle: null, blocked: null } : MARKING_OFF);
}

/** The rectangle marked on the canvas, or the one the number fields hold, while the mode is on. */
export function setFrameFromCellsRectangle(rectangle: CellRectangle | null, gridId: string): void {
  if (!marking.on || marking.gridId !== gridId) return;
  setMarking({ ...marking, rectangle });
}

/** The canvas says what keeps the cells of the grid from being marked, if anything. */
export function setFrameFromCellsBlocked(blocked: MarkingBlock | null): void {
  if (!marking.on || marking.blocked === blocked) return;
  setMarking({ ...marking, blocked });
}

/** Takes the mark away and keeps the mode on. */
export function clearFrameFromCellsRectangle(): void {
  if (marking.rectangle === null) return;
  setMarking({ ...marking, rectangle: null });
}

/**
 * Escape while marking, wherever the focus stands: the mark goes first, then the mode, and then the
 * focus returns to the button that switched the mode on, when it is still there. False when the mode is off.
 */
export function escapeFrameFromCellsMarking(): boolean {
  if (!marking.on) return false;
  if (marking.rectangle) {
    clearFrameFromCellsRectangle();
    return true;
  }
  setFrameFromCellsMarking(false);
  document.querySelector<HTMLElement>('[data-testid="grid-frame-mark-cells"]')?.focus();
  return true;
}

/** Ends the mode from outside: a new selection, or the end of a test. */
export function resetFrameFromCellsMarking(): void {
  setMarking(MARKING_OFF);
}

function subscribeFrameFromCellsMarking(listener: () => void): () => void {
  markingListeners.add(listener);
  return () => { markingListeners.delete(listener); };
}

/** The marking state, reactive in a component. */
export function useFrameFromCellsMarking(): FrameFromCellsMarking {
  return React.useSyncExternalStore(subscribeFrameFromCellsMarking, getFrameFromCellsMarking);
}

/** The first free name for a frame from cells on the page: other frames do not count. */
export function frameFromCellsName(t: I18n["t"], page: Page): string {
  const taken = new Set(page.nodes.map((node) => node.name));
  let n = 1;
  while (taken.has(t("gridFrame.name", { n }))) n += 1;
  return t("gridFrame.name", { n });
}

/** The judge as the web runs it: the engine draws the picture and only needed tracks are fixed. */
export type FrameFromCellsJudge = (input: { document: Document; pageId: string; gridId: string; rectangle: CellRectangle; name: string }) => FrameFromCellsResult;
let judgeOverride: FrameFromCellsJudge | null = null;
/** Test seam: run the action without the engine (the judge itself is tested with the engine). */
export function setFrameFromCellsJudgeForTests(judge: FrameFromCellsJudge | null): void {
  judgeOverride = judge;
}

let judgeRenderer: Promise<RustRenderer> | null = null;
/** One renderer for the judge, opened once and kept; the canvas keeps its own for drawing. */
export async function buildFrameFromCellsJudged(
  document: Document,
  pageId: string,
  gridId: string,
  rectangle: CellRectangle,
  name: string,
): Promise<FrameFromCellsResult> {
  const input = { document, pageId, gridId, rectangle, name };
  if (judgeOverride) return judgeOverride(input);
  judgeRenderer ??= loadCanvasRenderer();
  const renderer = await judgeRenderer;
  return judgeFrameFromCells({ ...input, renderer });
}

/** The sentence for a refusal, in the words of the catalog. */
export function frameFromCellsRefusal(t: I18n["t"], refusal: FrameFromCellsRefusal): string {
  switch (refusal.kind) {
    case "locked":
      return t("gridFrame.refusedLocked", { name: refusal.name });
    case "lockedLayer":
      return t("gridFrame.refusedLockedLayer", { name: refusal.name });
    case "lockedPin":
      return t("gridFrame.refusedLockedPin", { name: refusal.name });
    case "wouldMove":
      if (refusal.by !== undefined) {
        return refusal.width !== undefined
          ? t("gridFrame.refusedWouldMoveByWidth", { name: refusal.name, width: refusal.width, by: refusal.by })
          : t("gridFrame.refusedWouldMoveBy", { name: refusal.name, by: refusal.by });
      }
      return refusal.width !== undefined
        ? t("gridFrame.refusedWouldMoveWidth", { name: refusal.name, width: refusal.width })
        : t("gridFrame.refusedWouldMove", { name: refusal.name });
    case "insideInstance":
      return t("gridFrame.refusedInstance");
    case "fromComponent":
      return t("gridFrame.refusedComponent");
    case "notGrid":
      return t("gridFrame.refusedNotGrid");
    case "rectangle":
      return t("gridFrame.refusedRectangle");
    case "width":
      return t(refusal.reason === "notGrid" ? "gridFrame.refusedWidthNotGrid" : "gridFrame.refusedWidthTooWide", { name: refusal.name });
    case "notFound":
      return t("gridFrame.refusedNotGrid");
    case "unverified":
      return t("gridFrame.refusedUnverified");
  }
}

/** The sentence for a frame that was made: what stayed is named, at most five names, then a count. */
export function frameFromCellsDone(t: I18n["t"], locale: Locale, name: string, stayed: readonly { id: string; name: string }[], fixedTracks: readonly FixedTrack[] = [], fixedParentTracks: readonly FixedTrack[] = []): string {
  const base = stayed.length === 0 ? t("gridFrame.done", { name }) : (() => {
    const names = layerWords(stayed.slice(0, 5));
    return stayed.length > 5
      ? t("gridFrame.doneStayedMore", { name, names, count: stayed.length - 5 })
      : t("gridFrame.doneStayed", { name, names });
  })();
  const parts = [base];
  const frame = fixedTracksSentence(t, locale, fixedTracks, "gridFrame.fixed");
  const parent = fixedTracksSentence(t, locale, fixedParentTracks, "gridFrame.fixedParent");
  if (frame) parts.push(frame);
  if (parent) parts.push(parent);
  return parts.join(" ");
}

/** The sentence for tracks fixed to the drawn size, grouped by axis and width; numbers joined in the language of the interface. */
function fixedTracksSentence(t: I18n["t"], locale: Locale, fixedTracks: readonly FixedTrack[], prefix: "gridFrame.fixed" | "gridFrame.fixedParent"): string {
  const groups = new Map<string, { axis: "column" | "row"; width?: string; indices: number[] }>();
  for (const track of fixedTracks) {
    const key = `${track.axis}|${track.width ?? ""}`;
    const group = groups.get(key) ?? { axis: track.axis, width: track.width, indices: [] };
    group.indices.push(track.index + 1);
    groups.set(key, group);
  }
  const listFormat = new Intl.ListFormat(localeTag(locale), { type: "conjunction" });
  const ordered = [...groups.values()].sort((a, b) => (a.axis === b.axis ? (a.width ?? "").localeCompare(b.width ?? "") : a.axis === "column" ? -1 : 1));
  return ordered.map(({ axis, width, indices }) => {
    indices.sort((a, b) => a - b);
    const key = `${prefix}${axis === "row" ? "Row" : "Column"}${indices.length > 1 ? "s" : ""}${width !== undefined ? "Width" : ""}` as MessageKey;
    return t(key, { indices: listFormat.format(indices.map(String)), ...(width !== undefined ? { width } : {}) });
  }).join(" ");
}
