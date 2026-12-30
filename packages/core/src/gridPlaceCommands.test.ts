// `layout.grid-place.1` through the commands: what `SetGridCell` stores, the feature it needs, undo,
// width ranges, instances and the layout checks. The same batches run through the engine in
// benchmarks/native/cli/tests/grid_place.rs.
import { describe, expect, it } from "vitest";
import {
  analyzeNodeLayoutDiagnostics,
  computeRequiredFeatures,
  DocumentStore,
  fromJson,
  gridOrderDifference,
  gridRowsUsed,
  inspectRawDocumentForNewerFormat,
  parseId,
  toJson,
  type Document,
  type GridCell,
  type LayoutGrid,
  type Node,
  type Operation,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const grid: LayoutGrid = { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start" };

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

function makeDoc(): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [node("grid", null, ["a", "b"], { layout: grid }), node("a", "grid", []), node("b", "grid", [])], ordered_root_ids: [parseId("grid")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const layerOf = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const run = (store: DocumentStore, ...operations: Operation[]) => store.applyBatch({ expected_revision: store.getRevision(), operations });
function apply(store: DocumentStore, ...operations: Operation[]) {
  const result = run(store, ...operations);
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
}
const cell = (id: string, grid_cell: GridCell | null): Operation => ({ kind: "SetGridCell", id: parseId(id), grid_cell });

describe("SetGridCell", () => {
  it("stores no default, needs the feature only while a cell says something, and undoes to the same bytes", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    apply(store, cell("b", { align: "end", rows: 1, row: 2, column: 1 }));
    expect(JSON.stringify(layerOf(store.getDocument(), "b").grid_cell)).toBe('{"column":1,"row":2,"align":"end"}');
    expect(computeRequiredFeatures(store.getDocument())).toContain("layout.grid-place.1");
    const written = toJson(store.getDocument());
    expect(toJson(fromJson(written))).toBe(written);
    expect(inspectRawDocumentForNewerFormat(JSON.parse(written)).newerFormat).toBeUndefined();

    apply(store, cell("b", { rows: 1 }));
    expect(layerOf(store.getDocument(), "b")).not.toHaveProperty("grid_cell");
    expect(computeRequiredFeatures(store.getDocument())).not.toContain("layout.grid-place.1");
    store.undo();
    store.undo();
    const [now, then] = [JSON.parse(toJson(store.getDocument())), JSON.parse(before)];
    expect({ ...now, manifest: { ...now.manifest, revision: 0, updated_at: 0 } }).toEqual({ ...then, manifest: { ...then.manifest, revision: 0, updated_at: 0 } });
  });

  it("refuses a wrong cell by name, a locked layer and a layer that is not there", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const refused = run(store, cell("b", { column: 1 } as GridCell));
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error.message).toContain("both column and row");
    expect(run(store, cell("none", null)).ok).toBe(false);
    apply(store, { kind: "UpdateNode", id: parseId("b"), patch: { locked: true } });
    expect(run(store, cell("b", { rows: 2 })).ok).toBe(false);
    expect(layerOf(store.getDocument(), "b")).not.toHaveProperty("grid_cell");
  });

  it("is a value of a width range too, and null takes it away there", () => {
    const store = new DocumentStore({ document: makeDoc() });
    apply(store, { kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 300 } });
    apply(store, { kind: "SetWidthOverride", id: parseId("b"), range_ids: [parseId("narrow")], set: { grid_cell: { rows: 2, justify: "center" } } });
    expect(computeRequiredFeatures(store.getDocument())).toContain("layout.grid-place.1");
    expect(layerOf(store.getDocument(), "b").width_overrides![0]!.set.grid_cell).toEqual({ rows: 2, justify: "center" });
    expect(run(store, { kind: "SetWidthOverride", id: parseId("b"), range_ids: [parseId("narrow")], set: { grid_cell: { rows: 0 } } }).ok).toBe(false);
    apply(store, { kind: "SetWidthOverride", id: parseId("b"), range_ids: [parseId("narrow")], set: { grid_cell: null } });
    expect(computeRequiredFeatures(store.getDocument())).not.toContain("layout.grid-place.1");
    apply(store, { kind: "ClearWidthOverride", id: parseId("b"), range_ids: [parseId("narrow")], properties: ["grid_cell"] });
    expect(layerOf(store.getDocument(), "b").width_overrides).toBeUndefined();
  });

  it("counts the rows that placed layers and row spans fill", () => {
    expect(gridRowsUsed([node("a", "grid", []), node("b", "grid", [])], 2)).toBe(1);
    expect(gridRowsUsed([node("a", "grid", [], { grid_cell: { rows: 3 } }), node("b", "grid", [])], 2)).toBe(3);
    expect(gridRowsUsed([node("a", "grid", [], { grid_cell: { column: 1, row: 5 } })], 2)).toBe(5);
    expect(gridRowsUsed([node("a", "grid", [], { visible: false, grid_cell: { column: 1, row: 5 } })], 2)).toBe(0);
  });

  it("says when a cell has no effect and when the layers are seen in another order", () => {
    const store = new DocumentStore({ document: makeDoc() });
    apply(store, cell("a", { column: 3, row: 1 }), cell("grid", { rows: 2 }));
    const codes = (id: string) => analyzeNodeLayoutDiagnostics(store.getDocument(), "pg", id).map((item) => item.code);
    expect(codes("a")).toContain("GRID_CELL_FLOWS");
    expect(codes("grid")).toContain("GRID_CELL_IGNORED");
    expect(codes("grid")).not.toContain("GRID_ORDER_DIFFERS");
    apply(store, cell("a", { column: 1, row: 2 }));
    expect(codes("grid")).toContain("GRID_ORDER_DIFFERS");
    expect(codes("a")).not.toContain("GRID_CELL_FLOWS");
  });

  it("compares only the layers that are seen, with the places a hidden one that keeps its space leaves them", () => {
    const at = (name: string, over: Partial<Node> = {}) => node(name, "grid", [], over);
    // "h" flows into row 1, column 1 and pushes "b" to column 2; it is not named itself.
    const kept = at("h", { visible: false, keeps_space: true });
    expect(gridOrderDifference([at("a", { grid_cell: { column: 1, row: 2 } }), kept, at("b")], 2)).toEqual(["b", "a"]);
    expect(gridOrderDifference([at("a", { grid_cell: { column: 1, row: 2 } }), kept], 2)).toBeNull();
  });
});
