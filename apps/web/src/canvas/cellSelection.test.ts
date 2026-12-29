// Frame from cells: the cell under a point and the movement of the keyboard cursor.
import { describe, expect, it } from "vitest";
import { cellAtPoint, cellIsEmpty, moveCellCursor, rectangleOf } from "./cellSelection.ts";

const columns: [number, number][] = [[20, 100], [130, 100], [240, 100]];
const rows: [number, number][] = [[20, 60], [90, 60]];

describe("cellAtPoint", () => {
  it("finds the cell under a point and misses gaps and edges", () => {
    expect(cellAtPoint(columns, rows, 21, 21)).toEqual({ column: 0, row: 0 });
    expect(cellAtPoint(columns, rows, 229, 149)).toEqual({ column: 1, row: 1 });
    expect(cellAtPoint(columns, rows, 125, 30)).toBeNull();
    expect(cellAtPoint(columns, rows, 19, 30)).toBeNull();
    expect(cellAtPoint(columns, rows, 340, 30)).toBeNull();
  });

  it("says whether a layer stands in a cell", () => {
    const areas = [{ column: 0, row: 0, columns: 2, rows: 1, placed: true }];
    expect(cellIsEmpty(areas, { column: 0, row: 0 })).toBe(false);
    expect(cellIsEmpty(areas, { column: 1, row: 0 })).toBe(false);
    expect(cellIsEmpty(areas, { column: 2, row: 0 })).toBe(true);
  });
});

describe("rectangleOf", () => {
  it("counts from 1, whichever end the cursor started at", () => {
    expect(rectangleOf({ anchor: { column: 2, row: 1 }, focus: { column: 0, row: 0 } }))
      .toEqual({ column: 1, row: 1, columns: 3, rows: 2 });
    expect(rectangleOf({ anchor: { column: 1, row: 1 }, focus: { column: 1, row: 1 } }))
      .toEqual({ column: 2, row: 2, columns: 1, rows: 1 });
  });
});

describe("moveCellCursor", () => {
  const bounds = { columns: 3, rows: 2 };
  it("starts at the first cell and steps, collapsing the range without Shift", () => {
    expect(moveCellCursor(null, "ArrowRight", false, bounds)).toEqual({ anchor: { column: 1, row: 0 }, focus: { column: 1, row: 0 } });
    expect(moveCellCursor({ anchor: { column: 0, row: 0 }, focus: { column: 1, row: 0 } }, "ArrowLeft", false, bounds))
      .toEqual({ anchor: { column: 0, row: 0 }, focus: { column: 0, row: 0 } });
  });

  it("widens with Shift, and stops at the edges", () => {
    const start = { anchor: { column: 0, row: 0 }, focus: { column: 0, row: 0 } };
    expect(moveCellCursor(start, "ArrowRight", true, bounds)).toEqual({ anchor: { column: 0, row: 0 }, focus: { column: 1, row: 0 } });
    expect(moveCellCursor({ anchor: { column: 0, row: 0 }, focus: { column: 2, row: 1 } }, "ArrowDown", true, bounds))
      .toEqual({ anchor: { column: 0, row: 0 }, focus: { column: 2, row: 1 } });
    expect(moveCellCursor(null, "ArrowLeft", false, bounds)).toEqual({ anchor: { column: 0, row: 0 }, focus: { column: 0, row: 0 } });
  });

  it("ignores other keys", () => {
    expect(moveCellCursor(null, "Enter", false, bounds)).toBeNull();
  });
});
