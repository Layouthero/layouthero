// The project check names a grid whose placed order differs from its layer order: one warning
// per grid, with the names of the first two layers seen out of order. Grids that only flow, and
// grids without placed layers, say nothing.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import { checkLayoutOverflow, makeEvidence } from "./index";

function rect(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false, geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as Node;
}

const gridLayout: LayoutGrid = { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };

function documentWith(children: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [rect("Board", null, children.map((child) => child.id.value), { layout: gridLayout }), ...children], ordered_root_ids: [parseId("Board")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("checkLayoutOverflow: a grid seen in another order", () => {
  it("reports one warning per root grid, naming the first two that differ", () => {
    const doc = documentWith([rect("First", "Board", []), rect("Second", "Board", [], { grid_cell: { column: 1, row: 1 } })]);
    const issues = checkLayoutOverflow(doc, makeEvidence({ revision: 1, document: doc })).filter((issue) => issue.ruleId === "GRID_ORDER_DIFFERS");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.severity).toBe("warning");
    expect(issues[0]!.nodeId?.value).toBe("Board");
    expect(issues[0]!.message).toBe("The layers of “Board” are seen in another order than they are read. “Second” is seen before “First”.");
  });

  it("is silent for a grid that only flows and for a placed layer in its own order", () => {
    const flowing = documentWith([rect("First", "Board", []), rect("Second", "Board", [])]);
    expect(checkLayoutOverflow(flowing, makeEvidence({ revision: 1, document: flowing })).filter((issue) => issue.ruleId === "GRID_ORDER_DIFFERS")).toEqual([]);
    const inOrder = documentWith([rect("First", "Board", []), rect("Second", "Board", [], { grid_cell: { column: 2, row: 1 } })]);
    expect(checkLayoutOverflow(inOrder, makeEvidence({ revision: 1, document: inOrder })).filter((issue) => issue.ruleId === "GRID_ORDER_DIFFERS")).toEqual([]);
  });
});
