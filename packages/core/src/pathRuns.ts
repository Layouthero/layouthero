// V5-F07 "Edit any path": the points of `surface.curves` as runs, and what a person does with them. No field is
// added to the format: consecutive curves whose ends meet are one run (as both cores draw them), a run whose end
// meets its start is closed, and the type of a point is read from its handles. All coordinates are px of the layer.

import { splitCubic, type CubicCurve, type Vec2 } from "./surface";
import { turnPoint } from "./turnedBox";

/** Ends closer than this are one point, as in both cores. */
const JOIN_EPSILON = 1e-3;
/** How far apart a break leaves its two ends: nothing to see, and no core takes them for one. */
export const PATH_BREAK_GAP = 0.02;
/** Ends this close are merged into one point by a join instead of getting a segment between them. */
export const PATH_JOIN_SNAP = 0.05;

/** A handle is an absolute point; null when it sits on its point. */
export interface PathPoint {
  x: number;
  y: number;
  hin: Vec2 | null;
  hout: Vec2 | null;
  /** The side that leaves the point is a line stored with its handles at the thirds; it is written back so. */
  thirds?: true;
}

export interface PathRun {
  points: PathPoint[];
  closed: boolean;
  /** The ids of its curves in order: one for each point when closed, one fewer when open. */
  ids: string[];
}

export type PointType = "corner" | "smooth" | "aligned" | "free";
export type HandleSide = "hin" | "hout";

const near = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= JOIN_EPSILON && Math.abs(a.y - b.y) <= JOIN_EPSILON;
// Never -0: it would read as another number than 0.
const round = (value: number): number => Math.round(value * 1000) / 1000 || 0;
const at = (x: number, y: number): Vec2 => ({ x: round(x), y: round(y) });
const plus = (a: Vec2, dx: number, dy: number): Vec2 => at(a.x + dx, a.y + dy);
const length = (from: Vec2, to: Vec2): number => Math.hypot(to.x - from.x, to.y - from.y);
const unit = (from: Vec2, to: Vec2): Vec2 | null => {
  const size = length(from, to);
  return size > JOIN_EPSILON ? { x: (to.x - from.x) / size, y: (to.y - from.y) / size } : null;
};
const handleOf = (handle: Vec2, point: Vec2): Vec2 | null => (near(handle, point) ? null : { x: handle.x, y: handle.y });
/** A handle of a side from `a` to `b` a third (or two) of the way along it. */
const thirdOf = (a: Vec2, b: Vec2, part: 1 | 2): Vec2 => at(a.x + ((b.x - a.x) * part) / 3, a.y + ((b.y - a.y) * part) / 3);
/** Wide enough for a path stretched with its box since it was written. */
const onThird = (handle: Vec2, a: Vec2, b: Vec2, part: 1 | 2): boolean => length(handle, thirdOf(a, b, part)) <= 0.01;
/**
 * A side with its handles at the thirds is a straight line, as a shape and the engine write one: its ends have no
 * handle towards it. A path of one side keeps them, so that "Smooth" on both ends of a line still shows.
 */
const isLineAtThirds = (curve: CubicCurve): boolean => length(curve.p0, curve.p1) > JOIN_EPSILON && onThird(curve.c1, curve.p0, curve.p1, 1) && onThird(curve.c2, curve.p0, curve.p1, 2);
const copyPoint = (p: PathPoint): PathPoint => ({ ...(p.thirds ? { thirds: true as const } : {}), x: p.x, y: p.y, hin: p.hin ? { ...p.hin } : null, hout: p.hout ? { ...p.hout } : null });
const copyRuns = (runs: readonly PathRun[]): PathRun[] => runs.map((run) => ({ closed: run.closed, ids: [...run.ids], points: run.points.map(copyPoint) }));
const movedPoint = (p: PathPoint, dx: number, dy: number): PathPoint => ({
  ...(p.thirds ? { thirds: true as const } : {}),
  ...plus(p, dx, dy),
  hin: p.hin ? plus(p.hin, dx, dy) : null,
  hout: p.hout ? plus(p.hout, dx, dy) : null,
});

// ------------------------------------------------------------------ reading and writing

