import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { makeNode, textCard } from "./dsUi.fixture.tsx";
import { deleteComponentCommand, deleteComponentPlan } from "./deleteComponent.ts";

const inst = (id: string, comp: string): Node => makeNode(id, "instance", null, { component_ref: parseId(comp), paint: { kind: "none" } });

function docWith(nodes: Node[], components: Document["components"], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Main", nodes, ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id) }],
      active_branch: null, revision: 1, artwork_theme: "light",
    },
    tokens: [], components, ...extra,
  };
}

const apply = (document: Document, built: ReturnType<typeof deleteComponentCommand>) => {
  expect(built.ok).toBe(true);
  if (!built.ok) throw new Error(built.message);
  const store = new DocumentStore({ document });
  const result = store.applyBatch(built.batch);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return store;
};

describe("deleting a component", () => {
  it("plans the instances and the prototype links on them", () => {
    const document = docWith([inst("a", "badge"), inst("b", "badge")], [textCard("badge", "Badge", "New")]);
    document.manifest.pages[0]!.prototype = { links: [{ id: parseId("l1"), source_node_id: parseId("a"), trigger: "click", target_frame_id: parseId("a"), action: "set_variant", variant_change: { instance_node_id: parseId("a"), values: {} } } as never, { id: parseId("l2"), source_node_id: parseId("a"), trigger: "click", target_frame_id: parseId("a") } as never] };
    const plan = deleteComponentPlan(document, "badge");
    expect(plan.kind).toBe("ready");
    if (plan.kind === "ready") {
      expect(plan.instanceIds).toEqual(["a", "b"]);
      // Only the link that changes a variant stops working; the other stays.
      expect(plan.variantLinks).toBe(1);
    }
  });

  it("counts the links by the instance they change, not by the layer that is clicked", () => {
    const document = docWith([inst("a", "badge"), inst("other", "dot"), makeNode("button", "rect", null)], [textCard("badge", "Badge", "New"), textCard("dot", "Dot", "D")]);
    const change = (id: string, source: string, instance: string) => ({ id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId("screen"), action: "set_variant", variant_change: { instance_node_id: parseId(instance), values: {} } }) as never;
    document.manifest.pages[0]!.prototype = { links: [change("l1", "button", "a"), change("l2", "a", "other")] };
    expect(deleteComponentPlan(document, "badge")).toMatchObject({ kind: "ready", variantLinks: 1 });
    document.manifest.pages[0]!.prototype = { links: [change("l1", "button", "a")] };
    expect(deleteComponentPlan(document, "badge")).toMatchObject({ kind: "ready", variantLinks: 1 });
    expect(deleteComponentPlan(document, "dot")).toMatchObject({ kind: "ready", variantLinks: 0 });
  });

  it("refuses while an instance value names it, nested or in a variant rule", () => {
    const host = { ...textCard("host", "Host", "H"), properties: [{ id: "mark", name: "Mark", type: "instance" as const, default: "dot", targets: ["host-mark.component"] }] };
    host.nodes = [...host.nodes, inst("host-mark", "dot")];
    const document = docWith([{ ...inst("use", "host"), overrides: { mark: "badge" } }], [textCard("badge", "Badge", "New"), host]);
    const plan = deleteComponentPlan(document, "badge");
    expect(plan.kind).toBe("refused");
    if (plan.kind === "refused") expect(plan.places).toContainEqual({ kind: "value", layer: "use", scope: "page", page: "Main" });
    const ruled = { ...textCard("ruled", "Ruled", "R"), properties: [{ id: "mark", name: "Mark", type: "instance" as const, default: "dot", targets: ["ruled-mark.component"] }], variants: [{ combination: { tone: "a" }, properties: { mark: "badge" } }] };
    const doc2 = docWith([], [textCard("badge", "Badge", "New"), ruled]);
    expect(deleteComponentPlan(doc2, "badge").kind).toBe("refused");
  });

  it("turns instances into layers and deletes the component, in one undoable step", () => {
    const document = docWith([inst("a", "badge")], [textCard("badge", "Badge", "New")]);
    const store = apply(document, deleteComponentCommand({ document, componentId: "badge", action: "detach-and-delete" }));
    const after = store.getDocument();
    expect(after.components).toEqual([]);
    expect(after.manifest.pages[0]!.nodes[0]!.kind).not.toBe("instance");
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().components).toHaveLength(1);
  });

  it("turns instances into layers without deleting the component", () => {
    const document = docWith([inst("a", "badge")], [textCard("badge", "Badge", "New")]);
    const after = apply(document, deleteComponentCommand({ document, componentId: "badge", action: "detach-only" })).getDocument();
    expect(after.components).toHaveLength(1);
    expect(after.manifest.pages[0]!.nodes[0]!.kind).not.toBe("instance");
  });

  it("swaps the instances and then deletes, in one batch", () => {
    const document = docWith([inst("a", "badge")], [textCard("badge", "Badge", "New"), textCard("other", "Other", "O")]);
    const built = deleteComponentCommand({ document, componentId: "badge", action: "replace", targetComponentId: "other" });
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.batch.operations.map((op) => op.kind)).toEqual(["SwapInstance", "DeleteComponent"]);
    const after = apply(document, built).getDocument();
    expect(after.components.map((c) => c.id.value)).toEqual(["other"]);
    expect(after.manifest.pages[0]!.nodes[0]!.component_ref?.value).toBe("other");
  });

  it("refuses while another component contains it, naming the place", () => {
    const host = { ...textCard("host", "Host", "H"), nodes: [...textCard("host", "Host", "H").nodes, inst("nested", "badge")] };
    const document = docWith([], [textCard("badge", "Badge", "New"), host]);
    const plan = deleteComponentPlan(document, "badge");
    expect(plan.kind).toBe("refused");
    if (plan.kind === "refused") expect(plan.places).toContainEqual({ kind: "inside", by: "Host" });
    expect(deleteComponentCommand({ document, componentId: "badge", action: "detach-and-delete" }).ok).toBe(false);
  });

  it("refuses while a set has it as a member", () => {
    const document = docWith([], [textCard("badge", "Badge", "New")], {
      component_sets: [{ id: parseId("set"), name: "Set", axes: [], members: [{ component_id: parseId("badge"), values: [] }] }],
    });
    const plan = deleteComponentPlan(document, "badge");
    expect(plan.kind).toBe("refused");
    if (plan.kind === "refused") expect(plan.places).toContainEqual({ kind: "set", set: "Set" });
  });

  it("says a component only a pinned release holds is removed by unpinning", () => {
    const document = docWith([], [], {
      library: { releases: [{ version: "v1", components: [textCard("badge", "Badge", "New")], component_sets: [], content_hash: "x", published_at: "2026-01-01T00:00:00Z" } as never], pin: "v1" },
    });
    expect(deleteComponentPlan(document, "badge").kind).toBe("pinned-only");
  });
});
