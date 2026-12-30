// Items in grid cells (`layout.grid-place.1`): a row span, a cell of its own and an alignment in it.
//
// Storage is the optional `Node.grid_cell`. Every key is optional and a default is never written: no
// `column` and `row` (both or neither) means the layer flows, no `rows` means one row, no `justify` or
// `align` means as the grid says. Column span stays in `grid_span`. `format_version` stays 1.
// The layers stand where CSS sparse placement puts them. Mirrors `grid_place.rs`.
import { MAX_GRID_COLUMNS, type Alignment, type Node } from "./index";

export const GRID_PLACE_FEATURE = "layout.grid-place.1";
/** Rows a grid may store, the last row a layer may be put in and the longest row span. */
export const MAX_GRID_ROWS = 100;

export type CellAlignment = "start" | "center" | "end" | "stretch";

export interface GridCell {
  /** 1..MAX_GRID_COLUMNS, only together with `row`. */
  column?: number;
  /** 1..MAX_GRID_ROWS, only together with `column`. */
  row?: number;
  /** Rows the layer takes, 1..MAX_GRID_ROWS. */
  rows?: number;
  /** Across its cell. */
  justify?: CellAlignment;
  /** Down its cell. */
  align?: CellAlignment;
}

const KEYS = ["column", "row", "rows", "justify", "align"] as const;
const ALIGNMENTS: ReadonlySet<unknown> = new Set<CellAlignment>(["start", "center", "end", "stretch"]);
// Read when asked: `index` imports this module before it has named its limits.
const limitOf = (key: "column" | "row" | "rows"): number => (key === "column" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS);

/** Validate a node's `grid_cell`. Null when valid or absent. Works on raw JSON and typed nodes. */
export function gridCellError(node: { grid_cell?: unknown }, context: string): string | null {
  const raw = node.grid_cell;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return `${context}.grid_cell must be an object.`;
  const cell = raw as Record<string, unknown>;
  const unknown = Object.keys(cell).find((key) => !(KEYS as readonly string[]).includes(key));
  if (unknown !== undefined) return `${context}.grid_cell.${unknown} is not a grid cell field.`;
  for (const key of ["column", "row", "rows"] as const) {
    const value = cell[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > limitOf(key)) {
      return `${context}.grid_cell.${key} must be an integer between 1 and ${limitOf(key)}.`;
    }
  }
  if ((cell.column === undefined) !== (cell.row === undefined)) {
    return `${context}.grid_cell needs both column and row, or neither.`;
  }
  for (const key of ["justify", "align"] as const) {
    if (cell[key] !== undefined && !ALIGNMENTS.has(cell[key])) {
      return `${context}.grid_cell.${key} must be start, center, end or stretch.`;
    }
  }
  return null;
}

/** The stored form: one row is not written, and a cell that says nothing is not written at all. */
export function normalizedGridCell(cell: GridCell | null | undefined): GridCell | undefined {
  if (!cell) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of KEYS) {
    if (cell[key] !== undefined && !(key === "rows" && cell.rows === 1)) out[key] = cell[key];
  }
  return Object.keys(out).length === 0 ? undefined : (out as GridCell);
}

/** What a layer asks of its grid. `column` and `row` are counted from 1, as stored. */
export interface PlaceAsk {
  columns: number;
  rows: number;
  at?: { column: number; row: number };
}

/** The cells a layer takes, counted from 0. */
export interface PlacedArea {
  column: number;
  row: number;
  columns: number;
  rows: number;
  /** Whether it stands in the cell it was put in; false for a layer that flows. */
  placed: boolean;
}

export function placeAsk(node: Pick<Node, "grid_span" | "grid_cell">): PlaceAsk {
  const cell = node.grid_cell;
  return {
    columns: node.grid_span?.columns ?? 1,
    rows: cell?.rows ?? 1,
    ...(cell?.column !== undefined && cell.row !== undefined ? { at: { column: cell.column, row: cell.row } } : {}),
  };
}

