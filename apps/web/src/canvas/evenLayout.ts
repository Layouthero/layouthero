// V5-F08, 0.4.7: layers that stand evenly apart, in one row, one column or a grid (DESIGN-0.4.5.md, handles between
// layers). Boxes are what the layers cover on the page; the answers are new top left corners.
import { otherGaps, spaceOut, type Places, type TidyBox } from "./tidy.ts";

type Axis = "x" | "y";

/** As close as two gaps have to be to count as one, and two layers to count as in one column. */
const SAME = 0.5;
const EPSILON = 1e-3;

export interface Even {
  /** The layers of each column from the left, and of each row from the top. A line has one group across it. */
  columns: TidyBox[][];
  rows: TidyBox[][];
  /** The gap on each axis where all gaps of that axis are one; else absent. */
  gaps: { x?: number; y?: number };
}

const start = (box: TidyBox, axis: Axis) => (axis === "x" ? box.x : box.y);
const size = (box: TidyBox, axis: Axis) => (axis === "x" ? box.width : box.height);
const end = (box: TidyBox, axis: Axis) => start(box, axis) + size(box, axis);
export const startOf = (group: readonly TidyBox[], axis: Axis) => Math.min(...group.map((box) => start(box, axis)));
export const endOf = (group: readonly TidyBox[], axis: Axis) => Math.max(...group.map((box) => end(box, axis)));

/** Each layer alone, in the order of the axis, when they do not overlap along it and all overlap across it. */
function lineAlong(boxes: readonly TidyBox[], axis: Axis): TidyBox[] | null {
  const other: Axis = axis === "x" ? "y" : "x";
  if (Math.max(...boxes.map((box) => start(box, other))) >= Math.min(...boxes.map((box) => end(box, other))) - EPSILON) return null;
  const line = [...boxes].sort((a, b) => start(a, axis) - start(b, axis));
  return line.every((box, index) => index === 0 || start(box, axis) >= end(line[index - 1]!, axis) - SAME) ? line : null;
}

/** The layers that start at the same place along the axis, group by group. */
function alignedAlong(boxes: readonly TidyBox[], axis: Axis): TidyBox[][] {
  const groups: TidyBox[][] = [];
  for (const box of [...boxes].sort((a, b) => start(a, axis) - start(b, axis))) {
    const last = groups[groups.length - 1];
    if (last && start(box, axis) - start(last[0]!, axis) <= SAME) last.push(box);
    else groups.push([box]);
  }
  return groups;
}

function gapOf(groups: readonly TidyBox[][], axis: Axis): number | undefined {
  if (groups.length < 2) return undefined;
  const gaps = groups.slice(1).map((group, index) => startOf(group, axis) - endOf(groups[index]!, axis));
  return gaps.every((gap) => gap >= -SAME && Math.abs(gap - gaps[0]!) <= SAME) ? Math.round(gaps[0]! * 100) / 100 : undefined;
}

/** How three or more layers stand, when they are even on an axis; else null. */
export function evenOf(boxes: readonly TidyBox[]): Even | null {
  if (boxes.length < 3) return null;
  const wide = lineAlong(boxes, "x");
  const tall = wide ? null : lineAlong(boxes, "y");
  let columns: TidyBox[][];
  let rows: TidyBox[][];
  if (wide) [columns, rows] = [wide.map((box) => [box]), [[...boxes]]];
  else if (tall) [columns, rows] = [[[...boxes]], tall.map((box) => [box])];
  else {
    [columns, rows] = [alignedAlong(boxes, "x"), alignedAlong(boxes, "y")];
    if (columns.length < 2 || rows.length < 2) return null;
    // One layer in a cell, and no column or row reaches into the next.
    const numbered = (groups: TidyBox[][]) => new Map(groups.flatMap((group, index) => group.map((box) => [box, index] as const)));
    const [across, down] = [numbered(columns), numbered(rows)];
    const cells = new Set(boxes.map((box) => `${across.get(box)}:${down.get(box)}`));
    const apart = (groups: TidyBox[][], axis: Axis) => groups.every((group, index) => index === 0 || startOf(group, axis) >= endOf(groups[index - 1]!, axis) - SAME);
    if (cells.size !== boxes.length || !apart(columns, "x") || !apart(rows, "y")) return null;
  }
  const x = gapOf(columns, "x");
  const y = gapOf(rows, "y");
  if (x === undefined && y === undefined) return null;
  return { columns, rows, gaps: { ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }) } };
}

