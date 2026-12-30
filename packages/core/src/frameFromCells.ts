// Frame from cells (`layout.grid-place.1` on a new frame): a rectangle of cells of a grid becomes a
// child frame that fills those cells, with a grid of its own taken from the tracks and gaps of the
// range, and the layers that lie wholly inside the rectangle move into it. One batch, one undo step,
// and no format change: the frame is a `grid` child with a `grid_cell` and a `grid_span`, as every
// other layer of a grid is. The tracks are sliced with the same helpers that read them
// (`columnTracksOf` / `rowTracksOf` through `storedTrack`), and the cells of the layers come from
// `placeItems`, never from a second copy of the placing.
//
// The core plans, it does not measure: without `fix` it slices the tracks as they are stored and
// sets no minimum on the frame. A caller that draws the picture with the engine (the web judge)
// names the tracks to write as px, in the frame or in the grid around it, in the base values or in
// the range the size was measured at; exactly those tracks are written, and reported back.
//
// At every width the picture is the same. A layer moves only when it lies wholly inside the
// rectangle in the base values and in every breakpoint range, where it is a layer of the grid at
// all; a layer that the frame takes cells from keeps its place by being given the cell it already
// stands in, per width when its place differs there. A width whose grid is not a grid, or whose
// columns do not reach the rectangle, refuses and names the width.
import { createId, parseId, MAX_GRID_COLUMNS, type Document, type GridCell, type Id, type LayoutGrid, type Node } from "./index";
import { MAX_GRID_ROWS, normalizedGridCell, placeAsk, placeItems, type PlacedArea } from "./gridPlace";
import { takesPlaceInFlow } from "./layoutItem";
import { normalizedGridSpan } from "./gridSpan";
import { columnTracksOf, rowTracksOf, storedGridLayout, storedTrack } from "./gridTracks";
import { nodeForRange, type BreakpointRange } from "./widthOverrides";
import type { Batch, Operation } from "./commands";

/** A rectangle of cells, counted from 1, as the inspector's four number fields give it. */
export interface CellRectangle {
  column: number;
  row: number;
  columns: number;
  rows: number;
}

/** One track to write as px: `index` counts from 0, in the frame's own grid or in the grid around it. */
export interface TrackFix {
  /** The range the size was measured at; null writes the base values. */
  rangeId: string | null;
  axis: "column" | "row";
  index: number;
  size: number;
}

/** A track written as px, with the name of the width it belongs to when it is not the base. */
export interface FixedTrack {
  axis: "column" | "row";
  index: number;
  size: number;
  width?: string;
}

export type FrameFromCellsRefusal =
  | { kind: "notFound" }
  | { kind: "fromComponent" }
  | { kind: "insideInstance" }
  | { kind: "locked"; name: string }
  | { kind: "notGrid" }
  | { kind: "rectangle" }
  | { kind: "width"; rangeId: string; name: string; reason: "notGrid" | "tooWide" }
  | { kind: "lockedLayer"; name: string }
  | { kind: "lockedPin"; name: string }
  | { kind: "wouldMove"; name: string; width?: string; by?: number }
  | { kind: "unverified" };

export type FrameFromCellsResult =
  | {
      ok: true;
      batch: Batch;
      frameId: Id;
      /** Layers that moved into the frame, in their order. */
      moved: { id: string; name: string }[];
      /** Layers of the grid in the base values that stay, because they reach out of the rectangle. */
      stayed: { id: string; name: string }[];
      /** Tracks of the new frame written as px, because a layer outside set them. */
      fixedTracks: FixedTrack[];
      /** Tracks of the grid around the frame written as px, so that nothing moves. */
      fixedParentTracks: FixedTrack[];
    }
  | { ok: false; refusal: FrameFromCellsRefusal };

const ZERO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 };

interface WidthContext {
  rangeId: string | null;
  range: BreakpointRange | null;
  layout: LayoutGrid;
  /** The effective child, by id, at this width. */
  effective: Map<string, Node>;
  /** The children that stand in cells at this width, in grid order. */
  flowing: Node[];
  /** The placed area of each flowing child, by id. */
  areas: Map<string, PlacedArea>;
}

