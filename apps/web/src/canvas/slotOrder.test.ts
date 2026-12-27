import { describe, expect, it } from "vitest";
import { DocumentStore, validateStrict, type Component, type Document } from "@layouthero/core";
import { reparentCommand, resolveDropTarget, stackCommand, type HierarchyResult } from "./hierarchyCommand.ts";
import { buttonComponent, cardComponent, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

/** A card with two slots and, in its instance, two layers for each, in the order a1 b1 a2 b2. */
function doc(): Document {
  const card: Component = cardComponent();
  card.nodes[0]!.children.push({ value: "card-foot" });
  card.nodes.push(makeNode("card-foot", "frame", "card-root"));
  card.slots = [
    { id: "a", name: "A", node_id: { value: "card-body" }, allowed_kinds: ["rect"] },
    { id: "b", name: "B", node_id: { value: "card-foot" }, allowed_kinds: ["rect"] },
  ];
  const base = makeDsDoc({ components: [buttonComponent(), card] });
  const page = base.manifest.pages[0]!;
  const instance = page.nodes.find((n) => n.id.value === "inst-card-1")!;
  for (const id of ["a1", "b1", "a2", "b2"]) {
    page.nodes.push(makeNode(id, "rect", "inst-card-1", { geometry: { x: 3, y: 4, width: 10, height: 10, rotation: 0 } }));
    if (id.startsWith("b")) page.nodes.at(-1)!.slot = "b";
    instance.children.push({ value: id });
  }
  return { ...base, required_features: ["components.slots.2"] };
}

function apply(document: Document, built: HierarchyResult) {
  expect(built).toMatchObject({ ok: true });
  if (!built.ok) throw new Error(built.message);
  const store = new DocumentStore({ document });
  if (built.batch.operations.length > 0) expect(store.applyBatch(built.batch)).toMatchObject({ ok: true });
  const after = store.getDocument();
  expect(validateStrict(after).ok).toBe(true);
  const page = after.manifest.pages[0]!;
  const node = (id: string) => page.nodes.find((n) => n.id.value === id)!;
  return { node, order: node("inst-card-1").children.map((c) => c.value) };
}

const drag = (document: Document, id: string, target: string, zone: "before" | "after") => {
  const resolved = resolveDropTarget(document.manifest.pages[0]!, [id], target, zone);
  if (!resolved.ok) throw new Error(resolved.message);
  return reparentCommand({ document, pageId: "page-1", ids: [id], parentId: resolved.target.parentId, index: resolved.target.index });
};

describe("C065: reorder items of a slot", () => {
  it("drags a layer within its instance without touching where it stands", () => {
    const d = doc();
    const { order, node } = apply(d, drag(d, "a2", "a1", "before"));
    expect(order).toEqual(["a2", "a1", "b1", "b2"]);
    expect(node("a2").geometry).toMatchObject({ x: 3, y: 4 });
    expect(node("a2").slot).toBeUndefined();
  });

  it("keeps the slot at the edge of it, and takes the neighbour's among the rows of another slot", () => {
    const d = doc();
    expect(apply(d, drag(d, "a1", "b1", "after")).node("a1").slot).toBeUndefined();
    const moved = apply(d, drag(d, "a1", "b2", "after"));
    expect(moved.order).toEqual(["b1", "a2", "b2", "a1"]);
    expect(moved.node("a1").slot).toBe("b");
    expect(apply(d, drag(d, "b2", "a1", "before")).node("b2").slot).toBeUndefined();
  });

  it("still takes no layer from outside an instance", () => {
    const d = doc();
    d.manifest.pages[0]!.nodes.push(makeNode("loose", "rect"));
    d.manifest.pages[0]!.ordered_root_ids.push({ value: "loose" });
    expect(drag(d, "loose", "a1", "before")).toMatchObject({ ok: false });
  });

  it("stacks a layer among the content of its own slot", () => {
    const d = doc();
    const forward = apply(d, stackCommand({ document: d, pageId: "page-1", selection: ["a1"], move: "forward" }));
    // The layers of the other slot keep their order.
    expect(forward.order).toEqual(["b1", "a2", "a1", "b2"]);
    const back = apply(d, stackCommand({ document: d, pageId: "page-1", selection: ["b2"], move: "back" }));
    expect(back.order).toEqual(["a1", "b2", "b1", "a2"]);
    expect(stackCommand({ document: d, pageId: "page-1", selection: ["a2"], move: "front" })).toMatchObject({ ok: false });
  });
});
