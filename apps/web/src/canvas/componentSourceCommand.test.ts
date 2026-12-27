import { describe, expect, it } from "vitest";
import { DocumentStore, componentSource, parseId, type Document, type Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { canvasMenuItems } from "../editor/CanvasMenu.tsx";
import { buildEditorCommands, type EditorCommandActions, type EditorCommandContext } from "../editor/commands.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { createComponentFromNodeCommand, setComponentFillTokenCommand, updateComponentCommand } from "./componentCommand.ts";
import { editableCopyCommand, sourcesAt, updateFromSourceCommand } from "./componentSourceCommand.ts";

const start = () =>
  new DocumentStore({
    document: documentOf("Source", [[
      layer("frame", "outer", [0, 0, 400, 400]),
      layer("frame", "card", [10, 10, 200, 100], { inside: "outer", rgb: [1, 2, 3] }),
      layer("text", "title", [0, 0, 100, 20], { inside: "card", ...words("Hello") }),
    ]], [], [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: { r: 9, g: 9, b: 9, a: 255 }, alias: null }]),
  });
const doc = (store: DocumentStore) => store.getDocument() as Document;
const run = (store: DocumentStore, ...operations: Operation[]) => {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
};
const make = (store: DocumentStore, name: string): string => {
  const built = createComponentFromNodeCommand({ document: doc(store), pageId: "page-1", sourceNodeId: "card", name });
  if (!built.ok) throw new Error(built.message);
  run(store, ...built.batch.operations);
  return built.componentId!;
};
const at = (store: DocumentStore, id: string) => sourcesAt(doc(store), "page-1", id);
const wider: Operation = { kind: "UpdateNode", id: parseId("card"), patch: { geometry: { x: 10, y: 10, width: 260, height: 100, rotation: 0 } } };

