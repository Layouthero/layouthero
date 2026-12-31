// A source layer that copies still hold a value for: the component waits and says so, the edit itself lands.
import { describe, expect, it } from "vitest";
import { DocumentStore, createFollowingStore, parseId, type Component, type Document, type Node, type Operation } from "./index";

const node = (id: string, kind: Node["kind"], parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((c) => parseId(c)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...extra,
});

function start(): DocumentStore & { followWaiting: { reason: string }[] } {
  const component: Component = {
    id: parseId("card"), name: "Card", root_node_id: parseId("tpl-root"),
    nodes: [node("tpl-root", "frame", null, ["tpl-box", "tpl-other"]), node("tpl-box", "rect", "tpl-root"), node("tpl-other", "rect", "tpl-root")],
    overrides_whitelist: ["tpl-box.paint"],
  };
  const source = [node("src-tpl-root", "frame", null, ["src-tpl-box", "src-tpl-other"], { name: "tpl-root" }), node("src-tpl-box", "rect", "src-tpl-root", [], { name: "tpl-box" }), node("src-tpl-other", "rect", "src-tpl-root", [], { name: "tpl-other" })];
  const document: Document = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [
        { id: parseId("page"), name: "Page", ordered_root_ids: [parseId("src-tpl-root")], nodes: source },
        // The copy stands on another page, which the follow did not look at.
        { id: parseId("other"), name: "Other", ordered_root_ids: [], nodes: [] },
      ],
    },
    tokens: [], components: [component],
  };
  const store = createFollowingStore({ document });
  const made = store.applyBatch({ expected_revision: 1, operations: [
    { kind: "CreateInstance", id: parseId("copy"), component_id: parseId("card"), page_id: parseId("other"), geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 } },
    { kind: "SetOverride", instance_id: parseId("copy"), key: "tpl-box.paint", value: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } },
  ] as Operation[] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

describe("a component that copies hold back", () => {
  it("says why it waits when a layer with a copy's own value is deleted from the source", () => {
    const store = start();
    const done = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteNode", id: parseId("src-tpl-box") }] });
    expect(done.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((item) => item.id.value)).toEqual(["src-tpl-root", "src-tpl-other"]);
    expect(store.getDocument().components[0]!.nodes).toHaveLength(3);
    expect(store.followWaiting).toEqual([{ component: parseId("card"), reason: "in-use: override tpl-box.paint" }]);
  });
});
