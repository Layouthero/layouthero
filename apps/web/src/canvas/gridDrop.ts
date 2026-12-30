// V5-W02, 0.5.0 (B091): a drop on an empty cell of a grid places the layer in that cell.
//
// One pure rule, used by `dropCommand` for the picture during a drag and for the edit at its end,
// so the two cannot differ. A hit answers the cell, counted from 1, and `area`: the rectangle of
// the cells the layer would take, in the grid's own upright coordinates (counted from the box of
// the grid, as the engine's lines are). Null leaves the drop exactly as it is today.
import {
  activeRange,
  MAX_GRID_ROWS,
  placeAsk,
  paddingWithStrokeRoom,
  placeItems,
  uprightPoint,
  widthOverrideFor,
  type BreakpointRange,
  type LayoutGrid,
  type Node,
  type TurnedBox,
} from "@layouthero/core";
import type { RendererGrid } from "@layouthero/renderer";
import type { SceneBox } from "./types.ts";

export interface GridDropHit {
  /** 1..columns, after a span that would run past the last column has moved left. */
  column: number;
  /** 1..MAX_GRID_ROWS. */
  row: number;
  /** The cells the layer would take, in the grid's own upright coordinates. */
  area: { x: number; y: number; width: number; height: number };
}

export interface GridDropInput {
  /** The grid as shown; at a width range the caller passes the range's values. */
  grid: Node;
  /** The shown box of the grid, with its turn. */
  box: SceneBox;
  /** The shown children without anchors and without the dragged layer, in layer order. */
  children: readonly Node[];
  /** The lines of the engine for this grid; null when the engine has not drawn it. */
  lines: RendererGrid | undefined;
  /** The pointer on the page. */
  at: { x: number; y: number };
  /** The dragged layer as shown. */
  dragged: Node;
  /** The nodes of the page, for the width-range check of `ownLayoutAtThisWidth`. */
  byId: ReadonlyMap<string, Node>;
  sceneNodes: readonly SceneBox[];
  breakpoints?: readonly BreakpointRange[] | undefined;
  /**
   * The layer the drop would come before if it flowed, as `slotAt` gives it; `null` when the drop
   * would be last. Absent when the caller has no slot: then the flowing check is skipped.
   */
  slotBefore?: string | null;
}

/** Whether the engine draws the layer with a layout that its width range holds: the top frame picks the range. */
export function ownLayoutAtThisWidth(node: Node, byId: Map<string, Node>, sceneNodes: readonly SceneBox[], breakpoints: readonly BreakpointRange[] | undefined): boolean {
  let root = node;
  while (root.parent_id) root = byId.get(root.parent_id.value)!;
  // As the engine: a fixed frame goes by its stored width, one that fills or hugs by the width it takes.
  const width = root.size_mode[0] === "fixed"
    ? Math.min(Math.max(root.geometry.width, root.min[0]), Math.max(root.max[0], root.min[0]))
    : sceneNodes.find((item) => item.id === root.id.value)?.width;
  const range = width === undefined ? null : activeRange(breakpoints, width);
  return range !== null && widthOverrideFor(node, range.id.value)?.set.layout !== undefined;
}

/** The line under a local coordinate, or null in a gap. */
function lineAt(lines: readonly [number, number][], local: number): { index: number; start: number; size: number } | null {
  const found = lines.findIndex(([start, size]) => local >= start && local < start + size);
  return found < 0 ? null : { index: found, start: lines[found]![0], size: lines[found]![1] };
}

