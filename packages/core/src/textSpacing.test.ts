import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  MAX_COORDINATE,
  SUPPORTED_FORMAT_FEATURES,
  TEXT_PARAGRAPH_FEATURE,
  TEXT_SPACING_FEATURE,
  applyNodeStyle,
  buildDetachedSubtree,
  computeRequiredFeatures,
  copyNodeStyle,
  fromJson,
  inspectRawDocumentForNewerFormat,
  parseDocumentJson,
  parseId,
  planClipboardPaste,
  resolveInstance,
  semanticSnapshotJson,
  serializeClipboard,
  textLetterSpacingOf,
  toJson,
  type Component,
  type Document,
  type Node,
  type Operation,
  type TextBody,
} from "./index";

const BODY = { characters: "Text", font_size: 16, font_id: "inter-regular-4.0" };
const INVALID: Record<string, unknown>[] = [
  { letter_spacing: "1px" }, { letter_spacing: true }, { letter_spacing: {} },
  { letter_spacing: MAX_COORDINATE * 2 }, { letter_spacing: -MAX_COORDINATE * 2 },
];

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length || !parent ? "frame" : "text", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

function component(text: Record<string, unknown>): Component {
  return {
    id: parseId("button"), name: "Button", root_node_id: parseId("b-root"),
    nodes: [node("b-root", null, ["label"]), node("label", "b-root", [], { text: { ...BODY, ...text } })],
    overrides_whitelist: ["label.text", "label.text.characters"],
  };
}

