// V5-W02, B086 to B088: one change of the columns or rows of a grid, as a layout and as operations. The inspector
// lists and the canvas headers both come here. A change that would leave the grid as it is gives null.
import {
  columnTracksOf,
  gridRowsUsed,
  normalizedGridCell,
  normalizedGridSpan,
  placeAsk,
  takesPlaceInFlow,
  placeItems,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  rowTracksOf,
  storedGridLayout,
  type GridCell,
  type GridTrack,
  type LayoutGrid,
  type Node,
  type Operation,
} from "@layouthero/core";

export type TrackAxis = "column" | "row";

/** What these edits read of the layers of a grid. */
export type GridChild = Pick<Node, "id" | "visible" | "placement" | "grid_span" | "grid_cell" | "locked"> & Partial<Pick<Node, "keeps_space" | "semantic_role">>;

export const trackLimit = (axis: TrackAxis): number => (axis === "column" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS);

/** Every column or row the grid has: rows are those stored and those the layers fill. */
export function trackList(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[]): GridTrack[] {
  if (axis === "column") return columnTracksOf(layout);
  return rowTracksOf(layout, gridRowsUsed(children, layout.columns)).slice(0, MAX_GRID_ROWS);
}

/** The layout with these tracks, or null when it would be stored as the old one. */
function withTracks(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[], tracks: GridTrack[]): LayoutGrid | null {
  let next: LayoutGrid;
  if (axis === "column") {
    next = { ...layout, columns: tracks.length, column_tracks: tracks };
  } else {
    const { row_tracks: _, ...rest } = layout;
    next = tracks.length === 0 ? rest : { ...rest, row_tracks: tracks };
  }
  const stored = (value: LayoutGrid) => JSON.stringify(storedGridLayout(value, gridRowsUsed(children, value.columns)));
  // A kept list of rows that the layers fill says nothing to the eye, but a change of its length is one: the
  // row that is taken away must not come back when the layers go.
  const shorter = layout.row_tracks !== undefined && next.row_tracks?.length !== layout.row_tracks.length;
  return !shorter && stored(next) === stored(layout) ? null : next;
}

/** One track change, as the lists and the canvas headers do it. The layer moves go with the layout, in one batch. */
export type TrackChange =
  | { kind: "remove"; axis: TrackAxis; index: number }
  | { kind: "add"; axis: TrackAxis; index: number }
  | { kind: "move"; axis: TrackAxis; from: number; to: number };

const placedCell = (child: GridChild): GridCell | null => {
  const cell = child.grid_cell;
  return cell?.column !== undefined && cell.row !== undefined ? cell : null;
};

/** The first cell of a span, 0-based, after its track moves. The first cell goes where the track goes; a cell
 * between the two tracks steps one way to follow it. A span keeps its first cell where that is possible. */
function movedFirst(first: number, from: number, to: number): number {
  if (first === from) return to;
  if (from < to && first > from && first <= to) return first - 1;
  if (from > to && first >= to && first < from) return first + 1;
  return first;
}

/**
 * The layers after a track change, with their cells and column spans as they stand in the new grid.
 * Locked layers are never changed. Flowing layers keep no cell, so they follow the layer order again.
 */
