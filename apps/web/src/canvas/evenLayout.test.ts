// V5-F08, 0.4.7: which layers count as evenly spaced, the same with another gap, and two of them changed over.
import { describe, expect, it } from "vitest";
import { evenOf, respaced, swapped } from "./evenLayout.ts";

const box = (id: string, x: number, y: number, width = 100, height = 60) => ({ id, x, y, width, height });
const places = (map: Map<string, { x: number; y: number }>) => Object.fromEntries([...map].map(([id, at]) => [id, [at.x, at.y]]));

const ROW = [box("a", 0, 0), box("b", 120, 5), box("c", 240, 0)];
const GRID = [box("a", 0, 0), box("b", 120, 0), box("c", 240, 0), box("d", 0, 70), box("e", 120, 70), box("f", 240, 70)];

describe("evenOf", () => {
  it("knows a row, a column and a grid with one gap on each axis", () => {
    expect(evenOf(ROW)?.gaps).toEqual({ x: 20 });
    expect(evenOf([box("a", 0, 0), box("b", 0, 68), box("c", 4, 136)])?.gaps).toEqual({ y: 8 });
    const grid = evenOf(GRID)!;
    expect(grid.gaps).toEqual({ x: 20, y: 10 });
    expect([grid.columns.length, grid.rows.length]).toEqual([3, 2]);
  });

  it("answers for the axis that is even when the other is not", () => {
    expect(evenOf([...GRID.slice(0, 3), box("d", 0, 70), box("e", 120, 70), box("f", 240, 70), box("g", 0, 200), box("h", 120, 200)])?.gaps).toEqual({ x: 20 });
  });

  it("is nothing for two layers, for unequal gaps, and for layers that only look like a grid", () => {
    expect(evenOf(ROW.slice(0, 2))).toBeNull();
    expect(evenOf([box("a", 0, 0), box("b", 120, 0), box("c", 260, 0)])).toBeNull();
    // A heading over a row is in no column of it.
    expect(evenOf([box("title", 0, -50, 340, 30), ...ROW])).toBeNull();
    // Two layers in one cell.
    expect(evenOf([...GRID, box("g", 0, 0)])).toBeNull();
  });
});

describe("respaced", () => {
  it("lays the row with the new gap from the first layer, and leaves the other axis", () => {
    expect(places(respaced(evenOf(ROW)!, "x", 8, false))).toEqual({ a: [0, 0], b: [108, 5], c: [216, 0] });
  });

  it("moves the columns of a grid together", () => {
    expect(places(respaced(evenOf(GRID)!, "x", 0, false))).toEqual({ a: [0, 0], b: [100, 0], c: [200, 0], d: [0, 70], e: [100, 70], f: [200, 70] });
  });

  it("keeps a layer that stays, and whole positions", () => {
    const even = evenOf([box("a", 0.4, 0, 100.3), box("b", 120.7, 0, 100.3), box("c", 241, 0, 100.3)])!;
    expect(places(respaced(even, "x", 10, true, new Set(["b"])))).toEqual({ a: [10, 0], c: [231, 0] });
  });

  it("closes up to a layer that stays from both sides, as the typed spacing does", () => {
    const even = evenOf([box("a", 0, 0), box("b", 120, 0), box("c", 240, 0), box("d", 360, 0)])!;
    expect(places(respaced(even, "x", 40, false, new Set(["b"])))).toEqual({ a: [-20, 0], c: [260, 0], d: [400, 0] });
  });

  it("keeps the columns of a grid with a layer that stays, and lays none on a locked one beside them", () => {
    expect(places(respaced(evenOf(GRID)!, "x", 0, false, new Set(["b"])))).toEqual({ a: [20, 0], c: [220, 0], d: [20, 70], e: [120, 70], f: [220, 70] });
    // "d" of the column of "b" is not listed: its column stays.
    expect(places(respaced(evenOf(ROW)!, "x", 40, false, new Set(), [box("wall", 250, 0)]))).toEqual({ a: [0, 0], b: [140, 5], c: [390, 0] });
  });
});

describe("swapped", () => {
  it("changes two places over", () => {
    expect(places(swapped(evenOf(GRID)!, "a", "f", false))).toEqual({ a: [240, 70], f: [0, 0] });
  });

  it("lays a row of unlike widths again with its gap", () => {
    const even = evenOf([box("a", 0, 0, 50), box("b", 60, 0), box("c", 170, 0)])!;
    expect(places(swapped(even, "a", "b", false))).toEqual({ b: [0, 0], a: [110, 0] });
  });

  it("does not move a layer that stays, also when the two are of unlike widths", () => {
    const even = evenOf([box("a", 0, 0, 40), box("b", 60, 0, 80), box("c", 160, 0, 120)])!;
    expect(places(swapped(even, "a", "c", false, new Set(["b"])))).toEqual({ c: [-80, 0], a: [160, 0] });
  });
});
