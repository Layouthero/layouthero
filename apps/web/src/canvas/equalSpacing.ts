// V5-F08, 0.4.7: a moved layer takes the distance that two others stand apart, and the equal distances are shown
// with their number (DESIGN-0.4.5.md). Neighbors are the layers of the same parent that stand beside the moved one.
import { formatMeasure, type Measurement } from "./measure.ts";
import type { Rect } from "./types.ts";

type Axis = "x" | "y";

/** As many as are looked at on each side, so that a long row costs no more than a short one. */
const NEAREST = 16;
/** Closer than this two layers touch: a distance of nothing is not worth showing. */
const TOUCH = 0.5;
const EPSILON = 1e-3;

const start = (box: Rect, axis: Axis) => (axis === "x" ? box.x : box.y);
const size = (box: Rect, axis: Axis) => (axis === "x" ? box.width : box.height);
const end = (box: Rect, axis: Axis) => start(box, axis) + size(box, axis);
const across = (axis: Axis): Axis => (axis === "x" ? "y" : "x");

/** A layer under the whole of the moved one is its background, not something it stands beside. */
const under = (box: Rect, moved: Rect) =>
  (["x", "y"] as const).every((axis) => start(box, axis) <= start(moved, axis) + EPSILON && end(box, axis) >= end(moved, axis) - EPSILON);

/** The layers in the order of their starts along each axis: sorted once, when a drag first asks for them. */
export function byStart(boxes: readonly Rect[]): Record<Axis, readonly Rect[]> {
  return { x: [...boxes].sort((a, b) => a.x - b.x), y: [...boxes].sort((a, b) => a.y - b.y) };
}

/** Of `others`, sorted along the axis, those beside `moved` (their other sides overlap): the nearest ones. */
export function neighborsOn(axis: Axis, moved: Rect, others: readonly Rect[]): Rect[] {
  const other = across(axis);
  const beside = others.filter((box) => Math.min(end(box, other), end(moved, other)) - Math.max(start(box, other), start(moved, other)) >= 1 && !under(box, moved));
  const middle = start(moved, axis) + size(moved, axis) / 2;
  let at = beside.findIndex((box) => start(box, axis) + size(box, axis) / 2 > middle);
  if (at < 0) at = beside.length;
  return beside.slice(Math.max(0, at - NEAREST), at + NEAREST);
}

/** The move along the axis that makes a distance of `moved` equal to another, within reach; else null. */
export function equalSnap(moved: Rect, row: readonly Rect[], axis: Axis, threshold: number, whole: boolean): { delta: number; gap: number } | null {
  const from = start(moved, axis);
  const length = size(moved, axis);
  const gaps: number[] = [];
  let best: { delta: number; gap: number } | null = null;
  /** `low` to `high` is what has to be free: from the neighbor to the far side of the moved layer. */
  const offer = (position: number, gap: number, low: number, high: number) => {
    const at = whole ? Math.round(position) : position;
    const delta = at - from;
    if (Math.abs(delta) > threshold || (best && Math.abs(delta) >= Math.abs(best.delta))) return;
    if (row.some((box) => start(box, axis) < high - EPSILON && end(box, axis) > low + EPSILON)) return;
    best = { delta: Math.round(delta * 1000) / 1000, gap: Math.round((whole ? Math.floor(gap + EPSILON) : gap) * 1000) / 1000 };
  };
  for (let index = 1; index < row.length; index += 1) {
    const [a, b] = [row[index - 1]!, row[index]!];
    const gap = start(b, axis) - end(a, axis);
    if (gap <= TOUCH) continue;
    gaps.push(gap);
    // In the middle between two, with the same on both sides.
    const room = gap - length;
    if (room >= 0) {
      const position = end(a, axis) + room / 2;
      const at = whole ? Math.floor(position + EPSILON) : position;
      if (Math.abs(at - from) <= threshold && (!best || Math.abs(at - from) < Math.abs(best.delta))) {
        best = { delta: Math.round((at - from) * 1000) / 1000, gap: whole ? Math.floor(room / 2 + EPSILON) : room / 2 };
      }
    }
  }
  for (const box of row) {
    for (const gap of gaps) {
      const after = end(box, axis) + gap;
      offer(after, gap, end(box, axis), after + length);
      const before = start(box, axis) - gap - length;
      offer(before, gap, before, start(box, axis));
    }
  }
  return best;
}

/** Every distance of the row that is as large as one between `moved` and a neighbor, where there are two or more. */
export function equalMarks(moved: Rect, row: readonly Rect[], axis: Axis, whole: boolean): Measurement[] {
  const line = [...row, moved].sort((a, b) => start(a, axis) - start(b, axis));
  const other = across(axis);
  const gaps = line.slice(1).map((next, index) => ({ a: line[index]!, b: next, value: start(next, axis) - end(line[index]!, axis) }));
  const own = gaps.filter((gap) => (gap.a === moved || gap.b === moved) && gap.value > TOUCH);
  // In the middle between two, the rest of the division stays on one side, so these two may differ by a px.
  const halves = whole && own.length === 2 && Math.abs(own[0]!.value - own[1]!.value) <= 1 + EPSILON;
  const close = (a: number, b: number) =>
    Math.abs(a - b) <= TOUCH + EPSILON || (halves && own.some((gap) => gap.value === a) && own.some((gap) => gap.value === b));
  const shown = gaps.filter((gap) => gap.value > TOUCH && own.some((mine) => close(mine.value, gap.value) && gaps.some((more) => more !== mine && close(more.value, mine.value))));
  return shown.map(({ a, b, value }) => {
    const [low, high] = [Math.max(start(a, other), start(b, other)), Math.min(end(a, other), end(b, other))];
    const at = high > low ? (low + high) / 2 : start(moved, other) + size(moved, other) / 2;
    const point = (along: number) => (axis === "x" ? { x: along, y: at } : { x: at, y: along });
    return { axis, side: axis === "x" ? "left" : "top", from: point(end(a, axis)), to: point(start(b, axis)), value, label: formatMeasure(value) };
  });
}
