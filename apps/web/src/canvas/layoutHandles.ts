// V5-F08, 0.4.7: the handles for the gap and padding of an auto layout (DESIGN-0.4.5.md). Positions are in the frame's
// own px, before its turn; the canvas places them on the screen.
import type { Layout } from "@layouthero/core";
import type { Rect } from "./types.ts";

type Auto = Exclude<Layout, { kind: "none" }>;
export type Side = "top" | "right" | "bottom" | "left";

export interface LayoutHandle {
  key: string;
  kind: "padding" | "gap";
  side?: Side;
  /** The value a gap handle changes. */
  field?: "gap" | "row_gap";
  /** How many gaps lie before this one on its way from the padding; a drag of it moves it by that and a half. */
  index?: number;
  /** The way the handle is dragged. */
  axis: "x" | "y";
  x: number;
  y: number;
  /** A gap handle's size along its drag (the gap) and across it (what the neighbors share). */
  gap?: number;
  length?: number;
}

/** A padding handle stands clear of the handles that resize the layer. */
const INSET_PX = 12;
const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
const EPSILON = 1e-3;
/** Two bars of one line nearer than this on the screen would lie on each other. */
const APART_PX = 8;

type Axis = "x" | "y";
const from = (box: Rect, axis: Axis) => (axis === "x" ? box.x : box.y);
const size = (box: Rect, axis: Axis) => (axis === "x" ? box.width : box.height);
const to = (box: Rect, axis: Axis) => from(box, axis) + size(box, axis);

/** The children that follow each other along the axis, line by line as the layout wraps them. */
function lines(children: readonly Rect[], axis: Axis): Rect[][] {
  const across: Axis = axis === "x" ? "y" : "x";
  const rows: Rect[][] = [];
  let edge = -Infinity;
  for (const box of [...children].sort((a, b) => from(a, across) - from(b, across))) {
    if (rows.length === 0 || from(box, across) >= edge - EPSILON) rows.push([box]);
    else rows[rows.length - 1]!.push(box);
    edge = rows[rows.length - 1]!.length === 1 ? to(box, across) : Math.max(edge, to(box, across));
  }
  for (const row of rows) row.sort((a, b) => from(a, axis) - from(b, axis));
  return rows;
}

/** A bar between two that follow each other along the axis, in the middle of what both cover across it. */
function between(key: string, field: "gap" | "row_gap", index: number, axis: Axis, low: number, high: number, crossLow: number, crossHigh: number): LayoutHandle {
  const [along, cross] = [(low + high) / 2, (crossLow + crossHigh) / 2];
  return { key, kind: "gap", field, index, axis, x: axis === "x" ? along : cross, y: axis === "x" ? cross : along, gap: Math.max(0, high - low), length: Math.max(0, crossHigh - crossLow) };
}

/** `children` are the boxes of the layers the layout places, in the frame's own px. */
export function layoutHandles(layout: Auto, frame: { width: number; height: number }, children: readonly Rect[], zoom: number): LayoutHandle[] {
  const inside = INSET_PX / zoom;
  const handles: LayoutHandle[] = SIDES.map((side): LayoutHandle => {
    const depth = Math.max(inside, layout.padding[side] / 2);
    const upright = side === "left" || side === "right";
    return {
      key: side,
      kind: "padding",
      side,
      axis: upright ? "x" : "y",
      x: side === "left" ? depth : side === "right" ? frame.width - depth : frame.width / 2,
      y: side === "top" ? depth : side === "bottom" ? frame.height - depth : frame.height / 2,
    };
  });
  const main: Axis = layout.kind === "column" ? "y" : "x";
  const across: Axis = main === "x" ? "y" : "x";
  const rows = lines(children, main);
  rows.forEach((row, line) => {
    // Layers too small to stand between have no bars at all, not a pile of them.
    const crowded = row.length > 2 && row.slice(1, -1).some((box, index) => (size(box, main) + Math.max(0, from(row[index + 2]!, main) - to(box, main))) * zoom < APART_PX);
    if (crowded) return;
    for (let index = 0; index + 1 < row.length; index += 1) {
      const [a, b] = [row[index]!, row[index + 1]!];
      handles.push(between(`gap-${line}-${index}`, "gap", index, main, to(a, main), from(b, main), Math.max(from(a, across), from(b, across)), Math.min(to(a, across), to(b, across))));
    }
  });
  if (layout.kind === "wrap" || layout.kind === "grid") {
    for (let line = 0; line + 1 < rows.length; line += 1) {
      const [above, below] = [rows[line]!, rows[line + 1]!];
      const all = [...above, ...below];
      handles.push(between(`row-${line}`, "row_gap", line, across, Math.max(...above.map((box) => to(box, across))), Math.min(...below.map((box) => from(box, across))), Math.min(...all.map((box) => from(box, main))), Math.max(...all.map((box) => to(box, main)))));
    }
  }
  return handles;
}

/** A gap or a padding after a drag: whole px. A fraction is typed; one that is there stays until the drag has made a px. */
export const draggedSpace = (from: number, by: number): number => (Math.abs(by) < 0.5 ? from : Math.max(0, Math.round(from + by)));

/** The layout after its handle went `delta` px (the frame's own). Shift: both sides of the axis; Alt: all four. */
export function layoutAfter(layout: Auto, handle: LayoutHandle, delta: { x: number; y: number }, keys: { shift: boolean; alt: boolean }): Auto {
  const along = handle.axis === "x" ? delta.x : delta.y;
  if (handle.kind === "gap") {
    const next = draggedSpace(handle.field === "row_gap" && (layout.kind === "wrap" || layout.kind === "grid") ? layout.row_gap : layout.gap, along / ((handle.index ?? 0) + 0.5));
    return { ...layout, [handle.field!]: next } as Auto;
  }
  const side = handle.side!;
  const inward = side === "right" || side === "bottom" ? -along : along;
  const next = draggedSpace(layout.padding[side], inward);
  const pair: Side[] = side === "left" || side === "right" ? ["left", "right"] : ["top", "bottom"];
  const changed = keys.alt ? SIDES : keys.shift ? pair : [side];
  return { ...layout, padding: { ...layout.padding, ...Object.fromEntries(changed.map((name) => [name, next])) } } as Auto;
}
