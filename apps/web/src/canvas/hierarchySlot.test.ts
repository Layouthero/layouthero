// Grouping and ungrouping what is in a slot keeps it in that slot.
import { describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseDocumentJson, type Document } from "@layouthero/core";
import cases from "../../../../packages/core/src/__fixtures__/slot-cases.json";
import { groupSelectionCommand, ungroupSelectionCommand } from "./hierarchyCommand";

/** The second slot of the card takes groups and rectangles, and two layers at most. It holds two. */
function start() {
  const raw = structuredClone(cases.document) as unknown as { components: Array<{ id: string; slots?: Array<{ allowed_kinds: string[]; allowed_components?: string[] }> }> };
  const actions = raw.components.find((component) => component.id === "card")!.slots![1]!;
  actions.allowed_kinds = ["rect", "group", "frame"];
  delete actions.allowed_components;
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw parsed.error;
  return new DocumentStore({ document: parsed.value, defaultActor: createOwnerActor("owner-1") });
}

const layer = (store: DocumentStore, id: string) => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;

function run(store: DocumentStore, command: typeof groupSelectionCommand | typeof ungroupSelectionCommand, selection: string[]) {
  const document = store.getDocument() as Document;
  const made = command({ document, pageId: document.manifest.pages[0]!.id.value, selection, makeId: () => "made" } as Parameters<typeof groupSelectionCommand>[0]);
  if (!made.ok) throw new Error(made.message);
  const applied = store.applyBatch(made.batch);
  expect(applied.ok ? "" : applied.error.message).toBe("");
}

describe("group and ungroup in a slot", () => {
  it("makes the group in the slot the layers are in, also when that slot is full", () => {
    const store = start();
    run(store, groupSelectionCommand, ["buy", "save"]);
    expect(layer(store, "made").slot).toBe("actions");
    expect(layer(store, "made").parent_id?.value).toBe("mine");
    expect(layer(store, "made").children.map((child) => child.value)).toEqual(["buy", "save"]);
  });

  it("leaves what was in the group in that slot", () => {
    const store = start();
    run(store, groupSelectionCommand, ["buy", "save"]);
    run(store, ungroupSelectionCommand, ["made"]);
    expect(["buy", "save"].map((id) => [layer(store, id).parent_id?.value, layer(store, id).slot])).toEqual([["mine", "actions"], ["mine", "actions"]]);
  });
});
