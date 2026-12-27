import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  componentLayerChanges,
  componentLayerId,
  componentLayersFrom,
  componentLayersFromSource,
  componentSource,
  componentsBySource,
  componentsInUse,
  createMcpToolActor,
  createOwnerActor,
  defaultOverrideKeys,
  editableComponentCopy,
  packArchive,
  parseId,
  planComponentLayers,
  resolveInstance,
  unpackArchive,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "./index";
import { baseDoc, buttonTemplate, cardTemplate, makeNode } from "./ds-components.fixture";

const COMPONENT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const T = (layer: string) => `tpl-0f8fad5b-${layer}`;

const card = (): Node[] => [
  makeNode("card", "frame", null, { name: "Card", children: [parseId("title"), parseId("icon")], geometry: { x: 40, y: 50, width: 200, height: 100, rotation: 0 } }),
  makeNode("title", "text", "card", { name: "Title", text: { characters: "Hello", font_size: 16, font_id: PINNED_FONT_ID } }),
  makeNode("icon", "rect", "card", { name: "Icon" }),
];

function made(layers: Node[] = card()): Component {
  const nodes = componentLayersFrom(COMPONENT, { nodes: layers }, layers[0]!);
  return { id: parseId(COMPONENT), name: "Card", root_node_id: nodes[0]!.id, nodes, overrides_whitelist: defaultOverrideKeys(nodes, nodes[0]!.id.value) };
}

const instance = (id: string, extra: Partial<Node> = {}): Node =>
  makeNode(id, "instance", null, {
    paint: { kind: "none" },
    component_ref: parseId(COMPONENT),
    geometry: { x: 300, y: 0, width: 200, height: 100, rotation: 0 },
    ...extra,
  });

const open = (component: Component = made(), nodes: Node[] = [...card(), instance("one"), instance("two", { overrides: { [`${T("title")}.text.characters`]: "Mine" } })], others: Component[] = []) =>
  new DocumentStore({ document: baseDoc([component, ...others], nodes) });
const run = (store: DocumentStore, ...operations: Operation[]) => store.applyBatch({ expected_revision: store.getRevision(), operations });
const done = (store: DocumentStore, ...operations: Operation[]) => {
  const result = run(store, ...operations);
  if (!result.ok) throw new Error(result.error.message);
};
const doc = (store: DocumentStore) => store.getDocument() as Document;
const component = (store: DocumentStore) => doc(store).components.find((c) => c.id.value === COMPONENT)!;
const layer = (store: DocumentStore, id: string) => doc(store).manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const next = (store: DocumentStore) => componentLayersFromSource(component(store), componentSource(doc(store), component(store))!);
const update = (store: DocumentStore, confirm?: true): Operation => ({ kind: "UpdateComponent", id: parseId(COMPONENT), patch: { nodes: next(store) }, ...(confirm ? { confirm } : {}) });
const shown = (store: DocumentStore, id: string, template: string) =>
  resolveInstance(doc(store), layer(store, id)).resolved_nodes.find((n) => n.template_node_id.value === template)?.node;
const content = (store: DocumentStore) => {
  const copy = JSON.parse(JSON.stringify(doc(store))) as Document;
  copy.manifest.revision = 0;
  copy.manifest.updated_at = "";
  return copy;
};
const unchanged = { added: [], changed: [], removed: [] };

describe("the source of a component follows from the ids", () => {
  it("finds the layers a component was made from, and nothing for a component that came without them", () => {
    const store = open(made(), [...card(), instance("one")], [buttonTemplate()]);
    expect(componentSource(doc(store), component(store))?.root.id.value).toBe("card");
    expect([...componentsBySource(doc(store))].map(([id, list]) => [id, list.map((c) => c.name)])).toEqual([["card", ["Card"]]]);
    done(store, { kind: "DeleteNode", id: parseId("card") });
    expect(componentsBySource(doc(store)).size).toBe(0);
  });

  it("gives long ids their own mark, so two layers do not become one", () => {
    const long = "x".repeat(126);
    expect(componentLayerId(COMPONENT, `${long}a`)).toHaveLength(128);
    expect(componentLayerId(COMPONENT, `${long}a`)).not.toBe(componentLayerId(COMPONENT, `${long}b`));
    const layers = card();
    layers[0]!.id = parseId(`${long}a`);
    layers[1]!.parent_id = layers[2]!.parent_id = parseId(`${long}a`);
    const store = open(made(layers), layers);
    expect(componentSource(doc(store), component(store))?.root.id.value).toBe(`${long}a`);
    const copy = editableComponentCopy(doc(store), component(store))!;
    done(store, { kind: "DeleteNode", id: parseId(`${long}a`) }, ...copy.map((node): Operation => ({ kind: "CreateNode", node: { ...node, children: [] } })));
    expect(next(store).map((n) => n.id.value)).toEqual(component(store).nodes.map((n) => n.id.value));
  });

  it("does not mix up components whose ids begin alike", () => {
    expect(componentLayerId("button-small", "a")).not.toBe(componentLayerId("button-large", "a"));
  });

  it("sees no difference right after it is made, nor when the source is moved, hidden, locked or named", () => {
    const store = open();
    expect(componentLayerChanges(component(store), next(store))).toEqual(unchanged);
    done(store, { kind: "UpdateNode", id: parseId("card"), patch: { name: "Main card", visible: false, locked: true, geometry: { x: 900, y: 900, width: 200, height: 100, rotation: 0 } } });
    expect(componentLayerChanges(component(store), next(store))).toEqual(unchanged);
  });

  it("names what an update adds, changes and removes", () => {
    const store = open();
    done(store,
      { kind: "UpdateNode", id: parseId("title"), patch: { text: { characters: "New", font_size: 20, font_id: PINNED_FONT_ID } } },
      { kind: "DeleteNode", id: parseId("icon") },
      { kind: "CreateNode", node: makeNode("badge", "rect", "card", { name: "Badge" }) },
    );
    expect(componentLayerChanges(component(store), next(store))).toEqual({ added: ["Badge"], changed: ["Card", "Title"], removed: ["Icon"] });
  });
});

