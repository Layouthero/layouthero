// V5-F07 "Pencil": the samples of a drawn stroke as smoothed cubic curves. Pure, and only for drawing: the document
// gets ordinary curves. The fitting is the method of P. J. Schneider, "An Algorithm for Automatically Fitting
// Digitized Curves" (Graphics Gems, 1990), written here from its description.

import type { CubicCurve, Vec2 } from "@layouthero/core";
import { PATH_EDIT_LIMIT } from "./pathEdit.ts";

export const SMOOTHING_STEPS = ["low", "medium", "high"] as const;
export type Smoothing = (typeof SMOOTHING_STEPS)[number];

/** Ends this close on the screen close the path. */
export const PENCIL_CLOSE_RADIUS_PX = 8;
/** A press that moved less than this drew nothing. */
export const PENCIL_MIN_STROKE_PX = 3;

/** How far a curve may run from the drawn line, in screen px. */
const TOLERANCE_PX: Record<Smoothing, number> = { low: 1, medium: 2.5, high: 6 };
/** The turn that stays a sharp corner, in degrees. */
const CORNER_DEGREES: Record<Smoothing, number> = { low: 50, medium: 60, high: 75 };
/** The length of line on each side of a sample that says how it turns there, in screen px. */
const CORNER_REACH_PX = 10;
/** Samples closer than this say nothing new, in screen px. */
const SAMPLE_PX = 0.75;

export interface FittedStroke {
  /** Chained cubics in the units of the samples. */
  curves: CubicCurve[];
  closed: boolean;
}

type Cubic = [Vec2, Vec2, Vec2, Vec2];

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const gap = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const unit = (a: Vec2): Vec2 => {
  const length = Math.hypot(a.x, a.y);
  return length > 0 ? { x: a.x / length, y: a.y / length } : { x: 0, y: 0 };
};

/** The samples without those that stay where the one before was; the last one is always kept. */
function thinned(samples: readonly Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (const sample of samples) {
    const last = out[out.length - 1];
    if (!last || gap(last, sample) >= step) out.push({ x: sample.x, y: sample.y });
  }
  const end = samples[samples.length - 1];
  if (end && out.length > 1 && gap(out[out.length - 1]!, end) > 0) out[out.length - 1] = { x: end.x, y: end.y };
  return out;
}

/** The sample at least `reach` of line away from `from`, going `step` samples at a time, or the last one there. */
function away(points: readonly Vec2[], from: number, step: 1 | -1, reach: number): number {
  let at = from;
  let run = 0;
  while (run < reach && at + step >= 0 && at + step < points.length) {
    run += gap(points[at]!, points[at + step]!);
    at += step;
  }
  return at;
}

/** Indices where the line turns sharply, the sharpest of every neighbourhood. */
function corners(points: readonly Vec2[], reach: number, degrees: number): number[] {
  const turns = points.map((point, i) => {
    if (i === 0 || i === points.length - 1) return 0;
    const before = unit(sub(point, points[away(points, i, -1, reach)]!));
    const after = unit(sub(points[away(points, i, 1, reach)]!, point));
    return (Math.acos(Math.max(-1, Math.min(1, dot(before, after)))) * 180) / Math.PI;
  });
  const out: number[] = [];
  for (let i = 1; i < points.length - 1; i += 1) {
    if (turns[i]! < degrees) continue;
    const last = out[out.length - 1];
    if (last !== undefined && gap(points[last]!, points[i]!) < reach) {
      if (turns[i]! > turns[last]!) out[out.length - 1] = i;
    } else out.push(i);
  }
  return out;
}

const at = ([p0, p1, p2, p3]: Cubic, t: number): Vec2 => {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
};

/** The share of the chord length at which each sample of `first..last` lies. */
function chordShares(points: readonly Vec2[], first: number, last: number): number[] {
  const out = [0];
  for (let i = first + 1; i <= last; i += 1) out.push(out[out.length - 1]! + gap(points[i - 1]!, points[i]!));
  const total = out[out.length - 1]! || 1;
  return out.map((value) => value / total);
}

