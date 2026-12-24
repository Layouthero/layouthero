import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  SUPPORTED_FORMAT_FEATURES,
  TEXT_PARAGRAPH_FEATURE,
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
  textAlignOf,
  textLineHeightOf,
  toJson,
  type Component,
  type Document,
  type Node,
  type Operation,
  type TextBody,
} from "./index";

const BODY = { characters: "Text", font_size: 16, font_id: "inter-regular-4.0" };
const INVALID: Record<string, unknown>[] = [
  { align: "justify" }, { align: "start" }, { align: 1 }, { align: {} },
  { line_height: 1.4 }, { line_height: 0 }, { line_height: -20 }, { line_height: "20px" }, { line_height: 1e10 },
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

const find = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const apply = (store: DocumentStore, ...operations: Operation[]) =>
  store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
const setText = (text: Record<string, unknown>): Operation =>
  ({ kind: "UpdateNode", id: parseId("t"), patch: { text: { ...BODY, ...text } as TextBody } });
const setOverride = (key: string, value: unknown): Operation =>
  ({ kind: "SetOverride", instance_id: parseId("i"), key, value });

describe("text.paragraph.1", () => {
  it("leaves a document without the fields as it was", () => {
    const json = toJson(makeDoc());
    expect(json).not.toMatch(/align"|line_height|required_features/);
    expect(toJson(fromJson(json))).toBe(json);
    expect(computeRequiredFeatures(JSON.parse(json))).toEqual(["document.format.1", "text.body"]);
  });

  it("sets and clears both fields as one undoable revision each and declares the feature", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    expect(apply(store, setText({ align: "center", line_height: 24 })).ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.manifest.revision).toBe(2);
    expect(find(doc, "t").text).toEqual({ ...BODY, align: "center", line_height: 24 });
    const json = toJson(doc);
    expect(JSON.parse(json).manifest.required_features).toEqual([TEXT_PARAGRAPH_FEATURE]);
    expect(semanticSnapshotJson(doc)).not.toContain("required_features");
    expect(parseDocumentJson(json).ok).toBe(true);
    expect(toJson(fromJson(json))).toBe(json);

    expect(store.undo()).toBeTruthy();
    expect(find(store.getDocument(), "t").text).toEqual(BODY);
    store.redo();
    expect(find(store.getDocument(), "t").text).toEqual({ ...BODY, align: "center", line_height: 24 });
    // `null` is the absent value and is not written.
    expect(apply(store, setText({ align: null, line_height: null })).ok).toBe(true);
    const cleared = JSON.parse(toJson(store.getDocument()));
    expect(cleared.manifest.pages).toEqual(JSON.parse(before).manifest.pages);
    expect(cleared.manifest.required_features).toBeUndefined();
  });

  it("is refused, by name and without touching the file, in a build without the feature", () => {
    const json = toJson(makeDoc({ align: "right" }));
    const supported = SUPPORTED_FORMAT_FEATURES as unknown as string[];
    const index = supported.indexOf(TEXT_PARAGRAPH_FEATURE);
    supported.splice(index, 1);
    try {
      const refused = inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat;
      expect(refused?.unsupportedFeatures).toEqual([TEXT_PARAGRAPH_FEATURE]);
      expect(refused).toMatchObject({ preserveOriginal: true, downgrade: "forbidden", updateRequired: true });
      const parsed = parseDocumentJson(json);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error.message).toContain(TEXT_PARAGRAPH_FEATURE);
    } finally {
      supported.splice(index, 0, TEXT_PARAGRAPH_FEATURE);
    }
    expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat).toBeUndefined();
  });

  it("refuses values outside the limits in every operation that carries text", () => {
    const doc = makeDoc({}, [component({})]);
    const store = new DocumentStore({ document: doc });
    const before = toJson(store.getDocument());
    for (const bad of INVALID) {
      const text = { ...BODY, ...bad } as TextBody;
      const operations: Operation[] = [
        setText(bad),
        { kind: "CreateNode", node: node("new", "root", [], { text }), page_id: parseId("pg") },
        setOverride("label.text", text),
        { kind: "CreateComponent", component: { ...component(bad), id: parseId("c2"), root_node_id: parseId("r2"), nodes: [node("r2", null, [], { kind: "text", text })] } },
        { kind: "UpdateComponent", id: parseId("button"), patch: { node_patches: [{ id: parseId("label"), patch: { text } }] } },
        { kind: "UpdateComponent", id: parseId("button"), patch: { variant_axes: [{ name: "s", values: ["a"] }], variants: [{ combination: { s: "a" }, properties: { "label.text": text } }] } },
      ];
      for (const operation of operations) {
        const result = apply(store, operation);
        expect(result.ok, `${operation.kind} ${JSON.stringify(bad)}`).toBe(false);
        if (!result.ok) expect(result.error.message).toMatch(/text\.(align|line_height) must be/);
      }
    }
    expect(toJson(store.getDocument())).toBe(before);
  });

  it("opens an old file with an invalid value, keeps it, and lets a person edit the layer", () => {
    for (const bad of INVALID) {
      const json = toJson(makeDoc(bad));
      const parsed = parseDocumentJson(json);
      expect(parsed.ok).toBe(true);
      expect(toJson(fromJson(json))).toBe(json);
      expect(JSON.parse(json).manifest.required_features).toBeUndefined();
      const text = find(fromJson(json), "t").text!;
      expect([textAlignOf(text), textLineHeightOf(text)]).toEqual([undefined, undefined]);
    }
    const store = new DocumentStore({ document: makeDoc({ align: "justify" }) });
    expect(apply(store, setText({ align: "justify", characters: "New" })).ok).toBe(true);
    expect(find(store.getDocument(), "t").text).toEqual({ ...BODY, characters: "New", align: "justify" });
    expect(apply(store, setText({ align: "end" })).ok).toBe(false);
    expect(apply(store, setText({ align: "left" })).ok).toBe(true);
  });
});

