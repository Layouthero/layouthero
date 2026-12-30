import { takesPlaceInFlow, type Document, type Layout, type Operation } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { batchOf, findPage, groupSelectionCommand, hasAutoLayout, makeWorld, parentRect, worldRect, type HierarchyResult } from "./hierarchyCommand.ts";
import { describeSelectionBlock, selectionBlock, topmostIds } from "./selection.ts";
import { rectInParent } from "./turnedBox.ts";
import type { Rect, SceneBox } from "./types.ts";

/** The gap of a layout that has nothing to measure one from. */
const DEFAULT_GAP = 8;

/**
 * The row or column that comes nearest to how the boxes lie now: its direction, the usual gap between them, how they
 * are lined up, and the room around them in `frame` (none around a new frame). `order` is the order of reading.
 */
export function layoutLike(rects: readonly Rect[], frame: { width: number; height: number } | null): { order: number[]; layout: Layout } {
  const along = (start: "x" | "y", size: "width" | "height") => {
    const middle = (at: number) => rects[at]![start] + rects[at]![size] / 2;
    const order = rects.map((_, at) => at).sort((a, b) => middle(a) - middle(b) || a - b);
    const gaps = order.slice(1).map((at, before) => rects[at]![start] - rects[order[before]!]![start] - rects[order[before]!]![size]);
    return { order, gaps, spread: middle(order.at(-1)!) - middle(order[0]!), overlap: gaps.reduce((sum, gap) => sum - Math.min(0, gap), 0) };
  };
  const [x, y] = [along("x", "width"), along("y", "height")];
  const row = x.overlap === y.overlap ? x.spread >= y.spread : x.overlap < y.overlap;
  const { order, gaps } = row ? x : y;
  const middleGap = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  const across = (value: (rect: Rect) => number) => {
    const values = rects.map(value);
    return Math.max(...values) - Math.min(...values) <= 1;
  };
  const [start, size] = row ? (["y", "height"] as const) : (["x", "width"] as const);
  const align = across((rect) => rect[start])
    ? "start"
    : across((rect) => rect[start] + rect[size] / 2)
      ? "center"
      : across((rect) => rect[start] + rect[size])
        ? "end"
        : "start";
  const room = (value: number) => Math.max(0, Math.round(value));
  const padding = frame
    ? {
        top: room(Math.min(...rects.map((rect) => rect.y))),
        right: room(frame.width - Math.max(...rects.map((rect) => rect.x + rect.width))),
        bottom: room(frame.height - Math.max(...rects.map((rect) => rect.y + rect.height))),
        left: room(Math.min(...rects.map((rect) => rect.x))),
      }
    : { top: 0, right: 0, bottom: 0, left: 0 };
  return { order, layout: { kind: row ? "row" : "column", gap: middleGap === undefined ? DEFAULT_GAP : room(middleGap), padding, align } };
}

/** Auto layout for the selection: a selected frame gets one that fits its layers, other layers go into a new frame with one. */
export function autoLayoutCommand(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  sceneNodes?: readonly SceneBox[] | null;
  makeId?: () => string;
}): HierarchyResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  const world = makeWorld(page, input.sceneNodes);
  const tops = topmostIds(page, [...new Set(input.selection)]);
  const frame = tops.length === 1 ? world.byId.get(tops[0]!) : undefined;
  if (frame?.kind !== "frame" || frame.children.length === 0) return groupSelectionCommand({ ...input, into: layoutLike });
  if (hasAutoLayout(frame)) return { ok: false, message: translateNow("cmd.layout.already", { name: frame.name }) };
  const block = selectionBlock(page, frame.id.value);
  if (!block.ok) return { ok: false, message: describeSelectionBlock(page, frame.id.value, block.reason) };

  // Pinned layers, and hidden ones that do not keep their space, have no place in the row; they stay in front of or behind the others.
  const placed = frame.children.map((id) => world.byId.get(id.value)!).filter(takesPlaceInFlow);
  if (placed.length === 0) return { ok: false, message: translateNow("cmd.layout.nothing", { name: frame.name }) };
  const locked = placed.find((node) => node.locked);
  if (locked) return { ok: false, message: translateNow("cmd.layout.childLocked", { name: frame.name, child: locked.name }) };
  const box = parentRect(world, frame.id.value);
  const { order, layout } = layoutLike(placed.map((node) => rectInParent(worldRect(world, node.id.value), box)), box);
  const operations: Operation[] = [];
  if (order.some((at, place) => at !== place)) {
    for (const at of order) operations.push({ kind: "MoveNode", id: placed[at]!.id, parent_id: frame.id });
  }
  operations.push({ kind: "SetLayout", id: frame.id, layout });
  return {
    ok: true,
    batch: batchOf(input.document, operations),
    selection: [frame.id.value],
    message: translateNow("cmd.layout.added", { name: frame.name }),
    layoutPlaced: true,
  };
}
