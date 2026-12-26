// D64 (ED30/ED31): pure path building for the pen tool and the Vector inspector edits.
// Uses ONLY the stored model: `surface.curves` (chained cubics; a run is closed when its end meets
// its start, the Rust renderer decides that) and `surface.path_open`. Nothing here touches the
// document format.

import type { CubicCurve, NodeSurface, Vec2 } from "@layouthero/core";
import { newSolidFill, newStroke } from "./surfaceEdit.ts";
import type { Rect } from "./types.ts";

/** Distance (screen px) from the first anchor that a click closes the path. */
export const PEN_CLOSE_RADIUS_PX = 8;
/** Pointer travel (screen px) before a press becomes a handle drag. */
export const PEN_DRAG_THRESHOLD_PX = 3;
/** Stroke thickness of a freshly drawn path; also the bounding box padding. */
export const PEN_STROKE_THICKNESS = 2;
/** Endpoint distance below which two curve ends count as joined (matches the renderer). */
export const JOIN_EPSILON = 1e-3;

/** An anchor in world coordinates. Handles are absolute points, `null` for a corner. */
export interface PenAnchor {
  x: number;
  y: number;
  hin: Vec2 | null;
  hout: Vec2 | null;
}

export function addAnchor(anchors: readonly PenAnchor[], point: Vec2): PenAnchor[] {
  return [...anchors, { x: point.x, y: point.y, hin: null, hout: null }];
}

/** Drag a handle out of the last anchor: `hout` follows the pointer, `hin` mirrors it. */
export function dragLastHandle(anchors: readonly PenAnchor[], pointer: Vec2): PenAnchor[] {
  if (anchors.length === 0) return [];
  const last = anchors[anchors.length - 1]!;
  const next: PenAnchor = {
    ...last,
    hout: { x: pointer.x, y: pointer.y },
    hin: { x: 2 * last.x - pointer.x, y: 2 * last.y - pointer.y },
  };
  return [...anchors.slice(0, -1), next];
}

export function removeLastAnchor(anchors: readonly PenAnchor[]): PenAnchor[] {
  return anchors.slice(0, -1);
}

/** True when `point` lies within `radius` (world units) of the first anchor of a path with 2+ anchors. */
export function hitsFirstAnchor(anchors: readonly PenAnchor[], point: Vec2, radius: number): boolean {
  if (anchors.length < 2) return false;
  const first = anchors[0]!;
  return Math.hypot(point.x - first.x, point.y - first.y) <= radius;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Cubic segments between consecutive anchors (world space); a closed path adds last to first. */
export function anchorSegments(anchors: readonly PenAnchor[], closed: boolean): CubicCurve[] {
  const count = closed ? anchors.length : anchors.length - 1;
  const curves: CubicCurve[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = anchors[i]!;
    const b = anchors[(i + 1) % anchors.length]!;
    curves.push({
      id: `curve-${i + 1}`,
      p0: { x: a.x, y: a.y },
      c1: a.hout ? { ...a.hout } : { x: a.x, y: a.y },
      c2: b.hin ? { ...b.hin } : { x: b.x, y: b.y },
      p1: { x: b.x, y: b.y },
    });
  }
  return curves;
}

export type PenBuild =
  | { ok: true; geometry: Rect; surface: NodeSurface; closed: boolean }
  | { ok: false; reason: "tooFewPoints" };

/**
 * Turn a finished draft into a node box plus its surface. Curve coordinates are node-local (origin =
 * box top-left). The box bounds every anchor and handle, grown by the stroke thickness, on whole
 * pixels. An open path sets `path_open` and keeps stroke only; a closed one does not (so inner/outer
 * stroke alignment works) and gets the default surface fill, the one "add fill" gives in the inspector.
 */
export function buildPenPath(anchors: readonly PenAnchor[], closed: boolean): PenBuild {
  if (anchors.length < 2 || (closed && anchors.length < 3)) return { ok: false, reason: "tooFewPoints" };
  const world = anchorSegments(anchors, closed);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const curve of world) {
    for (const point of [curve.p0, curve.c1, curve.c2, curve.p1]) {
      xs.push(point.x);
      ys.push(point.y);
    }
  }
  const pad = PEN_STROKE_THICKNESS;
  const x0 = Math.floor(Math.min(...xs) - pad);
  const y0 = Math.floor(Math.min(...ys) - pad);
  const x1 = Math.ceil(Math.max(...xs) + pad);
  const y1 = Math.ceil(Math.max(...ys) + pad);
  const local = (p: Vec2): Vec2 => ({ x: round(p.x - x0), y: round(p.y - y0) });
  const curves = world.map((curve) => ({
    id: curve.id,
    p0: local(curve.p0),
    c1: local(curve.c1),
    c2: local(curve.c2),
    p1: local(curve.p1),
  }));
  const stroke = { ...newStroke([]), thickness: PEN_STROKE_THICKNESS };
  const surface: NodeSurface = closed ? { curves, fills: [newSolidFill([])], strokes: [stroke] } : { curves, strokes: [stroke] };
  if (!closed) surface.path_open = true;
  return {
    ok: true,
    closed,
    geometry: { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) },
    surface,
  };
}

