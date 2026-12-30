// V5-F08, 0.4.7: where the handles for the gap and padding of an auto layout stand, and what a drag of one writes.
import { describe, expect, it } from "vitest";
import type { Layout, Node, StrokeLayer } from "@layouthero/core";
import { layoutHandles, layoutAfter, type LayoutHandle } from "./layoutHandles.ts";

const padding = { top: 16, right: 16, bottom: 16, left: 16 };
const ROW: Layout = { kind: "row", gap: 24, padding, align: "start" };
const rect = (x: number, y: number, width = 80, height = 40) => ({ x, y, width, height });
const SIZE = { width: 320, height: 200 };
const CHILDREN = [rect(16, 16), rect(120, 16), rect(224, 16)];

const byKey = (handles: LayoutHandle[], key: string) => handles.find((handle) => handle.key === key)!;

describe("layoutHandles", () => {
  it("puts one on each side, at least 12 px inside it, and one in each gap", () => {
    const handles = layoutHandles(ROW, SIZE, CHILDREN, 1);
    expect(handles.map((handle) => handle.key)).toEqual(["top", "right", "bottom", "left", "gap-0-0", "gap-0-1"]);
    expect([byKey(handles, "top").x, byKey(handles, "top").y]).toEqual([160, 12]);
    expect([byKey(handles, "right").x, byKey(handles, "right").y]).toEqual([308, 100]);
    // The middle of the first gap, between the two layers beside it.
    expect([byKey(handles, "gap-0-0").x, byKey(handles, "gap-0-0").y]).toEqual([108, 36]);
  });

  it("stays 12 screen px inside at another zoom, and goes in with a large padding", () => {
    expect(byKey(layoutHandles(ROW, SIZE, CHILDREN, 2), "top").y).toBe(8);
    expect(byKey(layoutHandles({ ...ROW, padding: { ...padding, top: 60 } }, SIZE, CHILDREN, 1), "top").y).toBe(30);
  });

  it("has them in the gaps of a column, and between the rows of a grid too", () => {
    const column = layoutHandles({ ...ROW, kind: "column" }, SIZE, [rect(16, 16), rect(16, 80)], 1);
    expect(column.filter((handle) => handle.kind === "gap").map((handle) => [handle.key, handle.x, handle.y])).toEqual([["gap-0-0", 56, 68]]);
    const grid = layoutHandles(
      { kind: "grid", columns: 2, gap: 24, row_gap: 10, padding, align: "start" },
      SIZE,
      [rect(16, 16), rect(120, 16), rect(16, 66), rect(120, 66)],
      1,
    );
    expect(grid.filter((handle) => handle.kind === "gap").map((handle) => handle.key)).toEqual(["gap-0-0", "gap-1-0", "row-0"]);
    expect([byKey(grid, "row-0").x, byKey(grid, "row-0").y]).toEqual([108, 61]);
  });

  describe("in a grid whose cells are known", () => {
    const GRID: Layout = { kind: "grid", columns: 3, gap: 20, row_gap: 10, padding, align: "start" };
    const columns: [number, number][] = [[16, 80], [116, 80], [216, 80]];
    const rows: [number, number][] = [[16, 40], [66, 60]];
    const area = (column: number, row: number, wide = 1, high = 1) => ({ column, row, columns: wide, rows: high, placed: true });
    const bars = (areas: ReturnType<typeof area>[], zoom = 1) =>
      layoutHandles(GRID, SIZE, [], zoom, undefined, { columns, rows, areas }).filter((handle) => handle.kind === "gap").map(({ key, field, axis, index, x, y, length }) => ({ key, field, axis, index, x, y, length }));

    it("puts them between columns and between rows beside a layer of two rows", () => {
      // One layer takes both rows of the first column; two stand one under the other in the third.
      expect(bars([area(0, 0, 1, 2), area(1, 0), area(2, 0), area(2, 1)])).toEqual([
        { key: "gap-0-0", field: "gap", axis: "x", index: 0, x: 106, y: 36, length: 40 },
        { key: "gap-0-1", field: "gap", axis: "x", index: 1, x: 206, y: 36, length: 40 },
        // Between the two rows, beside the tall layer and not over it.
        { key: "row-0", field: "row_gap", axis: "y", index: 0, x: 206, y: 61, length: 180 },
      ]);
    });

    it("puts none inside a layer of several columns, nor in a row that is empty", () => {
      expect(bars([area(0, 0, 2), area(2, 0)]).map((bar) => bar.key)).toEqual(["gap-0-1"]);
      expect(bars([area(0, 0, 3, 2)])).toEqual([]);
    });

    it("leaves the column bars out where the columns are too narrow to stand between", () => {
      expect(bars([area(0, 0), area(1, 0), area(2, 0), area(0, 1)], 0.05).map((bar) => bar.key)).toEqual(["row-0"]);
    });
  });
});