export function readRuns(curves: readonly CubicCurve[]): PathRun[] {
  const chains: CubicCurve[][] = [];
  for (const curve of curves) {
    const chain = chains[chains.length - 1];
    if (chain && near(chain[chain.length - 1]!.p1, curve.p0)) chain.push(curve);
    else chains.push([curve]);
  }
  return chains.map((chain) => {
    const n = chain.length;
    // One curve that ends where it starts is closed too when its handles make a loop of it: the engine fills it.
    const loops = n >= 2 || !near(chain[0]!.c1, chain[0]!.p0) || !near(chain[0]!.c2, chain[0]!.p0);
    const closed = loops && near(chain[n - 1]!.p1, chain[0]!.p0);
    const points = Array.from({ length: closed ? n : n + 1 }, (_, i): PathPoint => {
      const point = i < n ? chain[i]!.p0 : chain[n - 1]!.p1;
      const before = closed ? chain[(i - 1 + n) % n] : chain[i - 1];
      const lineIn = n > 1 && before !== undefined && isLineAtThirds(before);
      const lineOut = n > 1 && i < n && isLineAtThirds(chain[i]!);
      return {
        x: point.x,
        y: point.y,
        hin: before && !lineIn ? handleOf(before.c2, point) : null,
        hout: i < n && !lineOut ? handleOf(chain[i]!.c1, point) : null,
        ...(lineOut ? { thirds: true as const } : {}),
      };
    });
    return { points, closed, ids: chain.map((curve) => curve.id) };
  });
}

/** How many curves a run is drawn with. */
export const segmentsOf = (run: PathRun): number => (run.closed ? run.points.length : run.points.length - 1);

/** The curves of the runs, one run after another. An id that is missing or taken gets a new one. */
export function writeRuns(runs: readonly PathRun[]): CubicCurve[] {
  const wanted = new Set(runs.flatMap((run) => run.ids));
  const used = new Set<string>();
  let next = 1;
  const id = (kept: string | undefined): string => {
    if (kept && !used.has(kept)) {
      used.add(kept);
      return kept;
    }
    while (used.has(`curve-${next}`) || wanted.has(`curve-${next}`)) next += 1;
    used.add(`curve-${next}`);
    return `curve-${next}`;
  };
  return runs.flatMap((run) =>
    Array.from({ length: segmentsOf(run) }, (_, i): CubicCurve => {
      const a = run.points[i]!;
      const b = run.points[(i + 1) % run.points.length]!;
      const line = a.thirds && !a.hout && !b.hin;
      return { id: id(run.ids[i]), p0: at(a.x, a.y), c1: a.hout ? { ...a.hout } : line ? thirdOf(a, b, 1) : at(a.x, a.y), c2: b.hin ? { ...b.hin } : line ? thirdOf(a, b, 2) : at(b.x, b.y), p1: at(b.x, b.y) };
    }),
  );
}

// ------------------------------------------------------------------ addresses

/** Points are counted through all runs, as curves are. */
export const pointCount = (runs: readonly PathRun[]): number => runs.reduce((sum, run) => sum + run.points.length, 0);

export function locatePoint(runs: readonly PathRun[], index: number): { run: number; point: number } | null {
  let left = index;
  for (let run = 0; run < runs.length; run += 1) {
    const count = runs[run]!.points.length;
    if (left < count) return left < 0 ? null : { run, point: left };
    left -= count;
  }
  return null;
}

export const pointIndex = (runs: readonly PathRun[], run: number, point: number): number => pointCount(runs.slice(0, run)) + point;

export function pathPointAt(runs: readonly PathRun[], index: number): PathPoint | null {
  const place = locatePoint(runs, index);
  return place ? runs[place.run]!.points[place.point]! : null;
}

export function locateSegment(runs: readonly PathRun[], segment: number): { run: number; segment: number } | null {
  let left = segment;
  for (let run = 0; run < runs.length; run += 1) {
    const count = segmentsOf(runs[run]!);
    if (left < count) return left < 0 ? null : { run, segment: left };
    left -= count;
  }
  return null;
}