describe("UpdateComponent with a new list of layers", () => {
  it("changes every instance, keeps what an instance set itself, and is one step to undo and redo", () => {
    const store = open();
    done(store,
      { kind: "UpdateNode", id: parseId("title"), patch: { text: { characters: "New", font_size: 20, font_id: PINNED_FONT_ID } } },
      { kind: "CreateNode", node: makeNode("badge", "rect", "card", { name: "Badge" }) },
    );
    const before = content(store);
    done(store, update(store));
    expect(shown(store, "one", T("title"))?.text).toMatchObject({ characters: "New", font_size: 20 });
    expect(shown(store, "two", T("title"))?.text).toMatchObject({ characters: "Mine", font_size: 20 });
    expect(shown(store, "one", T("badge"))?.name).toBe("Badge");
    expect(component(store).overrides_whitelist).toContain(`${T("badge")}.paint`);
    expect(componentLayerChanges(component(store), next(store))).toEqual(unchanged);
    const after = content(store);
    expect(store.undo().ok).toBe(true);
    expect(content(store)).toEqual(before);
    expect(store.redo().ok).toBe(true);
    expect(content(store)).toEqual(after);
  });

  it("gives instances the new size when they had the old one, side by side with a size of their own", () => {
    const store = open(made(), [...card(), instance("one"), instance("wide", { geometry: { x: 0, y: 0, width: 500, height: 100, rotation: 0 } })]);
    done(store, { kind: "UpdateNode", id: parseId("card"), patch: { geometry: { x: 40, y: 50, width: 260, height: 140, rotation: 0 }, size_mode: ["fixed", "hug"] } });
    done(store, update(store));
    expect(layer(store, "one")).toMatchObject({ geometry: { x: 300, y: 0, width: 260, height: 140 }, size_mode: ["fixed", "hug"] });
    expect(layer(store, "wide").geometry).toMatchObject({ width: 500, height: 140 });
  });

  it("is refused with names until it is confirmed when a layer in use is gone, then takes all that pointed to it", () => {
    const component0 = made();
    component0.variant_axes = [{ name: "Tone", values: ["A", "B"], default_value: "A" }];
    component0.variants = [
      { combination: { Tone: "A" }, properties: {} },
      { combination: { Tone: "B" }, properties: { [`${T("title")}.text.characters`]: "B", paint: { solid: { r: 1, g: 2, b: 3, a: 255 } } } },
    ];
    component0.properties = [{ name: "heading", type: "text", default: "Hello", target: `${T("title")}.text.characters` }];
    const store = open(component0, [
      ...card(),
      instance("one", { overrides: { heading: "Set", [`${T("icon")}.paint`]: { solid: { r: 9, g: 9, b: 9, a: 255 } } } }),
      instance("two", { overrides: { [`${T("title")}.text.characters`]: "Mine" } }),
    ]);
    done(store, { kind: "DeleteNode", id: parseId("title") });
    const planned = planComponentLayers(doc(store), parseId(COMPONENT), next(store));
    if (!planned.ok) throw new Error(planned.message);
    expect(planned.plan.losses.map(({ kind, key, layer, instances }) => [kind, key, layer, instances.map((i) => i.node_id.value)])).toEqual([
      ["override", `${T("title")}.text.characters`, "Title", ["two"]],
      ["variant_rule", `${T("title")}.text.characters`, "Title", []],
      ["property", "heading", "Title", ["one"]],
    ]);
    const before = content(store);
    const refused = run(store, update(store));
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error.message).toContain("Title");
    expect(content(store)).toEqual(before);

    done(store, update(store, true));
    expect(Object.keys(layer(store, "one").overrides)).toEqual([`${T("icon")}.paint`]);
    expect(layer(store, "two").overrides).toEqual({});
    expect(component(store).properties).toBeUndefined();
    expect(Object.keys(component(store).variants![1]!.properties)).toEqual(["paint"]);
    expect(component(store).overrides_whitelist.some((key) => key.includes("title"))).toBe(false);
    expect(store.undo().ok).toBe(true);
    expect(content(store)).toEqual(before);
  });

  it("stops showing the properties of a part that is a plain layer now", () => {
    const layers = [card()[0]!, card()[1]!, makeNode("icon", "instance", "card", { name: "Icon", component_ref: buttonTemplate().id, paint: { kind: "none" } })];
    const shown = { ...made(layers), nested_properties: [T("icon")] };
    const store = open(shown, [...layers, instance("one")], [buttonTemplate()]);
    // Detaching the part in the source keeps its id.
    const nodes = component(store).nodes.map((node) => (node.id.value === T("icon") ? { ...node, kind: "frame" as const, component_ref: null, overrides: {} } : node));
    done(store, { kind: "UpdateComponent", id: parseId(COMPONENT), patch: { nodes }, confirm: true });
    expect(component(store)).not.toHaveProperty("nested_properties");
  });

  it("takes the slot and what instances put in it when its layer is gone", () => {
    const fill = makeNode("fill", "text", "use", { name: "Own text", text: { characters: "Own", font_size: 12, font_id: PINNED_FONT_ID } });
    const use = makeNode("use", "instance", null, { component_ref: parseId("comp-card"), paint: { kind: "none" }, children: [parseId("fill")] });
    const template = cardTemplate();
    const store = new DocumentStore({ document: baseDoc([buttonTemplate(), template], [use, fill]) });
    const root = { ...template.nodes[0]!, children: [] };
    const patch = { nodes: [root] };
    const id = parseId("comp-card");
    expect(run(store, { kind: "UpdateComponent", id, patch })).toMatchObject({ ok: false, error: { details: { losses: [{ kind: "slot", key: "content", layer: "Body" }] } } });
    done(store, { kind: "UpdateComponent", id, patch, confirm: true });
    expect(doc(store).components.find((c) => c.id.value === "comp-card")).not.toHaveProperty("slots");
    expect(doc(store).manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["use"]);
  });

  it("finds what other components changed deep in this one", () => {
    const outer: Component = {
      id: parseId("outer"),
      name: "Panel",
      root_node_id: parseId("outer-root"),
      nodes: [
        makeNode("outer-root", "frame", null, { children: [parseId("outer-card")] }),
        makeNode("outer-card", "instance", "outer-root", { component_ref: parseId(COMPONENT), paint: { kind: "none" } }),
      ],
      overrides_whitelist: [],
    };
    const key = `outer-card/${T("title")}.text.characters`;
    const store = open(made(), [...card(), makeNode("panel", "instance", null, { name: "Panel 1", component_ref: parseId("outer"), paint: { kind: "none" }, overrides: { [key]: "Deep" } })], [outer]);
    done(store, { kind: "DeleteNode", id: parseId("title") });
    expect(run(store, update(store))).toMatchObject({ ok: false, error: { details: { losses: [{ key, layer: "Title", instances: [{ node_name: "Panel 1" }] }] } } });
    done(store, update(store, true));
    expect(layer(store, "panel").overrides).toEqual({});
  });

  it("refuses a component inside itself, a lost root, a taken id and layers that are not whole", () => {
    const store = open();
    const before = content(store);
    const at = parseId(COMPONENT);
    const nodes = component(store).nodes;
    const self = makeNode("self", "instance", T("card"), { component_ref: at, paint: { kind: "none" } });
    const refused = (list: unknown) => expect(run(store, { kind: "UpdateComponent", id: at, patch: { nodes: list as Node[] }, confirm: true }).ok).toBe(false);
    refused([{ ...nodes[0]!, children: [...nodes[0]!.children, self.id] }, ...nodes.slice(1), self]);
    refused(nodes.slice(1));
    refused([{ ...nodes[0]!, children: [...nodes[0]!.children, parseId("one")] }, ...nodes.slice(1), makeNode("one", "rect", T("card"))]);
    refused([...nodes, nodes[1]!]);
    for (const list of [null, [], "x", [null], [{}], [{ id: at }]]) refused(list);
    expect(content(store)).toEqual(before);
  });

  it("needs an approval from a tool, and goes with it", () => {
    const store = open();
    done(store, { kind: "UpdateNode", id: parseId("icon"), patch: { visible: false } });
    const request = { expected_revision: store.getRevision(), operations: [update(store)] };
    const actor = createMcpToolActor("tool");
    expect(store.previewBatch({ ...request, actor }).ok).toBe(true);
    expect(store.applyBatch({ ...request, actor })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(shown(store, "one", T("icon"))?.visible).toBe(true);
    expect(store.applyBatch({ ...request, actor: createOwnerActor() }).ok).toBe(true);
  });

  it("is kept by the project file and by a published version", async () => {
    const store = open();
    done(store, { kind: "PublishLibraryRelease", version: "v1" });
    done(store, { kind: "CreateNode", node: makeNode("badge", "rect", "card", { name: "Badge" }) });
    done(store, update(store));
    done(store, { kind: "PublishLibraryRelease", version: "v2" });
    const names = (version: string) => {
      done(store, { kind: "PinLibraryRelease", version });
      return componentsInUse(doc(store))[0]!.nodes.map((n) => n.name);
    };
    expect(names("v1")).toEqual(["Card", "Title", "Icon"]);
    expect(names("v2")).toEqual(["Card", "Title", "Icon", "Badge"]);
    const packed = await packArchive({ document: doc(store), assets: {}, manifest: { assets: {} } });
    const read = await unpackArchive(packed.entries!);
    expect(read.errors).toEqual([]);
    const again = read.archive!.document as Document;
    expect(again.components).toEqual(doc(store).components);
    expect(componentSource(again, again.components[0]!)?.root.id.value).toBe("card");
  });
});

