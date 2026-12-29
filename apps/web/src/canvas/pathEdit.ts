// D64b: pure math of on-canvas path editing. Everything works on the stored model only
// (`surface.curves`, a single run of chained cubics) and on world-space anchors derived from it.
// No hook, no React, no document format change.

import { splitCubic, type CubicCurve, type Vec2 } from "@layouthero/core";
import { JOIN_EPSILON, PEN_STROKE_THICKNESS, isClosedRun, isSingleRun, type PenAnchor } from "./penPath.ts";
import type { Rect } from "./types.ts";

/** Hit radius (screen px) of an anchor or a handle grip. */
export const EDIT_HIT_RADIUS_PX = 8;
/** Distance (screen px) from a segment at which a click inserts a point. */
export const EDIT_SEGMENT_TOLERANCE_PX = 6;
/** The same for a finger: half of a 44 px target. A segment is taken from a little further than by a mouse. */
export const EDIT_TOUCH_RADIUS_PX = 22;
export const EDIT_TOUCH_SEGMENT_PX = 14;
/** Arrow nudge in world units; Shift multiplies it. */
export const EDIT_NUDGE = 1;
export const EDIT_NUDGE_SHIFT = 10;

export interface PathModel {
  anchors: PenAnchor[];
  closed: boolean;
  /** Ids of the stored curves in order, kept so an edit does not rename untouched segments. */
  ids: string[];
}

export type HandleName = "hin" | "hout";