describe("the source of a component, commands", () => {
  setLocale("en");

  it("is found from the source and from a layer in it, not from outside", () => {
    const store = start();
    make(store, "Card");
    expect(at(store, "card")).toMatchObject([{ whole: true, differs: false, instances: 0 }]);
    expect(at(store, "title")).toMatchObject([{ whole: false }]);
    expect(at(store, "outer")).toEqual([]);
  });

  it("a component of a layer that fills its frame is as large as the layer is drawn, and stays so", () => {
    const store = start();
    run(store, { kind: "UpdateNode", id: parseId("card"), patch: { size_mode: ["fill", "hug"] } });
    const built = createComponentFromNodeCommand({ document: doc(store), pageId: "page-1", sourceNodeId: "card", drawn: { width: 380, height: 64 }, name: "Card" });
    if (!built.ok) throw new Error(built.message);
    run(store, ...built.batch.operations);
    const size = () => {
      const component = doc(store).components[0]!;
      const { width, height } = component.nodes.find((node) => node.id.value === component.root_node_id.value)!.geometry;
      return [width, height];
    };
    expect(size()).toEqual([380, 64]);
    // The size the source stores says nothing: it is no change to take over.
    expect(at(store, "card")).toMatchObject([{ whole: true, differs: false }]);
    run(store, { kind: "UpdateNode", id: parseId("title"), patch: { name: "Heading" } });
    const update = updateFromSourceCommand(doc(store), [built.componentId!]);
    if (!update.ok) throw new Error(update.message);
    run(store, ...update.batch.operations);
    expect(size()).toEqual([380, 64]);
    // A side of its own is the one the layer stores.
    run(store, { kind: "UpdateNode", id: parseId("card"), patch: { size_mode: ["fixed", "hug"] } });
    const fixed = createComponentFromNodeCommand({ document: doc(store), pageId: "page-1", sourceNodeId: "card", drawn: { width: 380, height: 64 }, name: "Fixed" });
    expect(fixed.ok && fixed.batch.operations[0]).toMatchObject({ component: { nodes: [{ geometry: { width: 200, height: 64 } }, {}] } });
  });

  it("updates all components of one source in one batch, and says when there is nothing to do", () => {
    const store = start();
    const ids = [make(store, "Card"), make(store, "Tile")];
    expect(updateFromSourceCommand(doc(store), ids)).toEqual({ ok: false, message: "The component already has everything in its source." });
    run(store, wider);
    const built = updateFromSourceCommand(doc(store), ids);
    if (!built.ok) throw new Error(built.message);
    expect(built.batch.operations).toHaveLength(2);
    run(store, ...built.batch.operations);
    expect(at(store, "card").map(({ differs }) => differs)).toEqual([false, false]);
  });

  it("refuses under a pinned version and inside a locked layer, with what to do", () => {
    const store = start();
    const id = make(store, "Card");
    run(store, wider, { kind: "UpdateNode", id: parseId("outer"), patch: { locked: true } });
    expect(updateFromSourceCommand(doc(store), [id])).toEqual({ ok: false, message: "The layer “outer” is locked. Unlock it to update the component “Card”." });
    run(store, { kind: "PublishLibraryRelease", version: "v1" }, { kind: "PinLibraryRelease", version: "v1" });
    for (const built of [updateFromSourceCommand(doc(store), [id]), editableCopyCommand(doc(store), doc(store).manifest.pages[0]!, doc(store).components[0]!, { x: 0, y: 0 })]) {
      expect(built).toEqual({ ok: false, message: "The project shows the published library version v1, so the component “Card” would not change. Unpin that version in the library and try again." });
    }
  });

  it("puts locked layers of a component on the page with their locks", () => {
    const store = start();
    const id = make(store, "Card");
    run(store, { kind: "UpdateNode", id: parseId("title"), patch: { locked: true } });
    const built = updateFromSourceCommand(doc(store), [id]);
    if (!built.ok) throw new Error(built.message);
    run(store, ...built.batch.operations, { kind: "UpdateNode", id: parseId("title"), patch: { locked: false } }, { kind: "DeleteNode", id: parseId("card") });
    const component = doc(store).components[0]!;
    const laid = editableCopyCommand(doc(store), doc(store).manifest.pages[0]!, component, { x: 500, y: 20 });
    if (!laid.ok) throw new Error(laid.message);
    run(store, ...laid.batch.operations);
    expect(componentSource(doc(store), component)?.root).toMatchObject({ id: { value: laid.rootId }, geometry: { x: 500, y: 20 } });
    expect(at(store, laid.rootId)).toMatchObject([{ differs: false }]);
  });

  it("takes a change of the component over to the source, but not over a change that waits there", () => {
    const store = start();
    const id = make(store, "Card");
    const token = setComponentFillTokenCommand({ document: doc(store), componentId: id, tokenId: "brand" });
    if (!token.ok) throw new Error(token.message);
    run(store, ...token.batch.operations);
    expect(at(store, "card")).toMatchObject([{ differs: false }]);

    run(store, { kind: "UpdateNode", id: parseId("title"), patch: { visible: false } }, { kind: "SetStyle", id: parseId("title"), paint: { kind: "solid", r: 7, g: 7, b: 7, a: 255 } });
    const title = doc(store).components[0]!.nodes[1]!;
    const change = updateComponentCommand({ document: doc(store), id, patch: { node_patches: [{ id: title.id, patch: { paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, size_mode: ["hug", "fixed"] } }] } });
    if (!change.ok) throw new Error(change.message);
    run(store, ...change.batch.operations);
    const own = doc(store).manifest.pages[0]!.nodes.find(({ id: of }) => of.value === "title")!;
    expect(own).toMatchObject({ visible: false, paint: { r: 7 }, size_mode: ["hug", "fixed"] });

    // A locked layer takes nothing, and does not stop the change of the component.
    run(store, { kind: "UpdateNode", id: parseId("card"), patch: { locked: true } });
    const again = updateComponentCommand({ document: doc(store), id, patch: { node_patches: [{ id: title.id, patch: { size_mode: ["fixed", "fixed"] } }] } });
    expect(again.ok && again.batch.operations.map(({ kind }) => kind)).toEqual(["UpdateComponent"]);
  });

  it("has its commands in the palette and in the menu of the canvas, which also says that all is up to date", () => {
    const ctx = { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 1, canvasReady: true, tool: "select" } satisfies EditorCommandContext;
    const actions = { updateComponent: () => {}, editComponent: () => {} } as unknown as EditorCommandActions;
    const menu = (extra: Partial<EditorCommandContext>) =>
      canvasMenuItems(buildEditorCommands({ ...ctx, ...extra }, actions), 1).filter(({ id }) => /-component$/.test(id)).map(({ label, disabled }) => [label, disabled]);
    expect(menu({ componentSource: "differs" })).toEqual([["Update component", false]]);
    expect(menu({ componentSource: "same" })).toEqual([["Component is up to date", true]]);
    expect(menu({ componentSource: null })).toEqual([]);
    expect(menu({ selectionIsInstance: true })).toEqual([["Edit component", false]]);
    const palette = buildEditorCommands({ ...ctx, componentSource: null }, actions);
    expect(palette.find(({ id }) => id === "update-component")).toMatchObject({ available: false, unavailableReason: "This layer is not the source of a component." });
    expect(palette.find(({ id }) => id === "edit-component")).toMatchObject({ available: false, unavailableReason: "Select an instance of a component for this." });
  });
});
