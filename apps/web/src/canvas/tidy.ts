// V5-F08, 0.4.7: rows and columns in scattered layers, and the gaps of one row or column (DESIGN-0.4.5.md).
// Boxes are what the layers cover on the page; the answers are new top left corners.

export interface TidyBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Places = Map<string, { x: number; y: number }>;

/** The gap where the layers show none. */
const DEFAULT_GAP = 16;
/** Positions are written with four decimals, so two that close are the same. */
const EPSILON = 1e-3;

type Axis = "x" | "y";
const start = (box: TidyBox, axis: Axis) => (axis === "x" ? box.x : box.y);
const size = (box: TidyBox, axis: Axis) => (axis === "x" ? box.width : box.height);
const end = (box: TidyBox, axis: Axis) => start(box, axis) + size(box, axis);

const ordered = (boxes: readonly TidyBox[], axis: Axis): TidyBox[] => {
  const other: Axis = axis === "x" ? "y" : "x";
  return [...boxes].sort((a, b) => start(a, axis) - start(b, axis) || start(a, other) - start(b, other) || (a.id < b.id ? -1 : 1));
};

/**
 * Rows (axis y) or columns (axis x): a layer joins the group whose first layer it overlaps along the axis by at
 * least half of the lower (narrower) of the two. Only the first counts, so a staircase does not become one row.
 */
function groupsOf(boxes: readonly TidyBox[], axis: Axis): TidyBox[][] {
  const groups: TidyBox[][] = [];
  for (const box of ordered(boxes, axis)) {
    let best: TidyBox[] | null = null;
    let most = 0;
    for (const group of groups) {
      const first = group[0]!;
      const shared = Math.min(end(box, axis), end(first, axis)) - Math.max(start(box, axis), start(first, axis));
      if (shared >= Math.min(size(box, axis), size(first, axis)) / 2 - EPSILON && shared > most) [best, most] = [group, shared];
    }
    if (best) best.push(box);
    else groups.push([box]);
  }
  return groups;
}

/** The distances of zero or more between neighbors, as one gap: their median, rounded down. */
function gapOf(distances: readonly number[]): number {
  const kept = distances.filter((value) => value > -EPSILON).sort((a, b) => a - b);
  if (kept.length === 0) return DEFAULT_GAP;
  const middle = (kept[Math.floor((kept.length - 1) / 2)]! + kept[Math.ceil((kept.length - 1) / 2)]!) / 2;
  return Math.max(0, Math.floor(middle + EPSILON));
}

/** Where a layer that follows one ending at `edge` may start: on a whole px when positions are whole. */
const after = (edge: number, gap: number, whole: boolean) => (whole ? Math.ceil(edge - EPSILON) : edge) + gap;

export interface Tidied {
  places: Places;
  rows: number;
  columns: number;
}

/** One pass also says which layers it took as backgrounds and did not move. */
interface Pass extends Tidied {
  under: ReadonlySet<string>;
}

const across = (axis: Axis): Axis => (axis === "x" ? "y" : "x");
const shared = (a: TidyBox, b: TidyBox, axis: Axis) => Math.min(end(a, axis), end(b, axis)) - Math.max(start(a, axis), start(b, axis));
/**
 * Whether `over` lies over `box` along the axis: it is longer, reaches over a quarter of it or more, and does not
 * stand in the same row (or column) as it.
 */
const covers = (over: TidyBox, box: TidyBox, axis: Axis) =>
  size(box, axis) < size(over, axis) - EPSILON
  && shared(over, box, axis) >= size(box, axis) / 4 - EPSILON
  && shared(over, box, across(axis)) < Math.min(size(box, across(axis)), size(over, across(axis))) / 2 - EPSILON;

/** Whether `box` lies whole inside the larger `over`. */
const holds = (over: TidyBox, box: TidyBox) =>
  (["x", "y"] as const).every((axis) => start(box, axis) >= start(over, axis) - EPSILON && end(box, axis) <= end(over, axis) + EPSILON)
  && box.width * box.height < over.width * over.height - EPSILON;

/**
 * The boxes for which two that `accept` takes, among those starting from `from(box)` to its end, lie apart along one
 * of the `axes`. Sorted once and left as soon as two are found, so it stays quick with thousands of layers.
 */