/** The point indices at the two ends of a segment. */
export function segmentEnds(runs: readonly PathRun[], segment: number): [number, number] | null {
  const place = locateSegment(runs, segment);
  if (!place) return null;
  const count = runs[place.run]!.points.length;
  return [pointIndex(runs, place.run, place.segment), pointIndex(runs, place.run, (place.segment + 1) % count)];
}

/** Whether the point is one of the two free ends of an open run. */
export function isEndPoint(runs: readonly PathRun[], index: number): boolean {
  const place = locatePoint(runs, index);
  if (!place) return false;
  const run = runs[place.run]!;
  return !run.closed && (place.point === 0 || place.point === run.points.length - 1);
}

// ------------------------------------------------------------------ point types and handles

/** No handle is a corner; two on a line through the point are aligned, and smooth when as long as each other. */
export function pointType(point: PathPoint): PointType {
  if (!point.hin && !point.hout) return "corner";
  if (!point.hin || !point.hout) return "free";
  const a = unit(point, point.hin);
  const b = unit(point, point.hout);
  if (!a || !b || a.x * b.x + a.y * b.y > 0 || Math.abs(a.x * b.y - a.y * b.x) > 0.01) return "free";
  const [before, after] = [length(point, point.hin), length(point, point.hout)];
  return Math.abs(before - after) <= 0.01 + 0.005 * Math.max(before, after) ? "smooth" : "aligned";
}

/**
 * Handles along the line that halves the way in and the way out, each a third of the shorter neighbouring segment;
 * an end of an open run gets its one handle towards its neighbour. Null when a neighbour sits on the point.
 */
function smoothed(run: PathRun, i: number): PathPoint | null {
  const a = run.points[i]!;
  const n = run.points.length;
  if (n < 2) return null;
  const prev = i > 0 ? run.points[i - 1]! : run.closed ? run.points[n - 1]! : null;
  const next = i < n - 1 ? run.points[i + 1]! : run.closed ? run.points[0]! : null;
  const into = prev ? unit(prev, a) : null;
  const out = next ? unit(a, next) : null;
  if ((prev && !into) || (next && !out)) return null;
  const size = Math.min(...[prev, next].filter((p): p is PathPoint => p !== null).map((p) => length(a, p))) / 3;
  let tangent = (into ?? out)!;
  if (into && out) {
    const [sx, sy] = [into.x + out.x, into.y + out.y];
    const sum = Math.hypot(sx, sy);
    // A full reversal has no middle: the normal of the way out.
    tangent = sum > 1e-9 ? { x: sx / sum, y: sy / sum } : { x: -out.y, y: out.x };
  }
  return {
    x: a.x,
    y: a.y,
    hin: prev ? plus(a, -tangent.x * size, -tangent.y * size) : null,
    hout: next ? plus(a, tangent.x * size, tangent.y * size) : null,
  };
}

/** The point with this type; null when it cannot have it. A mirrored pair stays as it is when "aligned" is asked. */
export function withPointType(runs: readonly PathRun[], index: number, type: PointType): PathRun[] | null {
  const place = locatePoint(runs, index);
  if (!place) return null;
  const out = copyRuns(runs);
  const run = out[place.run]!;
  let point = run.points[place.point]!;
  if (type === "corner") point = { x: point.x, y: point.y, hin: null, hout: null };
  else {
    if (!point.hin && !point.hout) {
      const made = smoothed(run, place.point);
      if (!made) return null;
      point = made;
    }
    if (type !== "free") {
      const inner = run.closed || (place.point > 0 && place.point < run.points.length - 1);
      const into = point.hin ? unit(point.hin, point) : null;
      const out_ = point.hout ? unit(point, point.hout) : null;
      if (inner && (into || out_)) {
        const [sx, sy] = [(into?.x ?? 0) + (out_?.x ?? 0), (into?.y ?? 0) + (out_?.y ?? 0)];
        const sum = Math.hypot(sx, sy);
        const way = sum > 1e-9 ? { x: sx / sum, y: sy / sum } : (out_ ?? into)!;
        let before = point.hin ? length(point, point.hin) : length(point, point.hout!);
        let after = point.hout ? length(point, point.hout) : before;
        if (type === "smooth") before = after = (before + after) / 2;
        point = { x: point.x, y: point.y, hin: plus(point, -way.x * before, -way.y * before), hout: plus(point, way.x * after, way.y * after) };
      }
    }
  }
  run.points[place.point] = point;
  return out;
}

