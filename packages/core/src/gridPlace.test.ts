import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/grid-place-cases.json";
import { cellAlignment, gridCellError, normalizedGridCell, nodeUsesGridPlace, placeItems } from "./gridPlace";

interface Item { span?: number; rows?: number; at?: number[] }

describe("placing items in grid cells", () => {
  for (const { name, columns, items, areas } of cases.cases as { name: string; columns: number; items: Item[]; areas: number[][] }[]) {
    it(name, () => {
      const asks = items.map(({ span, rows, at }) => ({ columns: span ?? 1, rows: rows ?? 1, ...(at ? { at: { column: at[0]!, row: at[1]! } } : {}) }));
      expect(placeItems(asks, columns).map((area) => [area.column, area.row, area.columns, area.rows])).toEqual(areas);
    });
  }

  it("says whether a layer stands in the cell it was put in", () => {
    const asks = [{ columns: 1, rows: 1, at: { column: 2, row: 1 } }, { columns: 1, rows: 1, at: { column: 3, row: 1 } }, { columns: 1, rows: 1 }];
    expect(placeItems(asks, 2).map((area) => area.placed)).toEqual([true, false, false]);
  });
});

describe("a stored grid cell", () => {
  it("names what is wrong", () => {
    const of = (grid_cell: unknown) => gridCellError({ grid_cell }, "node a");
    expect(of(undefined)).toBeNull();
    expect(of({ column: 2, row: 3, rows: 2, justify: "stretch", align: "end" })).toBeNull();
    expect(of([])).toBe("node a.grid_cell must be an object.");
    expect(of({ area: "main" })).toBe("node a.grid_cell.area is not a grid cell field.");
    expect(of({ column: 13, row: 1 })).toBe("node a.grid_cell.column must be an integer between 1 and 12.");
    expect(of({ column: 1, row: 101 })).toBe("node a.grid_cell.row must be an integer between 1 and 100.");
    expect(of({ rows: 0 })).toBe("node a.grid_cell.rows must be an integer between 1 and 100.");
    expect(of({ column: 1 })).toBe("node a.grid_cell needs both column and row, or neither.");
    expect(of({ justify: "justify" })).toBe("node a.grid_cell.justify must be start, center, end or stretch.");
  });

  it("is written without defaults, in one order of keys", () => {
    expect(normalizedGridCell({ rows: 1 })).toBeUndefined();
    expect(normalizedGridCell({})).toBeUndefined();
    expect(JSON.stringify(normalizedGridCell({ align: "end", rows: 1, row: 2, column: 1 }))).toBe('{"column":1,"row":2,"align":"end"}');
  });

  it("needs the feature only when it says something, also in a width range", () => {
    expect(nodeUsesGridPlace({ grid_cell: { rows: 1 } })).toBe(false);
    expect(nodeUsesGridPlace({ grid_cell: { rows: 2 } })).toBe(true);
    expect(nodeUsesGridPlace({ width_overrides: [{ range_ids: ["a"], set: { grid_cell: { justify: "end" } } }] })).toBe(true);
    expect(nodeUsesGridPlace({ width_overrides: [{ range_ids: ["a"], set: { grid_cell: null } }] })).toBe(false);
  });

  it("aligns as the grid does unless the layer says otherwise", () => {
    expect(cellAlignment({}, "center")).toEqual({ justify: "center", align: "center" });
    expect(cellAlignment({}, "justify")).toEqual({ justify: "stretch", align: "start" });
    expect(cellAlignment({ grid_cell: { align: "stretch", justify: "end" } }, "justify")).toEqual({ justify: "end", align: "stretch" });
  });
});