describe("text.paragraph.1 in components", () => {
  const whitelist = ["label.text", "label.text.align", "label.text.line_height"];
  const label = (doc: Document) =>
    resolveInstance(doc, find(doc, "i")).resolved_nodes.find((n) => n.template_node_id.value === "label")!.node.text;

  it("takes both values from the component, an override wins, null returns to the default", () => {
    const master = { ...component({ align: "center", line_height: 20 }), overrides_whitelist: whitelist };
    const store = new DocumentStore({ document: makeDoc({}, [master]) });
    expect(label(store.getDocument())).toEqual({ ...BODY, align: "center", line_height: 20 });
    expect(apply(store, setOverride("label.text.align", "right"), setOverride("label.text.line_height", null)).ok).toBe(true);
    expect(label(store.getDocument())).toEqual({ ...BODY, align: "right" });
    expect(apply(store, setOverride("label.text.align", "justify")).ok).toBe(false);
    expect(apply(store, setOverride("label.text.line_height", 1.5)).ok).toBe(false);
    store.undo();
    // Replaced text keeps what it does not name; null clears it.
    expect(apply(store, setOverride("label.text", { ...BODY, characters: "New" })).ok).toBe(true);
    expect(label(store.getDocument())).toEqual({ ...BODY, characters: "New", align: "center", line_height: 20 });
    expect(apply(store, setOverride("label.text", { ...BODY, align: null })).ok).toBe(true);
    expect(label(store.getDocument())).toEqual({ ...BODY, line_height: 20 });
  });

  it("declares the feature for a layer, an override, a variant and an allowed key of a component", () => {
    const uses = (doc: Document) => computeRequiredFeatures(JSON.parse(toJson(doc))).includes(TEXT_PARAGRAPH_FEATURE);
    expect(uses(makeDoc({}, [component({})]))).toBe(false);
    expect(uses(makeDoc({}, [component({ align: "left" })]))).toBe(true);
    expect(uses(makeDoc({}, [component({ align: "justify" })]))).toBe(false);
    expect(uses(makeDoc({}, [{ ...component({}), overrides_whitelist: whitelist }]))).toBe(true);
    const variant = { combination: { s: "a" }, properties: { "label.text": { ...BODY, line_height: 30 } } };
    expect(uses(makeDoc({}, [{ ...component({}), variant_axes: [{ name: "s", values: ["a"] }], variants: [variant] }]))).toBe(true);
    const overridden = makeDoc({}, [component({})]);
    find(overridden, "i").overrides = { "label.text": { ...BODY, align: "left" } };
    expect(uses(overridden)).toBe(true);
  });

  it("detaches with the values the instance was drawn with", () => {
    const styled = component({ align: "center", line_height: 20 });
    const label = styled.nodes[1]!;
    label.token_bindings = { typography: parseId("ty") };
    const doc = makeDoc({}, [styled]);
    doc.tokens = [{
      id: parseId("ty"), name: "ty", kind: { kind: "typography" }, alias: null,
      value: { font_family: "Inter", font_size: 18, line_height: 30, font_weight: 400 },
    } as unknown as Document["tokens"][number]];
    const detached = buildDetachedSubtree(doc, find(doc, "i"), new Set());
    expect(detached.ok).toBe(true);
    if (detached.ok) expect(detached.children[0]!.text).toMatchObject({ align: "center", line_height: 30, font_size: 18 });
  });
});

describe("text.paragraph.1 on the clipboard", () => {
  it("copies both fields with the style, clears them from a source without them, and drops invalid ones", () => {
    const doc = makeDoc({ align: "center", line_height: 24 });
    const plain = node("u", "root", [], { text: { ...BODY, characters: "Other" } });
    const given = applyNodeStyle(doc, copyNodeStyle(find(doc, "t")), plain).patch.text;
    expect(given).toEqual({ ...BODY, characters: "Other", align: "center", line_height: 24 });
    expect(applyNodeStyle(doc, copyNodeStyle(plain), find(doc, "t")).patch.text).toEqual(BODY);
    const old = node("o", "root", [], { text: { ...BODY, align: "justify" } as unknown as TextBody });
    expect(applyNodeStyle(doc, copyNodeStyle(old), plain).patch.text).toEqual({ ...BODY, characters: "Other" });
  });

  it("pastes a layer and a component without the values nothing can use", () => {
    const old = makeDoc({ align: "justify", line_height: 30 }, [component({ align: "end" })]);
    const target = makeDoc();
    let next = 0;
    const planned = planClipboardPaste({
      document: target, pageId: "pg", payload: serializeClipboard(old, "pg", ["t", "i"]),
      idFactory: () => ({ value: `new-${next++}` }),
    } as Parameters<typeof planClipboardPaste>[0]);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const store = new DocumentStore({ document: target });
    expect(apply(store, ...planned.operations).ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.manifest.pages[0]!.nodes.filter((n) => n.kind === "text")[1]!.text).toEqual({ ...BODY, line_height: 30 });
    expect(doc.components[0]!.nodes.find((n) => n.kind === "text")!.text).toEqual(BODY);
  });
});