/** The point with one handle moved to `to`, the other following as its type says. */
export function withHandle(point: PathPoint, side: HandleSide, to: Vec2, type: PointType): PathPoint {
  const other: HandleSide = side === "hin" ? "hout" : "hin";
  const next = copyPoint(point);
  next[side] = handleOf(at(to.x, to.y), point);
  if (type === "smooth") next[other] = handleOf(at(2 * point.x - to.x, 2 * point.y - to.y), point);
  else if (type === "aligned" && point[other]) {
    const way = unit(to, point);
    const size = length(point, point[other]!);
    if (way) next[other] = plus(point, way.x * size, way.y * size);
  }
  return next;
}

/** The chosen points moved by the same way, their handles with them. */
export function movePoints(runs: readonly PathRun[], chosen: ReadonlySet<number>, dx: number, dy: number): PathRun[] {
  let index = 0;
  return runs.map((run) => ({ closed: run.closed, ids: [...run.ids], points: run.points.map((point) => (chosen.has(index++) ? movedPoint(point, dx, dy) : copyPoint(point))) }));
}

/** Where a drag may take hold of a segment: nearer an end, a small drag would throw the handles far. */
const BEND_ENDS = 0.15;

/**
 * The segment pulled at `t` by `(dx, dy)`: both of its handles move by d / (3t(1-t)), so that the point under the
 * finger follows. A smooth or aligned point at an end keeps its type; `typeOf` says which type a point has.
 */
export function bendSegment(
  runs: readonly PathRun[],
  segment: number,
  t: number,
  dx: number,
  dy: number,
  typeOf: (index: number, point: PathPoint) => PointType = (_, point) => pointType(point),
): PathRun[] | null {
  const ends = segmentEnds(runs, segment);
  if (!ends) return null;
  const share = Math.min(1 - BEND_ENDS, Math.max(BEND_ENDS, t));
  const pull = 3 * share * (1 - share);
  const out = copyRuns(runs);
  ends.forEach((index, end) => {
    const place = locatePoint(runs, index)!;
    // Read from the result: a loop of one point has both ends of the segment there, and both handles move.
    const before = out[place.run]!.points[place.point]!;
    const side: HandleSide = end === 0 ? "hout" : "hin";
    const from = before[side] ?? before;
    out[place.run]!.points[place.point] = withHandle(before, side, plus(from, dx / pull, dy / pull), ends[0] === ends[1] ? "free" : typeOf(index, before));
  });
  return out;
}

// ------------------------------------------------------------------ adding, deleting, breaking, joining

/** A point on a segment at `t`, the outline unchanged. `index` is that of the new point. */
export function addPoint(runs: readonly PathRun[], segment: number, t: number): { runs: PathRun[]; index: number } | null {
  const place = locateSegment(runs, segment);
  if (!place || !(t > 0 && t < 1)) return null;
  const out = copyRuns(runs);
  const run = out[place.run]!;
  const n = run.points.length;
  const a = run.points[place.segment]!;
  const b = run.points[(place.segment + 1) % n]!;
  const [first, second] = splitCubic({ id: "curve", p0: at(a.x, a.y), c1: a.hout ?? at(a.x, a.y), c2: b.hin ?? at(b.x, b.y), p1: at(b.x, b.y) }, t);
  const added: PathPoint = { x: round(first.p1.x), y: round(first.p1.y), hin: handleOf(at(first.c2.x, first.c2.y), first.p1), hout: handleOf(at(second.c1.x, second.c1.y), first.p1) };
  a.hout = handleOf(at(first.c1.x, first.c1.y), a);
  b.hin = handleOf(at(second.c2.x, second.c2.y), b);
  run.points.splice(place.segment + 1, 0, added);
  run.ids.splice(place.segment + 1, 0, "");
  return { runs: out, index: pointIndex(out, place.run, place.segment + 1) };
}

/**
 * The chosen points taken away; the curve over a gap keeps the outer handles. A run chosen whole goes. Null when a
 * run would be left too short (two points, a closed one three) or nothing would be left.
 */
