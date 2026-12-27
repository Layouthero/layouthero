import { describe, expect, it } from "vitest";
import { canonicalJson, DocumentStore, resolveInstanceSlots, validateStrict, type Document, type Operation } from "@layouthero/core";
import { createInstanceCommand } from "./componentCommand.ts";
import { makeNode } from "./dsUi.fixture.tsx";
import { cardFromLayers } from "./slot.fixture.ts";
import { makeSlotCommand, newlyMarked, slotOfLayer, slotsOperation, sourcesAround } from "./slotSourceCommand.ts";

function run(document: Document, operations: Operation[]) {
  const store = new DocumentStore({ document });
  expect(store.applyBatch({ expected_revision: document.manifest.revision, operations })).toMatchObject({ ok: true });
  expect(validateStrict(store.getDocument()).ok).toBe(true);
  return store;
}

const slotsOf = (document: Document, instanceId: string) =>
  resolveInstanceSlots(document, document.manifest.pages[0]!.nodes.find((n) => n.id.value === instanceId)!).slots;

describe("C061: a slot from a frame or a selection", () => {
  it("turns a frame of the source into a slot that takes everything", () => {
    const { document, componentId, instanceId } = cardFromLayers();
    const made = makeSlotCommand({ document, pageId: "page-1", componentId, ids: ["actions"], wrap: false });
    if (!made.ok) throw new Error(made.message);
    expect(made.name).toBe("Actions");
    const after = run(document, made.operations);
    expect(slotsOf(after.getDocument(), instanceId)).toMatchObject([{ name: "Actions" }]);
    expect(slotsOf(after.getDocument(), instanceId)[0]!.id).toBeTruthy();
    const component = after.getDocument().components[0]!;
    expect(slotOfLayer(after.getDocument(), component, "actions")?.slot.name).toBe("Actions");
    after.undo();
    expect(canonicalJson(after.getDocument().components)).toBe(canonicalJson(document.components));
  });

  it("wraps a layer in a frame and makes that the slot, keeping the layer's id and place, in one undo step", () => {
    const { document, componentId, instanceId } = cardFromLayers();
    const made = makeSlotCommand({ document, pageId: "page-1", componentId, ids: ["title"], wrap: true });
    if (!made.ok) throw new Error(made.message);
    const after = run(document, made.operations);
    const page = after.getDocument().manifest.pages[0]!;
    const frame = page.nodes.find((n) => n.id.value === made.frameId)!;
    expect(frame.children.map((c) => c.value)).toEqual(["title"]);
    expect(frame.parent_id?.value).toBe("card");
    expect(slotsOf(after.getDocument(), instanceId)).toMatchObject([{ name: frame.name }]);
    after.undo();
    expect(canonicalJson(after.getDocument().components)).toBe(canonicalJson(document.components));
    expect(after.getDocument().manifest.pages[0]!.nodes.some((n) => n.id.value === made.frameId)).toBe(false);
  });

  it("adds a second slot beside the first", () => {
    const { document, componentId, instanceId } = cardFromLayers();
    const first = makeSlotCommand({ document, pageId: "page-1", componentId, ids: ["actions"], wrap: false });
    if (!first.ok) throw new Error(first.message);
    const one = run(document, first.operations).getDocument();
    const second = makeSlotCommand({ document: one, pageId: "page-1", componentId, ids: ["title"], wrap: true });
    if (!second.ok) throw new Error(second.message);
    expect(slotsOf(run(one, second.operations).getDocument(), instanceId)).toHaveLength(2);
  });

  it("offers nothing outside a source", () => {
    const { document } = cardFromLayers();
    expect(sourcesAround(document, "page-1", ["title", "actions"])).toHaveLength(1);
    expect(sourcesAround(document, "page-1", ["title", "nowhere"])).toHaveLength(0);
  });

  it("counts the instances that narrower rules would mark", () => {
    const { document, componentId, instanceId } = cardFromLayers();
    const made = makeSlotCommand({ document, pageId: "page-1", componentId, ids: ["actions"], wrap: false });
    if (!made.ok) throw new Error(made.message);
    const store = run(document, made.operations);
    const slot = store.getDocument().components[0]!.slots![0]!;
    const filled = createInstanceCommand({ document: store.getDocument(), pageId: "page-1", componentId, parentId: instanceId, slot: slot.id });
    // A component cannot go into its own slot, so a plain layer is put there.
    expect(filled.ok).toBe(true);
    store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "CreateNode", page_id: { value: "page-1" }, node: makeNode("mine", "rect", instanceId) }],
    });
    const full = store.getDocument();
    const component = full.components[0]!;
    expect(newlyMarked(full, componentId, [slotsOperation(component, [{ ...slot, allowed_kinds: ["text"] }])])).toBe(1);
    expect(newlyMarked(full, componentId, [slotsOperation(component, [{ ...slot, max: 5 }])])).toBe(0);
  });
});