/** What the Line tool draws: one open segment without a bend. */
export function isStraightLine(surface: NodeSurface | null | undefined): boolean {
  const [curve, more] = surface?.curves ?? [];
  // The curves of an icon are on its grid: it is not a line of the line tool.
  return !surface?.drawing_box && Boolean(surface?.path_open && curve && !more && same(curve.p0, curve.c1) && same(curve.p1, curve.c2));
}

// ---- edits of stored curves (Vector inspector) ----

function same(a: Vec2, b: Vec2): boolean {
  return Math.abs(a.x - b.x) <= JOIN_EPSILON && Math.abs(a.y - b.y) <= JOIN_EPSILON;
}

/** True when every curve starts where the previous one ended: a single run. */
export function isSingleRun(curves: readonly CubicCurve[]): boolean {
  return curves.length > 0 && curves.every((curve, i) => i === 0 || same(curves[i - 1]!.p1, curve.p0));
}

/** A single run whose end meets its start. */
export function isClosedRun(curves: readonly CubicCurve[]): boolean {
  return curves.length >= 2 && isSingleRun(curves) && same(curves[curves.length - 1]!.p1, curves[0]!.p0);
}

/** A single run with two free ends (not closed): "Join ends" can join them. */
export function canJoinEnds(curves: readonly CubicCurve[]): boolean {
  return isSingleRun(curves) && !same(curves[curves.length - 1]!.p1, curves[0]!.p0);
}

/**
 * Join the two open ends of one run with a straight cubic. Returns `null` when there are no two
 * open ends. The caller must also drop `path_open`, otherwise the renderer keeps the run open.
 */
export function joinEnds(curves: readonly CubicCurve[]): CubicCurve[] | null {
  if (!canJoinEnds(curves)) return null;
  const last = curves[curves.length - 1]!;
  const first = curves[0]!;
  const used = new Set(curves.map((curve) => curve.id));
  let n = curves.length + 1;
  while (used.has(`curve-${n}`)) n += 1;
  const a = { ...last.p1 };
  const b = { ...first.p0 };
  return [
    ...curves.map((curve) => structuredClone(curve)),
    {
      id: `curve-${n}`,
      p0: a,
      c1: { x: round(a.x + (b.x - a.x) / 3), y: round(a.y + (b.y - a.y) / 3) },
      c2: { x: round(a.x + ((b.x - a.x) * 2) / 3), y: round(a.y + ((b.y - a.y) * 2) / 3) },
      p1: b,
    },
  ];
}

/** Anchor points of a single run, in order (a closed run lists the shared start once). */
export function runPoints(curves: readonly CubicCurve[]): Vec2[] {
  if (!isSingleRun(curves)) return [];
  const points = [curves[0]!.p0, ...curves.map((curve) => curve.p1)];
  if (isClosedRun(curves)) points.pop();
  return points.map((p) => ({ x: p.x, y: p.y }));
}

/**
 * Delete the anchor at `index` of a single run; the neighbouring cubics merge into one that keeps
 * the outer handles. Returns `null` when the run cannot lose a point (a path needs two anchors,
 * a closed path three).
 */
export function deletePoint(curves: readonly CubicCurve[], index: number): CubicCurve[] | null {
  if (!isSingleRun(curves)) return null;
  const closed = isClosedRun(curves);
  const count = closed ? curves.length : curves.length + 1;
  if (index < 0 || index >= count) return null;
  if (closed ? count < 4 : count < 3) {
    return null;
  }
  const copy = curves.map((curve) => structuredClone(curve));
  const merge = (a: CubicCurve, b: CubicCurve): CubicCurve => ({
    id: a.id,
    p0: a.p0,
    c1: a.c1,
    c2: b.c2,
    p1: b.p1,
  });
  if (!closed) {
    if (index === 0) return copy.slice(1);
    if (index === count - 1) return copy.slice(0, -1);
    return [...copy.slice(0, index - 1), merge(copy[index - 1]!, copy[index]!), ...copy.slice(index + 1)];
  }
  if (index === 0) {
    return [...copy.slice(1, -1), merge(copy[copy.length - 1]!, copy[0]!)];
  }
  return [...copy.slice(0, index - 1), merge(copy[index - 1]!, copy[index]!), ...copy.slice(index + 1)];
}
