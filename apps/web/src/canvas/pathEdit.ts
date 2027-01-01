// D64b: hit testing and snapping of on-canvas point editing, also used by the network editor. What is done with the
// points is in `pathRuns.ts` of the core. No hook, no React, no document format change.

import type { CubicCurve, Vec2 } from "@layouthero/core";
import { PEN_STROKE_THICKNESS, type PenAnchor } from "./penPath.ts";
import type { Rect } from "./types.ts";

/** Hit radius (screen px) of an anchor or a handle grip. */
export const EDIT_HIT_RADIUS_PX = 8;
/** Distance (screen px) from a segment at which a click inserts a point. */
export const EDIT_SEGMENT_TOLERANCE_PX = 6;
/** The same for a finger: half of a 44 px target. A segment is taken from a little further than by a mouse. */
export const EDIT_TOUCH_RADIUS_PX = 22;
export const EDIT_TOUCH_SEGMENT_PX = 14;
/** The most points a path may have to be edited on the canvas (design limit, V5-F07). */
export const PATH_EDIT_LIMIT = 2000;

export type HandleName = "hin" | "hout";

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Index of the anchor nearest to `point` within `radius` (world units), or -1. */
export function hitAnchor(anchors: readonly PenAnchor[], point: Vec2, radius: number): number {
  let best = -1;
  let bestDist = radius;
  anchors.forEach((anchor, i) => {
    const dist = Math.hypot(point.x - anchor.x, point.y - anchor.y);
    if (dist <= bestDist) {
      bestDist = dist;
      best = i;
    }
  });
  return best;
}

/** The handle of `anchor` under `point`, if any; the nearer one wins. */
export function hitHandle(anchor: PenAnchor, point: Vec2, radius: number): HandleName | null {
  let best: HandleName | null = null;
  let bestDist = radius;
  for (const which of ["hin", "hout"] as const) {
    const handle = anchor[which];
    if (!handle) continue;
    const dist = Math.hypot(point.x - handle.x, point.y - handle.y);
    if (dist <= bestDist) {
      bestDist = dist;
      best = which;
    }
  }
  return best;
}

export function cubicPoint(curve: CubicCurve, t: number): Vec2 {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return {
    x: w0 * curve.p0.x + w1 * curve.c1.x + w2 * curve.c2.x + w3 * curve.p1.x,
    y: w0 * curve.p0.y + w1 * curve.c1.y + w2 * curve.c2.y + w3 * curve.p1.y,
  };
}

export interface SegmentHit {
  /** Index of the curve (segment) that was hit. */
  segment: number;
  t: number;
  distance: number;
  point: Vec2;
}

/** Nearest point on any segment within `tolerance` (world units): coarse sampling, then refinement. */
export function hitSegment(curves: readonly CubicCurve[], point: Vec2, tolerance: number): SegmentHit | null {
  let best: SegmentHit | null = null;
  const dist = (curve: CubicCurve, t: number) => {
    const p = cubicPoint(curve, t);
    return Math.hypot(point.x - p.x, point.y - p.y);
  };
  curves.forEach((curve, segment) => {
    const steps = 48;
    let bestT = 0;
    let bestD = Infinity;
    for (let i = 0; i <= steps; i += 1) {
      const d = dist(curve, i / steps);
      if (d < bestD) {
        bestD = d;
        bestT = i / steps;
      }
    }
    let lo = Math.max(0, bestT - 1 / steps);
    let hi = Math.min(1, bestT + 1 / steps);
    for (let i = 0; i < 24; i += 1) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (dist(curve, m1) < dist(curve, m2)) hi = m2;
      else lo = m1;
    }
    const t = (lo + hi) / 2;
    const d = dist(curve, t);
    if (d <= tolerance && (!best || d < best.distance)) best = { segment, t, distance: d, point: cubicPoint(curve, t) };
  });
  return best;
}

/** Snap `point` to the nearest 45° ray from `origin`, keeping its distance. */
export function snapAngle45(origin: Vec2, point: Vec2): Vec2 {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: point.x, y: point.y };
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: round(origin.x + Math.cos(angle) * len), y: round(origin.y + Math.sin(angle) * len) };
}

/** Anchor next to `index` used as the angle reference when that anchor is dragged. */
export function angleReference(anchors: readonly PenAnchor[], index: number, closed: boolean): Vec2 | null {
  if (anchors.length < 2) return null;
  const prev = index > 0 ? anchors[index - 1] : closed ? anchors[anchors.length - 1] : anchors[1];
  return prev ? { x: prev.x, y: prev.y } : null;
}

/**
 * Box that holds the whole path: the old world box grown to every control point plus stroke
 * padding, on whole pixels. Never smaller than the old box, so an edit inside it keeps the geometry.
 */
export function refitBox(worldCurves: readonly CubicCurve[], oldBox: Rect): Rect {
  let x0 = oldBox.x;
  let y0 = oldBox.y;
  let x1 = oldBox.x + oldBox.width;
  let y1 = oldBox.y + oldBox.height;
  const pad = PEN_STROKE_THICKNESS;
  for (const curve of worldCurves) {
    for (const p of [curve.p0, curve.c1, curve.c2, curve.p1]) {
      x0 = Math.min(x0, Math.floor(p.x - pad));
      y0 = Math.min(y0, Math.floor(p.y - pad));
      x1 = Math.max(x1, Math.ceil(p.x + pad));
      y1 = Math.max(y1, Math.ceil(p.y + pad));
    }
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** World curves to node-local curves relative to `box`. */
export function toLocalCurves(worldCurves: readonly CubicCurve[], box: Rect): CubicCurve[] {
  const local = (p: Vec2): Vec2 => ({ x: round(p.x - box.x), y: round(p.y - box.y) });
  return worldCurves.map((curve) => ({ id: curve.id, p0: local(curve.p0), c1: local(curve.c1), c2: local(curve.c2), p1: local(curve.p1) }));
}