export function gridDrop(input: GridDropInput): GridDropHit | null {
  const { grid, box, children, lines, at, dragged } = input;
  if (grid.layout.kind !== "grid") return null;
  const layout: LayoutGrid = grid.layout;
  // The checks of `subjectOf` (gridTrackTool): a grid drawn with another width's layout, or lines
  // that do not say what the layout says, is not edited here.
  if (!lines || lines.columns.length !== layout.columns) return null;
  if (ownLayoutAtThisWidth(grid, input.byId as Map<string, Node>, input.sceneNodes, input.breakpoints)) return null;

  const point = uprightPoint(box as TurnedBox, at.x, at.y);
  const localX = point.x - box.x;
  const localY = point.y - box.y;
  const padding = paddingWithStrokeRoom(layout, grid);
  if (localX < padding.left || localX > box.width - padding.right || localY < padding.top || localY > box.height - padding.bottom) return null;

  const columnLine = lineAt(lines.columns, localX);
  if (!columnLine) return null; // A gap between two columns.
  let column = columnLine.index + 1;

  let row: number;
  let areaY = 0;
  let areaHeight = 0;
  const rowLine = lineAt(lines.rows, localY);
  if (rowLine) {
    row = rowLine.index + 1;
  } else if (lines.rows.length === 0) {
    row = 1;
    areaY = padding.top;
    areaHeight = dragged.geometry.height;
  } else {
    const last = lines.rows[lines.rows.length - 1]!;
    if (localY <= last[0] + last[1]) return null; // A gap between two rows.
    row = lines.rows.length + 1;
    if (row > MAX_GRID_ROWS) return null;
    areaY = last[0] + last[1] + layout.row_gap;
    areaHeight = dragged.geometry.height;
  }

  const columnSpan = Math.min(Math.max(1, dragged.grid_span?.columns ?? 1), layout.columns);
  if (column + columnSpan - 1 > layout.columns) column = layout.columns - columnSpan + 1;
  const rowSpan = Math.max(1, dragged.grid_cell?.rows ?? 1);
  if (row + rowSpan - 1 > MAX_GRID_ROWS) row = Math.max(1, MAX_GRID_ROWS - rowSpan + 1);

  // The rectangle of the cells taken, row by row: rows past the drawn ones are as high as the layer.
  const areaX = lines.columns[column - 1]![0];
  const areaWidth = lines.columns.slice(column - 1, column - 1 + columnSpan).reduce((sum, [, size]) => sum + size, 0) + layout.gap * (columnSpan - 1);
  if (rowLine) {
    let height = 0;
    for (let r = row; r < row + rowSpan; r += 1) {
      if (r > row) height += layout.row_gap;
      height += r - 1 < lines.rows.length ? lines.rows[r - 1]![1] : dragged.geometry.height;
    }
    areaY = lines.rows[row - 1]![0];
    areaHeight = height;
  } else if (rowSpan > 1) {
    areaHeight = dragged.geometry.height * rowSpan + layout.row_gap * (rowSpan - 1);
  }

  // "Empty" by `placeItems` over the other children: no layer stands in the cell under the
  // pointer, and no placed layer stands in any cell the span would take. Flowing layers under
  // the rest of the span are fine: they flow around.
  const areas = placeItems(children.map(placeAsk), layout.columns);
  const covers = (area: { column: number; row: number; columns: number; rows: number }, c: number, r: number) =>
    c >= area.column && c < area.column + area.columns && r >= area.row && r < area.row + area.rows;
  const pointerCell = { column: columnLine.index, row: rowLine ? rowLine.index : row - 1 };
  if (areas.some((area) => covers(area, pointerCell.column, pointerCell.row))) return null;
  for (let r = row - 1; r < row - 1 + rowSpan; r += 1) {
    for (let c = column - 1; c < column - 1 + columnSpan; c += 1) {
      if (c === pointerCell.column && r === pointerCell.row) continue;
      if (areas.some((area) => area.placed && covers(area, c, r))) return null;
    }
  }

  // No cell is stored when flowing gives the same place: in the order the drop would give
  // today, if the layer flows exactly onto this cell, the drop reorders as today.
  if (input.slotBefore !== undefined) {
    const order = [...children];
    const atIndex = input.slotBefore === null ? order.length : order.findIndex((child) => child.id.value === input.slotBefore);
    order.splice(atIndex < 0 ? order.length : atIndex, 0, dragged);
    const flowing = { columns: columnSpan, rows: rowSpan };
    const placed = placeItems(order.map((node) => (node === dragged ? flowing : placeAsk(node))), layout.columns);
    const landed = placed[order.indexOf(dragged)]!;
    if (landed.column + 1 === column && landed.row + 1 === row) return null;
  }

  return { column, row, area: { x: areaX, y: areaY, width: areaWidth, height: areaHeight } };
}
