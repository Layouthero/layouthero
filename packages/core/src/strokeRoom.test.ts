// Release 0.5.1 "Space": `strokes_take_space` of a row, column, wrap or grid.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  buildApplyStyleOperations,
  componentContentHash,
  computeRequiredFeatures,
  copyNodeStyle,
  fromJson,
  parseClipboardStyle,
  parseId,
  planClipboardPaste,
  resolveNodeLayout,
  serializeClipboard,
  serializeClipboardStyle,
  setLayoutBatch,
  marginWithStrokeRoom,
  paddingWithStrokeRoom,
  strokeRoom,
  toJson,
  validateLayoutInput,
  withoutPrivateLayers,
  type Component,
  type Document,
  type Layout,
  type Node,
  type Operation,
  type StrokeLayer,
} from "./index";

const padding = { top: 4, right: 4, bottom: 4, left: 4 };
const row: Layout = { kind: "row", gap: 8, padding, align: "start" };
const taking: Layout = { ...row, strokes_take_space: true };

interface Case {
  name: string;
  document?: { manifest: { required_features: string[] } };
  boxes?: Record<string, number[]>;
}
const shared = (JSON.parse(readFileSync(new URL("./__fixtures__/layout-space-cases.json", import.meta.url), "utf8")) as Case[])
  .filter((entry) => entry.document !== undefined);

const frameOf = (document: Document): Node => document.manifest.pages[0]!.nodes[0]!;

function makeDoc(layout: Layout): Document {
  const node = {
    id: parseId("frame"), kind: "frame", name: "Frame", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 }, layout, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as Node;
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [node], ordered_root_ids: [parseId("frame")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const set = (store: DocumentStore, layout: Layout) => store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), layout));
const layoutNow = (store: DocumentStore): Layout => frameOf(store.getDocument() as Document).layout;

describe("layout.space.1: strokes take space", () => {
  it("accepts `true` on every auto layout and refuses another word", () => {
    for (const layout of [row, { ...row, kind: "column" }, { ...row, kind: "wrap", row_gap: 0 }, { ...row, kind: "grid", columns: 2, row_gap: 0 }] as Layout[]) {
      expect(validateLayoutInput({ ...layout, strokes_take_space: true } as Layout)).toBeNull();
      expect(validateLayoutInput({ ...layout, strokes_take_space: "yes" } as unknown as Layout)).toContain("strokes_take_space");
    }
  });

  it("is declared only when used, survives a file, undoes, and `false` is never stored", () => {
    expect(computeRequiredFeatures(makeDoc(row))).not.toContain("layout.space.1");
    const store = new DocumentStore({ document: makeDoc(row) });
    const before = toJson(store.getDocument());
    expect(set(store, taking).ok).toBe(true);
    const json = toJson(store.getDocument());
    expect(JSON.parse(json).manifest.required_features).toEqual(["layout.space.1"]);
    expect(toJson(fromJson(json))).toBe(json);
    expect(store.undo().ok).toBe(true);
    const content = (text: string) => text.replace(/"revision":\d+/, "").replace(/"updated_at":"[^"]*"/, "");
    expect(content(toJson(store.getDocument()))).toBe(content(before));
    expect(set(store, { ...row, strokes_take_space: false } as unknown as Layout).ok).toBe(true);
    expect(toJson(store.getDocument())).not.toContain("strokes_take_space");
    const written = json.replace('"strokes_take_space":true', '"strokes_take_space":false');
    expect(toJson(fromJson(written))).not.toContain("strokes_take_space");
    expect(() => fromJson(json.replace('"strokes_take_space":true', '"strokes_take_space":1'))).toThrow();
  });

  it("is carried to another kind of layout and switched off by the same kind without it", () => {
    const store = new DocumentStore({ document: makeDoc(taking) });
    expect(set(store, { kind: "column", gap: 8, padding, align: "start" }).ok).toBe(true);
    expect(layoutNow(store)).toMatchObject({ kind: "column", strokes_take_space: true });
    expect(set(store, { kind: "column", gap: 8, padding, align: "start" }).ok).toBe(true);
    expect(layoutNow(store)).not.toHaveProperty("strokes_take_space");
  });

  it("stays when the variables of the layout are resolved", () => {
    const document = makeDoc(taking);
    expect(resolveNodeLayout(document, frameOf(document), "light")).toMatchObject({ strokes_take_space: true });
  });

  it("takes the widest visible stroke of each part and side, and none on a text", () => {
    const stroke = (thickness: number, align: StrokeLayer["align"], more: Partial<StrokeLayer> = {}): StrokeLayer =>
      ({ id: `s${thickness}${align}`, visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, ...more });
    const node = (strokes: StrokeLayer[], kind: Node["kind"] = "rect") => ({ kind, surface: { strokes } }) as unknown as Node;
    const all = (value: number) => ({ top: value, right: value, bottom: value, left: value });
    expect(strokeRoom(node([stroke(3, "inner"), stroke(5, "outer"), stroke(8, "center")]))).toEqual({ inner: all(4), outer: all(5) });
    expect(strokeRoom(node([stroke(8, "outer", { sides: ["bottom", "left"] }), stroke(2, "outer")]))).toEqual({ inner: all(0), outer: { top: 2, right: 2, bottom: 8, left: 8 } });
    expect(strokeRoom(node([stroke(9, "outer", { visible: false }), stroke(1, "inner", { color: { r: 0, g: 0, b: 0, a: 0 } })]))).toEqual({ inner: all(1), outer: all(0) });
    expect(strokeRoom(node([stroke(9, "outer")], "text"))).toEqual({ inner: all(0), outer: all(0) });
    expect(strokeRoom({ kind: "rect" } as Node)).toEqual({ inner: all(0), outer: all(0) });
  });

  it("adds stroke room to the padding and margin it really holds, only when taking space", () => {
    const stroke = (thickness: number, align: StrokeLayer["align"]): StrokeLayer =>
      ({ id: `s${thickness}${align}`, visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } });
    const frame = { kind: "frame", surface: { strokes: [stroke(12, "inner")] } } as unknown as Node;
    const child = { kind: "rect", surface: { strokes: [stroke(6, "outer")] } } as unknown as Node;
    const pad = { top: 10, right: 10, bottom: 10, left: 10 };
    expect(paddingWithStrokeRoom({ kind: "row", padding: pad, strokes_take_space: true }, frame)).toEqual({ top: 22, right: 22, bottom: 22, left: 22 });
    expect(paddingWithStrokeRoom({ kind: "row", padding: pad }, frame)).toEqual(pad);
    expect(marginWithStrokeRoom({ top: 2 }, child, { kind: "row", strokes_take_space: true })).toEqual({ top: 8, right: 6, bottom: 6, left: 6 });
    expect(marginWithStrokeRoom({ top: 2 }, child, { kind: "row" })).toEqual({ top: 2, right: 0, bottom: 0, left: 0 });
  });

  it("opens every shared stroke case with the features it declares", () => {
    expect(shared.length).toBeGreaterThanOrEqual(16);
    for (const entry of shared) {
      const document = fromJson(JSON.stringify(entry.document));
      const declared = JSON.parse(toJson(document)).manifest.required_features ?? [];
      expect(declared, entry.name).toEqual(entry.document!.manifest.required_features);
    }
  });
});