/** The cubic with the given end directions that lies closest to the samples at these shares. */
function leastSquares(points: readonly Vec2[], first: number, last: number, shares: readonly number[], from: Vec2, to: Vec2): Cubic {
  const p0 = points[first]!;
  const p3 = points[last]!;
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = 0; i < shares.length; i += 1) {
    const t = shares[i]!;
    const u = 1 - t;
    const a0 = mul(from, 3 * u * u * t);
    const a1 = mul(to, 3 * u * t * t);
    const rest = sub(points[first + i]!, at([p0, p0, p3, p3], t));
    c00 += dot(a0, a0);
    c01 += dot(a0, a1);
    c11 += dot(a1, a1);
    x0 += dot(a0, rest);
    x1 += dot(a1, rest);
  }
  const det = c00 * c11 - c01 * c01;
  let left = det === 0 ? 0 : (x0 * c11 - x1 * c01) / det;
  let right = det === 0 ? 0 : (c00 * x1 - c01 * x0) / det;
  const chord = gap(p0, p3);
  // A handle that points backwards or runs far past the line makes a loop: a third of the chord does not.
  const usable = (value: number): boolean => value > chord * 1e-6 && value < chord * 3;
  if (!usable(left) || !usable(right)) left = right = chord / 3;
  return [p0, add(p0, mul(from, left)), add(p3, mul(to, right)), p3];
}

/** Newton's step towards the share at which the curve is nearest to `point`. */
function nearer(curve: Cubic, point: Vec2, t: number): number {
  const [p0, p1, p2, p3] = curve;
  const u = 1 - t;
  const q = sub(at(curve, t), point);
  const d1 = add(add(mul(sub(p1, p0), 3 * u * u), mul(sub(p2, p1), 6 * u * t)), mul(sub(p3, p2), 3 * t * t));
  const d2 = add(mul(add(sub(p2, mul(p1, 2)), p0), 6 * u), mul(add(sub(p3, mul(p2, 2)), p1), 6 * t));
  const below = dot(d1, d1) + dot(q, d2);
  if (below === 0) return t;
  return Math.max(0, Math.min(1, t - dot(q, d1) / below));
}

function worst(points: readonly Vec2[], first: number, last: number, curve: Cubic, shares: readonly number[]): { distance: number; index: number } {
  let distance = 0;
  let index = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i += 1) {
    const off = gap(at(curve, shares[i - first]!), points[i]!);
    if (off > distance) {
      distance = off;
      index = i;
    }
  }
  return { distance, index };
}

/** Curves through `points[first..last]` that leave along `from` and arrive against `to`, none further off than `tolerance`. */
function fitRun(points: readonly Vec2[], first: number, last: number, from: Vec2, to: Vec2, tolerance: number, out: Cubic[]): void {
  // A stack and not a recursion: a long stroke may split many times. The left part is done first.
  const work: { first: number; last: number; from: Vec2; to: Vec2 }[] = [{ first, last, from, to }];
  while (work.length > 0) {
    const part = work.pop()!;
    const p0 = points[part.first]!;
    const p3 = points[part.last]!;
    if (part.last - part.first < 2) {
      const third = gap(p0, p3) / 3;
      out.push([p0, add(p0, mul(part.from, third)), add(p3, mul(part.to, third)), p3]);
      continue;
    }
    let shares = chordShares(points, part.first, part.last);
    let curve = leastSquares(points, part.first, part.last, shares, part.from, part.to);
    let off = worst(points, part.first, part.last, curve, shares);
    for (let step = 0; step < 4 && off.distance > tolerance && off.distance <= tolerance * 4; step += 1) {
      shares = shares.map((t, i) => nearer(curve, points[part.first + i]!, t));
      curve = leastSquares(points, part.first, part.last, shares, part.from, part.to);
      off = worst(points, part.first, part.last, curve, shares);
    }
    if (off.distance <= tolerance) {
      out.push(curve);
      continue;
    }
    const split = off.index;
    const through = unit(sub(points[split - 1]!, points[split + 1]!));
    const back = through.x === 0 && through.y === 0 ? unit(sub(points[split - 1]!, points[split]!)) : through;
    work.push({ first: split, last: part.last, from: mul(back, -1), to: part.to });
    work.push({ first: part.first, last: split, from: part.from, to: back });
  }
}

