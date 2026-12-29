// V5-F08, 0.4.7: rows and columns in scattered layers, tidy up, and the spacing of one row or column.
import { describe, expect, it } from "vitest";
import { gapInLines, lineOf, spaceOut, tidyUp, type TidyBox } from "./tidy.ts";

const box = (id: string, x: number, y: number, width = 100, height = 60): TidyBox => ({ id, x, y, width, height });
const placed = (boxes: readonly TidyBox[], whole = true) => {
  const { places } = tidyUp(boxes, whole);
  return boxes.map((item) => ({ ...item, ...(places.get(item.id) ?? { x: item.x, y: item.y }) }));
};
const at = (boxes: readonly TidyBox[]) => Object.fromEntries(boxes.map((item) => [item.id, [item.x, item.y]]));

/** Three rows of four cards of 100 x 60, 20 px apart, each moved by a few px. */
const grid = (): TidyBox[] => {
  const off = [3, -4, 2, 5, -2, 0, 4, -5, 1, -3, 5, -1];
  return off.map((shift, i) => box(`c${i}`, (i % 4) * 120 + shift, Math.floor(i / 4) * 80 - shift));
};

describe("tidy up", () => {
  it("puts scattered cards into even rows and columns", () => {
    const after = placed(grid());
    // The result starts at the top left of the selection; the gaps are the median ones, rounded down.
    const left = Math.min(...grid().map((item) => item.x));
    const top = Math.min(...grid().map((item) => item.y));
    const xs = [...new Set(after.map((item) => item.x))].sort((a, b) => a - b);
    const ys = [...new Set(after.map((item) => item.y))].sort((a, b) => a - b);
    expect(xs).toHaveLength(4);
    expect(ys).toHaveLength(3);
    expect([xs[0], ys[0]]).toEqual([left, top]);
    expect(new Set(xs.slice(1).map((x, i) => x - xs[i]!)).size).toBe(1);
    expect(new Set(ys.slice(1).map((y, i) => y - ys[i]!)).size).toBe(1);
    expect(tidyUp(grid(), true)).toMatchObject({ rows: 3, columns: 4 });
    // Every card keeps its cell.
    after.forEach((item, i) => expect([xs.indexOf(item.x), ys.indexOf(item.y)]).toEqual([i % 4, Math.floor(i / 4)]));
  });

  it("keeps a hole where a card is missing in the middle", () => {
    const after = placed(grid().filter((item) => item.id !== "c5"));
    const byId = new Map(after.map((item) => [item.id, item]));
    // c6 stays in the third column, under c2, and does not move into the hole under c1.
    expect(byId.get("c6")!.x).toBe(byId.get("c2")!.x);
    expect(byId.get("c4")!.x).toBe(byId.get("c0")!.x);
    expect(byId.get("c6")!.x - byId.get("c4")!.x).toBeGreaterThan(200);
  });

  it("counts along each row when the columns are not clear", () => {
    // The second row stands between the columns of the first.
    const boxes = [box("a", 0, 0), box("b", 120, 0), box("c", 60, 100), box("d", 190, 100)];
    const after = at(placed(boxes));
    expect(after.c![0]).toBe(after.a![0]);
    expect(after.d![0]).toBe(after.b![0]);
  });

  it("keeps sizes, and aligns each layer to the top left of its cell", () => {
    const boxes = [box("a", 0, 0, 100, 60), box("b", 130, 4, 40, 40), box("c", 2, 90, 60, 90), box("d", 128, 95, 80, 30)];
    const after = at(placed(boxes));
    expect([after.a, after.c![0]]).toEqual([[0, 0], 0]);
    expect(after.b![0]).toBe(after.d![0]);
    expect(after.b![1]).toBe(after.a![1]);
    expect(after.d![1]).toBe(after.c![1]);
  });

  it("separates layers that lie on each other", () => {
    const after = placed([box("a", 0, 0), box("b", 10, 5)]);
    expect(after[1]!.x).toBeGreaterThanOrEqual(after[0]!.x + 100);
  });

  it("keeps cards that touch, with no gap made up", () => {
    const touching = [box("a", 0, 0), box("b", 100, 0), box("c", 0, 60), box("d", 100, 60)];
    expect(at(placed(touching))).toEqual(at(touching));
  });

  // A tidy result is not moved again: the same answer from tidying once and twice.
  it.each([true, false])("gives the same after twice as after once, with random layers (whole px: %s)", (whole) => {
    let seed = 7;
    const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let run = 0; run < 400; run += 1) {
      const fraction = run % 2 === 0;
      const size = () => 10 + Math.floor(random() * 120) + (fraction ? random() : 0);
      const boxes = Array.from({ length: 2 + Math.floor(random() * 14) }, (_, i) =>
        box(`n${i}`, random() * 600 - 100, random() * 400 - 50, size(), size()));
      const once = placed(boxes, whole);
      const twice = placed(once, whole);
      for (const [i, item] of twice.entries()) {
        expect(Math.abs(item.x - once[i]!.x), `run ${run}, ${item.id} x`).toBeLessThan(1e-6);
        expect(Math.abs(item.y - once[i]!.y), `run ${run}, ${item.id} y`).toBeLessThan(1e-6);
      }
      if (whole) for (const item of once) expect([Number.isInteger(item.x), Number.isInteger(item.y)]).toEqual([true, true]);
    }
  });
});