describe("an editable copy of a component without a source", () => {
  const lay = (store: DocumentStore, id = "comp-btn") => {
    const copy = editableComponentCopy(doc(store), doc(store).components.find((c) => c.id.value === id)!)!;
    done(store, ...copy.map((node): Operation => ({ kind: "CreateNode", node: { ...node, children: [] } })));
    return copy;
  };

  it("is the same as the component, and an update keeps the ids and so the changes of instances", () => {
    const use = makeNode("use", "instance", null, { component_ref: parseId("comp-btn"), paint: { kind: "none" }, overrides: { "btn-label.text.characters": "Pay" } });
    const store = new DocumentStore({ document: baseDoc([buttonTemplate()], [use]) });
    const button = () => doc(store).components[0]!;
    const layers = () => componentLayersFromSource(button(), componentSource(doc(store), button())!);
    lay(store);
    expect(componentSource(doc(store), button())?.root).toMatchObject({ id: { value: "src-btn-root" }, name: "Button" });
    expect(componentLayerChanges(button(), layers())).toEqual(unchanged);

    done(store,
      { kind: "UpdateNode", id: parseId("src-btn-label"), patch: { text: { characters: "Go", font_size: 22, font_id: PINNED_FONT_ID } } },
      { kind: "CreateNode", node: makeNode("extra", "rect", "src-btn-root") },
    );
    done(store, { kind: "UpdateComponent", id: button().id, patch: { nodes: layers() } });
    expect(button().nodes.map((n) => n.id.value)).toEqual(["btn-root", "btn-icon", "btn-label", componentLayerId("comp-btn", "extra")]);
    expect(resolveInstance(doc(store), layer(store, "use")).resolved_nodes[2]!.node.text).toMatchObject({ characters: "Pay", font_size: 22 });
    expect(componentLayerChanges(button(), layers())).toEqual(unchanged);
  });

  it("takes other ids when a layer of an earlier copy is still in use", () => {
    const store = new DocumentStore({ document: baseDoc([buttonTemplate()], [makeNode("elsewhere", "frame")]) });
    lay(store);
    done(store, { kind: "MoveNode", id: parseId("src-btn-icon"), parent_id: parseId("elsewhere") }, { kind: "DeleteNode", id: parseId("src-btn-root") });
    lay(store);
    const button = doc(store).components[0]!;
    expect(componentSource(doc(store), button)?.root.id.value).toBe("src2-btn-root");
    expect(componentLayerChanges(button, componentLayersFromSource(button, componentSource(doc(store), button)!))).toEqual(unchanged);
  });
});

describe("what an instance may change of a variable on the component's root", () => {
  const bound = (): Node[] => {
    const layers = card();
    layers[0]!.token_bindings = { width: parseId("w"), height: parseId("w"), visible: parseId("on"), min_width: parseId("w") };
    layers[2]!.token_bindings = { width: parseId("w") };
    return layers;
  };

  it("has no width, height or visibility of the root: the instance layer has its own", () => {
    const keys = made(bound()).overrides_whitelist;
    expect(keys).not.toContain("token_bindings.width");
    expect(keys).not.toContain("token_bindings.height");
    expect(keys).not.toContain("token_bindings.visible");
    // Other limits of the root and the sizes of layers inside still are the instance's to change.
    expect(keys).toContain("token_bindings.min_width");
    expect(keys).toContain(`${T("icon")}.token_bindings.width`);
  });
});
