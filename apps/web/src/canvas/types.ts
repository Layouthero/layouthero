import type { Operation } from "@layouthero/core";
import type { NodeHitShape } from "@layouthero/renderer";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export type CanvasTool = "select" | "frame" | "rect" | "ellipse" | "line" | "arrow" | "polygon" | "star" | "text" | "hand" | "pen" | "pencil" | "slice" | "zoom";

/** Batch passed to the session owner. `expected_revision` is the document revision at build time. */
export interface CanvasBatch {
  expected_revision: number;
  operations: Operation[];
  idempotency_key?: string;
  /** The batch is more of the last undo step, the one that goes back to this revision: a key held down. */
  join_step?: number;
  /** The name of the step in History, when the operations alone do not tell what was done. */
  history_label?: string;
  /** What the person did, when the editor put steps of its own beside it: History is named after this alone. */
  asked?: readonly Operation[];
}

export interface SceneBox {
  id: string;
  kind?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees about the centre, with the turn of the layers around it. Absent when upright. */
  rotation?: number;
  painted: boolean;
  /** Engine hit shape of a path node; replaces the box test (ED31). */
  hit?: NodeHitShape;
  /**
   * Where the slots of an instance stand (`components.slots.2`); `shows` is false for an empty one. `tracks` are
   * those of a slot frame that is a grid. A `hidden` slot is of a hidden copy: not drawn, only its room is said.
   */
  slots?: { id: string; x: number; y: number; width: number; height: number; rotation?: number; shows: boolean; hidden?: boolean; tracks?: { columns: [number, number][]; rows: [number, number][] } }[];
  /** Where a grid put its columns and rows, as `[start, size]` counted from its box. */
  tracks?: { columns: [number, number][]; rows: [number, number][] };
}