function makeDoc(text: Record<string, unknown> = {}, components: Component[] = []): Document {
  const nodes = [node("root", null, ["t", ...components.map(() => "i")]), node("t", "root", [], { text: { ...BODY, ...text } })];
  if (components.length > 0) nodes.push(node("i", "root", [], { kind: "instance", component_ref: parseId("button") }));
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

const style = (value: Record<string, unknown>): Document["tokens"][number] =>
  ({
    id: parseId("ty"), name: "ty", kind: { kind: "typography" }, alias: null,
    value: { font_family: "Inter", font_size: 18, line_height: 30, font_weight: 400, ...value },
  }) as unknown as Document["tokens"][number];

const find = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const apply = (store: DocumentStore, ...operations: Operation[]) =>
  store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
const setText = (text: Record<string, unknown>): Operation =>
  ({ kind: "UpdateNode", id: parseId("t"), patch: { text: { ...BODY, ...text } as TextBody } });
const setOverride = (key: string, value: unknown): Operation =>
  ({ kind: "SetOverride", instance_id: parseId("i"), key, value });

describe("text.spacing.1", () => {
  it("leaves a document without the field as it was", () => {
    const json = toJson(makeDoc());
    expect(json).not.toMatch(/letter_spacing|required_features/);
    expect(toJson(fromJson(json))).toBe(json);
  });

  it.each([-1.5, 0, 4])("keeps %d px, declares the feature alone and is one undo step", (spacing) => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(apply(store, setText({ letter_spacing: spacing })).ok).toBe(true);
    const doc = store.getDocument();
    const json = toJson(doc);
    expect(JSON.parse(json).manifest.required_features).toEqual([TEXT_SPACING_FEATURE]);
    expect(computeRequiredFeatures(JSON.parse(json))).not.toContain(TEXT_PARAGRAPH_FEATURE);
    expect(semanticSnapshotJson(doc)).toContain(`"letter_spacing":${spacing}`);
    expect(parseDocumentJson(json).ok).toBe(true);
    expect(toJson(fromJson(json))).toBe(json);
    expect(store.undo()).toBeTruthy();
    expect(find(store.getDocument(), "t").text).toEqual(BODY);
    store.redo();
    expect(find(store.getDocument(), "t").text).toEqual({ ...BODY, letter_spacing: spacing });
    // `null` is the absent value and is not written.
    expect(apply(store, setText({ letter_spacing: null })).ok).toBe(true);
    expect(toJson(store.getDocument())).not.toMatch(/letter_spacing|required_features/);
  });

  it("is refused by name in a build without the feature", () => {
    const json = toJson(makeDoc({ letter_spacing: 2 }));
    const supported = SUPPORTED_FORMAT_FEATURES as unknown as string[];
    const index = supported.indexOf(TEXT_SPACING_FEATURE);
    expect(index).toBeGreaterThanOrEqual(0);
    supported.splice(index, 1);
    try {
      expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat?.unsupportedFeatures).toEqual([TEXT_SPACING_FEATURE]);
      expect(parseDocumentJson(json).ok).toBe(false);
    } finally {
      supported.splice(index, 0, TEXT_SPACING_FEATURE);
    }
  });

  it("refuses values outside the limits in every operation that carries text, and the whole batch with it", () => {
    const store = new DocumentStore({ document: makeDoc({}, [component({})]) });
    const before = toJson(store.getDocument());
    for (const bad of INVALID) {
      const text = { ...BODY, ...bad } as TextBody;
      const operations: Operation[] = [
        setText(bad),
        { kind: "CreateNode", node: node("new", "root", [], { text }), page_id: parseId("pg") },
        setOverride("label.text", text),
        { kind: "CreateComponent", component: { ...component(bad), id: parseId("c2"), root_node_id: parseId("r2"), nodes: [node("r2", null, [], { kind: "text", text })] } },
        { kind: "UpdateComponent", id: parseId("button"), patch: { node_patches: [{ id: parseId("label"), patch: { text } }] } },
      ];
      for (const operation of operations) {
        const result = apply(store, setText({ characters: "Applied first" }), operation);
        expect(result.ok, `${operation.kind} ${JSON.stringify(bad)}`).toBe(false);
        if (!result.ok) expect(result.error.message).toMatch(/text\.letter_spacing must be/);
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
      expect(textLetterSpacingOf(find(fromJson(json), "t").text)).toBeUndefined();
    }
  });

  it("comes from the component, an override wins, null returns to none", () => {
    const whitelist = ["label.text", "label.text.letter_spacing"];
    const store = new DocumentStore({ document: makeDoc({}, [{ ...component({ letter_spacing: 2 }), overrides_whitelist: whitelist }]) });
    const label = () =>
      resolveInstance(store.getDocument(), find(store.getDocument(), "i")).resolved_nodes.find((n) => n.template_node_id.value === "label")!.node.text;
    expect(label()).toEqual({ ...BODY, letter_spacing: 2 });
    expect(apply(store, setOverride("label.text.letter_spacing", -1)).ok).toBe(true);
    expect(label()).toEqual({ ...BODY, letter_spacing: -1 });
    expect(apply(store, setOverride("label.text.letter_spacing", null)).ok).toBe(true);
    expect(label()).toEqual(BODY);
    expect(apply(store, setOverride("label.text.letter_spacing", "1px")).ok).toBe(false);
    // Back to the component's own, then a replaced text keeps what it does not name.
    store.undo();
    store.undo();
    store.undo();
    expect(apply(store, setOverride("label.text", { ...BODY, characters: "New" })).ok).toBe(true);
    expect(label()).toEqual({ ...BODY, characters: "New", letter_spacing: 2 });
  });

  it("is declared for a component layer, an allowed key and a library release snapshot", () => {
    const uses = (doc: unknown) => computeRequiredFeatures(doc).includes(TEXT_SPACING_FEATURE);
    const wire = (doc: Document) => JSON.parse(toJson(doc));
    expect(uses(wire(makeDoc({}, [component({})])))).toBe(false);
    expect(uses(wire(makeDoc({}, [component({ letter_spacing: 1 })])))).toBe(true);
    expect(uses(wire(makeDoc({}, [{ ...component({}), overrides_whitelist: ["label.text.letter_spacing"] }])))).toBe(true);
    expect(uses({ library: { releases: [{ components: [wire(makeDoc({}, [component({ letter_spacing: 1 })])).components[0]] }] } })).toBe(true);
  });

  it("detaches with the spacing the instance was drawn with", () => {
    const detach = (value: Record<string, unknown>) => {
      const styled = component({ letter_spacing: 3 });
      styled.nodes[1]!.token_bindings = { typography: parseId("ty") };
      const doc = makeDoc({}, [styled]);
      doc.tokens = [style(value)];
      const detached = buildDetachedSubtree(doc, find(doc, "i"), new Set());
      if (!detached.ok) throw new Error("not detached");
      return detached.children[0]!.text!.letter_spacing;
    };
    expect(detach({ letter_spacing: -2 })).toBe(-2);
    // A style that states no letter spacing leaves the layer's own in force.
    expect(detach({})).toBe(3);
  });

  it("is copied with the style of a layer and pasted without unusable values", () => {
    const doc = makeDoc({ letter_spacing: 2 });
    const plain = node("u", "root", [], { text: { ...BODY, characters: "Other" } });
    expect(applyNodeStyle(doc, copyNodeStyle(find(doc, "t")), plain).patch.text).toEqual({ ...BODY, characters: "Other", letter_spacing: 2 });
    expect(applyNodeStyle(doc, copyNodeStyle(plain), find(doc, "t")).patch.text).toEqual(BODY);
    const old = makeDoc({ letter_spacing: "1px" });
    const target = makeDoc();
    let next = 0;
    const planned = planClipboardPaste({
      document: target, pageId: "pg", payload: serializeClipboard(old, "pg", ["t"]),
      idFactory: () => ({ value: `new-${next++}` }),
    } as Parameters<typeof planClipboardPaste>[0]);
    if (!planned.ok) throw new Error("not planned");
    const store = new DocumentStore({ document: target });
    expect(apply(store, ...planned.operations).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.filter((n) => n.kind === "text")[1]!.text).toEqual(BODY);
  });
});
