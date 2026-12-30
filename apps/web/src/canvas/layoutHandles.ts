// V5-F08, 0.4.7: the handles for the gap and padding of an auto layout. Positions are in the frame's
// own px, before its turn; the canvas places them on the screen.
import { paddingWithStrokeRoom, type Layout, type Node, type PlacedArea } from "@layouthero/core";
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

/** The columns and rows a grid is drawn with, each its start and size in the frame's own px, and the cells its layers take. */
export interface GridPlaces {
  columns: readonly [start: number, size: number][];
  rows: readonly [start: number, size: number][];
  areas: readonly PlacedArea[];
}

/**
 * The bars between the columns and rows of a grid. They follow the tracks: a layer of several rows or one smaller than
 * its cell says nothing of where a gap is.
 */
function gridBars({ columns, rows, areas }: GridPlaces, zoom: number): LayoutHandle[] {
  /** The layer in a cell, counted from 0; the later one where two share it. */
  const at = (column: number, row: number): number =>
    areas.findLastIndex((area) => column >= area.column && column < area.column + area.columns && row >= area.row && row < area.row + area.rows);
  const bars: LayoutHandle[] = [];
  // Columns too narrow to stand between have no bars at all, not a pile of them.
  const crowded = columns.length > 2 && columns.slice(1, -1).some(([start], index) => (columns[index + 2]![0] - start) * zoom < APART_PX);
  if (!crowded) {
    rows.forEach(([top, height], row) => {
      for (let column = 0; column + 1 < columns.length; column += 1) {
        const [left, right] = [at(column, row), at(column + 1, row)];
        if (left < 0 || right < 0 || left === right) continue;
        bars.push(between(`gap-${row}-${column}`, "gap", column, "x", columns[column]![0] + columns[column]![1], columns[column + 1]![0], top, top + height));
      }
    });
  }
  for (let row = 0; row + 1 < rows.length; row += 1) {
    const holds = (line: number) => columns.some((_, column) => at(column, line) >= 0);
    if (!holds(row) || !holds(row + 1)) continue;
    // The longest run of columns in which no layer reaches over the gap.
    let [first, last] = [0, -1];
    for (let start = 0, column = 0; column < columns.length; column += 1) {
      const above = at(column, row);
      if (above >= 0 && above === at(column, row + 1)) start = column + 1;
      else if (column - start > last - first) [first, last] = [start, column];
    }
    if (last < first) continue;
    bars.push(between(`row-${row}`, "row_gap", row, "y", rows[row]![0] + rows[row]![1], rows[row + 1]![0], columns[first]![0], columns[last]![0] + columns[last]![1]));
  }
  return bars;
}

/**
 * `children` are the boxes of the layers the layout places, in the frame's own px. `owner` is the frame
 * itself, for the room its own stroke asks of its padding; without it the authored padding stands. `grid` says
 * where a grid's cells are.
 */
export function layoutHandles(layout: Auto, frame: { width: number; height: number }, children: readonly Rect[], zoom: number, owner?: Pick<Node, "kind" | "surface">, grid?: GridPlaces): LayoutHandle[] {
  const inside = INSET_PX / zoom;
  const padding = owner ? paddingWithStrokeRoom(layout, owner) : layout.padding;
  const handles: LayoutHandle[] = SIDES.map((side): LayoutHandle => {
    // In the middle of the padding itself: on a thick stroke with little padding the bar would lie on the stroke.
    const depth = Math.max(inside, padding[side] - layout.padding[side] / 2);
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
  if (layout.kind === "grid" && grid) return [...handles, ...gridBars(grid, zoom)];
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

/** A gap or a padding after a drag: whole px. A fraction is typed; one that is there stays until the drag has made a px.
 * A drag goes no further below zero than it began. */
export const draggedSpace = (from: number, by: number): number => (Math.abs(by) < 0.5 ? from : Math.max(Math.min(0, from), Math.round(from + by)));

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
