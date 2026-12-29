// V5-W02, frame from cells: where a cell is under a point, and how a cell cursor moves. Pure, so the
// drag and the keyboard both come here. Cells are counted from 0; the rectangle they make is
// counted from 1, as the core stores it.
import type { CellRectangle } from "@layouthero/core";
import type { PlacedArea } from "@layouthero/core";

export interface Cell {
  column: number;
  row: number;
}

export interface CellSelection {
  anchor: Cell;
  focus: Cell;
}

/** The cell whose track holds `value` (in grid-local px), or null in a gap or past the end. */
function indexAt(lines: readonly [number, number][], value: number): number | null {
  return lines.findIndex(([start, size]) => value >= start && value < start + size) >= 0
    ? lines.findIndex(([start, size]) => value >= start && value < start + size)
    : null;
}

export function cellAtPoint(
  columns: readonly [number, number][],
  rows: readonly [number, number][],
  x: number,
  y: number,
): Cell | null {
  const column = indexAt(columns, x);
  const row = indexAt(rows, y);
  return column === null || row === null ? null : { column, row };
}

/** Whether a layer stands in the cell, by the placed areas of the grid. */
export function cellIsEmpty(areas: readonly PlacedArea[], cell: Cell): boolean {
  return !areas.some(
    (area) =>
      cell.column >= area.column &&
      cell.column < area.column + area.columns &&
      cell.row >= area.row &&
      cell.row < area.row + area.rows,
  );
}

export function rectangleOf(selection: CellSelection): CellRectangle {
  return {
    column: Math.min(selection.anchor.column, selection.focus.column) + 1,
    row: Math.min(selection.anchor.row, selection.focus.row) + 1,
    columns: Math.abs(selection.focus.column - selection.anchor.column) + 1,
    rows: Math.abs(selection.focus.row - selection.anchor.row) + 1,
  };
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

/**
 * One arrow of the keyboard. With no selection the cursor starts at the first cell and steps; without
 * Shift the anchor follows the cursor, so the range collapses; with Shift only the focus steps, so the
 * range widens. Null for a key that is not an arrow.
 */
export function moveCellCursor(
  selection: CellSelection | null,
  key: string,
  shift: boolean,
  bounds: { columns: number; rows: number },
): CellSelection | null {
  const step: Partial<Record<string, [number, number]>> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const delta = step[key];
  if (!delta) return null;
  const from = selection?.focus ?? { column: 0, row: 0 };
  const focus = {
    column: clamp(from.column + delta[0]!, bounds.columns - 1),
    row: clamp(from.row + delta[1]!, bounds.rows - 1),
  };
  if (!selection || !shift) return { anchor: focus, focus };
  return { anchor: selection.anchor, focus };
}
