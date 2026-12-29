// V5-F08: what a person chose to see on the canvas of this computer, and the grids for the frames they make here.
// None of it is part of a project.
import * as React from "react";
import {
  computeColumnGridMetrics,
  MAX_FRAME_LAYOUT_GRIDS,
  MAX_SQUARE_GRID_SIZE,
  MIN_SQUARE_GRID_SIZE,
  parseId,
  type FrameLayoutGrid,
} from "@layouthero/core";
import { PREFERENCES_STORAGE_KEY, readRawObject, safeStorageGet, safeStorageSet } from "../preferences.ts";

export interface ViewPreferences {
  /** All grids of all frames: columns, rows, squares and baselines. */
  gridsHidden: boolean;
  guidesHidden: boolean;
  /** The lines between whole pixels, without the pixel preview. */
  pixelGrid: boolean;
  /** The grids a frame made on this computer starts with. */
  newFrameGrids: FrameLayoutGrid[];
}

const DEFAULTS: ViewPreferences = { gridsHidden: false, guidesHidden: false, pixelGrid: false, newFrameGrids: [] };
const FIELD = "canvasView";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** One stored grid, or null: what was stored may be from another release, or edited by hand. */
function readGrid(raw: unknown, index: number): FrameLayoutGrid | null {
  if (!isRecord(raw)) return null;
  const id = parseId(`grid-${index + 1}`);
  const visible = raw.visible !== false;
  if (raw.kind === "square") {
    return isWhole(raw.size, MIN_SQUARE_GRID_SIZE, MAX_SQUARE_GRID_SIZE) ? { id, kind: "square", size: raw.size, visible } : null;
  }
  if (raw.kind !== "columns" && raw.kind !== "rows") return null;
  const { count, margin, gutter } = raw;
  if (typeof count !== "number" || typeof margin !== "number" || typeof gutter !== "number") return null;
  const grid = { id, kind: raw.kind === "rows" ? ("rows" as const) : ("columns" as const), count, margin, gutter, visible };
  // The same limits a frame wide enough for them would have.
  return computeColumnGridMetrics(Number.MAX_SAFE_INTEGER, grid).ok ? grid : null;
}

function parse(raw: unknown): ViewPreferences {
  if (!isRecord(raw)) return DEFAULTS;
  const grids = Array.isArray(raw.newFrameGrids) ? raw.newFrameGrids.slice(0, MAX_FRAME_LAYOUT_GRIDS) : [];
  return {
    gridsHidden: raw.gridsHidden === true,
    guidesHidden: raw.guidesHidden === true,
    pixelGrid: raw.pixelGrid === true,
    newFrameGrids: grids.map(readGrid).filter((grid) => grid !== null),
  };
}

// Kept while the stored text is the same, so that React sees one object. Also what holds the choice where nothing
// can be stored.
let storedText: string | null | undefined;
let current: ViewPreferences = DEFAULTS;
const listeners = new Set<() => void>();

export function getViewPreferences(): ViewPreferences {
  const text = safeStorageGet(PREFERENCES_STORAGE_KEY);
  if (text !== storedText) {
    storedText = text;
    current = parse(readRawObject(PREFERENCES_STORAGE_KEY)?.[FIELD]);
  }
  return current;
}

export function setViewPreferences(patch: Partial<ViewPreferences>): void {
  const next = { ...getViewPreferences(), ...patch };
  // Only what differs from a new installation is written.
  const kept = Object.fromEntries(
    Object.entries(next).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : value)),
  );
  const all: Record<string, unknown> = { ...(readRawObject(PREFERENCES_STORAGE_KEY) ?? {}) };
  if (Object.keys(kept).length > 0) all[FIELD] = kept;
  else delete all[FIELD];
  const text = JSON.stringify(all);
  if (safeStorageSet(PREFERENCES_STORAGE_KEY, text)) storedText = text;
  current = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useViewPreferences(): ViewPreferences {
  return React.useSyncExternalStore(subscribe, getViewPreferences, () => DEFAULTS);
}

/** The saved grids for a new frame of this size; a grid too big for the frame is left out. */
export function newFrameGrids(width: number, height: number): FrameLayoutGrid[] {
  return getViewPreferences().newFrameGrids.filter(
    (grid) => grid.kind === "square" || computeColumnGridMetrics(grid.kind === "rows" ? height : width, grid).ok,
  );
}