export function deletePoints(runs: readonly PathRun[], chosen: ReadonlySet<number>): PathRun[] | null {
  const out: PathRun[] = [];
  let first = 0;
  for (const run of runs) {
    const kept = run.points.map((_, i) => i).filter((i) => !chosen.has(first + i));
    first += run.points.length;
    if (kept.length === 0) continue;
    if (kept.length === run.points.length) {
      out.push(...copyRuns([run]));
      continue;
    }
    if (kept.length < (run.closed ? 3 : 2)) return null;
    out.push({
      closed: run.closed,
      points: kept.map((i) => copyPoint(run.points[i]!)),
      ids: (run.closed ? kept : kept.slice(0, -1)).map((i) => run.ids[i] ?? ""),
    });
  }
  return out.length > 0 ? out : null;
}

/** A closed run from `start` round to `start` again, as an open one whose two ends are the same point. */
function unrolled(run: PathRun, start: number): PathRun {
  const n = run.points.length;
  const points = Array.from({ length: n + 1 }, (_, i) => copyPoint(run.points[(start + i) % n]!));
  points[0]!.hin = null;
  points[n]!.hout = null;
  return { closed: false, points, ids: Array.from({ length: n }, (_, i) => run.ids[(start + i) % n] ?? "") };
}

/** The last point of an open run pulled back along its way in, so that it is not the point it was. */
function pulledBack(run: PathRun): PathRun {
  const n = run.points.length;
  const end = run.points[n - 1]!;
  const before = run.points[n - 2]!;
  const way = unit(end.hin ?? before.hout ?? before, end) ?? { x: 1, y: 0 };
  // Whole thousandths, so that the handle goes back to the number it had when the ends are joined again.
  const moved = movedPoint(end, round(-way.x * PATH_BREAK_GAP), round(-way.y * PATH_BREAK_GAP));
  return { closed: false, ids: [...run.ids], points: [...run.points.slice(0, n - 1), moved] };
}

/** The run broken at a point, both parts in one layer. Null at a free end, where there is nothing to break. */
export function breakAt(runs: readonly PathRun[], index: number): PathRun[] | null {
  const place = locatePoint(runs, index);
  if (!place || isEndPoint(runs, index)) return null;
  const run = runs[place.run]!;
  const parts = run.closed
    ? [pulledBack(unrolled(run, place.point))]
    : (() => {
        const head: PathRun = { closed: false, points: run.points.slice(0, place.point + 1).map(copyPoint), ids: run.ids.slice(0, place.point) };
        const tail: PathRun = { closed: false, points: run.points.slice(place.point).map(copyPoint), ids: run.ids.slice(place.point) };
        head.points[head.points.length - 1]!.hout = null;
        tail.points[0]!.hin = null;
        return [pulledBack(head), tail];
      })();
  return [...copyRuns(runs.slice(0, place.run)), ...parts, ...copyRuns(runs.slice(place.run + 1))];
}

/** One segment taken away: a closed run opens there, an open one falls into two. */
export function deleteSegment(runs: readonly PathRun[], segment: number): PathRun[] | null {
  const place = locateSegment(runs, segment);
  if (!place) return null;
  const run = runs[place.run]!;
  let parts: PathRun[];
  if (run.closed) {
    const whole = unrolled(run, (place.segment + 1) % run.points.length);
    // The last curve of the unrolled run is the one that goes.
    const points = whole.points.slice(0, -1);
    points[points.length - 1]!.hout = null;
    parts = points.length >= 2 ? [{ closed: false, points, ids: whole.ids.slice(0, -1) }] : [];
  } else {
    const head: PathRun = { closed: false, points: run.points.slice(0, place.segment + 1).map(copyPoint), ids: run.ids.slice(0, place.segment) };
    const tail: PathRun = { closed: false, points: run.points.slice(place.segment + 1).map(copyPoint), ids: run.ids.slice(place.segment + 1) };
    if (head.points.length > 0) head.points[head.points.length - 1]!.hout = null;
    if (tail.points.length > 0) tail.points[0]!.hin = null;
    parts = [head, tail].filter((part) => part.points.length >= 2);
  }
  const out = [...copyRuns(runs.slice(0, place.run)), ...parts, ...copyRuns(runs.slice(place.run + 1))];
  return out.length > 0 ? out : null;
}

