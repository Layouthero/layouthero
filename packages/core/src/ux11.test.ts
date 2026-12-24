import { describe, expect, it } from "vitest";
import { DocumentStore, PINNED_FONT_ID, parseId, resolveInstance, type Component, type Document, type Node } from "./index";
import { baseDoc, makeNode } from "./ds-components.fixture";

/** UX11 core guarantees behind the button scenario: variants, overrides, shared colour, cycles. */
function button(): Component {
  const root = makeNode("b-root", "frame", null, {
    children: [parseId("b-label")],
    paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 },
    token_bindings: { fill: parseId("tok-brand") },
  });
  const label = makeNode("b-label", "text", "b-root", {
    name: "Label",
    text: { characters: "Kup", font_size: 14, font_id: PINNED_FONT_ID },
  });
  return {
    id: parseId("comp-btn"),
    name: "Button",
    root_node_id: parseId("b-root"),
    nodes: [root, label],
    overrides_whitelist: ["b-label.text.characters", "token_bindings.fill", "visible"],
    variant_axes: [{ name: "Wariant", values: ["Podstawowy", "Drugorzędny"], default_value: "Podstawowy" }],
    variants: [
      { combination: { Wariant: "Podstawowy" }, properties: {} },
      { combination: { Wariant: "Drugorzędny" }, properties: { "token_bindings.fill": { token_id: "tok-accent" } } },
    ],
  };
}

function instance(id: string, extra: Partial<Node> = {}): Node {
  return makeNode(id, "instance", null, {
    paint: { kind: "none" },
    component_ref: parseId("comp-btn"),
    variant: { Wariant: "Podstawowy" },
    ...extra,
  });
}

function doc(extraComponents: Component[] = [], nodes: Node[] = [instance("i1")]): Document {
  const d = baseDoc([button(), ...extraComponents], nodes);
  d.tokens = [
    { id: parseId("tok-brand"), name: "Marka", kind: { kind: "color" }, value: { r: 10, g: 20, b: 30, a: 255 }, alias: null },
    { id: parseId("tok-accent"), name: "Akcent", kind: { kind: "color" }, value: { r: 200, g: 210, b: 220, a: 255 }, alias: null },
  ];
  return d;
}

const apply = (store: DocumentStore, ...operations: Parameters<DocumentStore["applyBatch"]>[0]["operations"]) =>
  store.applyBatch({ expected_revision: store.getRevision(), operations });

/** Document content without the bookkeeping that undo legitimately advances (revision, updated_at). */
const content = (store: DocumentStore): string => {
  const d = JSON.parse(JSON.stringify(store.getDocument())) as Document;
  d.manifest.revision = 0;
  d.manifest.updated_at = "";
  return JSON.stringify(d);
};

const instanceNode = (store: DocumentStore, id = "i1") =>
  store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;