function shiftedChildren(children: readonly GridChild[], change: TrackChange, columnsAfter: number): GridChild[] {
  return children.map((child) => {
    if (child.locked) return child;
    const cell = placedCell(child);
    if (change.kind === "remove") {
      const removed = change.index + 1;
      if (change.axis === "column") {
        if (!cell) {
          const span = normalizedGridSpan(child.grid_span)?.columns ?? 1;
          return span > columnsAfter ? { ...child, grid_span: columnsAfter <= 1 ? undefined : { columns: columnsAfter } } : child;
        }
        let column = cell.column!;
        let span = normalizedGridSpan(child.grid_span)?.columns ?? 1;
        if (column > removed) column -= 1;
        else if (column === removed && span === 1) column = change.index === 0 ? 1 : change.index;
        // A span longer than one keeps its start: what is left of it is the track after the removed one.
        if (span > 1 && cell.column! <= removed && removed < cell.column! + span) span -= 1;
        if (column + span - 1 > columnsAfter) span = Math.max(1, columnsAfter - column + 1);
        return { ...child, grid_cell: { ...cell, column }, ...(span === 1 ? { grid_span: undefined } : { grid_span: { columns: span } }) };
      }
      if (!cell) return child;
      let row = cell.row!;
      const rows = cell.rows ?? 1;
      if (row > removed) row -= 1;
      else if (row === removed && rows === 1) row = change.index === 0 ? 1 : change.index;
      const shrunk = rows > 1 && cell.row! <= removed && removed < cell.row! + rows ? rows - 1 : rows;
      const { rows: _rows, ...rest } = cell;
      return { ...child, grid_cell: { ...rest, row, ...(shrunk > 1 ? { rows: shrunk } : {}) } };
    }
    if (change.kind === "add") {
      if (!cell) return child;
      if (change.axis === "column") {
        const first = cell.column! - 1;
        let span = normalizedGridSpan(child.grid_span)?.columns ?? 1;
        if (first < change.index) {
          // A track inside the span grows it by one, so the layer keeps every track it stood on.
          if (change.index >= first + span) return child;
          span = Math.min(span + 1, Math.max(1, MAX_GRID_COLUMNS - cell.column! + 1));
          return { ...child, grid_cell: { ...cell }, ...(span === 1 ? { grid_span: undefined } : { grid_span: { columns: span } }) };
        }
        const column = Math.min(cell.column! + 1, MAX_GRID_COLUMNS);
        if (column + span - 1 > MAX_GRID_COLUMNS) span = Math.max(1, MAX_GRID_COLUMNS - column + 1);
        return { ...child, grid_cell: { ...cell, column }, ...(span === 1 ? { grid_span: undefined } : { grid_span: { columns: span } }) };
      }
      const first = cell.row! - 1;
      let rows = cell.rows ?? 1;
      if (first < change.index) {
        if (change.index >= first + rows) return child;
        rows = Math.min(rows + 1, Math.max(1, MAX_GRID_ROWS - cell.row! + 1));
        const { rows: _rows, ...rest } = cell;
        return { ...child, grid_cell: { ...rest, ...(rows > 1 ? { rows } : {}) } };
      }
      const row = Math.min(cell.row! + 1, MAX_GRID_ROWS);
      if (row + rows - 1 > MAX_GRID_ROWS) rows = Math.max(1, MAX_GRID_ROWS - row + 1);
      const { rows: _rows, ...rest } = cell;
      return { ...child, grid_cell: { ...rest, row, ...(rows > 1 ? { rows } : {}) } };
    }
    // A move: only the first cell of a span is decided by the tracks; the length stays, unless it would run
    // past the last track, where it shrinks to fit.
    if (!cell) return child;
    if (change.axis === "column") {
      const first = movedFirst(cell.column! - 1, change.from, change.to);
      let span = normalizedGridSpan(child.grid_span)?.columns ?? 1;
      if (first + span > columnsAfter) span = Math.max(1, columnsAfter - first);
      return { ...child, grid_cell: { ...cell, column: first + 1 }, ...(span === 1 ? { grid_span: undefined } : { grid_span: { columns: span } }) };
    }
    const first = movedFirst(cell.row! - 1, change.from, change.to);
    let rows = cell.rows ?? 1;
    if (first + rows > MAX_GRID_ROWS) rows = Math.max(1, MAX_GRID_ROWS - first);
    const { rows: _rows, ...rest } = cell;
    return { ...child, grid_cell: { ...rest, row: first + 1, ...(rows > 1 ? { rows } : {}) } };
  });
}

export function setTrack(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[], index: number, track: GridTrack): LayoutGrid | null {
  const tracks = axis === "column" ? columnTracksOf(layout) : rowTracksOf(layout, index + 1);
  if (index < 0 || index >= tracks.length || index >= trackLimit(axis)) return null;
  return withTracks(layout, axis, children, tracks.map((old, at) => (at === index ? track : old)));
}

/** A new column takes a share of 1, a new row follows its content. */
export function addTrack(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[], index?: number): LayoutGrid | null {
  const tracks = trackList(layout, axis, children);
  if (tracks.length >= trackLimit(axis)) return null;
  tracks.splice(index ?? tracks.length, 0, { kind: axis === "column" ? "fr" : "hug" });
  return withTracks(layout, axis, children, tracks);
}

/** A grid keeps one column. A row that only the layers make is not there to remove. */
export function removeTrack(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[], index: number): LayoutGrid | null {
  const tracks = axis === "column" ? columnTracksOf(layout) : [...(layout.row_tracks ?? [])];
  if (index < 0 || index >= tracks.length || (axis === "column" && tracks.length === 1)) return null;
  tracks.splice(index, 1);
  return withTracks(layout, axis, children, tracks);
}

