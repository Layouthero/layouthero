import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PAINT_OPACITY_FEATURE,
  SUPPORTED_FORMAT_FEATURES,
  buildDetachedSubtree,
  computeRequiredFeatures,
  fromJson,
  inspectRawDocumentForNewerFormat,
  layerOpacity,
  parseDocumentJson,
  parseId,
  planClipboardPaste,
  resolveInstance,
  serializeClipboard,
  toJson,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "./index";

const INVALID: unknown[] = ["0.5", true, {}, -0.1, 1.5, 100];

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

const opacity = (value: unknown) => ({ opacity: value }) as Partial<Node>;

function component(root: unknown = undefined, part: unknown = undefined): Component {
  return {
    id: parseId("button"), name: "Button", root_node_id: parseId("b-root"),
    nodes: [
      node("b-root", null, ["mark"], root === undefined ? {} : opacity(root)),
      node("mark", "b-root", [], part === undefined ? {} : opacity(part)),
    ],
    overrides_whitelist: [],
  };
}

function makeDoc(layer: unknown = undefined, components: Component[] = [], instance: unknown = undefined): Document {
  const nodes = [
    node("root", null, ["r", ...components.map(() => "i")]),
    node("r", "root", [], layer === undefined ? {} : opacity(layer)),
  ];
  if (components.length > 0) {
    nodes.push(node("i", "root", [], { kind: "instance", component_ref: parseId("button"), ...(instance === undefined ? {} : opacity(instance)) }));
  }
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

const find = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const apply = (store: DocumentStore, ...operations: Operation[]) =>
  store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
const set = (id: string, value: unknown): Operation =>
  ({ kind: "UpdateNode", id: parseId(id), patch: { opacity: value as number } });
const setOverride = (key: string, value: unknown): Operation =>
  ({ kind: "SetOverride", instance_id: parseId("i"), key, value });

describe("paint.opacity.1", () => {
  it("leaves a document without the field as it was", () => {
    const json = toJson(makeDoc());
    expect(json).not.toMatch(/opacity|required_features/);
    expect(toJson(fromJson(json))).toBe(json);
  });

  it.each([0, 0.3, 0.5])("keeps %d, declares the feature and is one undo step", (value) => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(apply(store, set("r", value)).ok).toBe(true);
    const json = toJson(store.getDocument());
    expect(JSON.parse(json).manifest.required_features).toEqual([PAINT_OPACITY_FEATURE]);
    expect(json).toContain(`"opacity":${value}`);
    expect(toJson(fromJson(json))).toBe(json);
    expect(store.undo()).toBeTruthy();
    expect(find(store.getDocument(), "r")).not.toHaveProperty("opacity");
    store.redo();
    expect(find(store.getDocument(), "r").opacity).toBe(value);
  });

  it.each([1, null])("removes the field when it is set to %s", (value) => {
    const store = new DocumentStore({ document: makeDoc(0.5) });
    expect(apply(store, set("r", value)).ok).toBe(true);
    expect(toJson(store.getDocument())).not.toMatch(/opacity|required_features/);
  });

  it("is refused by name in a build without the feature", () => {
    const json = toJson(makeDoc(0.5));
    const supported = SUPPORTED_FORMAT_FEATURES as unknown as string[];
    const index = supported.indexOf(PAINT_OPACITY_FEATURE);
    expect(index).toBeGreaterThanOrEqual(0);
    supported.splice(index, 1);
    try {
      expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat?.unsupportedFeatures).toEqual([PAINT_OPACITY_FEATURE]);
      expect(parseDocumentJson(json).ok).toBe(false);
    } finally {
      supported.splice(index, 0, PAINT_OPACITY_FEATURE);
    }
  });

  it("refuses values outside the limits and the whole batch with them", () => {
    const store = new DocumentStore({ document: makeDoc(undefined, [component()]) });
    const before = toJson(store.getDocument());
    for (const bad of INVALID) {
      const layer = node("new", "root", [], opacity(bad));
      const operations: Operation[] = [
        set("r", bad),
        { kind: "CreateNode", node: layer, page_id: parseId("pg") },
        setOverride("opacity", bad),
        setOverride("mark.opacity", bad),
        { kind: "CreateComponent", component: { ...component(), id: parseId("c2"), root_node_id: parseId("r2"), nodes: [node("r2", null, [], opacity(bad))] } },
        { kind: "UpdateComponent", id: parseId("button"), patch: { node_patches: [{ id: parseId("mark"), patch: { opacity: bad as number } }] } },
      ];
      for (const operation of operations) {
        const result = apply(store, set("r", 0.5), operation);
        expect(result.ok, `${operation.kind} ${JSON.stringify(bad)}`).toBe(false);
        if (!result.ok) expect(result.error.message).toMatch(/opacity must be/);
      }
    }
    expect(toJson(store.getDocument())).toBe(before);
  });

  it("opens an old file with an unusable value, keeps it without an effect and without the feature", () => {
    for (const bad of INVALID) {
      const json = toJson(makeDoc(bad));
      expect(parseDocumentJson(json).ok).toBe(true);
      expect(toJson(fromJson(json))).toBe(json);
      expect(JSON.parse(json).manifest.required_features).toBeUndefined();
      expect(layerOpacity(find(fromJson(json), "r"))).toBe(1);
    }
  });

  it("comes from the component, an override wins, on the root and on a part", () => {
    const whitelist = ["opacity", "mark.opacity"];
    const store = new DocumentStore({ document: makeDoc(undefined, [{ ...component(0.5, 0.25), overrides_whitelist: whitelist }]) });
    const drawn = () => {
      const nodes = resolveInstance(store.getDocument(), find(store.getDocument(), "i")).resolved_nodes;
      return ["b-root", "mark"].map((id) => nodes.find((n) => n.template_node_id.value === id)!.node.opacity);
    };
    expect(drawn()).toEqual([0.5, 0.25]);
    expect(apply(store, setOverride("opacity", 1), setOverride("mark.opacity", 0)).ok).toBe(true);
    expect(drawn()).toEqual([1, 0]);
    expect(computeRequiredFeatures(JSON.parse(toJson(store.getDocument())))).toContain(PAINT_OPACITY_FEATURE);
  });

  it("is declared for a component layer, an allowed key and a library release snapshot", () => {
    const uses = (doc: unknown) => computeRequiredFeatures(doc).includes(PAINT_OPACITY_FEATURE);
    const wire = (doc: Document) => JSON.parse(toJson(doc));
    expect(uses(wire(makeDoc(undefined, [component()])))).toBe(false);
    expect(uses(wire(makeDoc(undefined, [component(0.5)])))).toBe(true);
    expect(uses(wire(makeDoc(undefined, [{ ...component(), overrides_whitelist: ["mark.opacity"] }])))).toBe(true);
    expect(uses({ library: { releases: [{ components: [wire(makeDoc(undefined, [component(undefined, 0.5)])).components[0]] }] } })).toBe(true);
  });

  it.each([
    [0.5, undefined, 0.5],
    [undefined, 0.5, 0.5],
    [0.5, 0.5, 0.25],
    [0.5, 1, 0.5],
    [undefined, undefined, undefined],
  ])("detaches a component at %s in an instance at %s as %s", (root, own, together) => {
    const doc = makeDoc(undefined, [component(root)], own);
    const detached = buildDetachedSubtree(doc, find(doc, "i"), new Set());
    if (!detached.ok) throw new Error("not detached");
    expect(detached.root.opacity).toBe(together);
  });

  it("is pasted as it is and without unusable values", () => {
    for (const [value, pasted] of [[0.5, 0.5], ["half", undefined]] as const) {
      const old = makeDoc(value);
      const target = makeDoc();
      let next = 0;
      const planned = planClipboardPaste({
        document: target, pageId: "pg", payload: serializeClipboard(old, "pg", ["r"]),
        idFactory: () => ({ value: `new-${next++}` }),
      } as Parameters<typeof planClipboardPaste>[0]);
      if (!planned.ok) throw new Error("not planned");
      const store = new DocumentStore({ document: target });
      expect(apply(store, ...planned.operations).ok).toBe(true);
      const copy = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value.startsWith("new-"))!;
      expect(copy.opacity).toBe(pasted);
    }
  });
});
