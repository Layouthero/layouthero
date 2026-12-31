// A call to action is a layer tagged `button` too (`export.elements.1`).
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, addRequirement, createEmptyBrief, parseId, type Document, type Node } from "@layouthero/core";
import { checkResultAgainstBrief } from "./index";

const layer: Node = {
  id: parseId("n"), kind: "frame", name: "Order", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
  semantic_role: null, element: { tag: "button" },
};

const document = (node: Node): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0",
    updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page"), name: "P", ordered_root_ids: [parseId("n")], nodes: [node] }],
  },
  tokens: [], components: [],
});

describe("export.elements.1 against the brief", () => {
  it("reports the button a change hides", () => {
    const brief = addRequirement(createEmptyBrief("b"), { id: "req-1", title: "Zakup", priority: "must", acceptance: "Widoczny przycisk zakupu" });
    const conflicts = checkResultAgainstBrief({ brief, before: document(layer), after: document({ ...layer, visible: false }) });
    expect(conflicts.map((conflict) => conflict.kind)).toEqual(["CTA_LOST"]);
  });

  it("reports it for an instance of a component tagged so", () => {
    const brief = addRequirement(createEmptyBrief("b"), { id: "req-1", title: "Zakup", priority: "must", acceptance: "Widoczny przycisk zakupu" });
    const instance: Node = { ...layer, kind: "instance", element: undefined, component_ref: parseId("c") };
    const root: Node = { ...layer, id: parseId("tpl") };
    const withComponent = (node: Node): Document => ({
      ...document(node),
      components: [{ id: parseId("c"), name: "C", root_node_id: root.id, nodes: [root], overrides_whitelist: [] }],
    });
    const conflicts = checkResultAgainstBrief({ brief, before: withComponent(instance), after: withComponent({ ...instance, visible: false }) });
    expect(conflicts.map((conflict) => conflict.kind)).toEqual(["CTA_LOST"]);
  });
});