function withTwoApart(
  boxes: readonly TidyBox[],
  along: Axis,
  from: (over: TidyBox) => number,
  accept: (over: TidyBox, box: TidyBox) => boolean,
  axes: readonly Axis[],
): Set<string> {
  const line = [...boxes].sort((a, b) => start(a, along) - start(b, along));
  const found = new Set<string>();
  for (const over of boxes) {
    let low = 0;
    for (let high = line.length; low < high;) {
      const middle = (low + high) >> 1;
      if (start(line[middle]!, along) < from(over) - EPSILON) low = middle + 1;
      else high = middle;
    }
    const firstEnd = [Infinity, Infinity];
    const lastStart = [-Infinity, -Infinity];
    for (let index = low; index < line.length && start(line[index]!, along) <= end(over, along); index += 1) {
      const box = line[index]!;
      if (box === over || !accept(over, box)) continue;
      const apart = axes.some((axis, at) => {
        firstEnd[at] = Math.min(firstEnd[at]!, end(box, axis));
        lastStart[at] = Math.max(lastStart[at]!, start(box, axis));
        return firstEnd[at]! <= lastStart[at]! + EPSILON;
      });
      if (apart) {
        found.add(over.id);
        break;
      }
    }
  }
  return found;
}

/** The backgrounds: layers that hold two or more others whole, which lie apart from each other. */
const backgrounds = (boxes: readonly TidyBox[]): Set<string> => withTwoApart(boxes, "x", (over) => over.x, holds, ["x", "y"]);

/** Layers that lie over two others which are apart along the axis: a heading (x), a sidebar (y). */
const spanning = (boxes: readonly TidyBox[], axis: Axis): Set<string> =>
  withTwoApart(boxes, axis, (over) => start(over, axis) - size(over, axis), (over, box) => covers(over, box, axis), [axis]);

/** From where to where the boxes reach along the axis. */
const rangeOf = (boxes: readonly TidyBox[], axis: Axis) => ({
  from: Math.min(...boxes.map((box) => start(box, axis))),
  to: Math.max(...boxes.map((box) => end(box, axis))),
});

/**
 * Where the rows (or columns) start. Neighbors stand `gap` apart; a row that holds only headings, and a column that
 * holds only sidebars, is outside the grid and keeps the distance it had. `least` pushes one farther.
 */
function starts(
  from: number,
  count: number,
  length: (index: number, at: readonly number[]) => number,
  ranges: readonly { from: number; to: number }[],
  outside: readonly boolean[],
  gap: number,
  whole: boolean,
  least: ReadonlyMap<number, number>,
): number[] {
  const at: number[] = [];
  let next = whole ? Math.round(from) : from;
  for (let index = 0; index < count; index += 1) {
    if (index > 0) {
      const before = ranges[index]!.from - ranges[index - 1]!.to;
      const kept = (outside[index] || outside[index - 1]) && before > -EPSILON;
      next = after(at[index - 1]! + length(index - 1, at), kept ? (whole ? Math.floor(before + EPSILON) : before) : gap, whole);
    }
    at.push(Math.max(next, least.get(index) ?? next));
  }
  return at;
}

/**
 * The gap that neighboring rows (or columns) show. A distance with a locked layer in it is that layer's doing, so
 * it counts only when nothing else does, and then by what is left after the locked layer.
 */
function gapAmong(pairs: readonly (readonly [readonly TidyBox[], readonly TidyBox[]])[], axis: Axis, locked: readonly TidyBox[]): number {
  const clear: number[] = [];
  const beside: number[] = [];
  for (const [before, next] of pairs) {
    const [from, to] = [rangeOf(before, axis).to, rangeOf(next, axis).from];
    const reach = rangeOf([...before, ...next], across(axis));
    const between = to > from
      ? locked.filter((one) => end(one, axis) > from + EPSILON && start(one, axis) < to - EPSILON
        && end(one, across(axis)) > reach.from + EPSILON && start(one, across(axis)) < reach.to - EPSILON)
      : [];
    if (between.length === 0) clear.push(to - from);
    // After a locked layer that stands whole in the gap, the next row starts one gap on; so that distance is it.
    else if (between.length === 1 && start(between[0]!, axis) >= from - EPSILON && end(between[0]!, axis) <= to + EPSILON) {
      beside.push(to - end(between[0]!, axis));
    }
  }
  return gapOf(clear.some((distance) => distance > -EPSILON) ? clear : beside);
}