function reversed(run: PathRun): PathRun {
  return { closed: run.closed, ids: [...run.ids].reverse(), points: [...run.points].reverse().map((p) => ({ x: p.x, y: p.y, hin: p.hout ? { ...p.hout } : null, hout: p.hin ? { ...p.hin } : null })) };
}

/**
 * Two free ends connected: by a straight segment, or as one point where they all but meet. The two ends of one run
 * close it. Returns the runs and the number of the run that was made; null when these two cannot be joined.
 */
export function joinEnds(runs: readonly PathRun[], a: number, b: number): { runs: PathRun[]; run: number } | null {
  const from = locatePoint(runs, a);
  const to = locatePoint(runs, b);
  if (!from || !to || a === b || !isEndPoint(runs, a) || !isEndPoint(runs, b)) return null;
  const out = copyRuns(runs);
  if (from.run === to.run) {
    const run = out[from.run]!;
    const first = run.points[0]!;
    const last = run.points[run.points.length - 1]!;
    if (length(first, last) <= PATH_JOIN_SNAP) {
      if (run.points.length < 3 && !first.hout && !last.hin) return null;
      first.hin = last.hin ? plus(last.hin, first.x - last.x, first.y - last.y) : null;
      run.points.pop();
    } else {
      // Two points and a straight line between them enclose nothing.
      if (run.points.length < 3 && !first.hout && !last.hin) return null;
      first.hin = null;
      last.hout = null;
      run.ids.push("");
    }
    run.closed = true;
    return { runs: out, run: from.run };
  }
  // The run of the first end stays as it is drawn (the way it goes round says whether it cuts a hole, and its heads
  // sit on its ends), so the other one is turned to fit: after it, or before it when its start was chosen.
  const atStart = from.point === 0;
  const other = (to.point === 0) === atStart ? reversed(out[to.run]!) : out[to.run]!;
  const [left, right] = atStart ? [other, out[from.run]!] : [out[from.run]!, other];
  const end = left.points[left.points.length - 1]!;
  const start = right.points[0]!;
  let joined: PathRun;
  if (length(end, start) <= PATH_JOIN_SNAP) {
    // A break pulls back the last point of a run, never the first: the one that began a run is where it always was.
    const kept = atStart !== (to.point === 0) ? start : end;
    const along = (handle: Vec2 | null, point: PathPoint): Vec2 | null =>
      !handle ? null : point === kept ? { ...handle } : plus(handle, kept.x - point.x, kept.y - point.y);
    const one: PathPoint = { x: kept.x, y: kept.y, hin: along(end.hin, end), hout: along(start.hout, start) };
    joined = { closed: false, points: [...left.points.slice(0, -1), one, ...right.points.slice(1)], ids: [...left.ids, ...right.ids] };
  } else {
    end.hout = null;
    start.hin = null;
    joined = { closed: false, points: [...left.points, ...right.points], ids: [...left.ids, "", ...right.ids] };
  }
  out[from.run] = joined;
  out.splice(to.run, 1);
  return { runs: out, run: from.run - (to.run < from.run ? 1 : 0) };
}

/** The pair of free ends, one of the runs below `split` and one of the others, that lie nearest to each other. */
export function nearestEnds(runs: readonly PathRun[], split: number): [number, number] | null {
  const ends = runs.flatMap((run, r) => (run.closed ? [] : [0, run.points.length - 1].map((p) => ({ run: r, index: pointIndex(runs, r, p), point: run.points[p]! }))));
  let best: [number, number] | null = null;
  let shortest = Infinity;
  for (const a of ends) {
    for (const b of ends) {
      if (a.run >= split || b.run < split) continue;
      const size = length(a.point, b.point);
      if (size < shortest) [best, shortest] = [[a.index, b.index], size];
    }
  }
  return best;
}

/**
 * What `path_open` says of a layer: every closed run is drawn open. Before one run is closed, the others are opened
 * in their points, so that they stay open when the layer no longer says it.
 */
