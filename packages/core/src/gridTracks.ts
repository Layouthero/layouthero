// Grid track sizes (`layout.grid-tracks.1`): every column and row of a grid has a size of its own.
//
// Storage is `column_tracks` and `row_tracks` of a grid layout, both optional. A grid without them is the
// equal grid of before, with its bytes, boxes and CSS. `columns` stays and is the number of column tracks;
// rows past `row_tracks` are `hug`. Commands never store tracks that say what the old grid says, so
// setting tracks and taking them away gives back the bytes of before. `format_version` stays 1.
// Mirrors `grid_tracks.rs`.
import { MAX_GRID_ROWS, placeAsk, placeItems } from "./gridPlace";
import { takesPlaceInFlow } from "./layoutItem";
import { MAX_COORDINATE, MAX_GRID_COLUMNS, type Layout, type LayoutGrid, type Node } from "./index";

export const GRID_TRACKS_FEATURE = "layout.grid-tracks.1";
/** The largest share a flexible track may ask for. */
export const MAX_TRACK_FR = 1000;

export type GridTrackKind = "fr" | "px" | "auto" | "hug";

/** `value` is the share of an `fr` track (absent: 1) or the pixels of a `px` track. */
export interface GridTrack {
  kind: GridTrackKind;
  value?: number;
}

const KINDS: ReadonlySet<string> = new Set<GridTrackKind>(["fr", "px", "auto", "hug"]);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function trackError(raw: unknown, context: string): string | null {
  if (!isRecord(raw)) return `${context} must be an object.`;
  const unknown = Object.keys(raw).find((key) => key !== "kind" && key !== "value");
  if (unknown !== undefined) return `${context}.${unknown} is not a track field.`;
  const { kind, value } = raw;
  if (typeof kind !== "string" || !KINDS.has(kind)) return `${context}.kind must be fr, px, auto or hug.`;
  if (kind === "auto" || kind === "hug") {
    return value === undefined ? null : `${context}.value is not used by a ${kind} track.`;
  }
  if (kind === "fr" && value === undefined) return null;
  const valid =
    typeof value === "number" &&
    Number.isFinite(value) &&
    (kind === "px" ? value >= 0 && value <= MAX_COORDINATE : value > 0 && value <= MAX_TRACK_FR);
  if (valid) return null;
  return kind === "px"
    ? `${context}.value must be between 0 and ${MAX_COORDINATE} pixels.`
    : `${context}.value must be above 0 and at most ${MAX_TRACK_FR}.`;
}

/**
 * What is wrong with the track lists of a raw layout; null when they are valid or absent. The message
 * names the field. `context` is the path of the layout.
 */
export function gridTracksError(layout: unknown, context: string): string | null {
  if (!isRecord(layout)) return null;
  const { kind, columns, column_tracks, row_tracks } = layout;
  if (column_tracks === undefined && row_tracks === undefined) return null;
  if (kind !== "grid") {
    return `${context}.${column_tracks !== undefined ? "column_tracks" : "row_tracks"} belongs to a grid.`;
  }
  for (const [name, list] of [["column_tracks", column_tracks], ["row_tracks", row_tracks]] as const) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length === 0) return `${context}.${name} must be a list of tracks.`;
    const limit = name === "column_tracks" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS;
    if (list.length > limit) return `${context}.${name} holds at most ${limit} tracks.`;
    for (const [index, track] of list.entries()) {
      const error = trackError(track, `${context}.${name}[${index}]`);
      if (error) return error;
    }
  }
  if (Array.isArray(column_tracks) && column_tracks.length !== columns) {
    return `${context}.column_tracks must have one track for each of the ${String(columns)} columns.`;
  }
  return null;
}

/** A track as it is stored: a share of 1 is not written. */
export function storedTrack(track: GridTrack): GridTrack {
  if (track.kind === "px") return { kind: "px", value: track.value ?? 0 };
  if (track.kind !== "fr") return { kind: track.kind };
  return track.value === undefined || track.value === 1 ? { kind: "fr" } : { kind: "fr", value: track.value };
}

/** Whether a grid has sizes of its own; without them its columns are equal and its rows follow the content. */
export function isTrackedGrid(layout: { kind: string; column_tracks?: unknown; row_tracks?: unknown } | undefined | null): boolean {
  return layout?.kind === "grid" && (layout.column_tracks !== undefined || layout.row_tracks !== undefined);
}