/**
 * Where each item stands in a grid of `columns` columns, as CSS sparse placement does it: items with a
 * cell first, overlaps allowed; then the others, in their order and never backwards, over free cells.
 * A cell past the last column is not used, so that the layer does not land on another one.
 */
export function placeItems(asks: readonly PlaceAsk[], columns: number): PlacedArea[] {
  const count = Math.max(1, columns);
  const taken = new Set<number>();
  const take = ({ column, row, columns: wide, rows }: PlacedArea) => {
    for (let r = row; r < row + rows; r += 1) for (let c = column; c < column + wide; c += 1) taken.add(r * count + c);
  };
  const free = (column: number, row: number, wide: number, rows: number) => {
    for (let r = row; r < row + rows; r += 1) for (let c = column; c < column + wide; c += 1) if (taken.has(r * count + c)) return false;
    return true;
  };
  const out: (PlacedArea | undefined)[] = asks.map((ask) => {
    if (!ask.at || ask.at.column > count) return undefined;
    const column = ask.at.column - 1;
    const area = { column, row: ask.at.row - 1, columns: Math.max(1, Math.min(ask.columns, count - column)), rows: Math.max(1, ask.rows), placed: true };
    take(area);
    return area;
  });
  let row = 0;
  let column = 0;
  return out.map((placed, index) => {
    if (placed) return placed;
    const wide = Math.max(1, Math.min(asks[index]!.columns, count));
    const rows = Math.max(1, asks[index]!.rows);
    for (;;) {
      if (column + wide > count) {
        row += 1;
        column = 0;
      } else if (free(column, row, wide, rows)) break;
      else column += 1;
    }
    const area = { column, row, columns: wide, rows, placed: false };
    take(area);
    return area;
  });
}

/**
 * The first two layers whose seen order goes back: the layer seen first, then the one seen after it, in
 * the order of the layer list. Null when the layers are seen row by row in the order they are in. That
 * order is the one a keyboard and a screen reader follow, and putting a layer in a cell does not change
 * it. `children` are the layers the grid places: the shown ones without anchors.
 */
export function gridOrderDifference(children: readonly (Pick<Node, "name" | "grid_span" | "grid_cell"> & Partial<Pick<Node, "visible">>)[], columns: number): [string, string] | null {
  // A hidden layer that keeps its space moves the others, and nobody sees it out of its order.
  const seen = placeItems(children.map(placeAsk), columns).flatMap((area, index) => (children[index]!.visible === false ? [] : [{ area, name: children[index]!.name }]));
  for (let index = 1; index < seen.length; index += 1) {
    const { area: before, name } = seen[index - 1]!;
    const { area } = seen[index]!;
    if (area.row < before.row || (area.row === before.row && area.column < before.column)) return [seen[index]!.name, name];
  }
  return null;
}

/** Whether the layers of a grid are seen in another order than the order they are in. */
export function readsInAnotherOrder(children: Parameters<typeof gridOrderDifference>[0], columns: number): boolean {
  return gridOrderDifference(children, columns) !== null;
}

/** How a layer stands in its cell across and down: its own choice, or what the grid says. */
export function cellAlignment(node: Pick<Node, "grid_cell">, grid: Alignment): { justify: CellAlignment; align: CellAlignment } {
  return {
    justify: node.grid_cell?.justify ?? (grid === "justify" ? "stretch" : grid),
    align: node.grid_cell?.align ?? (grid === "justify" ? "start" : grid),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const says = (cell: unknown): boolean => isRecord(cell) && normalizedGridCell(cell as GridCell) !== undefined;

/** Whether a raw layer needs the feature: it or a width range of it has a cell that says something. */
export function nodeUsesGridPlace(node: Record<string, unknown>): boolean {
  const ranges = Array.isArray(node.width_overrides) ? node.width_overrides : [];
  return says(node.grid_cell) || ranges.some((range) => isRecord(range) && isRecord(range.set) && says(range.set.grid_cell));
}