export function openInPoints(runs: readonly PathRun[], keep: number): PathRun[] {
  return runs.flatMap((run, i) => (i !== keep && run.closed ? [pulledBack(unrolled(run, 0))] : copyRuns([run])));
}

/** Every open run whose ends all but meet is closed: what unticking "open" means after a break. */
export function closeGaps(runs: readonly PathRun[]): PathRun[] {
  return runs.reduce<PathRun[]>((all, run) => {
    const first = run.points[0];
    const last = run.points[run.points.length - 1];
    const joined = !run.closed && first && last && length(first, last) <= PATH_JOIN_SNAP ? joinEnds([run], 0, run.points.length - 1) : null;
    return [...all, ...(joined ? joined.runs : copyRuns([run]))];
  }, []);
}

// ------------------------------------------------------------------ choosing points

export function pointsInRect(runs: readonly PathRun[], from: Vec2, to: Vec2): number[] {
  const [x0, x1] = [Math.min(from.x, to.x), Math.max(from.x, to.x)];
  const [y0, y1] = [Math.min(from.y, to.y), Math.max(from.y, to.y)];
  return runs.flatMap((run) => run.points).flatMap((p, i) => (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 ? [i] : []));
}

/** The points inside the outline that was drawn, closed by a line back to its start. */
export function pointsInLasso(runs: readonly PathRun[], outline: readonly Vec2[]): number[] {
  if (outline.length < 3) return [];
  const inside = (p: Vec2) =>
    outline.reduce((odd, a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      return a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x) ? !odd : odd;
    }, false);
  return runs.flatMap((run) => run.points).flatMap((p, i) => (inside(p) ? [i] : []));
}

// ------------------------------------------------------------------ the box of a path layer

export interface PathBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

/**
 * The box grown to hold every control point and the pad, on whole px; never smaller. Returns the new box in the
 * place of the old one and the curves in its px. A turned layer turns about its middle, which moves when the box
 * grows, so the box is placed where the drawing stays.
 */
export function refitPath(box: PathBox, curves: readonly CubicCurve[], pad: number): { box: PathBox; curves: CubicCurve[]; grew: boolean } {
  let [x0, y0, x1, y1] = [0, 0, box.width, box.height];
  for (const curve of curves) {
    for (const p of [curve.p0, curve.c1, curve.c2, curve.p1]) {
      x0 = Math.min(x0, Math.floor(p.x - pad));
      y0 = Math.min(y0, Math.floor(p.y - pad));
      x1 = Math.max(x1, Math.ceil(p.x + pad));
      y1 = Math.max(y1, Math.ceil(p.y + pad));
    }
  }
  const [width, height] = [x1 - x0, y1 - y0];
  const grew = x0 !== 0 || y0 !== 0 || width !== box.width || height !== box.height;
  if (!grew) return { box, curves: [...curves], grew };
  const middle = turnPoint({ x: x0 + width / 2, y: y0 + height / 2 }, { x: box.width / 2, y: box.height / 2 }, box.rotation ?? 0);
  const local = (p: Vec2): Vec2 => at(p.x - x0, p.y - y0);
  return {
    box: { ...box, x: round(box.x + middle.x - width / 2), y: round(box.y + middle.y - height / 2), width, height },
    curves: curves.map((curve) => ({ id: curve.id, p0: local(curve.p0), c1: local(curve.c1), c2: local(curve.c2), p1: local(curve.p1) })),
    grew,
  };
}

/**
 * The curves of a layer in `from` as px of a layer in `to`, so that they stand where they stood: both boxes as they
 * show on the page, each turned about its middle.
 */
export function curvesInBox(curves: readonly CubicCurve[], from: PathBox, to: PathBox): CubicCurve[] {
  const middle = (box: PathBox): Vec2 => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const move = (p: Vec2): Vec2 => {
    const onPage = turnPoint({ x: from.x + p.x, y: from.y + p.y }, middle(from), from.rotation ?? 0);
    const upright = turnPoint(onPage, middle(to), -(to.rotation ?? 0));
    return at(upright.x - to.x, upright.y - to.y);
  };
  return curves.map((curve) => ({ id: curve.id, p0: move(curve.p0), c1: move(curve.c1), c2: move(curve.c2), p1: move(curve.p1) }));
}