const whollyInside = (area: PlacedArea, rectangle: CellRectangle): boolean =>
  area.column >= rectangle.column - 1 &&
  area.column + area.columns <= rectangle.column + rectangle.columns - 1 &&
  area.row >= rectangle.row - 1 &&
  area.row + area.rows <= rectangle.row + rectangle.rows - 1;

/** The grid of the new frame for one width: the tracks and gaps of the range, no padding of its own. */
function slicedLayout(parent: LayoutGrid, rectangle: CellRectangle): LayoutGrid {
  const layout: LayoutGrid = {
    kind: "grid",
    columns: rectangle.columns,
    gap: parent.gap,
    row_gap: parent.row_gap,
    padding: { ...ZERO_PADDING },
    align: parent.align,
  };
  if (parent.column_tracks) {
    layout.column_tracks = parent.column_tracks
      .slice(rectangle.column - 1, rectangle.column - 1 + rectangle.columns)
      .map(storedTrack);
  }
  if (parent.row_tracks) {
    // Rows past the stored list are hug by default: materialize them, so the frame's rows
    // are all said and a trailing empty row does not vanish from the frame's grid.
    layout.row_tracks = rowTracksOf(parent, rectangle.row + rectangle.rows - 1)
      .slice(rectangle.row - 1, rectangle.row - 1 + rectangle.rows)
      .map(storedTrack);
  }
  return layout;
}

/**
 * The layout with the fixes of one range written as px. A track list is materialized only on an
 * axis a fix lands on, and only as far as the fixes and the grid's own rows reach; every other
 * track stays as it is stored.
 */
function withFixes(layout: LayoutGrid, fixes: readonly TrackFix[], rows: number): LayoutGrid {
  if (fixes.length === 0) return layout;
  const next: LayoutGrid = { ...layout };
  for (const axis of ["column", "row"] as const) {
    const list = fixes.filter((fix) => fix.axis === axis);
    if (list.length === 0) continue;
    const reach = list.reduce((last, fix) => Math.max(last, fix.index + 1), 0);
    const tracks = axis === "column" ? columnTracksOf(layout) : rowTracksOf(layout, Math.max(rows, reach));
    for (const fix of list) tracks[fix.index] = { kind: "px", value: fix.size };
    if (axis === "column") next.column_tracks = tracks.map(storedTrack);
    else next.row_tracks = tracks.map(storedTrack);
  }
  return next;
}

/** The placed area of a layer at one width, from the flow when it flows, else from its own cell. */
function areaFor(context: WidthContext, id: string): PlacedArea | undefined {
  const area = context.areas.get(id);
  if (area) return area;
  const node = context.effective.get(id);
  const cell = node ? normalizedGridCell(node.grid_cell) : undefined;
  if (!cell || cell.column === undefined || cell.row === undefined) return undefined;
  return {
    column: cell.column - 1,
    row: cell.row - 1,
    columns: normalizedGridSpan(node!.grid_span)?.columns ?? 1,
    rows: cell.rows ?? 1,
    placed: true,
  };
}

/** The rows the movers fill in the frame at one width, for the stored form of its layout. */
function frameRowsUsed(context: WidthContext, rectangle: CellRectangle, moverIds: ReadonlySet<string>): number {
  let used = 0;
  for (const id of moverIds) {
    const area = areaFor(context, id);
    if (area) used = Math.max(used, area.row - (rectangle.row - 1) + area.rows);
  }
  return used;
}

