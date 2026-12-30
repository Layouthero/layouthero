// A locked layer stays where it is when a step moves the others, so the step may put one under it. The step says so.
import { describe, expect, it } from "vitest";
import { parseId, type LayoutGrid, type Operation } from "@layouthero/core";
import { underLockedMessage, newlyUnderLocked, type UnderChild } from "./gridUnderLocked.ts";

const layout: LayoutGrid = { kind: "grid", columns: 3, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
const grid = { id: parseId("g"), layout };
const at = (id: string, column: number, row: number, over: Partial<UnderChild> = {}): UnderChild => ({
  id: parseId(id), name: id, visible: true, locked: false, grid_cell: { column, row }, ...over,
});
const to = (id: string, column: number, row: number): Operation => ({ kind: "SetGridCell", id: parseId(id), grid_cell: { column, row } });

describe("layers that a step puts under a locked one", () => {
  it("are named when the locked layer is painted over them", () => {
    const children = [at("a", 1, 1), at("b", 2, 1), at("lock", 3, 1, { locked: true })];
    expect(newlyUnderLocked(grid, children, [to("a", 3, 1)])).toEqual(["a"]);
    expect(newlyUnderLocked(grid, children, [to("a", 3, 1), to("b", 3, 1)])).toEqual(["a", "b"]);
  });

  it("are none when nothing new is covered", () => {
    // Already under it before the step.
    expect(newlyUnderLocked(grid, [at("a", 3, 1), at("lock", 3, 1, { locked: true })], [])).toEqual([]);
    // Painted over the locked layer, not under it.
    expect(newlyUnderLocked(grid, [at("lock", 3, 1, { locked: true }), at("a", 1, 1)], [to("a", 3, 1)])).toEqual([]);
    // A locked layer that is hidden covers nothing.
    expect(newlyUnderLocked(grid, [at("a", 1, 1), at("lock", 3, 1, { locked: true, visible: false })], [to("a", 3, 1)])).toEqual([]);
    expect(newlyUnderLocked(grid, [at("a", 1, 1), at("lock", 3, 1, { locked: true, visible: false, keeps_space: true })], [to("a", 3, 1)])).toEqual([]);
  });

  it("go by the order the layers are painted in, which their stack order and the stacking of the grid change", () => {
    const lock = (over: Partial<UnderChild> = {}) => at("lock", 3, 1, { locked: true, ...over });
    // A higher order paints the layer over the locked one, though it stands before it in the list.
    expect(newlyUnderLocked(grid, [at("a", 1, 1, { stack_order: 1 }), lock()], [to("a", 3, 1)])).toEqual([]);
    expect(newlyUnderLocked(grid, [lock({ stack_order: 1 }), at("a", 1, 1)], [to("a", 3, 1)])).toEqual(["a"]);
    const turned = { ...grid, layout: { ...layout, stacking: "first_on_top" as const } };
    expect(newlyUnderLocked(turned, [lock(), at("a", 1, 1)], [to("a", 3, 1)])).toEqual(["a"]);
    expect(newlyUnderLocked(turned, [at("a", 1, 1), lock()], [to("a", 3, 1)])).toEqual([]);
  });

  it("are found by a span, a row span and a change of the number of columns", () => {
    const lock = at("lock", 3, 2, { locked: true });
    expect(newlyUnderLocked(grid, [at("a", 1, 2), lock], [{ kind: "SetGridSpan", id: parseId("a"), grid_span: { columns: 3 } }])).toEqual(["a"]);
    expect(newlyUnderLocked(grid, [at("a", 3, 1), lock], [{ kind: "SetGridCell", id: parseId("a"), grid_cell: { column: 3, row: 1, rows: 2 } }])).toEqual(["a"]);
    // Column 3 is past a grid of two columns, so the locked layer flows; with three it stands there again.
    const narrow = { ...grid, layout: { ...layout, columns: 2 } };
    expect(newlyUnderLocked(narrow, [at("a", 1, 2), lock], [{ kind: "SetLayout", id: grid.id, layout }, to("a", 3, 2)])).toEqual(["a"]);
  });

  it("are said by name when there is one and by count when there are more, in both languages", () => {
    expect(underLockedMessage("en", [])).toBe("");
    expect(underLockedMessage("en", ["Photo"])).toBe("“Photo” now lies under a locked layer.");
    expect(underLockedMessage("en", ["a", "b"])).toBe("2 layers now lie under a locked layer.");
    expect(underLockedMessage("pl", ["Zdjęcie"])).toBe("„Zdjęcie” leży teraz pod zablokowaną warstwą.");
    expect(underLockedMessage("pl", ["a", "b"])).toBe("2 warstwy leżą teraz pod zablokowaną warstwą.");
    expect(underLockedMessage("pl", ["a", "b", "c", "d", "e"])).toBe("5 warstw leży teraz pod zablokowaną warstwą.");
  });
});
