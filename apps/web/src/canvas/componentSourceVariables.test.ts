// V5-F05: a component made from a layer with variables is built from what is stored, not from what is seen.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, resolveInstance, type Document, type Node, type Operation, type Token } from "@layouthero/core";
import { shownDocument } from "./boundValues.ts";
import { createComponentFromNodeCommand, createInstanceCommand } from "./componentCommand.ts";
import { sourcesAt } from "./componentSourceCommand.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const tokens: Token[] = [
  { id: parseId("w"), name: "w", kind: { kind: "number" }, value: 240, alias: null },
  { id: parseId("words"), name: "words", kind: { kind: "text" }, value: "From a variable", alias: null },
];
const runs = [{ start: 0, end: 2, italic: true }];

function opened(): DocumentStore {
  const card = node("card", { children: [parseId("title")], token_bindings: { width: parseId("w") } });
  const title = node("title", {
    kind: "text", parent_id: parseId("card"), token_bindings: { characters: parseId("words") },
    text: { characters: "Own words", font_size: 16, font_id: "inter-regular-4.0", runs },
  });
  const document: Document = {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes: [card, title], ordered_root_ids: [parseId("card")] }], active_branch: null, revision: 1 },
    tokens, components: [],
  };
  return new DocumentStore({ document });
}

const shown = (store: DocumentStore) => shownDocument(store.getDocument() as Document);

function made(): { store: DocumentStore; componentId: string } {
  const store = opened();
  const built = createComponentFromNodeCommand({ document: shown(store), pageId: "page", sourceNodeId: "card", name: "Card" });
  if (!built.ok) throw new Error(built.message);
  const applied = store.applyBatch(built.batch);
  if (!applied.ok) throw new Error(applied.error.message);
  return { store, componentId: built.componentId };
}

const change = (store: DocumentStore, operation: Operation) => {
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
  if (!applied.ok) throw new Error(applied.error.message);
};

describe("a component made from layers with variables", () => {
  it("holds what the source layers store, the formatted ranges too", () => {
    const { store } = made();
    const [root, title] = store.getDocument().components[0]!.nodes;
    expect(root!.geometry.width).toBe(100);
    expect(title!.text).toMatchObject({ characters: "Own words", runs });
  });

  it("does not differ from its source after a variable changes", () => {
    const { store } = made();
    expect(sourcesAt(shown(store), "page", "card")[0]!.differs).toBe(false);
    change(store, { kind: "UpdateToken", id: parseId("w"), patch: { value: 300 } });
    expect(sourcesAt(shown(store), "page", "card")[0]!.differs).toBe(false);
  });

  it("is placed at the size its variable gives", () => {
    const { store, componentId } = made();
    const built = createInstanceCommand({ document: shown(store), pageId: "page", componentId });
    if (!built.ok) throw new Error(built.message);
    const applied = store.applyBatch(built.batch);
    expect(applied.ok ? "" : applied.error.message).toBe("");
    const instance = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === built.instanceId)!;
    expect(instance.geometry.width).toBe(240);
    expect(resolveInstance(store.getDocument() as Document, instance).resolved_nodes[0]!.node.geometry.width).toBe(240);
  });
});
