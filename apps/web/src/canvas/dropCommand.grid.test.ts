// V5-W02, 0.5.0 (B091): a drop on an empty cell places the layer, in the same batch as the
// move, one undo step. A drop on a layer reorders as today and takes the cell away.
import { describe, expect, it } from "vitest";
import { DocumentStore, turnPoint, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import type { RendererGrid } from "@layouthero/renderer";
import { documentOf, layer } from "../test/realDoc.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { copyIds } from "./duplicate.ts";
import { boundsForIds, topmostIds } from "./selection.ts";
import type { SceneBox } from "./types.ts";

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

/** The engine's boxes: A, B, C fill row 1; row 2 is empty. */
function boxes(gridRotation = 0): SceneBox[] {
  const upright = [
    { id: "A", x: 120, y: 120, width: 120, height: 50 },
    { id: "B", x: 250, y: 120, width: 120, height: 50 },
    { id: "C", x: 380, y: 120, width: 120, height: 50 },
    { id: "D", x: 120, y: 180, width: 40, height: 40 },
  ];
  const turned = upright.map(({ id, x, y, width, height }) => {
    const centre = turnPoint({ x: x + width / 2, y: y + height / 2 }, { x: 300, y: 250 }, gridRotation);
    return { id, kind: "rect", x: centre.x - width / 2, y: centre.y - height / 2, width, height, painted: true } as SceneBox;
  });
  return [
    { id: "Grid", kind: "frame", x: 100, y: 100, width: 400, height: 300, ...(gridRotation ? { rotation: gridRotation } : {}), painted: true },
    ...turned,
    { id: "Loose", kind: "rect", x: 800, y: 100, width: 40, height: 40, painted: true },
  ];
}

function setup(layers: Node[], gridRotation = 0, breakpoints?: Array<{ id: { value: string }; name: string; min_width: number; max_width: number | null }>) {
  const document = documentOf("Grid drop", [layers]);
  if (breakpoints) document.manifest.breakpoints = breakpoints as Document["manifest"]["breakpoints"];
  const store = new DocumentStore({ document });
  const page = () => store.getDocument().manifest.pages[0]!;
  const byId = (id: string) => page().nodes.find((node) => node.id.value === id)!;
  const childrenOf = (id: string | null) => (id === null ? page().ordered_root_ids : byId(id).children).map((child) => child.value);
  const outcome = (
    ids: string[],
    from: [number, number],
    to: [number, number],
    how: { copy?: boolean; floating?: boolean | "always"; shownRangeId?: string | null; chosenRangeId?: string | null; grids?: readonly RendererGrid[] } = {},
  ) => {
    const document = store.getDocument();
    const nodes = boxes(gridRotation);
    const tops = topmostIds(page(), ids);
    const finder = dropFinder(page(), nodes, tops, boundsForIds(page(), nodes, tops)!);
    return dropCommand({
      document,
      pageId: page().id.value,
      sceneNodes: nodes,
      ids,
      dx: to[0] - from[0],
      dy: to[1] - from[1],
      from: finder.frameAt(...from),
      to: finder.frameAt(...to),
      finder,
      at: { x: to[0], y: to[1] },
      floating: how.floating,
      grids: how.grids ?? [lines],
      ...(how.shownRangeId !== undefined ? { shownRangeId: how.shownRangeId } : {}),
      ...(how.chosenRangeId !== undefined ? { chosenRangeId: how.chosenRangeId } : {}),
      ...(how.copy ? { copyOf: copyIds(page(), tops, () => "copy-1") } : {}),
    });
  };
  const drop = (...args: Parameters<typeof outcome>) => {
    const result = outcome(...args);
    if (!result.ok) throw new Error(result.message);
    if (result.batch.operations.length > 0) {
      const applied = applyCanvasCommand(store, result.batch);
      if (!applied.ok) throw new Error(applied.error.message);
    }
    return result;
  };
  return { store, page, byId, childrenOf, outcome, drop };
}

const board = () => [
  layer("frame", "Grid", [100, 100, 400, 300], { layout: gridLayout }),
  layer("rect", "A", [0, 0, 120, 50], { inside: "Grid" }),
  layer("rect", "B", [0, 0, 120, 50], { inside: "Grid" }),
  layer("rect", "C", [0, 0, 120, 50], { inside: "Grid" }),
  layer("rect", "D", [0, 0, 40, 40], { inside: "Grid" }),
  layer("rect", "Loose", [800, 100, 40, 40]),
];

describe("a drop on an empty cell", () => {
  it("from the page: to the end of the list, then its cell, in one undo step", () => {
    const { store, byId, childrenOf, drop } = setup(board());
    const before = JSON.stringify(store.getDocument().manifest.pages[0]);
    const result = drop(["Loose"], [820, 120], [440, 210]);
    expect(result.cell).toMatchObject({ column: 3, row: 2 });
    expect(childrenOf("Grid")).toEqual(["A", "B", "C", "D", "Loose"]);
    expect(byId("Loose").grid_cell).toEqual({ column: 3, row: 2 });
    expect(result.batch.operations.map((op) => op.kind)).toEqual(["MoveNode", "SetGridCell"]);
    expect(store.undo().ok).toBe(true);
    expect(JSON.stringify(store.getDocument().manifest.pages[0])).toBe(before);
  });

  it("in the same parent: only the cell, the order does not change", () => {
    const { childrenOf, byId, drop } = setup(board());
    const result = drop(["D"], [140, 200], [310, 210]);
    expect(result.cell).toMatchObject({ column: 2, row: 2 });
    expect(result.batch.operations).toEqual([{ kind: "SetGridCell", id: { value: "D" }, grid_cell: { column: 2, row: 2 } }]);
    expect(childrenOf("Grid")).toEqual(["A", "B", "C", "D"]);
    expect(byId("D").grid_cell).toEqual({ column: 2, row: 2 });
  });

  it("a copy carries the new cell in its CreateNode", () => {
    const { byId, childrenOf, drop } = setup(board());
    const result = drop(["Loose"], [820, 120], [440, 210], { copy: true });
        expect(result.selection).toEqual(["copy-1"]);
    expect(byId("copy-1").parent_id?.value).toBe("Grid");
    expect(byId("copy-1").grid_cell).toEqual({ column: 3, row: 2 });
    expect(byId("Loose").grid_cell ?? null).toBeNull();
    expect(childrenOf("Grid")).toEqual(["A", "B", "C", "D", "copy-1"]);
  });

  it("on the very cell it is placed in writes nothing", () => {
    const layers = board();
    layers[4]!.grid_cell = { column: 2, row: 2 };
    const { outcome } = setup(layers);
    const result = outcome(["D"], [270, 200], [310, 210]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.batch.operations).toEqual([]);
  });

  it("during the drag the hint knows the cell, but the picture floats as today", () => {
    const { outcome } = setup(board());
    const picture = outcome(["Loose"], [820, 120], [440, 210], { floating: true });
    expect(picture.ok && picture.cell).toMatchObject({ column: 3, row: 2 });
    if (picture.ok) expect(picture.batch.operations.some((op) => op.kind === "SetGridCell")).toBe(false);
    const edit = outcome(["Loose"], [820, 120], [440, 210]);
    expect(edit.ok && edit.batch.operations.some((op) => op.kind === "SetGridCell")).toBe(true);
  });

  it("on a layer: reorders as today and takes column and row away, keeping the rest", () => {
    const layers = board();
    layers[4]!.grid_cell = { column: 1, row: 2, rows: 2, justify: "center" };
    const { byId, childrenOf, drop } = setup(layers);
    const result = drop(["D"], [140, 200], [310, 145]);
    expect(childrenOf("Grid")).toEqual(["A", "B", "D", "C"]);
    expect(byId("D").grid_cell).toEqual({ rows: 2, justify: "center" });
    expect(result.cell).toBeNull();
  });

  it("a turned grid places by the cell under the pointer on the page", () => {
    const { byId, drop } = setup(board(), 90);
    drop(["Loose"], [820, 120], [340, 390]);
    expect(byId("Loose").grid_cell).toEqual({ column: 3, row: 2 });
  });

  it("in a turned grid the hint rect is turned about the grid's centre, not its own", () => {
    // Grid 400x300 at 100,100 turned 90 about (300, 250). Cell (1,2) upright is
    // (120, 180, 120, 60); an anchored layer really stands in it, so the scene box of that
    // layer is what the hint's corners must match on the page.
    const layers = [
      layer("frame", "Grid", [100, 100, 400, 300], { layout: gridLayout }),
      layer("rect", "A", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "B", [0, 0, 120, 50], { inside: "Grid" }),
      { ...layer("rect", "D", [0, 0, 120, 60], { inside: "Grid" }), placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } },
      layer("rect", "Loose", [800, 100, 40, 40]),
    ];
    const store = new DocumentStore({ document: documentOf("Turned", [layers]) });
    const page = store.getDocument().manifest.pages[0]!;
    const turned = (x: number, y: number, width: number, height: number): SceneBox => {
      const centre = turnPoint({ x: x + width / 2, y: y + height / 2 }, { x: 300, y: 250 }, 90);
      return { id: "", kind: "rect", x: centre.x - width / 2, y: centre.y - height / 2, width, height, painted: true };
    };
    const nodes: SceneBox[] = [
      { id: "Grid", kind: "frame", x: 100, y: 100, width: 400, height: 300, rotation: 90, painted: true },
      { ...turned(120, 120, 120, 50), id: "A" },
      { ...turned(250, 120, 120, 50), id: "B" },
      { ...turned(120, 180, 120, 60), id: "D" },
      { id: "Loose", kind: "rect", x: 800, y: 100, width: 40, height: 40, painted: true },
    ];
    const tops = topmostIds(page, ["Loose"]);
    const finder = dropFinder(page, nodes, tops, boundsForIds(page, nodes, tops)!);
    // The page point of upright (160, 210), the middle of cell (1,2).
    const result = dropCommand({
      document: store.getDocument(),
      pageId: page.id.value,
      sceneNodes: nodes,
      ids: ["Loose"],
      dx: -460,
      dy: -10,
      from: finder.frameAt(820, 120),
      to: finder.frameAt(340, 110),
      finder,
      at: { x: 340, y: 110 },
      grids: [lines],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cell).toMatchObject({ column: 1, row: 2, rotation: 90, rect: { x: 280, y: 100, width: 120, height: 60 } });
    // The four corners on the page: turning the returned rect about its own centre must give
    // the same corners as turning the upright cell about the grid's centre.
    const { rect, rotation } = result.cell!;
    const ownCentre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const fromRect = [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x + rect.width, rect.y + rect.height], [rect.x, rect.y + rect.height]]
      .map(([x, y]) => turnPoint({ x, y }, ownCentre, rotation));
    const fromUpright = [[120, 180], [240, 180], [240, 240], [120, 240]].map(([x, y]) => turnPoint({ x, y }, { x: 300, y: 250 }, 90));
    expect(fromRect).toEqual(fromUpright);
  });

  it("with Alt the hint and the edit agree: the picture shows the cell, the copy carries it", () => {
    const { outcome } = setup(board());
    const picture = outcome(["Loose"], [820, 120], [440, 210], { copy: true, floating: true });
    expect(picture.ok && picture.cell).toMatchObject({ column: 3, row: 2 });
    const edit = outcome(["Loose"], [820, 120], [440, 210], { copy: true });
    expect(edit.ok && edit.selection).toEqual(["copy-1"]);
    if (edit.ok) {
      const create = edit.batch.operations.find((op) => op.kind === "CreateNode")!;
      expect(create.kind === "CreateNode" && create.node.grid_cell).toEqual({ column: 3, row: 2 });
    }
  });

  it("a grid inside a component instance shows no hint and writes no cell, in picture and edit", () => {
    const layers = [
      layer("frame", "Master", [0, 0, 800, 600]),
      layer("frame", "Grid", [100, 100, 400, 300], { inside: "Master", layout: gridLayout }),
      layer("rect", "A", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "B", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "C", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "Loose", [820, 120, 40, 40]),
    ];
    layers[0]!.kind = "instance";
    const { outcome } = setup(layers);
    const picture = outcome(["Loose"], [840, 140], [310, 210], { floating: true });
    expect(picture.ok).toBe(true);
    if (picture.ok) expect(picture.cell).toBeNull();
    const edit = outcome(["Loose"], [840, 140], [310, 210]);
    expect(edit.ok).toBe(true);
    if (edit.ok) {
      expect(edit.cell).toBeNull();
      expect(edit.batch.operations.some((op) => op.kind === "SetGridCell")).toBe(false);
    }
  });

  it("a locked grid takes nothing in", () => {
    const layers = board();
    layers[0]!.locked = true;
    const { byId, outcome } = setup(layers);
    const result = outcome(["Loose"], [820, 120], [440, 210]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.batch.operations.some((op) => op.kind === "SetGridCell")).toBe(false);
    expect(byId("Loose").parent_id ?? null).toBeNull();
  });

  it("a grid inside a component instance does not place cells", () => {
    const layers = [
      layer("frame", "Master", [0, 0, 800, 600]),
      layer("frame", "Grid", [100, 100, 400, 300], { inside: "Master", layout: gridLayout }),
      layer("rect", "A", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "B", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "C", [0, 0, 120, 50], { inside: "Grid" }),
      layer("rect", "Loose", [820, 120, 40, 40]),
    ];
    layers[0]!.kind = "instance";
    const { byId, outcome } = setup(layers);
    const result = outcome(["Loose"], [840, 140], [310, 210]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.batch.operations.some((op) => op.kind === "SetGridCell")).toBe(false);
    expect(byId("Loose").grid_cell ?? null).toBeNull();
  });

  it("a cell goes to the range chosen in the inspector, in one undo step", () => {
    const { store, byId, drop } = setup(board(), 0, [{ id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 }]);
    const result = drop(["Loose"], [820, 120], [440, 210], { chosenRangeId: "phone" });
    expect(result.batch.operations).toContainEqual({
      kind: "SetWidthOverride",
      id: { value: "Loose" },
      range_ids: [{ value: "phone" }],
      set: { grid_cell: { column: 3, row: 2 } },
    });
    expect(result.batch.operations.some((op) => op.kind === "SetGridCell")).toBe(false);
    expect(byId("Loose").grid_cell ?? null).toBeNull();
    expect(byId("Loose").width_overrides).toEqual([{ range_ids: [{ value: "phone" }], set: { grid_cell: { column: 3, row: 2 } } }]);
    expect(store.undo().ok).toBe(true);
    expect(byId("Loose").parent_id ?? null).toBeNull();
    expect(byId("Loose").width_overrides ?? null).toBeNull();
  });

  it("a cell goes to the shown range only when the layer already has its own cell there", () => {
    const layers = board();
    layers[5]!.width_overrides = [{ range_ids: [{ value: "phone" }], set: { grid_cell: { rows: 2 } } }];
    const { byId, drop } = setup(layers, 0, [{ id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 }]);
    const result = drop(["Loose"], [820, 120], [440, 210], { shownRangeId: "phone" });
    expect(result.batch.operations).toContainEqual({
      kind: "SetWidthOverride",
      id: { value: "Loose" },
      range_ids: [{ value: "phone" }],
      set: { grid_cell: { column: 3, row: 2, rows: 2 } },
    });
    expect(byId("Loose").grid_cell ?? null).toBeNull();
  });

  it("a copy into the chosen range leaves the cell of another range that shared the entry", () => {
    const layers = board();
    layers[5]!.width_overrides = [{ range_ids: [{ value: "phone" }, { value: "tablet" }], set: { grid_cell: { rows: 2 } } }];
    const { store, outcome } = setup(layers, 0, [
      { id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 },
      { id: { value: "tablet" }, name: "Tablet", min_width: 501, max_width: 900 },
    ]);
    const before = JSON.stringify(store.getDocument());
    const result = outcome(["Loose"], [820, 120], [440, 210], { copy: true, chosenRangeId: "phone" });
    if (!result.ok) throw new Error(result.message);
    const made = result.batch.operations.find((op) => op.kind === "CreateNode")!;
    expect(made.kind === "CreateNode" && made.node.width_overrides).toEqual([
      { range_ids: [{ value: "tablet" }], set: { grid_cell: { rows: 2 } } },
      { range_ids: [{ value: "phone" }], set: { grid_cell: { column: 3, row: 2, rows: 2 } } },
    ]);
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });

  it("a shown range without its own cell writes the base, with no width override", () => {
    const { byId, drop } = setup(board(), 0, [{ id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 }]);
    const result = drop(["Loose"], [820, 120], [440, 210], { shownRangeId: "phone" });
    expect(result.batch.operations).toContainEqual({ kind: "SetGridCell", id: { value: "Loose" }, grid_cell: { column: 3, row: 2 } });
    expect(result.batch.operations.some((op) => op.kind === "SetWidthOverride")).toBe(false);
    expect(byId("Loose").grid_cell).toEqual({ column: 3, row: 2 });
  });

  it("a pinned layer dragged at a phone width changes only its base placement", () => {
    const document = documentOf("Pinned", [
      [
        layer("frame", "Frame", [300, 100, 200, 200]),
        { ...layer("rect", "Pinned", [300, 100, 40, 40], { inside: "Frame" }), placement: { x: { kind: "end", offset: 12 }, y: { kind: "start", offset: 5 } } },
      ],
    ]);
    document.manifest.breakpoints = [{ id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 }];
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    const nodes: SceneBox[] = [
      { id: "Frame", kind: "frame", x: 300, y: 100, width: 200, height: 200, painted: true },
      { id: "Pinned", kind: "rect", x: 300, y: 100, width: 40, height: 40, painted: true },
    ];
    const tops = topmostIds(page, ["Pinned"]);
    const finder = dropFinder(page, nodes, tops, boundsForIds(page, nodes, tops)!);
    const result = dropCommand({
      document: store.getDocument(),
      pageId: page.id.value,
      sceneNodes: nodes,
      ids: ["Pinned"],
      dx: 10,
      dy: 0,
      from: finder.frameAt(320, 120),
      to: finder.frameAt(330, 120),
      finder,
      at: { x: 330, y: 120 },
      shownRangeId: "phone",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.batch.operations).toEqual([{ kind: "SetPlacement", id: { value: "Pinned" }, placement: { x: { kind: "end", offset: 2 }, y: { kind: "start", offset: 5 } } }]);
    }
  });

  it("a grid drawn with the range's layout leaves nothing half done", () => {
    const ranged = board();
    ranged[0]!.width_overrides = [{ range_ids: [{ value: "phone" }], set: { layout: { ...gridLayout, columns: 1 } } }];
    const { outcome } = setup(ranged, 0, [{ id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 }]);
    const plain = outcome(["Loose"], [820, 120], [440, 210], { shownRangeId: "phone" });
    expect(plain.ok).toBe(true);
    if (plain.ok) {
      expect(plain.cell).toBeNull();
      expect(plain.batch.operations.some((op) => op.kind === "SetGridCell" || op.kind === "SetWidthOverride")).toBe(false);
      expect(plain.batch.operations.map((op) => op.kind)).toEqual(["MoveNode"]);
    }
  });
});