export function moveTrack(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[], from: number, to: number): LayoutGrid | null {
  const count = trackList(layout, axis, children).length;
  if (from === to || from < 0 || to < 0 || from >= count || to >= count) return null;
  const tracks = axis === "column" ? columnTracksOf(layout) : rowTracksOf(layout, Math.max(from, to) + 1);
  tracks.splice(to, 0, ...tracks.splice(from, 1));
  const moved = withTracks(layout, axis, children, tracks);
  if (moved) return moved;
  // Equal tracks trade places without a change of the layout, but placed layers still follow their track.
  const shifted = shiftedChildren(children, { kind: "move", axis, from, to }, layout.columns);
  return shifted.some((after, index) => JSON.stringify(normalizedGridCell(after.grid_cell)) !== JSON.stringify(normalizedGridCell(children[index]!.grid_cell)) || (normalizedGridSpan(after.grid_span)?.columns ?? 1) !== (normalizedGridSpan(children[index]!.grid_span)?.columns ?? 1)) ? layout : null;
}

/** A typed number of columns or rows. There are never fewer rows than the layers fill. */
export function setTrackCount(layout: LayoutGrid, axis: TrackAxis, children: readonly GridChild[], count: number): LayoutGrid | null {
  const least = axis === "column" ? 1 : gridRowsUsed(children, layout.columns);
  if (!Number.isInteger(count) || count < least || count > trackLimit(axis)) return null;
  const tracks = trackList(layout, axis, children);
  const added: GridTrack[] = Array.from({ length: Math.max(0, count - tracks.length) }, () => ({ kind: axis === "column" ? "fr" : "hug" }));
  return withTracks(layout, axis, children, [...tracks.slice(0, count), ...added]);
}

/** How many layers the grid places elsewhere when it goes from `before` columns to `after`. */
export function movedLayers(children: readonly GridChild[], before: number, after: number): number {
  const flowing = children.filter(takesPlaceInFlow);
  const place = (columns: number) => placeItems(flowing.map(placeAsk), columns);
  const old = place(before);
  return place(after).filter((area, index) => area.row !== old[index]!.row || area.column !== old[index]!.column || area.columns !== old[index]!.columns).length;
}

/**
 * The operations of a change. `shrinkSpans` is for the removal of a column: a span that no longer fits is stored
 * narrower. A typed number of columns keeps the spans, as it always did, so typing the old number brings them back.
 * With a `change`, the placed layers move with the track in the same batch.
 */
export function gridEditOperations(grid: Node, next: LayoutGrid, children: readonly GridChild[], shrinkSpans = false, change?: TrackChange): Operation[] {
  const operations: Operation[] = JSON.stringify(next) === JSON.stringify(grid.layout) ? [] : [{ kind: "SetLayout", id: grid.id, layout: next }];
  if (change) {
    const shifted = shiftedChildren(children, change, next.columns);
    children.forEach((child, index) => {
      const after = shifted[index]!;
      const beforeCell = normalizedGridCell(child.grid_cell);
      const afterCell = normalizedGridCell(after.grid_cell);
      if (JSON.stringify(beforeCell) !== JSON.stringify(afterCell)) {
        operations.push({ kind: "SetGridCell", id: child.id, grid_cell: afterCell ?? null });
      }
      const beforeSpan = normalizedGridSpan(child.grid_span)?.columns ?? 1;
      const afterSpan = normalizedGridSpan(after.grid_span)?.columns ?? 1;
      if (beforeSpan !== afterSpan) {
        operations.push({ kind: "SetGridSpan", id: child.id, grid_span: afterSpan === 1 ? null : { columns: afterSpan } });
      }
    });
    return operations;
  }
  if (!shrinkSpans) return operations;
  for (const child of children) {
    if (child.locked || (child.grid_span?.columns ?? 1) <= next.columns) continue;
    operations.push({ kind: "SetGridSpan", id: child.id, grid_span: next.columns === 1 ? null : { columns: next.columns } });
  }
  return operations;
}

/** How many layers stand elsewhere when the track at `index` is taken away: placed layers that move, flowing
 * layers whose place the change takes, and locked layers whose place would change too. */
export function trackMovedLayers(children: readonly GridChild[], axis: TrackAxis, index: number, columns: number): number {
  const placed = children.filter(takesPlaceInFlow);
  const before = placeItems(placed.map(placeAsk), columns);
  const afterChildren = shiftedChildren(placed, { kind: "remove", axis, index }, axis === "column" ? columns - 1 : columns);
  const after = placeItems(afterChildren.map(placeAsk), axis === "column" ? columns - 1 : columns);
  return after.filter((area, at) => {
    const old = before[at]!;
    return area.row !== old.row || area.column !== old.column || area.columns !== old.columns || area.rows !== old.rows;
  }).length;
}