/** One track for every column, those of a grid without sizes included. */
export function columnTracksOf(layout: LayoutGrid): GridTrack[] {
  return Array.from({ length: layout.columns }, (_, index) => layout.column_tracks?.[index] ?? { kind: "fr" });
}

/** One track for each of `rows` rows; rows past the stored ones are `hug`. */
export function rowTracksOf(layout: LayoutGrid, rows: number): GridTrack[] {
  const length = Math.max(rows, layout.row_tracks?.length ?? 0);
  return Array.from({ length }, (_, index) => layout.row_tracks?.[index] ?? { kind: "hug" });
}

/** The rows the layers of a grid fill: those the grid gives a place, in their order. */
export function gridRowsUsed(
  children: readonly (Pick<Node, "visible" | "placement" | "grid_span" | "grid_cell"> & Partial<Pick<Node, "keeps_space" | "semantic_role">>)[],
  columns: number,
): number {
  const asks = children.filter(takesPlaceInFlow).map(placeAsk);
  return placeItems(asks, columns).reduce((rows, area) => Math.max(rows, area.row + area.rows), 0);
}

/**
 * The layout as a command stores it: no list that says what the grid does without it. `rowsUsed` is the
 * number of rows the layers of the grid fill; a list of `hug` rows that is longer says something, the
 * empty rows.
 */
export function storedGridLayout<T extends Layout>(layout: T, rowsUsed: number): T {
  // A list that is wrong stays as it is, so that the check of the document refuses it by name.
  if (layout.kind !== "grid" || gridTracksError(layout, "layout")) return layout;
  const { column_tracks, row_tracks, ...rest } = layout as LayoutGrid;
  const columns = column_tracks?.map(storedTrack);
  const rows = row_tracks?.map(storedTrack);
  const equal = !columns || columns.every((track) => track.kind === "fr" && track.value === undefined);
  const plain = !rows || (rows.every((track) => track.kind === "hug") && rows.length <= Math.max(rowsUsed, 0));
  return {
    ...rest,
    ...(equal ? {} : { column_tracks: columns }),
    ...(plain ? {} : { row_tracks: rows }),
  } as T;
}

/** Whether two layouts name the same rows. Both lists must be valid. */
export function sameRowTracks(a: Layout | undefined, b: Layout): boolean {
  if (a?.kind !== "grid" || b.kind !== "grid" || !a.row_tracks || !b.row_tracks) return false;
  const said = (list: GridTrack[]) => JSON.stringify(list.map(storedTrack));
  return said(a.row_tracks) === said(b.row_tracks);
}

/** The track lists of a layout, for a place that rebuilds a layout field by field. */
export function gridTrackFields(layout: { column_tracks?: unknown; row_tracks?: unknown }): Pick<LayoutGrid, "column_tracks" | "row_tracks"> {
  const copy = (list: unknown) => (list as GridTrack[]).map((track) => ({ ...track }));
  return {
    ...(layout.column_tracks === undefined ? {} : { column_tracks: copy(layout.column_tracks) }),
    ...(layout.row_tracks === undefined ? {} : { row_tracks: copy(layout.row_tracks) }),
  };
}

const isLayoutKey = (key: unknown): boolean => typeof key === "string" && /(?:^|[./])layout$/.test(key);

/** A layout as `{ kind: "grid", ... }` or, in an override of a file, as `{ grid: { ... } }`. */
function usedInLayout(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [value, value.grid].some((body) => isRecord(body) && (body.column_tracks != null || body.row_tracks != null));
}

function usedInProperties(properties: unknown): boolean {
  return isRecord(properties) && Object.entries(properties).some(([key, value]) => isLayoutKey(key) && usedInLayout(value));
}

/** Whether a raw layer needs the feature: its layout, a width range or an override has track sizes. */
export function nodeUsesGridTracks(node: Record<string, unknown>): boolean {
  const ranges = Array.isArray(node.width_overrides) ? node.width_overrides : [];
  return (
    usedInLayout(node.layout) ||
    ranges.some((range) => isRecord(range) && isRecord(range.set) && usedInLayout(range.set.layout)) ||
    usedInProperties(node.overrides)
  );
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesGridTracks(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.variants).some((variant) => isRecord(variant) && usedInProperties(variant.properties)) ||
    list(component.properties).some((property) => isRecord(property) && isLayoutKey(property.target) && usedInLayout(property.default))
  );
}