function fit(points: readonly Vec2[], closed: boolean, tolerance: number, reach: number, degrees: number | null): Cubic[] {
  const sharp = degrees === null ? [] : corners(points, reach, degrees);
  const breaks = [0, ...sharp, points.length - 1];
  const out: Cubic[] = [];
  // Where the ends of a closed stroke meet without a corner, the curve runs through them.
  const seam = closed && points.length > 3 ? unit(sub(points[1]!, points[points.length - 2]!)) : null;
  const smoothSeam =
    seam !== null &&
    degrees !== null &&
    dot(unit(sub(points[away(points, 0, 1, reach)]!, points[0]!)), unit(sub(points[points.length - 1]!, points[away(points, points.length - 1, -1, reach)]!))) >
      Math.cos((degrees * Math.PI) / 180);
  for (let i = 0; i + 1 < breaks.length; i += 1) {
    const first = breaks[i]!;
    const last = breaks[i + 1]!;
    // The direction at an end is read over a short stretch, so a shaky sample does not set it.
    const short = reach / 2;
    let from = unit(sub(points[Math.min(last, away(points, first, 1, short))]!, points[first]!));
    let to = unit(sub(points[Math.max(first, away(points, last, -1, short))]!, points[last]!));
    if (smoothSeam && first === 0) from = seam!;
    if (smoothSeam && last === points.length - 1) to = mul(seam!, -1);
    fitRun(points, first, last, from, to, tolerance, out);
  }
  return out;
}

/**
 * The curves of a drawn stroke, or null when the press hardly moved. `zoom` turns screen px into the units of the
 * samples. A stroke that would have more than the most points a path can be edited with is fitted more loosely
 * until it has not; it is never cut and never refused.
 */
export function fitStroke(samples: readonly Vec2[], options: { zoom: number; smoothing: Smoothing }): FittedStroke | null {
  const px = 1 / (options.zoom > 0 ? options.zoom : 1);
  const usable = samples.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  let points = thinned(usable, SAMPLE_PX * px);
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += gap(points[i - 1]!, points[i]!);
  if (points.length < 2 || length < PENCIL_MIN_STROKE_PX * px) return null;
  const closed = points.length > 3 && length > 4 * PENCIL_CLOSE_RADIUS_PX * px && gap(points[0]!, points[points.length - 1]!) <= PENCIL_CLOSE_RADIUS_PX * px;
  if (closed) points = [...points.slice(0, -1), { ...points[0]! }];

  // Open: one point more than curves.
  const most = PATH_EDIT_LIMIT - 1;
  let tolerance = TOLERANCE_PX[options.smoothing] * px;
  let degrees: number | null = CORNER_DEGREES[options.smoothing];
  let cubics = fit(points, closed, tolerance, CORNER_REACH_PX * px, degrees);
  for (let round = 1; cubics.length > most; round += 1) {
    const farOver = cubics.length > 2 * most;
    tolerance *= farOver ? 4 : 2;
    // A scribble of corners stays over the limit however loose the fit: then they are rounded too.
    if (round >= 3 || farOver) degrees = null;
    cubics = fit(points, closed, tolerance, CORNER_REACH_PX * px, degrees);
  }
  return {
    closed,
    curves: cubics.map(([p0, c1, c2, p1], i) => ({ id: `curve-${i + 1}`, p0: { ...p0 }, c1, c2, p1: { ...p1 } })),
  };
}
