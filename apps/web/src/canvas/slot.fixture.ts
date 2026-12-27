import { expect } from "vitest";
import { DocumentStore, type Document } from "@layouthero/core";
import { createComponentFromNodeCommand, createInstanceCommand } from "./componentCommand.ts";
import { makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

/** A component made from a card with a title and a frame of actions, and one instance of it. */
export function cardFromLayers(): { document: Document; componentId: string; instanceId: string } {
  const card = makeNode("card", "frame", null, { children: [{ value: "title" }, { value: "actions" }], geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 } });
  const title = makeNode("title", "rect", "card", { name: "Title", geometry: { x: 10, y: 10, width: 80, height: 20, rotation: 0 } });
  const actions = makeNode("actions", "frame", "card", { name: "Actions", geometry: { x: 10, y: 60, width: 180, height: 40, rotation: 0 } });
  const store = new DocumentStore({ document: makeDsDoc({ components: [], nodes: [card, title, actions] }) });
  const made = createComponentFromNodeCommand({ document: store.getDocument(), pageId: "page-1", sourceNodeId: "card", name: "Card" });
  if (!made.ok || !made.componentId) throw new Error("no component");
  expect(store.applyBatch(made.batch)).toMatchObject({ ok: true });
  const placed = createInstanceCommand({ document: store.getDocument(), pageId: "page-1", componentId: made.componentId });
  if (!placed.ok || !placed.instanceId) throw new Error("no instance");
  expect(store.applyBatch(placed.batch)).toMatchObject({ ok: true });
  return { document: store.getDocument(), componentId: made.componentId, instanceId: placed.instanceId };
}