describe("UX11 core: overrides, variants and shared colour", () => {
  it("keeps overrides when the variant changes and resets exactly one override", () => {
    const store = new DocumentStore({ document: doc() });
    const iid = parseId("i1");
    expect(apply(store, { kind: "SetOverride", instance_id: iid, key: "b-label.text.characters", value: "Zapłać" }).ok).toBe(true);
    expect(apply(store, { kind: "SetOverride", instance_id: iid, key: "visible", value: true }).ok).toBe(true);
    expect(apply(store, { kind: "SetInstanceVariant", instance_id: iid, variant: { Wariant: "Drugorzędny" } }).ok).toBe(true);
    expect(instanceNode(store).variant).toEqual({ Wariant: "Drugorzędny" });
    expect(instanceNode(store).overrides).toEqual({ "b-label.text.characters": "Zapłać", visible: true });
    const label = resolveInstance(store.getDocument(), instanceNode(store), "light").resolved_nodes.find((n) => n.template_node_id.value === "b-label")!;
    expect(label.node.text?.characters).toBe("Zapłać");

    const before = content(store);
    const revision = store.getRevision();
    expect(apply(store, { kind: "ResetOverride", instance_id: iid, key: "b-label.text.characters" }).ok).toBe(true);
    expect(store.getRevision()).toBe(revision + 1); // one transaction
    expect(instanceNode(store).overrides).toEqual({ visible: true }); // the other override stays
    expect(store.undo().ok).toBe(true);
    expect(content(store)).toBe(before); // exact values restored
  });

  it("a shared colour token reaches the default and the switched variant on every page", () => {
    const d = doc([], [instance("i1"), instance("i2", { variant: { Wariant: "Drugorzędny" } })]);
    const store = new DocumentStore({ document: d });
    const paint = (id: string) =>
      resolveInstance(store.getDocument(), instanceNode(store, id), "light").resolved_nodes[0]!.effective_paint;
    expect(paint("i1")).toMatchObject({ r: 10, g: 20, b: 30 });
    expect(paint("i2")).toMatchObject({ r: 200, g: 210, b: 220 });
    expect(apply(store, { kind: "UpdateToken", id: parseId("tok-accent"), patch: { value: { r: 1, g: 2, b: 3, a: 255 } } }).ok).toBe(true);
    expect(paint("i2")).toMatchObject({ r: 1, g: 2, b: 3 });
    expect(paint("i1")).toMatchObject({ r: 10, g: 20, b: 30 });
    expect(apply(store, { kind: "UpdateToken", id: parseId("tok-brand"), patch: { value: { r: 9, g: 9, b: 9, a: 255 } } }).ok).toBe(true);
    expect(paint("i1")).toMatchObject({ r: 9, g: 9, b: 9 });
  });

  it("an undefined variant is a diagnostic, not a detach: overrides stay and the default can be restored", () => {
    const d = doc([], [instance("i1", { variant: { Wariant: "Usunięty" }, overrides: { visible: true } })]);
    const store = new DocumentStore({ document: d });
    const resolved = resolveInstance(store.getDocument(), instanceNode(store), "light");
    expect(resolved.diagnostics.map((x) => x.code)).toContain("invalid_variant");
    expect(instanceNode(store).kind).toBe("instance");
    expect(apply(store, { kind: "SetInstanceVariant", instance_id: parseId("i1"), variant: { Wariant: "Podstawowy" } }).ok).toBe(true);
    expect(instanceNode(store).overrides).toEqual({ visible: true });
    expect(resolveInstance(store.getDocument(), instanceNode(store), "light").diagnostics).toEqual([]);
  });

  it("a missing source cannot be created by editing: dangling refs are refused at load and on delete", () => {
    const dangling = doc([], [instance("i1", { component_ref: parseId("ghost") })]);
    expect(() => new DocumentStore({ document: dangling })).toThrow(/Dangling component_ref ghost/);

    const store = new DocumentStore({ document: doc() });
    const before = content(store);
    const revision = store.getRevision();
    const refused = apply(store, { kind: "DeleteComponent", id: parseId("comp-btn") });
    expect(refused.ok).toBe(false);
    expect(store.getRevision()).toBe(revision);
    expect(content(store)).toBe(before);

    // Detach is explicit and keeps the visible layers as plain nodes; undo restores the instance.
    expect(apply(store, { kind: "DeleteComponent", id: parseId("comp-btn"), detach_instances: true }).ok).toBe(true);
    expect(store.getDocument().components).toHaveLength(0);
    expect(instanceNode(store).kind).toBe("frame");
    expect(store.undo().ok).toBe(true);
    expect(content(store)).toBe(before);
  });
});

describe("UX11 core: cyclic component references", () => {
  function nested(id: string, name: string, target: string): Component {
    const root = makeNode(`${id}-root`, "frame", null, { children: [parseId(`${id}-inner`)] });
    const inner = makeNode(`${id}-inner`, "instance", `${id}-root`, { component_ref: parseId(target), paint: { kind: "none" } });
    return { id: parseId(id), name, root_node_id: parseId(`${id}-root`), nodes: [root, inner], overrides_whitelist: [] };
  }
  const plain = (id: string): Component => {
    const root = makeNode(`${id}-root`, "frame");
    return { id: parseId(id), name: id, root_node_id: parseId(`${id}-root`), nodes: [root], overrides_whitelist: [] };
  };

  it("rejects a retarget that closes a cycle before any mutation, accepts an acyclic one", () => {
    // A nests C, B nests A. Pointing A's nested instance at B closes A -> B -> A.
    const store = new DocumentStore({ document: doc([nested("comp-a", "A", "comp-c"), nested("comp-b", "B", "comp-a"), plain("comp-c"), plain("comp-d")]) });
    const before = content(store);
    const revision = store.getRevision();
    const cyc = apply(store, { kind: "UpdateComponent", id: parseId("comp-a"), patch: { node_patches: [{ id: parseId("comp-a-inner"), patch: { component_ref: parseId("comp-b") } }] } });
    expect(cyc.ok).toBe(false);
    if (!cyc.ok) expect(cyc.error.message).toMatch(/component cycle/);
    expect(store.getRevision()).toBe(revision);
    expect(content(store)).toBe(before);

    const fine = apply(store, { kind: "UpdateComponent", id: parseId("comp-a"), patch: { node_patches: [{ id: parseId("comp-a-inner"), patch: { component_ref: parseId("comp-d") } }] } });
    expect(fine.ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(content(store)).toBe(before);
  });
});