const NONE: ReadonlySet<string> = new Set();

/** What each group covers, under the name of its first layer. */
const coversOf = (groups: readonly TidyBox[][]): TidyBox[] =>
  groups.map((group) => {
    const [x, y] = [startOf(group, "x"), startOf(group, "y")];
    return { id: group[0]!.id, x, y, width: endOf(group, "x") - x, height: endOf(group, "y") - y };
  });

/**
 * Where each group starts with `gap` between the groups. A group with a layer that stays does not move and the others
 * close up to it from both sides, and none is laid on a locked layer: the rule of the typed spacing.
 */
function startsOf(groups: readonly TidyBox[][], axis: Axis, gap: number, whole: boolean, stays: ReadonlySet<string>, locked: readonly TidyBox[]): number[] {
  const covers = coversOf(groups);
  const held = new Set(covers.filter((_, index) => groups[index]!.some((box) => stays.has(box.id))).map((cover) => cover.id));
  const places = spaceOut(covers, axis, gap, whole, held, locked);
  return covers.map((cover) => places.get(cover.id)?.[axis] ?? start(cover, axis));
}

/**
 * The layers with `gap` between the columns (axis x) or rows (axis y). The first one stays, or the first with one of
 * `stays`; `stays` do not move. `locked` are layers beside them that are in the way.
 */
export function respaced(even: Even, axis: Axis, gap: number, whole: boolean, stays: ReadonlySet<string> = NONE, locked: readonly TidyBox[] = []): Places {
  const groups = axis === "x" ? even.columns : even.rows;
  const starts = startsOf(groups, axis, gap, whole, stays, locked);
  const places: Places = new Map();
  groups.forEach((group, index) => {
    for (const box of group) {
      if (stays.has(box.id)) continue;
      places.set(box.id, axis === "x" ? { x: starts[index]!, y: box.y } : { x: box.x, y: starts[index]! });
    }
  });
  return places;
}

/** The first layers of the neighboring columns (rows) that do not stand `gap` apart after the move to `places`. */
export function unmetGaps(even: Even, axis: Axis, gap: number, whole: boolean, places: Places): Array<readonly [string, string]> {
  const groups = (axis === "x" ? even.columns : even.rows).map((group) => group.map((box) => ({ ...box, ...places.get(box.id) })));
  return otherGaps(coversOf(groups), axis, gap, whole).map(([a, b]) => [a.id, b.id] as const);
}

/** The two layers change places; the gaps that were even stay as they were, and `stays` do not move. */
export function swapped(even: Even, a: string, b: string, whole: boolean, stays: ReadonlySet<string> = NONE, locked: readonly TidyBox[] = []): Places {
  const all = even.columns.flat();
  const [first, second] = [all.find((box) => box.id === a), all.find((box) => box.id === b)];
  const places: Places = new Map();
  if (!first || !second || a === b) return places;
  // Each takes the slot of the other: in the groups, and on the page.
  const traded = (box: TidyBox): TidyBox => (box.id === a ? { ...second, x: first.x, y: first.y } : box.id === b ? { ...first, x: second.x, y: second.y } : box);
  const columns = even.columns.map((group) => group.map(traded));
  const rows = even.rows.map((group) => group.map(traded));
  // Along a line a layer of another size takes more or less room, so the line is laid again with its gap.
  const moved = new Map([[a, { x: second.x, y: second.y }], [b, { x: first.x, y: first.y }]]);
  for (const [axis, groups] of [["x", columns], ["y", rows]] as const) {
    const gap = even.gaps[axis];
    if (gap === undefined || groups.length < 2) continue;
    const starts = startsOf(groups, axis, gap, whole, stays, locked);
    groups.forEach((group, index) => {
      for (const box of group) moved.set(box.id, { ...(moved.get(box.id) ?? { x: box.x, y: box.y }), [axis]: starts[index]! });
    });
  }
  for (const box of all) {
    const to = moved.get(box.id);
    if (to && !stays.has(box.id) && (Math.abs(to.x - box.x) > EPSILON || Math.abs(to.y - box.y) > EPSILON)) places.set(box.id, to);
  }
  return places;
}