describe("layoutHandles with strokes that take space", () => {
  const stroke = (thickness: number, align: StrokeLayer["align"]): StrokeLayer =>
    ({ id: `s${thickness}${align}`, visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } });
  const owner = (strokes: StrokeLayer[]) => ({ kind: "frame", surface: { strokes } }) as unknown as Node;
  const stroked: Layout = { ...ROW, strokes_take_space: true };

  it("stands a padding handle in the padding, past the stroke", () => {
    const handles = layoutHandles(stroked, SIZE, CHILDREN, 1, owner([stroke(12, "inner")]));
    // The stroke of 12, then half of the authored 16.
    expect(byKey(handles, "top").y).toBe(20);
    expect(byKey(handles, "left").x).toBe(20);
  });

  it("ignores the stroke when the switch is off", () => {
    expect(byKey(layoutHandles(ROW, SIZE, CHILDREN, 1, owner([stroke(12, "inner")])), "top").y).toBe(12);
  });

  it("writes the authored padding on a drag, without the stroke", () => {
    const handles = layoutHandles(stroked, SIZE, CHILDREN, 1, owner([stroke(12, "inner")]));
    expect(layoutAfter(stroked, byKey(handles, "top"), { x: 0, y: 8 }, { shift: false, alt: false })).toMatchObject({ padding: { top: 24 } });
  });
});

describe("layoutAfter", () => {
  const handles = layoutHandles(ROW, SIZE, CHILDREN, 1);
  const after = (key: string, dx: number, dy: number, keys = { shift: false, alt: false }, layout: Layout = ROW) =>
    layoutAfter(layout, byKey(handles, key), { x: dx, y: dy }, keys) as Extract<Layout, { kind: "row" }>;

  it("grows a padding as its handle goes in, and not below zero", () => {
    expect(after("top", 0, 8).padding).toEqual({ ...padding, top: 24 });
    expect(after("right", -8, 0).padding).toEqual({ ...padding, right: 24 });
    expect(after("left", -40, 0).padding.left).toBe(0);
  });

  it("changes both sides of the axis with Shift, and all four with Alt", () => {
    expect(after("top", 0, 8, { shift: true, alt: false }).padding).toEqual({ ...padding, top: 24, bottom: 24 });
    expect(after("left", 8, 0, { shift: false, alt: true }).padding).toEqual({ top: 24, right: 24, bottom: 24, left: 24 });
  });

  it("keeps the bar of a gap under the pointer", () => {
    // The second bar has one gap and a half before it.
    expect(after("gap-0-0", 6, 0).gap).toBe(36);
    expect(after("gap-0-1", 6, 0).gap).toBe(28);
    expect(after("gap-0-0", -60, 0).gap).toBe(0);
  });

  it("writes whole px, and leaves a typed fraction alone until the drag has made a px", () => {
    expect(after("gap-0-1", 5, 0).gap).toBe(27);
    expect(after("top", 0, 3.4).padding.top).toBe(19);
    const typed = { ...ROW, gap: 12.5 } as Layout;
    expect(after("gap-0-0", 0.2, 0, undefined, typed).gap).toBe(12.5);
    expect(after("gap-0-0", 1, 0, undefined, typed).gap).toBe(15);
    // A gap below zero is typed; a drag starts from it and does not jump to zero.
    expect(after("gap-0-0", 1, 0, undefined, { ...ROW, gap: -10 } as Layout).gap).toBe(-8);
    expect(after("gap-0-0", -5, 0, undefined, { ...ROW, gap: -10 } as Layout).gap).toBe(-10);
  });
});