/** One pass of tidying: the places that follow from where the layers stand now. */
function tidyOnce(all: readonly TidyBox[], whole: boolean, locked: readonly TidyBox[], plain = false): Pass {
  const under = plain ? new Set<string>() : backgrounds(all);
  const boxes = all.filter((box) => !under.has(box.id));
  // A heading does not widen a column and a sidebar does not join a row; a layer that is both counts as a heading.
  const wide = plain ? new Set<string>() : spanning(boxes, "x");
  const tall = plain ? new Set<string>() : spanning(boxes, "y");
  for (const id of wide) tall.delete(id);

  const rows = groupsOf(boxes.filter((box) => !tall.has(box.id)), "y");
  const rowOf = new Map(rows.flatMap((row, index) => row.map((box) => [box.id, index] as const)));
  /** The rows a layer stands in: its own, and for a sidebar all it reaches over. */
  const reachedBy = new Map(boxes.filter((box) => tall.has(box.id)).map((box) => {
    const reached = rows.flatMap((row, index) => (row.some((item) => covers(box, item, "y")) ? [index] : []));
    return [box.id, reached.length > 0 ? reached : [0]] as const;
  }));
  const rowsOf = (box: TidyBox): number[] => reachedBy.get(box.id) ?? [rowOf.get(box.id)!];

  // Columns are kept, holes included, when they are clear: apart from each other, and one layer in a cell.
  const narrow = boxes.filter((box) => !wide.has(box.id));
  const found = groupsOf(narrow, "x")
    .map((column) => ({ column, ...rangeOf(column, "x") }))
    .sort((a, b) => a.from - b.from);
  const apart = found.every((item, index) => index === 0 || item.from >= found[index - 1]!.to - EPSILON);
  const single = found.every(({ column }) => {
    const taken = column.flatMap(rowsOf);
    return new Set(taken).size === taken.length;
  });
  const beside = rows.map((row) => row.filter((box) => !wide.has(box.id)));
  for (const box of narrow) if (tall.has(box.id)) for (const index of rowsOf(box)) beside[index]!.push(box);
  const inRows = beside.map((row) => ordered(row, "x"));
  const clear = apart && single;
  const columnOf = new Map<string, number>();
  if (clear) found.forEach(({ column }, index) => column.forEach((box) => columnOf.set(box.id, index)));
  else {
    // The k-th layer of each row. A sidebar keeps the column it got in its first row.
    for (const row of inRows) {
      let next = 0;
      for (const box of row) {
        const column = columnOf.get(box.id) ?? next;
        columnOf.set(box.id, column);
        next = Math.max(next, column) + 1;
      }
    }
    const used = [...new Set(columnOf.values())].sort((a, b) => a - b);
    for (const [id, column] of columnOf) columnOf.set(id, used.indexOf(column));
  }
  // A heading starts in the first column it reaches over.
  for (const box of boxes.filter((item) => wide.has(item.id))) {
    const reached = narrow.filter((item) => covers(box, item, "x")).map((item) => columnOf.get(item.id)!);
    columnOf.set(box.id, reached.length > 0 ? Math.min(...reached) : 0);
  }

  const columnMembers = Array.from({ length: Math.max(-1, ...columnOf.values()) + 1 }, (_, column) =>
    narrow.filter((box) => columnOf.get(box.id) === column));
  const columnRanges = columnMembers.map((members) => rangeOf(members, "x"));
  const rowRanges = rows.map((row) => rangeOf(row, "y"));
  const outsideRow = rows.map((row) => row.every((box) => wide.has(box.id)));
  const outsideColumn = columnMembers.map((members) => members.every((box) => tall.has(box.id)));
  const inside = <T,>(items: readonly T[], outside: readonly boolean[]) =>
    items.slice(1).flatMap((item, index) => (outside[index] || outside[index + 1] ? [] : [[items[index]!, item] as const]));
  const gapY = gapAmong(inside(rows, outsideRow), "y", locked);
  const gapX = gapAmong(
    clear
      ? inside(columnMembers, outsideColumn)
      : inRows.flatMap((row) => row.slice(1).flatMap((box, index) => (tall.has(box.id) || tall.has(row[index]!.id) ? [] : [[[row[index]!], [box]] as const]))),
    "x",
    locked,
  );

  const widths = columnMembers.map((members) => Math.max(0, ...members.map((box) => box.width)));
  const heights = rows.map((row) => Math.max(...row.map((box) => box.height)));
  const leastLeft = new Map<number, number>();
  const leastTop = new Map<number, number>();
  const rounded = (value: number) => (whole ? Math.round(value) : value);
  const gridLeft = Math.min(...narrow.map((box) => box.x));
  const gridTop = Math.min(...boxes.filter((box) => !tall.has(box.id)).map((box) => box.y));

  // A sidebar that reaches below its last row makes that row as much higher.
  const sidebars = rows.map(() => [] as TidyBox[]);
  for (const box of boxes) if (tall.has(box.id)) sidebars[rowsOf(box).at(-1)!]!.push(box);
  const height = (index: number, tops: readonly number[]) =>
    Math.max(heights[index]!, ...sidebars[index]!.map((box) => {
      const first = rowsOf(box)[0]!;
      return tops[first]! + box.y - rowRanges[first]!.from + box.height - tops[index]!;
    }));

  const lefts = () => starts(gridLeft, widths.length, (index) => widths[index]!, columnRanges, outsideColumn, gapX, whole, leastLeft);
  const tops = () => starts(gridTop, rows.length, height, rowRanges, outsideRow, gapY, whole, leastTop);
  const place = (): Places => {
    const [left, top] = [lefts(), tops()];
    const places: Places = new Map();
    for (const box of boxes) {
      const column = columnOf.get(box.id)!;
      const row = rowsOf(box)[0]!;
      // A heading keeps its place over its first column, a sidebar beside its first row.
      const x = wide.has(box.id) ? rounded(left[column]! + box.x - columnRanges[column]!.from) : left[column]!;
      const y = tall.has(box.id) ? rounded(top[row]! + box.y - rowRanges[row]!.from) : top[row]!;
      places.set(box.id, { x, y });
    }
    // A heading that is wider than its columns pushes what stands after it in its row.
    for (const row of rows) {
      let edge = -Infinity;
      for (const box of [...row].sort((a, b) => places.get(a.id)!.x - places.get(b.id)!.x || a.x - b.x)) {
        const at = places.get(box.id)!;
        if (at.x < edge - EPSILON) at.x = after(edge, gapX, whole);
        edge = Math.max(edge, at.x + box.width);
      }
    }
    return places;
  };

  let places = place();
  // What would lie on a locked layer moves past it: its column right or its row down.
  const most = locked.length > 0 ? (rows.length + columnMembers.length + 1) * (locked.length + 1) : 0;
  for (let pushes = 0; pushes < most; pushes += 1) {
    let pushed = false;
    for (const box of boxes) {
      const moved = { ...box, ...places.get(box.id)! };
      const hit = locked.find((one) => shared(moved, one, "x") > EPSILON && shared(moved, one, "y") > EPSILON);
      if (!hit) continue;
      const row = rowsOf(box)[0]!;
      const column = columnOf.get(box.id)!;
      const right = after(end(hit, "x"), gapX, whole) - moved.x;
      const down = after(end(hit, "y"), gapY, whole) - moved.y;
      // The way that moves less: how far, times the layers of the column or the row that go along.
      const goAlong = (of: (item: TidyBox) => number, index: number) => boxes.filter((item) => of(item) === index).length;
      if (right * goAlong((item) => columnOf.get(item.id)!, column) <= down * goAlong((item) => rowsOf(item)[0]!, row)) leastLeft.set(column, lefts()[column]! + right);
      else leastTop.set(row, tops()[row]! + down);
      places = place();
      pushed = true;
      break;
    }
    if (!pushed) break;
  }
  return { places, rows: rows.length, columns: columnMembers.length, under };
}

