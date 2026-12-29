// `setGridCellBatch`: one validated `SetGridCell` per edit, as the inspector sends it. A cell that
// says nothing is sent as null, so taking everything back gives the bytes from before.
import { describe, expect, it } from "vitest";
import { DocumentStore, gridOrderDifference, parseId, setGridCellBatch, toJson, type Document, type Node } from "./index";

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
      pages: [{
        id: parseId("pg"), name: "P",
        nodes: [node("grid", null, ["a", "b"], { layout: { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
          node("a", "grid", []), node("b", "grid", [])],
        ordered_root_ids: [parseId("grid")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("setGridCellBatch", () => {
  it("stores a cell and clears it, giving the same bytes back", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    expect(store.applyBatch(setGridCellBatch(store.getDocument(), parseId("a"), { column: 2, row: 1, rows: 2, align: "end" })).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 2, row: 1, rows: 2, align: "end" });
    // One row is not a row span: sent as nothing, the field goes away.
    expect(store.applyBatch(setGridCellBatch(store.getDocument(), parseId("a"), { rows: 1 })).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!).not.toHaveProperty("grid_cell");
    expect(store.applyBatch(setGridCellBatch(store.getDocument(), parseId("a"), null)).ok).toBe(true);
    const [now, then] = [JSON.parse(toJson(store.getDocument())), JSON.parse(before)];
    expect({ ...now, manifest: { ...now.manifest, revision: 0, updated_at: 0 } }).toEqual({ ...then, manifest: { ...then.manifest, revision: 0, updated_at: 0 } });
  });

  it("sends a default-only cell as null and refuses a half cell", () => {
    const doc = makeDoc();
    expect(setGridCellBatch(doc, parseId("a"), { rows: 1 }).operations).toEqual([{ kind: "SetGridCell", id: parseId("a"), grid_cell: null }]);
    const store = new DocumentStore({ document: doc });
    expect(store.applyBatch(setGridCellBatch(store.getDocument(), parseId("a"), { column: 1 } as never)).ok).toBe(false);
  });
});

describe("gridOrderDifference", () => {
  const child = (name: string, over: Partial<Node> = {}) => node(name, "grid", [], over);
  it("names the first two layers whose seen order goes back", () => {
    expect(gridOrderDifference([child("First"), child("Second", { grid_cell: { column: 1, row: 1 } })], 2)).toEqual(["Second", "First"]);
    expect(gridOrderDifference([child("First", { grid_cell: { column: 1, row: 2 } }), child("Second")], 2)).toEqual(["Second", "First"]);
  });
  it("is silent when the seen order follows the layer order", () => {
    expect(gridOrderDifference([child("First"), child("Second", { grid_cell: { column: 2, row: 1 } })], 2)).toBeNull();
    expect(gridOrderDifference([child("First"), child("Second")], 2)).toBeNull();
  });
});
