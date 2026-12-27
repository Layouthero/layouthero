// The AI07 graph must not reject a batch the engine accepts. Each case is first checked against the
// real command path (preview), then against the graph.
import { describe, expect, it } from "vitest";
import { PINNED_FONT_ID, parseId as id, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import { ProposalEngine, buildProposalDependencyGraph, collectExistingIds, evaluateProposalSelection } from "./index";

function node(nodeId: string, kind: Node["kind"], parent: string | null = null, extra: Partial<Node> = {}): Node {
  return {
    id: id(nodeId), kind, name: nodeId, parent_id: parent ? id(parent) : null, children: [], visible: true,
    locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function component(compId: string, nested?: string): Component {
  const root = `${compId}-root`;
  const label = `${compId}-label`;
  const children = [id(label), ...(nested ? [id(`${compId}-nested`)] : [])];
  return {
    id: id(compId), name: compId, group: "g", root_node_id: id(root),
    nodes: [
      node(root, "frame", null, { children }),
      node(label, "text", root, { text: { characters: "A", font_size: 14, font_id: PINNED_FONT_ID } }),
      ...(nested
        ? [node(`${compId}-nested`, "instance", root, { paint: { kind: "none" }, component_ref: id(nested) })]
        : []),
    ],
    overrides_whitelist: [`${label}.text.characters`], variant_axes: [], variants: [],
  };
}

function makeDoc(): Document {
  return {
    manifest: {
      format_version: 1, document_id: id("doc-g"), project_id: id("proj-g"), title: "G", created_at: "0", updated_at: "0",
      pages: [{
        id: id("page-1"), name: "Main", nodes: [node("frame-1", "frame")], ordered_root_ids: [id("frame-1")],
        export_areas: [{ id: id("area-1"), name: "Old", rect: { x: 0, y: 0, width: 10, height: 10 } }],
      }],
      active_branch: null, revision: 1, artwork_theme: "light",
    },
    tokens: [],
    components: [component("comp-leaf"), component("comp-outer", "comp-leaf")],
  };
}

const rect = { x: 1, y: 1, width: 20, height: 20 };

const CASES: Record<string, Operation[]> = {
  "CreateInstance then a node edit on it": [
    { kind: "CreateInstance", id: id("inst-new"), component_id: id("comp-leaf") },
    { kind: "UpdateNode", id: id("inst-new"), patch: { name: "Renamed" } },
  ],
  "CreateNode of an instance then an instance edit": [
    { kind: "CreateNode", node: node("inst-raw", "instance", null, { paint: { kind: "none" }, component_ref: id("comp-leaf") }) },
    { kind: "SetOverride", instance_id: id("inst-raw"), key: "comp-leaf-label.text.characters", value: "B" },
  ],
  "CreateComponent then an edit of a node inside it": [
    { kind: "CreateComponent", component: component("comp-new") },
    { kind: "UpdateNode", id: id("comp-new-label"), patch: { name: "Renamed" } },
  ],
  "CreateComponent with a nested instance then an override on that instance": [
    { kind: "CreateComponent", component: component("comp-new", "comp-leaf") },
    { kind: "SetOverride", instance_id: id("comp-new-nested"), key: "comp-leaf-label.text.characters", value: "B" },
  ],
  "override on an existing instance inside a component": [
    { kind: "SetOverride", instance_id: id("comp-outer-nested"), key: "comp-leaf-label.text.characters", value: "B" },
  ],
  "CreateExportArea on an existing page": [
    { kind: "CreateExportArea", id: id("area-2"), page_id: id("page-1"), name: "New", rect },
  ],
  "UpdateExportArea of an existing area": [
    { kind: "UpdateExportArea", id: id("area-1"), page_id: id("page-1"), patch: { name: "Renamed" } },
  ],
  "DeleteExportArea of an existing area": [{ kind: "DeleteExportArea", id: id("area-1"), page_id: id("page-1") }],
  "CreatePage, CreateExportArea on it, then UpdateExportArea": [
    { kind: "CreatePage", id: id("page-2"), name: "Two" },
    { kind: "CreateExportArea", id: id("area-2"), page_id: id("page-2"), name: "New", rect },
    { kind: "UpdateExportArea", id: id("area-2"), page_id: id("page-2"), patch: { name: "Renamed" } },
  ],
  "CreatePage then CreateNode on it": [
    { kind: "CreatePage", id: id("page-2"), name: "Two" },
    { kind: "CreateNode", node: node("on-two", "rect"), page_id: id("page-2") },
  ],
  "CreateInstance, DetachInstance, then edits of the detached layers": [
    { kind: "CreateInstance", id: id("inst-new"), component_id: id("comp-leaf") },
    { kind: "DetachInstance", instance_id: id("inst-new") },
    { kind: "SetStyle", id: id("inst-new__detached__comp-leaf-label"), paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 } },
  ],
};

describe("dependency graph accepts batches the engine accepts", () => {
  for (const [title, ops] of Object.entries(CASES)) {
    it(title, () => {
      const doc = makeDoc();
      const preview = new ProposalEngine().previewOperations(doc, ops);
      expect(preview.ok, JSON.stringify(preview.ok ? "" : preview.error)).toBe(true);
      const built = buildProposalDependencyGraph(ops, collectExistingIds(doc));
      expect(built.ok, JSON.stringify(built.ok ? "" : built.error)).toBe(true);
      if (!built.ok) return;
      // Every later operation that needs an earlier one is blocked when the first is unchecked.
      const rest = built.graph.nodes.slice(1).map((entry) => entry.id);
      const evaluation = evaluateProposalSelection(built.graph, ops, rest);
      expect(evaluation.unavailable.map((entry) => entry.node_id)).toEqual(rest);
    });
  }

  it("still reports an unknown instance, node and export area as missing", () => {
    const doc = makeDoc();
    const built = buildProposalDependencyGraph(
      [
        { kind: "SetOverride", instance_id: id("nope"), key: "k", value: 1 },
        { kind: "UpdateNode", id: id("nope"), patch: {} },
        { kind: "UpdateExportArea", id: id("nope"), page_id: id("page-1"), patch: {} },
      ],
      collectExistingIds(doc),
    );
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.error.missing?.map((entry) => entry.kind)).toEqual(["instance", "node", "export_area"]);
  });

  it("blocks edits of detached layers when only the detach is unchecked", () => {
    const ops = CASES["CreateInstance, DetachInstance, then edits of the detached layers"]!;
    const built = buildProposalDependencyGraph(ops, collectExistingIds(makeDoc()));
    if (!built.ok) throw new Error(built.error.message);
    const evaluation = evaluateProposalSelection(built.graph, ops, ["cmd-0", "cmd-2"]);
    expect(evaluation.unavailable.map((entry) => entry.node_id)).toEqual(["cmd-2"]);
  });

  it("takes layers of an instance in a slot from a deep detach only", () => {
    const ops = (deep: boolean): Operation[] => [
      { kind: "CreateInstance", id: id("inst-new"), component_id: id("comp-leaf") },
      { kind: "DetachInstance", instance_id: id("inst-new"), ...(deep ? { deep } : {}) },
      { kind: "UpdateNode", id: id("in-slot__detached__comp-leaf-label"), patch: {} },
    ];
    expect(buildProposalDependencyGraph(ops(true), collectExistingIds(makeDoc())).ok).toBe(true);
    expect(buildProposalDependencyGraph(ops(false), collectExistingIds(makeDoc())).ok).toBe(false);
  });

  it("does not take detached layer ids from a later or unrelated detach", () => {
    const ops: Operation[] = [
      { kind: "UpdateNode", id: id("inst-new__detached__comp-leaf-label"), patch: {} },
      { kind: "CreateInstance", id: id("inst-new"), component_id: id("comp-leaf") },
      { kind: "DetachInstance", instance_id: id("inst-new") },
    ];
    expect(buildProposalDependencyGraph(ops, collectExistingIds(makeDoc())).ok).toBe(false);
  });
});