/** Whether two of the boxes lie on each other. */
function anyOverlap(boxes: readonly TidyBox[]): boolean {
  const line = ordered(boxes, "x");
  return line.some((box, index) => {
    for (let next = index + 1; next < line.length && line[next]!.x < end(box, "x") - EPSILON; next += 1) {
      if (shared(box, line[next]!, "y") > EPSILON && shared(box, line[next]!, "x") > EPSILON) return true;
    }
    return false;
  });
}

/** How often the places are asked again before the plain grid is taken. */
const PASSES = 12;

/**
 * Even rows and columns. Sizes stay; each layer stands at the top left of its cell, a background where it is. No
 * layer lands on a `locked` one, unless that one is a background that one of them lies on already.
 */
export function tidyUp(boxes: readonly TidyBox[], whole: boolean, locked: readonly TidyBox[] = []): Tidied {
  if (boxes.length === 0) return { places: new Map(), rows: 0, columns: 0 };
  const inTheWay = locked.filter((one) => !boxes.some((box) => holds(one, box)));
  let current = [...boxes];
  let pass = tidyOnce(current, whole, inTheWay);
  const stands = () => current.every((box) => {
    const at = pass.places.get(box.id) ?? box;
    return Math.abs(box.x - at.x) < EPSILON && Math.abs(box.y - at.y) < EPSILON;
  });
  const moveOn = () => {
    current = current.map((box) => ({ ...box, ...pass.places.get(box.id) }));
    pass = tidyOnce(current, whole, inTheWay);
  };
  // Which layer reaches over which follows from where they stand, so it is asked again until nothing moves.
  for (let again = 0; again < PASSES && !stands(); again += 1) moveOn();
  // Rarely that does not settle, or a sidebar ends on a neighbor. The plain grid does neither.
  if (!stands() || anyOverlap(current.filter((box) => !pass.under.has(box.id)))) {
    current = [...boxes];
    pass = tidyOnce(current, whole, inTheWay, true);
    moveOn();
  }
  const { rows, columns } = pass;
  return { places: new Map(current.map((box) => [box.id, pass.places.get(box.id) ?? { x: box.x, y: box.y }])), rows, columns };
}

