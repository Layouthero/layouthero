// V5-F10: the changes of properties that the editor makes, on a component with its source on the page.
import { describe, expect, it } from "vitest";
import { DocumentStore, componentSource, parseId, propertyKey, resolveInstance, type Component, type Document, type Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { createComponentFromNodeCommand, createInstanceCommand } from "./componentCommand.ts";
import { sourcesAt } from "./componentSourceCommand.ts";
import { addChoice, addProperty, attachProperty, detachProperty, drivenBy, fieldsOf, moveProperty, removeProperty, renameChoice, renameProperty, templateLayerOf } from "./componentPropertyEdits.ts";

function start() {
  setLocale("en");
  const store = new DocumentStore({
    document: documentOf("Props", [[
      layer("frame", "card", [10, 10, 200, 100]),
      layer("text", "title", [0, 0, 100, 20], { inside: "card", ...words("Hello") }),
      layer("text", "note", [0, 30, 100, 20], { inside: "card", ...words("World") }),
      layer("rect", "badge", [0, 60, 20, 20], { inside: "card", rgb: [200, 0, 0] }),
    ]]),
  });
  const run = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const doc = () => store.getDocument() as Document;
  const made = createComponentFromNodeCommand({ document: doc(), pageId: "page-1", sourceNodeId: "card", name: "Card" });
  if (!made.ok) throw new Error(made.message);
  run(made.batch.operations);
  const component = (): Component => doc().components.find((item) => item.id.value === made.componentId)!;
  const inside = (id: string) => templateLayerOf(doc(), component(), id)!;
  const source = (id: string) => doc().manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
  const insert = () => {
    const built = createInstanceCommand({ document: doc(), pageId: "page-1", componentId: made.componentId!, geometry: { x: 300, y: 10, width: 200, height: 100, rotation: 0 } });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    return built.instanceId!;
  };
  const drawn = (instanceId: string, layerId: string) => {
    const node = source(instanceId);
    return resolveInstance(doc(), node).resolved_nodes.find((item) => item.template_node_id.value === inside(layerId).id.value)!.node;
  };
  const differs = () => sourcesAt(doc(), "page-1", "card")[0]!.differs;
  return { store, run, doc, component, inside, source, insert, drawn, differs };
}

describe("properties made in the editor", () => {
  it("offers each layer what it can give", () => {
    const { component, inside } = start();
    expect(fieldsOf(component(), inside("title"))).toEqual(["text.characters", "visible"]);
    expect(fieldsOf(component(), inside("badge"))).toEqual(["visible"]);
    expect(fieldsOf(component(), inside("card"))).toEqual([]);
  });

  it("adds a property named after the layer, and nothing changes on the canvas", () => {
    const { run, doc, component, inside, differs } = start();
    run(addProperty(doc(), component(), inside("title"), "text"));
    run(addProperty(doc(), component(), inside("badge"), "boolean"));
    run(addProperty(doc(), component(), inside("note"), "select"));
    expect(component().properties).toMatchObject([
      { name: "title", type: "text", default: "Hello" },
      { name: "badge", type: "boolean", default: true },
      { name: "note", type: "select", default: "World", options: ["World"] },
    ]);
    expect(new Set(component().properties!.map(propertyKey)).size).toBe(3);
    expect(differs()).toBe(false);
  });

  it("gives an attached layer the value of the property, in the component and in its source", () => {
    const { run, doc, component, inside, source, differs } = start();
    run(addProperty(doc(), component(), inside("title"), "text"));
    const key = propertyKey(component().properties![0]!);
    run(attachProperty(doc(), component(), key, inside("note").id.value, "text.characters"));
    expect(inside("note").text!.characters).toBe("Hello");
    expect(source("note").text!.characters).toBe("Hello");
    expect(differs()).toBe(false);
    expect(drivenBy(component(), inside("note").id.value, "text.characters")?.name).toBe("title");
    run(detachProperty(doc(), component(), key, inside("note").id.value, "text.characters"));
    expect(drivenBy(component(), inside("note").id.value, "text.characters")).toBeUndefined();
  });

  it("renames without touching a value, and moves in the list", () => {
    const { run, doc, component, inside, insert, source, drawn } = start();
    run(addProperty(doc(), component(), inside("title"), "text"));
    run(addProperty(doc(), component(), inside("badge"), "boolean"));
    const [title, badge] = component().properties!.map(propertyKey);
    const id = insert();
    run([{ kind: "SetOverride", instance_id: parseId(id), key: title!, value: "Mine" }]);
    run(renameProperty(doc(), component(), title!, "Heading text"));
    run(moveProperty(doc(), component(), badge!, -1));
    expect(component().properties!.map((property) => property.name)).toEqual(["badge", "Heading text"]);
    expect(source(id).overrides).toEqual({ [title!]: "Mine" });
    expect(drawn(id, "title").text!.characters).toBe("Mine");
    expect(moveProperty(doc(), component(), badge!, -1)).toEqual([]);
  });

  it("renames a choice together with the values of the instances that have it", () => {
    const { store, run, doc, component, inside, insert, source, drawn } = start();
    run(addProperty(doc(), component(), inside("note"), "select"));
    const key = propertyKey(component().properties![0]!);
    run(addChoice(doc(), component(), key, "Bold"));
    const id = insert();
    run([{ kind: "SetOverride", instance_id: parseId(id), key, value: "Bold" }]);
    const before = store.getRevision();
    run(renameChoice(doc(), component(), key, "Bold", "Loud"));
    expect(component().properties![0]!.options).toEqual(["World", "Loud"]);
    expect(source(id).overrides).toEqual({ [key]: "Loud" });
    expect(drawn(id, "note").text!.characters).toBe("Loud");
    // One step back takes both.
    expect(store.getRevision()).toBe(before + 1);
    store.undo();
    expect(source(id).overrides).toEqual({ [key]: "Bold" });
    expect(component().properties![0]!.options).toEqual(["World", "Bold"]);
  });

  it("renames a choice in the instances inside other components too, locked ones as well", () => {
    const { store, run, doc, component, inside, insert, source } = start();
    run(addProperty(doc(), component(), inside("note"), "select"));
    const key = propertyKey(component().properties![0]!);
    run(addChoice(doc(), component(), key, "Bold"));
    // A shelf that holds two instances, one of them locked, becomes a component itself.
    run([{ kind: "CreateNode", page_id: parseId("page-1"), node: layer("frame", "shelf", [0, 300, 600, 120]) }]);
    const [free, locked] = [insert(), insert()];
    for (const id of [free, locked]) {
      run([
        { kind: "MoveNode", id: parseId(id), parent_id: parseId("shelf") },
        { kind: "SetOverride", instance_id: parseId(id), key, value: "Bold" },
      ]);
    }
    run([{ kind: "UpdateNode", page_id: parseId("page-1"), id: parseId(locked), patch: { locked: true } }]);
    const made = createComponentFromNodeCommand({ document: doc(), pageId: "page-1", sourceNodeId: "shelf", name: "Shelf" });
    if (!made.ok) throw new Error(made.message);
    run(made.batch.operations);
    const held = () => doc().components.find((item) => item.id.value === made.componentId)!.nodes.filter((node) => node.kind === "instance").map((node) => node.overrides);
    expect(held()).toEqual([{ [key]: "Bold" }, { [key]: "Bold" }]);

    const before = store.getRevision();
    run(renameChoice(doc(), component(), key, "Bold", "Loud"));
    expect(held()).toEqual([{ [key]: "Loud" }, { [key]: "Loud" }]);
    expect([source(free).overrides, source(locked).overrides]).toEqual([{ [key]: "Loud" }, { [key]: "Loud" }]);
    expect(store.getRevision()).toBe(before + 1);
    store.undo();
    expect(held()).toEqual([{ [key]: "Bold" }, { [key]: "Bold" }]);
    expect([source(free).overrides, source(locked).overrides]).toEqual([{ [key]: "Bold" }, { [key]: "Bold" }]);
  });

  it("renames the default choice, in the layer and in its source too", () => {
    const { run, doc, component, inside, source, differs } = start();
    run(addProperty(doc(), component(), inside("note"), "select"));
    const key = propertyKey(component().properties![0]!);
    run(renameChoice(doc(), component(), key, "World", "Earth"));
    expect(component().properties![0]).toMatchObject({ default: "Earth", options: ["Earth"] });
    expect(inside("note").text!.characters).toBe("Earth");
    expect(source("note").text!.characters).toBe("Earth");
    expect(differs()).toBe(false);
  });

  it("cannot remove a property in use without being told to", () => {
    const { store, run, doc, component, inside, insert } = start();
    run(addProperty(doc(), component(), inside("title"), "text"));
    const key = propertyKey(component().properties![0]!);
    const id = insert();
    run([{ kind: "SetOverride", instance_id: parseId(id), key, value: "Mine" }]);
    const operations = removeProperty(doc(), component(), key);
    const refused = store.applyBatch({ expected_revision: store.getRevision(), operations });
    expect(refused.ok ? "" : JSON.stringify(refused.error.details)).toContain('"losses"');
    expect(componentSource(doc(), component())).toBeTruthy();
    expect(component().properties).toHaveLength(1);
  });
});
