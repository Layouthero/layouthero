// Frame from cells, the judge: the core plans the batch, the engine says whether the picture holds.
// The batch is applied to a copy and the boxes of the page are drawn before and after with the
// engine (`projectFrame`, no raster), at the base width and at the width of every breakpoint range,
// as the width views draw them. Every layer that was there must stand within 0.01 px. When something
// moves, the content tracks (`auto`, `hug`) of the range that differ from the size drawn before are
// fixed to that size — first in the new frame, then in the grid around it — and the picture is drawn
// again. A fix belongs to the range it was measured at, never to another width. Any fix that turns
// out not to be needed is taken away; the smallest set wins, and a fix in the frame wins over one in
// the parent. When no fix holds the picture, the refusal names the first layer that would move, by
// how much, and the width.
import {
  DocumentStore,
  columnTracksOf,
  frameFromCells,
  nodeForRange,
  rowTracksOf,
  type CellRectangle,
  type Document,
  type FrameFromCellsResult,
  type LayoutGrid,
  type TrackFix,
} from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { MAX_VIEW_EDGE, screenRootId, widthForRange, widthViewDocument } from "./widthViews.ts";

/** How far a layer may stand from where it was, in px, for the picture to count as the same. */
const TOLERANCE_PX = 0.01;

interface WidthCheck {
  width: number;
  /** The range the width falls in; the fixes measured there are written into it. */
  rangeId: string | null;
  widthName?: string;
}

interface Movement {
  id: string;
  by: number;
}

export interface FrameFromCellsJudgeInput {
  document: Document;
  pageId: string;
  gridId: string;
  rectangle: CellRectangle;
  name: string;
  renderer: RustRenderer;
  makeId?: () => string;
}

/** The boxes of one screen at one width, drawn without rasterizing, as the width views draw them. */
function sceneAt(renderer: RustRenderer, document: Document, pageId: string, rootId: string, check: WidthCheck): RendererScene {
  const copy = widthViewDocument(document, pageId, rootId, check.width);
  if (!copy) throw new Error(`the screen ${rootId} is not on the page`);
  const root = copy.manifest.pages[0]!.nodes[0]!;
  let height = Math.min(MAX_VIEW_EDGE, Math.max(1, Math.ceil(root.geometry.height)));
  const boxes = (tall: number): RendererScene =>
    renderer.projectFrame
      ? renderer.projectFrame(copy, check.width, tall, { profile: "shapes", raster: false })
      : renderer.projectShapes(copy, check.width, tall);
  let scene = boxes(height);
  const box = scene.nodes.find((node) => node.id === rootId);
  const needed = Math.min(MAX_VIEW_EDGE, Math.max(1, Math.ceil(box?.height ?? height)));
  if (needed !== height) {
    height = needed;
    scene = boxes(height);
  }
  return scene;
}

/** Every layer that was there and now stands farther than the tolerance from where it was. */
function movements(before: RendererScene, after: RendererScene): Movement[] {
  const now = new Map(after.nodes.map((node) => [node.id, node]));
  const moved: Movement[] = [];
  for (const was of before.nodes) {
    const node = now.get(was.id);
    if (!node) continue;
    const by = Math.max(
      Math.abs(node.x - was.x),
      Math.abs(node.y - was.y),
      Math.abs(node.width - was.width),
      Math.abs(node.height - was.height),
    );
    if (by > TOLERANCE_PX) moved.push({ id: was.id, by });
  }
  return moved;
}

const sizesOf = (scene: RendererScene, gridId: string, axis: "column" | "row"): number[] => {
  const grid = scene.grids?.find((item) => item.id === gridId);
  return (axis === "column" ? grid?.columns : grid?.rows)?.map(([, size]) => size) ?? [];
};

const sizeAt = (sizes: readonly number[], index: number): number => sizes[index] ?? 0;

