import { describe, expect, it } from "vitest";
import {
  BUNDLED_FACES,
  DocumentStore,
  SUPPORTED_FORMAT_FEATURES,
  TEXT_WEIGHT_FEATURE,
  buildDetachedSubtree,
  bundledFace,
  computeRequiredFeatures,
  drawnFace,
  fromJson,
  inspectRawDocumentForNewerFormat,
  interFace,
  isInter,
  parseId,
  toJson,
  type Component,
  type Document,
  type Node,
  type Token,
} from "./index";

const REGULAR = "inter-regular-4.0";
const BOLD = "inter-bold-4.0";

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
const text = (font_id: string) => ({ text: { characters: "Text", font_size: 16, font_id } });
const style = (font_family: string, font_weight: number) => ({ font_family, font_weight, font_size: 16, line_height: 24 });

function makeDoc(nodes: Node[], components: Component[] = [], tokens: Token[] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-23T00:00:00Z", updated_at: "2026-12-23T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens, components,
  } as unknown as Document;
}
const withLabel = (font_id: string) => makeDoc([node("root", null, ["t"]), node("t", "root", [], text(font_id))]);
const declared = (doc: Document): string[] => JSON.parse(toJson(doc)).manifest.required_features ?? [];

describe("text.weight.1", () => {
  it("takes the nearest weight of Inter, and no other family", () => {
    expect([1, 300, 449, 450, 549, 550, 649, 650, 1000].map((weight) => interFace(weight).weight)).toEqual([400, 400, 400, 500, 500, 600, 600, 700, 700]);
    expect(["Inter", " inter ", REGULAR, BOLD, "Georgia", "amiri-regular-1.001"].map(isInter)).toEqual([true, true, true, true, false, false]);
    // The style wins; a family that is not there keeps the face of the layer; an unknown face draws nothing.
    expect(drawnFace({ font_id: BOLD }, null)?.id).toBe(BOLD);
    expect(drawnFace({ font_id: BOLD }, style("Inter", 500))?.id).toBe("inter-medium-4.0");
    expect(drawnFace({ font_id: BOLD }, style("Georgia", 400))?.id).toBe(BOLD);
    expect(drawnFace({ font_id: "georgia" }, null)).toBeUndefined();
    expect(drawnFace(null, null)?.id).toBe(REGULAR);
  });

  it("leaves a document without a weight as it was, also one with a style that asks for it", () => {
    for (const face of BUNDLED_FACES) expect(declared(withLabel(face.id)), face.id).toEqual(face.weight === 400 ? [] : [TEXT_WEIGHT_FEATURE]);
    const token = { id: parseId("ty"), name: "Title", kind: { kind: "typography" }, alias: null, value: style("Inter", 700) } as unknown as Token;
    const styled = makeDoc([node("root", null, ["t"]), node("t", "root", [], { ...text(REGULAR), token_bindings: { typography: parseId("ty") } })], [], [token]);
    const json = toJson(styled);
    expect(json).not.toContain("required_features");
    expect(toJson(fromJson(json))).toBe(json);
  });

  it("declares the feature for one undoable change and drops it with the last weight", () => {
    const store = new DocumentStore({ document: withLabel(REGULAR) });
    const before = toJson(store.getDocument());
    const set = (font_id: string) =>
      store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "UpdateNode", id: parseId("t"), patch: text(font_id) }] });
    expect(set(BOLD).ok).toBe(true);
    const json = toJson(store.getDocument());
    expect(JSON.parse(json).manifest.required_features).toEqual([TEXT_WEIGHT_FEATURE]);
    expect(toJson(fromJson(json))).toBe(json);
    expect(store.undo().ok).toBe(true);
    expect(JSON.parse(toJson(store.getDocument())).manifest.pages).toEqual(JSON.parse(before).manifest.pages);
    expect(declared(store.getDocument())).toEqual([]);
  });

  it("is refused by name in a build without the faces, which would leave the text out", () => {
    const json = toJson(withLabel(BOLD));
    const supported = SUPPORTED_FORMAT_FEATURES as unknown as string[];
    const index = supported.indexOf(TEXT_WEIGHT_FEATURE);
    supported.splice(index, 1);
    try {
      expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat?.unsupportedFeatures).toEqual([TEXT_WEIGHT_FEATURE]);
    } finally {
      supported.splice(index, 0, TEXT_WEIGHT_FEATURE);
    }
    expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat).toBeUndefined();
  });

  it("sees a weight in an override, a variant and a property of a component", () => {
    const component = (over: Partial<Component>): Component =>
      ({ id: parseId("button"), name: "Button", root_node_id: parseId("b"), nodes: [node("b", null, ["l"]), node("l", "b", [], text(REGULAR))], overrides_whitelist: ["l.text.font_id", "l.text"], ...over }) as Component;
    const instance = (overrides: Record<string, unknown>) => node("i", "root", [], { kind: "instance", component_ref: parseId("button"), overrides });
    const uses = (overrides: Record<string, unknown>, over: Partial<Component> = {}) =>
      computeRequiredFeatures(JSON.parse(JSON.stringify(makeDoc([node("root", null, ["i"]), instance(overrides)], [component(over)])))).includes(TEXT_WEIGHT_FEATURE);
    expect(uses({})).toBe(false);
    expect(uses({ "l.text.font_id": BOLD })).toBe(true);
    expect(uses({ "l.text": { characters: "x", font_size: 16, font_id: BOLD } })).toBe(true);
    expect(uses({}, { variants: [{ combination: {}, properties: { "l.text.font_id": BOLD } }] } as unknown as Partial<Component>)).toBe(true);
    expect(uses({}, { properties: [{ name: "font", type: "text", default: BOLD, target: "l.text.font_id" }] } as unknown as Partial<Component>)).toBe(true);
    expect(uses({ "l.text.characters": "Bold" })).toBe(false);
  });

  it("a detached instance keeps the weight its style was drawn with", () => {
    const token = { id: parseId("ty"), name: "Title", kind: { kind: "typography" }, alias: null, value: style("Inter", 620) } as unknown as Token;
    const component = {
      id: parseId("button"), name: "Button", root_node_id: parseId("b"), overrides_whitelist: [],
      nodes: [node("b", null, ["l"]), node("l", "b", [], { ...text(REGULAR), token_bindings: { typography: parseId("ty") } })],
    } as unknown as Component;
    const instance = node("i", "root", [], { kind: "instance", component_ref: parseId("button") });
    const doc = makeDoc([node("root", null, ["i"]), instance], [component], [token]);
    const detached = buildDetachedSubtree(doc, instance, new Set());
    if (!detached.ok) throw new Error(detached.error);
    expect(detached.children[0]!.text?.font_id).toBe("inter-semibold-4.0");
  });

  it("names every face once, in the order of the engine", () => {
    expect(new Set(BUNDLED_FACES.map((face) => face.id)).size).toBe(BUNDLED_FACES.length);
    expect(bundledFace("inter-bold-4.0")).toMatchObject({ family: "Inter", weight: 700, file: "Inter-Bold.ttf" });
  });
});