describe("strokes that take space travel with a layer", () => {
  const stroke = { id: "s1", visible: true, thickness: 6, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } } as StrokeLayer;
  /** A frame that takes its stroke's room, and an empty one to paste onto. */
  const source = (): Document => {
    const document = makeDoc(taking);
    const frame = frameOf(document);
    frame.surface = { strokes: [stroke] };
    document.manifest.pages[0]!.nodes.push({ ...structuredClone(frame), id: parseId("other"), name: "Other", layout: { kind: "none" }, surface: undefined });
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("other"));
    return document;
  };
  const apply = (store: DocumentStore, operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const layer = (store: DocumentStore, id: string) => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
  const component = (document: Document): Component => {
    const root: Node = { ...structuredClone(frameOf(document)), id: parseId("card") };
    return { id: parseId("c"), name: "Card", root_node_id: root.id, nodes: [root], overrides_whitelist: ["layout"] };
  };

  it("with a copy of the layer", () => {
    const document = source();
    const plan = planClipboardPaste({ document, pageId: "pg", payload: serializeClipboard(document, "pg", ["frame"]) });
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document });
    apply(store, plan.operations);
    const copy = store.getDocument().manifest.pages[0]!.nodes.at(-1)!;
    expect(copy.id.value).not.toBe("frame");
    expect(copy.layout).toMatchObject({ strokes_take_space: true });
  });

  it("with the look of a layer, as a part of its layout", () => {
    const document = source();
    const style = parseClipboardStyle(serializeClipboardStyle(copyNodeStyle(frameOf(document), document)))!;
    const plan = buildApplyStyleOperations(document, style, ["other"], new Set(["layout"]));
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document: structuredClone(document) });
    apply(store, plan.operations);
    expect(layer(store, "other").layout).toMatchObject({ strokes_take_space: true });
  });

  it("when an instance switches it, and when that instance is detached", () => {
    const document = makeDoc(row);
    const store = new DocumentStore({ document });
    apply(store, [
      { kind: "CreateComponent", component: component(document) },
      { kind: "CreateInstance", id: parseId("placed"), component_id: parseId("c"), page_id: parseId("pg") },
    ]);
    apply(store, [{ kind: "UpdateNode", id: parseId("placed"), patch: { overrides: { layout: taking } } }]);
    expect(computeRequiredFeatures(store.getDocument())).toContain("layout.space.1");
    const text = toJson(store.getDocument());
    expect(toJson(fromJson(text))).toBe(text);
    apply(store, [{ kind: "DetachInstance", instance_id: parseId("placed") }]);
const detached = layer(store, "placed");
    expect(detached.component_ref).toBeNull();
    expect(detached.layout).toMatchObject({ strokes_take_space: true });
  });

  it("in a released library, where switching it changes the component", () => {
    expect(componentContentHash(component(makeDoc(taking)))).not.toBe(componentContentHash(component(makeDoc(row))));
  });

  it("when private layers are left out", () => {
    expect(frameOf(withoutPrivateLayers(source()).document).layout).toMatchObject({ strokes_take_space: true });
  });
});