/** The content tracks of the frame's range whose drawn size differs from the parent's before. */
function frameFixesFor(
  document: Document,
  gridId: string,
  frameId: string,
  rectangle: CellRectangle,
  check: WidthCheck,
  before: RendererScene,
  after: RendererScene,
): TrackFix[] {
  const grid = document.manifest.pages.find((page) => page.nodes.some((node) => node.id.value === gridId))!.nodes.find((node) => node.id.value === gridId)!;
  const parent = nodeForRange(grid, check.rangeId).layout as LayoutGrid;
  const fixes: TrackFix[] = [];
  for (const axis of ["column", "row"] as const) {
    const start = axis === "column" ? rectangle.column - 1 : rectangle.row - 1;
    const count = axis === "column" ? rectangle.columns : rectangle.rows;
    const tracks = (axis === "column" ? columnTracksOf(parent) : rowTracksOf(parent, rectangle.row + rectangle.rows - 1)).slice(start, start + count);
    const beforeSizes = sizesOf(before, gridId, axis);
    const afterSizes = sizesOf(after, frameId, axis);
    tracks.forEach((track, index) => {
      if (track.kind !== "auto" && track.kind !== "hug") return;
      const was = sizeAt(beforeSizes, start + index);
      if (Math.abs(sizeAt(afterSizes, index) - was) > TOLERANCE_PX) {
        fixes.push({ rangeId: check.rangeId, axis, index, size: was });
      }
    });
  }
  return fixes;
}

/** The content tracks of the grid around the frame whose drawn size differs from before. */
function parentFixesFor(document: Document, gridId: string, check: WidthCheck, before: RendererScene, after: RendererScene): TrackFix[] {
  const grid = document.manifest.pages.find((page) => page.nodes.some((node) => node.id.value === gridId))!.nodes.find((node) => node.id.value === gridId)!;
  const parent = nodeForRange(grid, check.rangeId).layout as LayoutGrid;
  const fixes: TrackFix[] = [];
  for (const axis of ["column", "row"] as const) {
    const tracks = axis === "column" ? columnTracksOf(parent) : rowTracksOf(parent, sizesOf(before, gridId, "row").length);
    const beforeSizes = sizesOf(before, gridId, axis);
    const afterSizes = sizesOf(after, gridId, axis);
    tracks.forEach((track, index) => {
      if (track.kind !== "auto" && track.kind !== "hug") return;
      const was = sizeAt(beforeSizes, index);
      if (Math.abs(sizeAt(afterSizes, index) - was) > TOLERANCE_PX) {
        fixes.push({ rangeId: check.rangeId, axis, index, size: was });
      }
    });
  }
  return fixes;
}

/**
 * The batch that frames the rectangle and holds the picture at every width, or the refusal that
 * names the first layer that would move. The core's own refusals (locks, widths, the rectangle)
 * pass through unchanged.
 */