/** A cell for a layer in the frame, keeping the alignment it already has at this width. */
function frameCell(area: PlacedArea, rectangle: CellRectangle, from: Node): GridCell {
  const cell: GridCell = {
    column: area.column - (rectangle.column - 1) + 1,
    row: area.row - (rectangle.row - 1) + 1,
    ...(area.rows > 1 ? { rows: area.rows } : {}),
  };
  if (from.grid_cell?.justify !== undefined) cell.justify = from.grid_cell.justify;
  if (from.grid_cell?.align !== undefined) cell.align = from.grid_cell.align;
  return cell;
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function frameFromCells(input: {
  document: Document;
  pageId: string;
  gridId: string;
  rectangle: CellRectangle;
  name: string;
  /** Tracks to write as px, measured by the engine at the width each fix names. */
  fix?: { frame?: TrackFix[]; parent?: TrackFix[] };
  makeId?: () => string;
}): FrameFromCellsResult {
  const { document, rectangle } = input;
  const page = document.manifest.pages.find((item) => item.id.value === input.pageId);
  const grid = page?.nodes.find((item) => item.id.value === input.gridId);
  if (!grid) {
    const inComponent = document.components.some((component) => component.nodes.some((item) => item.id.value === input.gridId));
    return { ok: false, refusal: inComponent ? { kind: "fromComponent" } : { kind: "notFound" } };
  }
  const byId = new Map(page!.nodes.map((item) => [item.id.value, item]));
  // A grid inside an instance, or one that is an instance itself, is not edited from the page.
  let cursor: Node | undefined = grid;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id.value)) {
    seen.add(cursor.id.value);
    if (cursor.kind === "instance" || cursor.component_ref !== null) {
      return { ok: false, refusal: { kind: "insideInstance" } };
    }
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }
  // A locked grid, or one under a locked layer, refuses before anything is built.
  cursor = grid;
  while (cursor) {
    if (cursor.locked) return { ok: false, refusal: { kind: "locked", name: cursor.name } };
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }

  const { column, row, columns, rows } = rectangle;
  if (
    ![column, row, columns, rows].every((value) => Number.isInteger(value)) ||
    column < 1 || row < 1 || columns < 1 || rows < 1 ||
    column + columns - 1 > MAX_GRID_COLUMNS || row + rows - 1 > MAX_GRID_ROWS
  ) {
    return { ok: false, refusal: { kind: "rectangle" } };
  }
  if (grid.layout.kind !== "grid") return { ok: false, refusal: { kind: "notGrid" } };
  if (column + columns - 1 > grid.layout.columns) return { ok: false, refusal: { kind: "rectangle" } };

  const breakpoints = document.manifest.breakpoints ?? [];
  const contexts: WidthContext[] = [];
  for (const range of [null, ...breakpoints]) {
    const rangeId = range?.id.value ?? null;
    const effectiveGrid = nodeForRange(grid, rangeId);
    if (effectiveGrid.layout.kind !== "grid") {
      return { ok: false, refusal: range ? { kind: "width", rangeId: range.id.value, name: range.name, reason: "notGrid" } : { kind: "notGrid" } };
    }
    if (column + columns - 1 > effectiveGrid.layout.columns) {
      return { ok: false, refusal: { kind: "width", rangeId: range!.id.value, name: range!.name, reason: "tooWide" } };
    }
    const effective = new Map<string, Node>();
    for (const childId of grid.children) {
      const child = byId.get(childId.value);
      if (child) effective.set(child.id.value, nodeForRange(child, rangeId));
    }
    const flowing = [...grid.children]
      .map((childId) => effective.get(childId.value))
      .filter((child): child is Node => child !== undefined && takesPlaceInFlow(child));
    const areas = new Map<string, PlacedArea>();
    placeItems(flowing.map(placeAsk), effectiveGrid.layout.columns).forEach((area, index) => {
      areas.set(flowing[index]!.id.value, area);
    });
    contexts.push({ rangeId, range, layout: effectiveGrid.layout, effective, flowing, areas });
  }
  const base = contexts[0]!;

  // A layer moves only when it lies wholly inside at every width, and stands in cells at every width.
  // A hidden layer stands in its own cell, not in the flow: it moves when that cell lies wholly
  // inside at every width where it is hidden, and in the flow at every width where it is shown.
  const childIds = grid.children.map((childId) => childId.value);
  const isMover = (id: string): boolean => contexts.every((context) => {
    const area = areaFor(context, id);
    return area !== undefined && whollyInside(area, rectangle);
  });
  const moverIds = childIds.filter(isMover);
  const moverSet = new Set(moverIds);
  // Stayed names only layers that reach into the rectangle and out of it, or that stand wholly
  // inside at one width and not at another. A layer wholly outside at every width is not named.
  const intersectsRectangle = (area: PlacedArea): boolean =>
    area.column < rectangle.column + rectangle.columns - 1 &&
    area.column + area.columns > rectangle.column - 1 &&
    area.row < rectangle.row + rectangle.rows - 1 &&
    area.row + area.rows > rectangle.row - 1;
  const stayed = childIds.filter((id) => {
    let insideSome = false;
    let outsideSome = false;
    let partial = false;
    for (const context of contexts) {
      const area = context.areas.get(id);
      if (!area) continue;
      if (whollyInside(area, rectangle)) insideSome = true;
      else if (intersectsRectangle(area)) partial = true;
      else outsideSome = true;
    }
    return partial || (insideSome && outsideSome);
  }).map((id) => ({ id, name: byId.get(id)!.name }));
  for (const id of moverIds) {
    if (byId.get(id)?.locked) return { ok: false, refusal: { kind: "lockedLayer", name: byId.get(id)!.name } };
  }

  // A locked layer that stands wholly inside in the base values refuses, even if a width keeps it out.
  for (const child of base.flowing) {
    if (child.locked && whollyInside(base.areas.get(child.id.value)!, rectangle)) {
      return { ok: false, refusal: { kind: "lockedLayer", name: child.name } };
    }
  }

  const frameId = parseId(input.makeId ? input.makeId() : createId().value);
  if (byId.has(frameId.value) || document.components.some((component) => component.nodes.some((item) => item.id.value === frameId.value))) {
    return { ok: false, refusal: { kind: "notFound" } };
  }
  // A trailing row of the rectangle that no mover stands in, and that is hug or auto, is
  // trimmed from the frame's own span: its height is nothing, and spanning it would add a
  // parent gap between the last used row and the empty row, moving everything above it.
  const lastMoverRow = moverIds.reduce((last, id) => Math.max(last, (base.areas.get(id)?.row ?? 0) + (base.areas.get(id)?.rows ?? 0) - 1), -1);
  const frameRectangle = lastMoverRow >= 0 && lastMoverRow < rectangle.row - 1 + rectangle.rows - 1
    ? { ...rectangle, rows: lastMoverRow - (rectangle.row - 1) + 1 }
    : rectangle;
  const frameCellValue: GridCell = {
    column, row,
    ...(frameRectangle.rows > 1 ? { rows: frameRectangle.rows } : {}),
    justify: "stretch", align: "stretch",
  };

  // The fixes, only of ranges this document has. The parent's tracks are written first: the
  // frame's slice at each width follows the grid around it, fixed tracks included.
  const known = new Set(contexts.map((context) => context.rangeId));
  const frameFixes = (input.fix?.frame ?? []).filter((fix) => known.has(fix.rangeId));
  const parentFixes = (input.fix?.parent ?? []).filter((fix) => known.has(fix.rangeId));
  const parentLayouts = contexts.map((context) =>
    withFixes(context.layout, parentFixes.filter((fix) => fix.rangeId === context.rangeId), rectangle.row + rectangle.rows - 1));
  const frameLayouts = contexts.map((context, at) =>
    withFixes(slicedLayout(parentLayouts[at]!, frameRectangle), frameFixes.filter((fix) => fix.rangeId === context.rangeId), frameRectangle.rows));
  const fixedEntry = (fix: TrackFix): FixedTrack => {
    const width = fix.rangeId === null ? undefined : contexts.find((context) => context.rangeId === fix.rangeId)?.range?.name;
    return { axis: fix.axis, index: fix.index, size: fix.size, ...(width !== undefined ? { width } : {}) };
  };

  const frameNode: Node = {
    id: frameId,
    kind: "frame",
    name: input.name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    layout: frameLayouts[0]!,
    size_mode: ["fill", "fill"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(columns > 1 ? { grid_span: { columns } } : {}),
    grid_cell: frameCellValue,
  };

  const operations: Operation[] = [{ kind: "CreateNode", node: frameNode, page_id: parseId(input.pageId) }];
  // The grid around the frame, with the tracks of each range that a fix writes.
  contexts.forEach((context, at) => {
    if (!parentFixes.some((fix) => fix.rangeId === context.rangeId)) return;
    const layout = parentLayouts[at]!;
    if (context.rangeId === null) operations.push({ kind: "SetLayout", id: parseId(input.gridId), layout });
    else operations.push({ kind: "SetWidthOverride", id: parseId(input.gridId), range_ids: [parseId(context.rangeId)], set: { layout } });
  });
  moverIds.forEach((id, index) => {
    operations.push({ kind: "MoveNode", id: parseId(id), parent_id: frameId, index });
  });
  // The frame takes the place of the first layer that moves, in the list that is left.
  const remaining = childIds.filter((id) => !moverSet.has(id));
  const firstMoverAt = childIds.findIndex((id) => moverSet.has(id));
  const frameIndex = firstMoverAt < 0 ? remaining.length : remaining.slice(0, firstMoverAt).length;
  operations.push({ kind: "MoveNode", id: frameId, parent_id: parseId(input.gridId), index: frameIndex });

  // The movers, in the base values and in every range where they stand elsewhere.
  for (const id of moverIds) {
    const baseArea = areaFor(base, id)!;
    const baseCell = normalizedGridCell(frameCell(baseArea, rectangle, byId.get(id)!));
    const currentCell = normalizedGridCell(byId.get(id)!.grid_cell);
    if (!sameJson(baseCell, currentCell)) {
      operations.push({ kind: "SetGridCell", id: parseId(id), grid_cell: baseCell ?? null });
    }
    const baseSpan = normalizedGridSpan(byId.get(id)!.grid_span);
    if ((baseSpan?.columns ?? 1) !== baseArea.columns) {
      operations.push({ kind: "SetGridSpan", id: parseId(id), grid_span: baseArea.columns > 1 ? { columns: baseArea.columns } : null });
    }
    for (const context of contexts.slice(1)) {
      const area = areaFor(context, id);
      if (!area) continue;
      const cell = normalizedGridCell(frameCell(area, rectangle, context.effective.get(id)!));
      const spanDiffers = (baseArea.columns !== area.columns);
      if (sameJson(cell, baseCell) && !spanDiffers) continue;
      const set: { grid_cell?: GridCell | null; grid_span?: { columns: number } | null } = {};
      if (!sameJson(cell, baseCell)) set.grid_cell = cell ?? null;
      if (spanDiffers) set.grid_span = area.columns > 1 ? { columns: area.columns } : null;
      operations.push({ kind: "SetWidthOverride", id: parseId(id), range_ids: [parseId(context.rangeId!)], set });
    }
  }

  // The layers that stay keep their place: where the frame takes cells from under a flowing layer,
  // the layer is given the cell it already stands in, so the flow has nowhere else to put it.
  const afterAreas = (pinned: (context: WidthContext, id: string) => Pick<Node, "grid_span" | "grid_cell"> | undefined) => {
    return contexts.map((context) => {
      const list = [...grid.children.map((childId) => childId.value)];
      const kept = list.filter((id) => !moverSet.has(id));
      kept.splice(frameIndex, 0, frameId.value);
      const asks: { ask: ReturnType<typeof placeAsk>; id: string }[] = [];
      for (const id of kept) {
        if (id === frameId.value) {
          asks.push({ ask: { columns, rows, at: { column, row } }, id });
        } else {
          const effective = context.effective.get(id);
          if (!effective || !takesPlaceInFlow(effective)) continue;
          asks.push({ ask: placeAsk(pinned(context, id) ?? effective), id });
        }
      }
      const areas = new Map<string, PlacedArea>();
      placeItems(asks.map((entry) => entry.ask), context.layout.columns).forEach((area, index) => {
        areas.set(asks[index]!.id, area);
      });
      return areas;
    });
  };
  const beforeAreas = contexts.map((context) => context.areas);
  const shifted = afterAreas(() => undefined);
  const pinnedIds = new Set<string>();
  contexts.forEach((_context, at) => {
    for (const [id, before] of beforeAreas[at]!) {
      if (moverSet.has(id)) continue;
      const after = shifted[at]!.get(id);
      if (!after || after.column !== before.column || after.row !== before.row || after.columns !== before.columns || after.rows !== before.rows) {
        pinnedIds.add(id);
      }
    }
  });
  for (const id of pinnedIds) {
    // A locked layer that only needs to keep its cell is not a mover: pinning it would move it.
    if (byId.get(id)?.locked) return { ok: false, refusal: { kind: "lockedPin", name: byId.get(id)!.name } };
  }
  const pinFor = (context: WidthContext, id: string): { cell: GridCell; span: number } => {
    const area = context.areas.get(id)!;
    const cell: GridCell = { column: area.column + 1, row: area.row + 1, ...(area.rows > 1 ? { rows: area.rows } : {}) };
    const from = context.effective.get(id)!;
    if (from.grid_cell?.justify !== undefined) cell.justify = from.grid_cell.justify;
    if (from.grid_cell?.align !== undefined) cell.align = from.grid_cell.align;
    return { cell, span: area.columns };
  };
  for (const id of pinnedIds) {
    const basePin = pinFor(base, id);
    const baseCell = normalizedGridCell(basePin.cell);
    if (!sameJson(baseCell, normalizedGridCell(byId.get(id)!.grid_cell))) {
      operations.push({ kind: "SetGridCell", id: parseId(id), grid_cell: baseCell ?? null });
    }
    if ((normalizedGridSpan(byId.get(id)!.grid_span)?.columns ?? 1) !== basePin.span) {
      operations.push({ kind: "SetGridSpan", id: parseId(id), grid_span: basePin.span > 1 ? { columns: basePin.span } : null });
    }
    for (const context of contexts.slice(1)) {
      if (!context.areas.has(id)) continue;
      const pin = pinFor(context, id);
      const cell = normalizedGridCell(pin.cell);
      if (sameJson(cell, baseCell) && pin.span === basePin.span) continue;
      const set: { grid_cell?: GridCell | null; grid_span?: { columns: number } | null } = {};
      if (!sameJson(cell, baseCell)) set.grid_cell = cell ?? null;
      if (pin.span !== basePin.span) set.grid_span = pin.span > 1 ? { columns: pin.span } : null;
      operations.push({ kind: "SetWidthOverride", id: parseId(id), range_ids: [parseId(context.rangeId!)], set });
    }
  }
  // With the pins, every staying layer stands where it stood; if that is not so, the width says why.
  const verified = afterAreas((context, id) => {
    if (!pinnedIds.has(id)) return undefined;
    const pin = pinFor(context, id);
    return { grid_span: pin.span > 1 ? { columns: pin.span } : undefined, grid_cell: pin.cell };
  });
  for (let at = 0; at < contexts.length; at += 1) {
    for (const [id, before] of beforeAreas[at]!) {
      if (moverSet.has(id)) continue;
      const after = verified[at]!.get(id);
      if (!after || after.column !== before.column || after.row !== before.row || after.columns !== before.columns || after.rows !== before.rows) {
        // The last check names the layer that would move, and the width when there is one:
        // the rectangle and the grid are not the reason.
        const range = contexts[at]!.range;
        return { ok: false, refusal: { kind: "wouldMove", name: byId.get(id)!.name, ...(range ? { width: range.name } : {}) } };
      }
    }
  }

  // The frame's own grid follows the parent's tracks of each width, fixes included, when they differ.
  const baseStored = JSON.stringify(storedGridLayout(frameLayouts[0]!, frameRowsUsed(base, frameRectangle, moverSet)));
  for (const [at, context] of contexts.entries()) {
    if (at === 0) continue;
    const stored = JSON.stringify(storedGridLayout(frameLayouts[at]!, frameRowsUsed(context, frameRectangle, moverSet)));
    if (stored === baseStored) continue;
    operations.push({
      kind: "SetWidthOverride",
      id: frameId,
      range_ids: [parseId(context.rangeId!)],
      set: { layout: frameLayouts[at]! },
    });
  }

  return {
    ok: true,
    batch: { expected_revision: document.manifest.revision, operations },
    frameId,
    moved: moverIds.map((id) => ({ id, name: byId.get(id)!.name })),
    stayed,
    fixedTracks: frameFixes.map(fixedEntry),
    fixedParentTracks: parentFixes.map(fixedEntry),
  };
}