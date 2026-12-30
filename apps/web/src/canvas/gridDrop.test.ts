// V5-W02, 0.5.0: a drop on an empty cell of a grid. `gridDrop` is the one rule, pure: the picture
// during a drag and the edit at its end both ask it. A hit answers the cell; null leaves the drop
// exactly as it is today (a reorder, a free place, or nothing).
import { describe, expect, it } from "vitest";
import { MAX_GRID_ROWS, parseId, placeAsk, placeItems, type BreakpointRange, type LayoutGrid, type Node } from "@layouthero/core";
import type { RendererGrid } from "@layouthero/renderer";
import { documentOf, layer } from "../test/realDoc.ts";
import type { SceneBox } from "./types.ts";
import { gridDrop, type GridDropInput } from "./gridDrop.ts";

const gridLayout: LayoutGrid = {
  kind: "grid",
  columns: 3,
  gap: 10,
  row_gap: 10,
  padding: { top: 20, right: 20, bottom: 20, left: 20 },
  align: "start",
};

const lines: RendererGrid = {
  id: "Grid",
  columns: [
    [20, 120],
    [150, 120],
    [280, 120],
  ],
  rows: [
    [20, 50],
    [80, 60],
  ],
};

const gridBox: SceneBox = { id: "Grid", kind: "frame", x: 100, y: 100, width: 400, height: 300, painted: true };

function make(name: string, extra: Partial<Node> = {}): Node {
  return layer("rect", name, [0, 0, 40, 40], { inside: "Grid", ...extra });
}

function input(over: Partial<GridDropInput> = {}): GridDropInput {
  const nodes = [layer("frame", "Grid", [100, 100, 400, 300], { layout: gridLayout }), make("Dragged")];
  const document = documentOf("Drop", [nodes]);
  const page = document.manifest.pages[0]!;
  return {
    grid: page.nodes[0]!,
    box: gridBox,
    children: [],
    lines,
    at: { x: 310, y: 145 },
    dragged: page.nodes[1]!,
    byId: new Map(page.nodes.map((node) => [node.id.value, node])),
    sceneNodes: [gridBox],
    ...over,
  };
}

