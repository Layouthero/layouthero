// Grid column span (`layout.grid-span.1`): a child of a grid frame may occupy several columns.
//
// Storage is the optional `Node.grid_span`. A span of 1 is the absent field, so other documents
// keep their bytes; `format_version` stays 1 and a document that uses it declares the feature
// (see migrations.ts). A span above the parent's column count is valid: the engine clamps it.
import { MAX_GRID_COLUMNS, type Node } from "./index";

export const GRID_SPAN_FEATURE = "layout.grid-span.1";

export interface GridSpan {
  /** Columns the child occupies, 1..MAX_GRID_COLUMNS. */
  columns: number;
}

/** Validate a node's `grid_span`. Null when valid or absent. Works on raw JSON and typed nodes. */
export function gridSpanError(node: { grid_span?: unknown }, context: string): string | null {
  const raw = node.grid_span;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return `${context}.grid_span must be an object.`;
  for (const key of Object.keys(raw)) {
    if (key !== "columns") return `${context}.grid_span.${key} is not a grid span field.`;
  }
  const columns = (raw as { columns?: unknown }).columns;
  if (typeof columns !== "number" || !Number.isInteger(columns) || columns < 1 || columns > MAX_GRID_COLUMNS) {
    return `${context}.grid_span.columns must be an integer between 1 and ${MAX_GRID_COLUMNS}.`;
  }
  return null;
}

/** The stored form: undefined for one column (the field is omitted). */
export function normalizedGridSpan(span: GridSpan | null | undefined): GridSpan | undefined {
  return span && span.columns !== 1 ? { columns: span.columns } : undefined;
}

/** Columns the child really takes in a grid of `columns` columns (mirrors the Rust engine). */
export function effectiveSpan(node: Pick<Node, "grid_span">, columns: number): number {
  return Math.max(1, Math.min(node.grid_span?.columns ?? 1, columns));
}

/** Row-major auto placement in tree order, without dense packing (mirrors the Rust engine). */
export function gridCells(spans: readonly number[], columns: number): { row: number; col: number; span: number }[] {
  let row = 0;
  let col = 0;
  return spans.map((span) => {
    if (col + span > columns) {
      row += 1;
      col = 0;
    }
    const cell = { row, col, span };
    col += span;
    return cell;
  });
}