/** The layers as one row (axis x) or column (axis y), with the gap they share; null gap: they differ. */
export function lineOf(boxes: readonly TidyBox[]): { axis: Axis; gap: number | null } | null {
  if (boxes.length < 2) return null;
  const axis: Axis | null = groupsOf(boxes, "y").length === 1 ? "x" : groupsOf(boxes, "x").length === 1 ? "y" : null;
  if (!axis) return null;
  const line = ordered(boxes, axis);
  const gaps = line.slice(1).map((box, index) => start(box, axis) - end(line[index]!, axis));
  const same = gaps.every((gap) => Math.abs(gap - gaps[0]!) <= 0.5);
  return { axis, gap: same ? Math.round(gaps[0]! * 100) / 100 : null };
}

/** The spacing of several parents' layers, each a row or column by itself: one gap when all of them share it. */
export function gapInLines(groups: readonly (readonly TidyBox[])[]): { gap: number | null } | null {
  const lines = groups.filter((group) => group.length > 1).map(lineOf);
  if (lines.length === 0 || lines.some((line) => line === null)) return null;
  const gap = lines[0]!.gap;
  return { gap: lines.every((line) => line!.gap !== null && gap !== null && Math.abs(line!.gap - gap) <= 0.5) ? gap : null };
}

/**
 * The layers of one row or column, `gap` apart. Without a layer of `stays` they are laid from the first; else from
 * the first one that stays, those before it backwards. A layer that would land on one that stays, or on a `locked`
 * one beside the line, goes on past it. The other axis is left as it is.
 */
export function spaceOut(
  boxes: readonly TidyBox[],
  axis: Axis,
  gap: number,
  whole: boolean,
  stays: ReadonlySet<string>,
  locked: readonly TidyBox[] = [],
): Places {
  const places: Places = new Map();
  const line = ordered(boxes, axis);
  const inTheWay = [...line.filter((box) => stays.has(box.id)), ...locked.filter((one) => !boxes.some((box) => box.id === one.id || holds(one, box)))];
  /** What the box would lie on at `at`; a gap below zero asks for layers on each other. */
  const hit = (box: TidyBox, at: number) =>
    gap < 0 ? undefined : inTheWay.find((one) =>
      at < end(one, axis) - EPSILON && at + size(box, axis) > start(one, axis) + EPSILON && shared(box, one, across(axis)) > EPSILON);
  const put = (box: TidyBox, at: number) => places.set(box.id, axis === "x" ? { x: at, y: box.y } : { x: box.x, y: at });
  const held = line.findIndex((box) => stays.has(box.id));

  if (held > 0) {
    let next = start(line[held]!, axis);
    for (let index = held - 1; index >= 0; index -= 1) {
      const box = line[index]!;
      /** Where the box starts when it ends `gap` before `edge`. */
      const before = (edge: number) => (whole ? Math.floor(edge - gap - size(box, axis) + EPSILON) : edge - gap - size(box, axis));
      let at = before(next);
      for (let one = hit(box, at); one; one = hit(box, at)) at = before(start(one, axis));
      put(box, at);
      next = at;
    }
  }
  let next: number | null = null;
  for (const box of line.slice(Math.max(held, 0))) {
    if (stays.has(box.id)) {
      const past = after(end(box, axis), gap, whole);
      next = next === null ? past : Math.max(next, past);
      continue;
    }
    let at = next ?? (whole ? Math.round(start(box, axis)) : start(box, axis));
    for (let one = hit(box, at); one; one = hit(box, at)) at = after(end(one, axis), gap, whole);
    put(box, at);
    next = after(at + size(box, axis), gap, whole);
  }
  return places;
}

/** The neighbors of the line that do not stand `gap` apart, as the boxes are now. */
export function otherGaps(boxes: readonly TidyBox[], axis: Axis, gap: number, whole: boolean): Array<readonly [TidyBox, TidyBox]> {
  const line = ordered(boxes, axis);
  // A whole position after a width that is not whole leaves less than a px more.
  const slack = whole ? 1 - EPSILON : EPSILON;
  return line.slice(1).flatMap((box, index) => (Math.abs(start(box, axis) - end(line[index]!, axis) - gap) > slack ? [[line[index]!, box] as const] : []));
}