describe("a drop on an empty cell", () => {
  it("places the layer in the cell under the pointer, with the area of the grid", () => {
    expect(gridDrop(input())).toEqual({ column: 2, row: 1, area: { x: 150, y: 20, width: 120, height: 50 } });
  });

  it("is null in a gap between columns and rows, and outside the padding box", () => {
    expect(gridDrop(input({ at: { x: 245, y: 145 } }))).toBeNull(); // between columns 1 and 2
    expect(gridDrop(input({ at: { x: 310, y: 175 } }))).toBeNull(); // between rows 1 and 2
    expect(gridDrop(input({ at: { x: 110, y: 145 } }))).toBeNull(); // left of the padding box
    expect(gridDrop(input({ at: { x: 490, y: 145 } }))).toBeNull(); // right of the padding box
  });

  it("is null when a layer stands in the cell under the pointer", () => {
    const placed = make("Placed", { grid_cell: { column: 2, row: 1 } });
    expect(gridDrop(input({ children: [placed] }))).toBeNull();
    // A flowing layer in that cell blocks it too: the first flowing layer lands in (1,1).
    expect(gridDrop(input({ children: [make("Flowing")], at: { x: 160, y: 145 } }))).toBeNull();
  });

  it("a flowing layer under the rest of the span is fine, a placed one is not", () => {
    // Placed takes (1,1), so Flowing lands in (2,1). A two-wide layer dropped at (3,1) moves left
    // to (2,1) and takes (2,1) and (3,1): the flowing layer is under the rest of the span.
    const children = [make("Placed", { grid_cell: { column: 1, row: 1 } }), make("Flowing")];
    const span = make("Dragged", { grid_span: { columns: 2 } });
    const document = documentOf("Drop", [[layer("frame", "Grid", [100, 100, 400, 300], { layout: gridLayout }), span]]);
    expect(gridDrop(input({ children, dragged: span, byId: new Map(document.manifest.pages[0]!.nodes.map((n) => [n.id.value, n])), at: { x: 440, y: 145 } }))).toEqual({
      column: 2,
      row: 1,
      area: { x: 150, y: 20, width: 250, height: 50 },
    });
    // A placed layer in (2,1) blocks the same drop.
    const blocked = [make("Placed", { grid_cell: { column: 1, row: 1 } }), make("Second", { grid_cell: { column: 2, row: 1 } })];
    expect(gridDrop(input({ children: blocked, dragged: span, at: { x: 440, y: 145 } }))).toBeNull();
  });

  it("moves a span left until it fits, and a span wider than the grid is the whole width", () => {
    const span = make("Dragged", { grid_span: { columns: 2 } });
    expect(gridDrop(input({ dragged: span, at: { x: 440, y: 145 } }))?.column).toBe(2);
    const wide = make("Dragged", { grid_span: { columns: 5 } });
    expect(gridDrop(input({ dragged: wide, at: { x: 440, y: 145 } }))).toEqual({
      column: 1,
      row: 1,
      area: { x: 20, y: 20, width: 380, height: 50 },
    });
  });

  it("takes a row span from the rows under the pointer", () => {
    const tall = make("Dragged", { grid_cell: { rows: 2 } });
    expect(gridDrop(input({ dragged: tall }))).toEqual({ column: 2, row: 1, area: { x: 150, y: 20, width: 120, height: 120 } });
  });

  it("the area height of a row is that row's height, one gap between two rows", () => {
    // Row gap 16: rows [20,50], [90,60], [160,70]. A one-row layer in row 2 or row 3 takes
    // exactly that row; a two-row layer in row 2 takes both rows and one gap.
    const spaced: LayoutGrid = { ...gridLayout, row_gap: 16 };
    const threeRows: RendererGrid = { id: "Grid", columns: lines.columns, rows: [[20, 50], [90, 60], [160, 70]] };
    const grid = layer("frame", "Grid", [100, 100, 400, 300], { layout: spaced });
    const document = documentOf("Drop", [[grid, make("Dragged")]]);
    const page = document.manifest.pages[0]!;
    const at = (x: number, y: number, dragged = page.nodes[1]!) =>
      gridDrop(input({ grid: page.nodes[0]!, dragged, byId: new Map(page.nodes.map((n) => [n.id.value, n])), lines: threeRows, at: { x, y } }));
    expect(at(310, 220)).toEqual({ column: 2, row: 2, area: { x: 150, y: 90, width: 120, height: 60 } });
    expect(at(310, 295)).toEqual({ column: 2, row: 3, area: { x: 150, y: 160, width: 120, height: 70 } });
    const tall = make("Dragged", { grid_cell: { rows: 2 } });
    expect(at(310, 220, tall)).toEqual({ column: 2, row: 2, area: { x: 150, y: 90, width: 120, height: 60 + 16 + 70 } });
  });

  it("below the last row there is one more, as high as the dragged layer", () => {
    const hit = gridDrop(input({ at: { x: 160, y: 260 } }));
    expect(hit).toEqual({ column: 1, row: 3, area: { x: 20, y: 150, width: 120, height: 40 } });
  });

  it("an empty grid has row 1", () => {
    const hit = gridDrop(input({ lines: { ...lines, rows: [] }, at: { x: 160, y: 140 } }));
    expect(hit).toEqual({ column: 1, row: 1, area: { x: 20, y: 20, width: 120, height: 40 } });
  });

  it("counts the inner stroke room in the padding of a grid that takes strokes for space", () => {
    const stroked = layer("frame", "Grid", [100, 100, 400, 300], {
      layout: { ...gridLayout, strokes_take_space: true },
      surface: { strokes: [{ id: "s", visible: true, thickness: 12, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }] },
    });
    // Local x 25 is inside the authored padding (20) but inside the stroke room (32).
    expect(gridDrop(input({ grid: stroked, at: { x: 125, y: 145 } }))).toBeNull();
    const hit = gridDrop(input({ grid: stroked, lines: { ...lines, rows: [] }, at: { x: 160, y: 140 } }));
    expect(hit?.area.y).toBe(32);
    // Without the switch the same stroke asks for no room.
    const plain = layer("frame", "Grid", [100, 100, 400, 300], { layout: gridLayout, surface: stroked.surface });
    expect(gridDrop(input({ grid: plain, at: { x: 125, y: 145 } }))?.column).toBe(1);
  });

  it("is null without lines, or when the lines do not say what the layout says", () => {
    expect(gridDrop(input({ lines: undefined }))).toBeNull();
    expect(gridDrop(input({ lines: { ...lines, columns: lines.columns.slice(0, 2) } }))).toBeNull();
  });

  it("is null when the grid is drawn with the layout of a width range", () => {
    const phone: BreakpointRange = { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 };
    const grid = layer("frame", "Grid", [100, 100, 400, 300], {
      layout: gridLayout,
      width_overrides: [{ range_ids: [{ value: "phone" }], set: { layout: { ...gridLayout, columns: 1 } } }],
    });
    const nodes = [grid, make("Dragged")];
    const document = documentOf("Drop", [nodes]);
    const page = document.manifest.pages[0]!;
    expect(
      gridDrop(input({ grid: page.nodes[0]!, dragged: page.nodes[1]!, byId: new Map(page.nodes.map((n) => [n.id.value, n])), breakpoints: [phone] })),
    ).toBeNull();
  });

  it("works on a turned grid, with the pointer as seen from the page", () => {
    // The box turns 90 degrees about (300, 250); the page point (405, 260) is (210, 45) upright.
    expect(gridDrop(input({ box: { ...gridBox, rotation: 90 }, at: { x: 405, y: 260 } }))).toEqual({
      column: 2,
      row: 1,
      area: { x: 150, y: 20, width: 120, height: 50 },
    });
  });

  it("stores no cell when flowing in the order the drop would give lands on the same cell", () => {
    const children = [make("A"), make("B")];
    // Flowing, A, B, then the dragged layer lands in (3,1): the pointer cell. No cell is stored.
    expect(gridDrop(input({ children, at: { x: 440, y: 145 }, slotBefore: null }))).toBeNull();
    // Inserted before B it lands in (2,1); the pointer is on (3,1), so a cell is stored.
    expect(gridDrop(input({ children, at: { x: 440, y: 145 }, slotBefore: "B" }))).toMatchObject({ column: 3, row: 1 });
  });
});