function near(a: Vec2, b: Vec2): boolean {
  return Math.abs(a.x - b.x) <= JOIN_EPSILON && Math.abs(a.y - b.y) <= JOIN_EPSILON;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** A handle that sits on its anchor is a corner: stored as `null`. */
function handleOrNull(handle: Vec2, anchor: Vec2): Vec2 | null {
  return near(handle, anchor) ? null : { x: handle.x, y: handle.y };
}

/**
 * Anchors of a single run, shifted by `origin` (node-local to world). `null` when the curves are
 * not one chained run (several runs cannot be edited on the canvas).
 */
export function pathModel(curves: readonly CubicCurve[], origin: Vec2 = { x: 0, y: 0 }): PathModel | null {
  if (!isSingleRun(curves)) return null;
  const closed = isClosedRun(curves);
  const n = curves.length;
  const shift = (p: Vec2): Vec2 => ({ x: p.x + origin.x, y: p.y + origin.y });
  const anchors: PenAnchor[] = [];
  const count = closed ? n : n + 1;
  for (let i = 0; i < count; i += 1) {
    const point = shift(i < n ? curves[i]!.p0 : curves[n - 1]!.p1);
    const out = i < n ? shift(curves[i]!.c1) : null;
    const prev = closed ? curves[(i - 1 + n) % n] : i > 0 ? curves[i - 1] : undefined;
    const inn = prev ? shift(prev.c2) : null;
    anchors.push({
      x: point.x,
      y: point.y,
      hout: out ? handleOrNull(out, point) : null,
      hin: inn ? handleOrNull(inn, point) : null,
    });
  }
  return { anchors, closed, ids: curves.map((curve) => curve.id) };
}

/** Curves for `anchors` in world space, keeping `ids` for the segments that exist. */
export function curvesFromAnchors(anchors: readonly PenAnchor[], closed: boolean, ids: readonly string[]): CubicCurve[] {
  const count = closed ? anchors.length : anchors.length - 1;
  const curves: CubicCurve[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = anchors[i]!;
    const b = anchors[(i + 1) % anchors.length]!;
    curves.push({
      id: ids[i] ?? `curve-${i + 1}`,
      p0: { x: a.x, y: a.y },
      c1: a.hout ? { ...a.hout } : { x: a.x, y: a.y },
      c2: b.hin ? { ...b.hin } : { x: b.x, y: b.y },
      p1: { x: b.x, y: b.y },
    });
  }
  return curves;
}

/** Move an anchor; its handles keep their offset, so they move with it. */
export function moveAnchor(anchors: readonly PenAnchor[], index: number, to: Vec2): PenAnchor[] {
  const a = anchors[index];
  if (!a) return anchors.map((anchor) => ({ ...anchor }));
  const dx = to.x - a.x;
  const dy = to.y - a.y;
  return anchors.map((anchor, i) =>
    i !== index
      ? { ...anchor }
      : {
          x: to.x,
          y: to.y,
          hin: anchor.hin ? { x: anchor.hin.x + dx, y: anchor.hin.y + dy } : null,
          hout: anchor.hout ? { x: anchor.hout.x + dx, y: anchor.hout.y + dy } : null,
        },
  );
}

/**
 * Move one handle to `to`. With `mirror` (the default gesture) the opposite handle becomes its
 * point reflection through the anchor; without it (Alt) the other handle stays where it is.
 */
export function moveHandle(
  anchors: readonly PenAnchor[],
  index: number,
  which: HandleName,
  to: Vec2,
  mirror: boolean,
): PenAnchor[] {
  const a = anchors[index];
  if (!a) return anchors.map((anchor) => ({ ...anchor }));
  const other: HandleName = which === "hin" ? "hout" : "hin";
  return anchors.map((anchor, i) => {
    if (i !== index) return { ...anchor };
    const next: PenAnchor = { ...anchor, [which]: { x: to.x, y: to.y } };
    if (mirror) next[other] = { x: 2 * a.x - to.x, y: 2 * a.y - to.y };
    return next;
  });
}

export function nudgeAnchor(anchors: readonly PenAnchor[], index: number, dx: number, dy: number): PenAnchor[] {
  const a = anchors[index];
  return a ? moveAnchor(anchors, index, { x: round(a.x + dx), y: round(a.y + dy) }) : anchors.map((anchor) => ({ ...anchor }));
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

/** An anchor with at least one handle is smooth; no handles at all is a corner. */
export function isSmoothAnchor(anchor: PenAnchor): boolean {
  return anchor.hin !== null || anchor.hout !== null;
}

function unit(from: Vec2, to: Vec2): Vec2 | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  return len > JOIN_EPSILON ? { x: dx / len, y: dy / len } : null;
}

/**
 * Switch anchor `index` between corner and smooth (one model change; callers store it as ONE command).
 * - Smooth (any handle) to corner: both handles collapse onto the anchor (stored as no handle).
 * - Corner to smooth: symmetric handles along the tangent that bisects the arriving direction
 *   (previous anchor to this one) and the leaving direction (this one to the next), i.e. the
 *   bisector of the two neighbouring segments seen along the path. Each handle is a third of the
 *   shorter neighbouring segment long. An end anchor of an open path gets its one handle pointing
 *   at its only neighbour. Returns `null` when nothing can change: unknown index, fewer than two
 *   anchors, or a neighbour sitting on the anchor.
 */
export function toggleAnchorSmooth(anchors: readonly PenAnchor[], index: number, closed: boolean): PenAnchor[] | null {
  const a = anchors[index];
  if (!a || anchors.length < 2) return null;
  const copy = anchors.map((anchor) => ({ ...anchor }));
  if (isSmoothAnchor(a)) {
    copy[index] = { x: a.x, y: a.y, hin: null, hout: null };
    return copy;
  }
  const n = anchors.length;
  const prev = index > 0 ? anchors[index - 1]! : closed ? anchors[n - 1]! : null;
  const next = index < n - 1 ? anchors[index + 1]! : closed ? anchors[0]! : null;
  const point = { x: a.x, y: a.y };
  const inDir = prev ? unit(prev, point) : null; // arriving
  const outDir = next ? unit(point, next) : null; // leaving
  if ((prev && !inDir) || (next && !outDir)) return null;
  const lengths = [prev ? Math.hypot(a.x - prev.x, a.y - prev.y) : null, next ? Math.hypot(next.x - a.x, next.y - a.y) : null].filter(
    (value): value is number => value !== null,
  );
  const handleLength = Math.min(...lengths) / 3;
  let tangent: Vec2;
  if (inDir && outDir) {
    const sx = inDir.x + outDir.x;
    const sy = inDir.y + outDir.y;
    const len = Math.hypot(sx, sy);
    // A full reversal has no bisector: fall back to the normal of the leaving direction.
    tangent = len > 1e-9 ? { x: sx / len, y: sy / len } : { x: -outDir.y, y: outDir.x };
  } else {
    tangent = (inDir ?? outDir)!;
  }
  const out = { x: round(a.x + tangent.x * handleLength), y: round(a.y + tangent.y * handleLength) };
  const inn = { x: round(a.x - tangent.x * handleLength), y: round(a.y - tangent.y * handleLength) };
  copy[index] = { x: a.x, y: a.y, hin: prev ? inn : null, hout: next ? out : null };
  return copy;
}

/**
 * The same toggle on stored curves (any coordinate space: the math is translation invariant), ids
 * kept. `null` for several runs or when `toggleAnchorSmooth` has nothing to change.
 */
export function toggleSmoothInCurves(curves: readonly CubicCurve[], index: number): CubicCurve[] | null {
  const model = pathModel(curves);
  if (!model) return null;
  const anchors = toggleAnchorSmooth(model.anchors, index, model.closed);
  return anchors ? curvesFromAnchors(anchors, model.closed, model.ids) : null;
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

/**
 * Insert a point on `segment` at `t` with the existing split ("Split"): `splitCubic` keeps the
 * shape exactly. The two halves get fresh unique ids. Returns the curves and the index of the new
 * anchor (anchor `segment + 1`), or `null` when `t` is not inside the segment.
 */
export function insertPoint(
  curves: readonly CubicCurve[],
  segment: number,
  t: number,
): { curves: CubicCurve[]; anchorIndex: number } | null {
  const curve = curves[segment];
  if (!curve || !(t > 0 && t < 1)) return null;
  const used = new Set(curves.map((item) => item.id));
  let n = curves.length + 1;
  const fresh = (): string => {
    while (used.has(`curve-${n}`)) n += 1;
    const id = `curve-${n}`;
    used.add(id);
    return id;
  };
  const [first, second] = splitCubic(curve, t);
  const halves: CubicCurve[] = [
    { ...first, id: curve.id },
    { ...second, id: fresh() },
  ];
  return {
    curves: [...curves.slice(0, segment).map((c) => structuredClone(c)), ...halves, ...curves.slice(segment + 1).map((c) => structuredClone(c))],
    anchorIndex: segment + 1,
  };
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