export function judgeFrameFromCells(input: FrameFromCellsJudgeInput): FrameFromCellsResult {
  const { document, pageId, gridId, rectangle, name, renderer, makeId } = input;
  const plan = (fix?: { frame?: TrackFix[]; parent?: TrackFix[] }) =>
    frameFromCells({ document, pageId, gridId, rectangle, name, fix, makeId });
  const first = plan();
  if (!first.ok) return first;
  /** The picture could not be compared: no plan is handed back unchecked. */
  const unverified: FrameFromCellsResult = { ok: false, refusal: { kind: "unverified" } };

  const page = document.manifest.pages.find((item) => item.id.value === pageId)!;
  const rootId = screenRootId(page, gridId);
  const root = rootId ? page.nodes.find((node) => node.id.value === rootId) : undefined;
  if (!rootId || !root) return unverified;

  const breakpoints = document.manifest.breakpoints ?? [];
  const rangeAt = (width: number) => breakpoints.find((range) => width >= range.min_width && width < (range.max_width ?? Number.POSITIVE_INFINITY));
  const baseWidth = Math.max(1, Math.min(MAX_VIEW_EDGE, root.geometry.width));
  const checks: WidthCheck[] = [{ width: baseWidth, rangeId: rangeAt(baseWidth)?.id.value ?? null }];
  for (const range of breakpoints) {
    const width = widthForRange(range);
    checks.push({ width, rangeId: range.id.value, widthName: range.name });
  }

  const before = checks.map((check) => sceneAt(renderer, document, pageId, rootId, check));
  // The judge draws one screen; apply the candidates to a copy of that screen alone, so a page of
  // thousands of layers costs no more than the screen the frame lives in. The batch handed back is
  // planned against the whole document and applies to it.
  const screen = widthViewDocument(document, pageId, rootId, baseWidth) ?? document;
  const store = new DocumentStore({ document: screen });
  const nameOf = (id: string) => page.nodes.find((node) => node.id.value === id)?.name ?? id;

  /** Applies one candidate to the copy, draws it at every width, and undoes; null when the core refuses. */
  const attempt = (fix: { frame: TrackFix[]; parent: TrackFix[] }) => {
    // A fresh id per attempt: the copy's store remembers deleted ids across undo, so a reused id
    // would be refused. The batch handed back uses the caller's makeId through `plan`.
    const built = frameFromCells({ document: store.getDocument(), pageId, gridId, rectangle, name, fix });
    if (!built.ok) return null;
    if (!store.applyBatch(built.batch).ok) return null;
    const after = store.getDocument();
    const scenes = checks.map((check) => sceneAt(renderer, after, pageId, rootId, check));
    const moved = scenes.map((scene, at) => movements(before[at]!, scene));
    store.undo();
    return { built, scenes, moved };
  };

  const frame: TrackFix[] = [];
  const parent: TrackFix[] = [];
  let current = attempt({ frame, parent });
  if (!current) return unverified;

  const refusalOf = (moved: Movement[], check: WidthCheck): FrameFromCellsResult => {
    const firstMoved = moved[0]!;
    return {
      ok: false,
      refusal: {
        kind: "wouldMove",
        name: nameOf(firstMoved.id),
        by: Math.round(firstMoved.by * 100) / 100,
        ...(check.widthName !== undefined ? { width: check.widthName } : {}),
      },
    };
  };

  // Fix the content tracks that differ from the size drawn before — in the frame first, then in the
  // grid around it — and try again. Fixing one track can change another's drawn size, so repeat
  // until nothing new differs; a track already fixed is not asked for twice.
  const have = new Set<string>();
  const addNew = (prefix: string, fixes: TrackFix[], target: TrackFix[]): boolean => {
    let added = false;
    for (const fix of fixes) {
      const key = `${prefix}|${fix.rangeId ?? ""}|${fix.axis}|${fix.index}`;
      if (have.has(key)) continue;
      have.add(key);
      target.push(fix);
      added = true;
    }
    return added;
  };
  for (let round = 0; round < 6 && current.moved.some((moved) => moved.length > 0); round += 1) {
    let added = false;
    for (let at = 0; at < checks.length; at += 1) {
      if (current.moved[at]!.length === 0) continue;
      const check = checks[at]!;
      added = addNew("F", frameFixesFor(document, gridId, current.built.frameId.value, rectangle, check, before[at]!, current.scenes[at]!), frame) || added;
      added = addNew("P", parentFixesFor(document, gridId, check, before[at]!, current.scenes[at]!), parent) || added;
    }
    if (!added) break;
    const next = attempt({ frame, parent });
    if (!next) break;
    current = next;
  }
  // Nothing holds the picture: name the first layer that would move, and the width.
  const stillAt = current.moved.findIndex((moved) => moved.length > 0);
  if (stillAt >= 0) return refusalOf(current.moved[stillAt]!, checks[stillAt]!);

  // Take away any fix that is not needed; a fix in the frame wins over one in the parent, so the
  // parent's fixes are tried for removal first.
  for (const list of [parent, frame]) {
    for (const fix of [...list]) {
      const without = { frame: frame.filter((item) => item !== fix), parent: parent.filter((item) => item !== fix) };
      const next = attempt(without);
      if (next && next.moved.every((moved) => moved.length === 0)) {
        list.splice(list.indexOf(fix), 1);
        current = next;
      }
    }
  }

  const held = attempt({ frame, parent });
  if (!held) return unverified;
  const heldAt = held.moved.findIndex((moved) => moved.length > 0);
  if (heldAt >= 0) return refusalOf(held.moved[heldAt]!, checks[heldAt]!);
  return plan({ frame, parent });
}