describe("tidy up and a layer that lies over several others", () => {
  const cards = [box("c1", 0, 60, 180, 120), box("c2", 200, 60, 180, 120), box("c3", 400, 60, 180, 120)];

  it.each<[string, TidyBox[]]>([
    ["a heading over a row of cards", [box("title", 0, 0, 580, 40), ...cards]],
    ["a title centred over them", [box("title", 100, 0, 380, 40), ...cards]],
    ["a heading with more space under it than the cards have", [box("title", 0, -12, 580, 40), ...cards, box("c4", 0, 200, 180, 120), box("c5", 200, 200, 180, 120)]],
    ["a sidebar beside two stacked blocks", [box("side", 0, 0, 100, 300), box("m1", 120, 0, 300, 140), box("m2", 120, 160, 300, 140)]],
    ["a sidebar farther from the cards than they are from each other", [box("side", 0, 0, 100, 260), box("a", 132, 0, 180, 120), box("b", 332, 0, 180, 120), box("c", 132, 140, 180, 120), box("d", 332, 140, 180, 120)]],
    ["a wide card over two of three", [box("wide", 0, 0, 380, 120), box("small", 400, 0, 180, 120), box("a", 0, 140, 180, 120), box("b", 200, 140, 180, 120), box("c", 400, 140, 180, 120)]],
    ["a background behind two cards", [box("bg", 0, 0, 400, 200), box("k1", 20, 20, 160, 160), box("k2", 220, 20, 160, 160)]],
  ])("does not move what is tidy already: %s", (_, boxes) => {
    expect(at(placed(boxes))).toEqual(at(boxes));
  });

  // A layout made by the rule itself, with a heading over it or a sidebar beside it, stays where it is.
  it.each([true, false])("leaves a tidy layout with a heading or a sidebar, with random layers (whole px: %s)", (whole) => {
    let seed = 11;
    const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    let checked = 0;
    for (let run = 0; run < 400; run += 1) {
      const size = () => 20 + Math.floor(random() * 100);
      const scattered = Array.from({ length: 4 + Math.floor(random() * 10) }, (_, i) =>
        box(`n${i}`, Math.floor(random() * 600), Math.floor(random() * 400), size(), size()));
      const grid = placed(scattered, whole);
      const { rows, columns } = tidyUp(grid, whole);
      const left = Math.min(...grid.map((item) => item.x));
      const top = Math.min(...grid.map((item) => item.y));
      const width = Math.max(...grid.map((item) => item.x + item.width)) - left;
      const height = Math.max(...grid.map((item) => item.y + item.height)) - top;
      const gap = Math.floor(random() * 40);
      const cases: TidyBox[][] = [];
      if (columns >= 2) cases.push([box("heading", left, top - gap - 15, width, 15), ...grid]);
      if (rows >= 2) cases.push([box("sidebar", left - gap - 15, top, 15, height), ...grid]);
      for (const boxes of cases) {
        checked += 1;
        const after = placed(boxes, whole);
        for (const [i, item] of after.entries()) {
          expect(Math.abs(item.x - boxes[i]!.x), `run ${run}, ${item.id} x`).toBeLessThan(1e-6);
          expect(Math.abs(item.y - boxes[i]!.y), `run ${run}, ${item.id} y`).toBeLessThan(1e-6);
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});

describe("tidy up and locked layers", () => {
  const overlap = (a: TidyBox, b: TidyBox) =>
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1e-3 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-3;
  const tidied = (boxes: readonly TidyBox[], locked: readonly TidyBox[], whole = true) => {
    const { places } = tidyUp(boxes, whole, locked);
    return boxes.map((item) => ({ ...item, ...(places.get(item.id) ?? { x: item.x, y: item.y }) }));
  };

  it("moves a column past a locked layer that stands in its way", () => {
    const after = tidied([box("a", 0, 0), box("b", 110, 0), box("d", 600, 0)], [box("locked", 240, 0)]);
    expect(at(after)).toEqual({ a: [0, 0], b: [110, 0], d: [350, 0] });
  });

  it("moves a row below a wide locked layer, the shorter way", () => {
    const after = tidied([box("a", 0, 0), box("b", 0, 70), box("c", 0, 300)], [box("bar", -200, 150, 600, 20)]);
    expect(at(after)).toEqual({ a: [0, 0], b: [0, 70], c: [0, 180] });
  });

  it("does not move a tidy row with a locked layer in the middle of it", () => {
    const boxes = [box("a", 0, 0), box("c", 240, 0)];
    expect(at(tidied(boxes, [box("locked", 120, 0)]))).toEqual(at(boxes));
  });

  it("tidies on a locked background as if it were not there", () => {
    const after = tidied([box("a", 20, 20), box("b", 140, 26)], [box("bg", 0, 0, 500, 300)]);
    expect(at(after)).toEqual({ a: [20, 20], b: [140, 20] });
  });

  it.each([true, false])("never lands a moved layer on a locked one, with random layers (whole px: %s)", (whole) => {
    let seed = 5;
    const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let run = 0; run < 300; run += 1) {
      const make = (id: string) => box(id, random() * 500, random() * 400, 20 + Math.floor(random() * 100), 20 + Math.floor(random() * 100));
      const boxes = Array.from({ length: 2 + Math.floor(random() * 10) }, (_, i) => make(`n${i}`));
      const locked = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, i) => make(`l${i}`));
      const holds = (over: TidyBox) => boxes.some((item) =>
        item.x >= over.x && item.y >= over.y && item.x + item.width <= over.x + over.width && item.y + item.height <= over.y + over.height);
      const after = tidied(boxes, locked, whole);
      for (const item of after) {
        for (const other of locked.filter((one) => !holds(one))) expect(overlap(item, other), `run ${run}, ${item.id} on ${other.id}`).toBe(false);
      }
      if (locked.some(holds)) continue;
      const twice = tidied(after, locked, whole);
      for (const [i, item] of twice.entries()) {
        expect(Math.abs(item.x - after[i]!.x), `run ${run}, ${item.id} x`).toBeLessThan(1e-6);
        expect(Math.abs(item.y - after[i]!.y), `run ${run}, ${item.id} y`).toBeLessThan(1e-6);
      }
    }
  });
});

describe("the spacing of one row or column", () => {
  it("knows a row and its common gap", () => {
    expect(lineOf([box("a", 0, 0), box("b", 110, 10), box("c", 220, -10)])).toEqual({ axis: "x", gap: 10 });
    expect(lineOf([box("a", 0, 0), box("b", 0, 70), box("c", 0, 170)])).toEqual({ axis: "y", gap: null });
  });

  it("is taken frame by frame, with one gap only when all of them share it", () => {
    const row = (from: number, gap: number) => [box(`a${from}`, from, 0), box(`b${from}`, from + 100 + gap, 4)];
    expect(gapInLines([row(0, 10), row(1000, 10), [box("alone", 0, 500)]])).toEqual({ gap: 10 });
    expect(gapInLines([row(0, 10), row(1000, 24)])).toEqual({ gap: null });
    expect(gapInLines([row(0, 10), [...row(1000, 10), box("below", 1000, 300)]])).toBeNull();
    expect(gapInLines([[box("alone", 0, 0)]])).toBeNull();
  });

  it("is nothing for layers in rows and columns, and for one layer", () => {
    expect(lineOf([box("a", 0, 0), box("b", 200, 0), box("c", 0, 200)])).toBeNull();
    expect(lineOf([box("a", 0, 0)])).toBeNull();
  });

  it("sets the gap from the first layer, and leaves the other axis alone", () => {
    const places = spaceOut([box("b", 300, 5, 50.5, 60), box("a", 0, 0), box("c", 500, 9)], "x", 8, true, new Set());
    expect(places.get("a")).toEqual({ x: 0, y: 0 });
    expect(places.get("b")).toEqual({ x: 108, y: 5 });
    // After a width that is not whole, the next layer starts on the following whole px.
    expect(places.get("c")).toEqual({ x: 167, y: 9 });
  });

  it("lays the layers before one that stays backwards from it", () => {
    const pack = spaceOut([box("a", 0, 0), box("locked", 200, 0), box("c", 500, 0)], "x", 0, true, new Set(["locked"]));
    expect([pack.get("a"), pack.get("c")]).toEqual([{ x: 100, y: 0 }, { x: 300, y: 0 }]);
    const wide = spaceOut([box("a", 0, 0), box("b", 110, 0), box("locked", 230, 0)], "x", 100, true, new Set(["locked"]));
    expect([wide.get("a"), wide.get("b")]).toEqual([{ x: -170, y: 0 }, { x: 30, y: 0 }]);
  });

  it("jumps a layer that does not fit past the next one that stays, or past a locked one beside the line", () => {
    const boxes = [box("first", 0, 0), box("m1", 110, 0), box("m2", 220, 0), box("last", 300, 0)];
    const places = spaceOut(boxes, "x", 80, true, new Set(["first", "last"]));
    expect([places.get("m1"), places.get("m2")]).toEqual([{ x: 180, y: 0 }, { x: 480, y: 0 }]);
    const past = spaceOut([box("a", 0, 0), box("b", 400, 0)], "x", 0, true, new Set(), [box("locked", 150, 0)]);
    expect(past.get("b")).toEqual({ x: 250, y: 0 });
  });

  it("leaves a layer that stays where it is, and goes on after it", () => {
    const places = spaceOut([box("a", 0, 0), box("b", 300, 0), box("c", 500, 0)], "x", 0, true, new Set(["b"]));
    expect(places.has("b")).toBe(false);
    expect(places.get("c")).toEqual({ x: 400, y: 0 });
  });
});