/** Deterministic random, so a failing seed is the same failure every time. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

describe("seeded random grids", () => {
  it("after a drop a placed layer stands on the reported cell, no placed layer moves, none is lost", () => {
    const random = mulberry32(0x5eed);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    for (let trial = 0; trial < 300; trial += 1) {
      const columnCount = 1 + Math.floor(random() * 6);
      const gap = Math.floor(random() * 21);
      const rowGap = Math.floor(random() * 21);
      const padding = { top: Math.floor(random() * 21), right: Math.floor(random() * 21), bottom: Math.floor(random() * 21), left: Math.floor(random() * 21) };
      const columnSizes = Array.from({ length: columnCount }, () => 40 + Math.floor(random() * 51));
      const rowSizes = Array.from({ length: Math.floor(random() * 5) }, () => 30 + Math.floor(random() * 51));
      const columnLines = columnSizes.map((size, index) => [padding.left + columnSizes.slice(0, index).reduce((a, b) => a + b, 0) + gap * index, size] as [number, number]);
      const rowLines = rowSizes.map((size, index) => [padding.top + rowSizes.slice(0, index).reduce((a, b) => a + b, 0) + rowGap * index, size] as [number, number]);
      const width = padding.left + columnSizes.reduce((a, b) => a + b, 0) + gap * Math.max(0, columnCount - 1) + padding.right;
      const height = padding.top + rowSizes.reduce((a, b) => a + b, 0) + rowGap * Math.max(0, rowSizes.length - 1) + padding.bottom + 40;
      const layout: LayoutGrid = { kind: "grid", columns: columnCount, gap, row_gap: rowGap, padding, align: "start" };
      const box: SceneBox = { id: "Grid", kind: "frame", x: 100, y: 100, width, height, painted: true };
      const children: Node[] = [];
      for (let index = 0; index < Math.floor(random() * 9); index += 1) {
        const child = make(`C${index}`, {
          grid_span: random() < 0.4 ? { columns: 1 + Math.floor(random() * 3) } : undefined,
          grid_cell:
            random() < 0.5
              ? { column: 1 + Math.floor(random() * columnCount), row: 1 + Math.floor(random() * Math.max(1, rowSizes.length)), rows: random() < 0.3 ? 2 : undefined }
              : random() < 0.3
                ? { rows: 2 }
                : undefined,
        });
        children.push(child);
      }
      const dragged = make("Dragged", {
        grid_span: random() < 0.4 ? { columns: 1 + Math.floor(random() * 3) } : undefined,
        grid_cell: random() < 0.3 ? { rows: 2 } : undefined,
      });
      const hit = gridDrop({
        grid: layer("frame", "Grid", [100, 100, width, height], { layout }),
        box,
        children,
        lines: { id: "Grid", columns: columnLines, rows: rowLines },
        at: { x: 100 + padding.left + random() * (width - padding.left - padding.right), y: 100 + padding.top + random() * (height - padding.top - padding.bottom) },
        dragged,
        byId: new Map(children.map((node) => [node.id.value, node])),
        sceneNodes: [box],
      });
      if (!hit) continue;
      expect(hit.row).toBeLessThanOrEqual(MAX_GRID_ROWS);
      const before = placeItems(children.map(placeAsk), columnCount);
      const placed = children.map((child, index) => ({ child, area: before[index]! })).filter(({ area }) => area.placed);
      const dropped = { ...dragged, grid_cell: { ...(dragged.grid_cell ?? {}), column: hit.column, row: hit.row } };
      const afterNodes = [...children, dropped];
      const after = placeItems(afterNodes.map(placeAsk), columnCount);
      expect(after).toHaveLength(afterNodes.length);
      const draggedArea = after[after.length - 1]!;
      expect(draggedArea).toMatchObject({ column: hit.column - 1, row: hit.row - 1, placed: true });
      for (const { child, area } of placed) {
        expect(after[children.indexOf(child)!]).toEqual(area);
      }
    }
  });
});
