// V5-F05 (0.3.2): a copy takes along the collections, modes and styles its layers lean on.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseClipboardPayload,
  parseId,
  planClipboardPaste,
  resolveInstance,
  serializeClipboard,
  serializeClipboardPayload,
  validate,
  withBoundValues,
  type Document,
  type Node,
} from "./index";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const empty = (documentId: string): Document => ({
  manifest: { format_version: FORMAT_VERSION, document_id: parseId(documentId), project_id: parseId(`p-${documentId}`), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1 },
  tokens: [],
  components: [],
});
const source = (): Document => {
  const doc = empty("source");
  const box = node("box", { token_bindings: { width: parseId("gap") }, modes: { brand: "b" }, style: "card" });
  doc.manifest.pages[0]!.nodes = [box];
  doc.manifest.pages[0]!.ordered_root_ids = [box.id];
  doc.token_collections = [{ id: parseId("brand"), name: "Brand", modes: [{ id: "a", name: "North" }, { id: "b", name: "South" }] }];
  doc.tokens = [
    { id: parseId("gap"), name: "gap", kind: { kind: "number" }, value: 10, alias: null, collection: parseId("brand"), mode_values: { b: { alias: "wide" } } },
    { id: parseId("wide"), name: "wide", kind: { kind: "number" }, value: 40, alias: null },
    { id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: { r: 5, g: 6, b: 7, a: 255 }, alias: null },
  ];
  doc.styles = [{ id: parseId("card"), name: "Card", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 0, b: 0, a: 255 }, color_token: "ink" } }] }];
  return doc;
};

/** The pasted layer as it is drawn. */
function pasted(target: Document): { document: Document; layer: Node } {
  const read = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source(), "page", ["box"])));
  if (!read.ok) throw new Error(read.message);
  const planned = planClipboardPaste({ document: target, pageId: "page", payload: read.payload });
  if (!planned.ok) throw new Error(planned.message);
  const store = new DocumentStore({ document: target });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
  if (!made.ok) throw made.error;
  const document = store.getDocument();
  expect(validate(document).ok).toBe(true);
  const id = planned.root_ids[0]!.value;
  return { document, layer: withBoundValues(document).manifest.pages[0]!.nodes.find((item) => item.id.value === id)! };
}
const looks = (layer: Node) => [layer.geometry.width, layer.surface?.fills?.[0]?.paint];
const expected = [40, expect.objectContaining({ color: { r: 5, g: 6, b: 7, a: 255 } })];

describe("copying layers with modes and styles", () => {
  it("brings them into another project, where the layer looks the same", () => {
    const { document, layer } = pasted(empty("other"));
    expect(looks(layer)).toEqual(expected);
    expect(document.token_collections!.map((item) => [item.name, item.modes!.map((mode) => mode.name)])).toEqual([["Brand", ["North", "South"]]]);
    expect(document.styles!.map((item) => item.name)).toEqual(["Card"]);
  });

  it("takes a collection of the same name and modes that is already there, whatever its ids", () => {
    const target = empty("other");
    target.token_collections = [{ id: parseId("theirs"), name: "Brand", modes: [{ id: "n", name: "North" }, { id: "s", name: "South" }] }];
    const { document, layer } = pasted(target);
    expect(looks(layer)).toEqual(expected);
    expect(layer.modes).toEqual({ theirs: "s" });
    expect(document.token_collections).toHaveLength(1);
  });

  it("keeps both where a collection or a style of that name is something else", () => {
    const target = empty("other");
    target.token_collections = [{ id: parseId("brand"), name: "Brand", modes: [{ id: "a", name: "Day" }, { id: "b", name: "Night" }] }];
    target.styles = [{ id: parseId("card"), name: "Card", kind: "appearance" }];
    const { document, layer } = pasted(target);
    expect(looks(layer)).toEqual(expected);
    expect(document.token_collections!.map((item) => item.name)).toEqual(["Brand", "Brand (copy)"]);
    expect(document.styles!.map((item) => item.name)).toEqual(["Card", "Card (copy)"]);
  });

  it("adds nothing in the same project", () => {
    const { document, layer } = pasted(source());
    expect(looks(layer)).toEqual(expected);
    expect([document.token_collections!.length, document.styles!.length, document.tokens.length]).toEqual([1, 1, 3]);
  });
});

describe("copying an instance whose variant a variable chooses", () => {
  const withChip = (): Document => {
    const doc = empty("source");
    const chip = node("chip-1", { kind: "instance", component_ref: parseId("chip"), variant_tokens: { tone: "tone" } });
    doc.manifest.pages[0]!.nodes = [chip];
    doc.manifest.pages[0]!.ordered_root_ids = [chip.id];
    doc.tokens = [{ id: parseId("tone"), name: "tone", kind: { kind: "text" }, value: "loud", alias: null }];
    doc.components = [{ id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root")], variant_axes: [{ name: "tone", values: ["quiet", "loud"], default_value: "quiet" }], variants: [{ combination: { tone: "quiet" }, properties: {} }, { combination: { tone: "loud" }, properties: {} }] }];
    return doc;
  };

  it("brings the variable, under a new id where the id is taken by another one", () => {
    const read = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(withChip(), "page", ["chip-1"])));
    if (!read.ok) throw new Error(read.message);
    const target = empty("other");
    target.tokens = [{ id: parseId("tone"), name: "other", kind: { kind: "number" }, value: 3, alias: null }];
    const planned = planClipboardPaste({ document: target, pageId: "page", payload: read.payload });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(made.ok ? "" : made.error.message).toBe("");
    const document = store.getDocument();
    const layer = document.manifest.pages[0]!.nodes.find((item) => item.id.value === planned.root_ids[0]!.value)!;
    expect(layer.variant_tokens!.tone).not.toBe("tone");
    expect(resolveInstance(document, layer, "light").variant).toEqual({ tone: "loud" });
  });
});

describe("pasting the same layers again", () => {
  const names = (document: Document) => [document.token_collections!.map((item) => item.name), document.tokens.map((item) => item.name), document.styles!.map((item) => item.name)];
  const different = (collectionId: string, tokenId: string, styleId: string): Document => {
    const target = empty("other");
    target.token_collections = [{ id: parseId(collectionId), name: "Brand", modes: [{ id: "a", name: "Day" }, { id: "b", name: "Night" }] }];
    target.tokens = [{ id: parseId(tokenId), name: "gap", kind: { kind: "number" }, value: 99, alias: null }];
    target.styles = [{ id: parseId(styleId), name: "Card", kind: "appearance" }];
    return target;
  };

  it.each([
    ["ids of their own", different("theirs", "their-gap", "their-card")],
    ["the ids of the source", different("brand", "gap", "card")],
  ])("makes one copy beside what has %s and then uses it", (_, target) => {
    const once = pasted(target);
    const twice = pasted(once.document);
    const thrice = pasted(twice.document);
    expect(names(once.document)[0]).toEqual(["Brand", "Brand (copy)"]);
    expect(names(thrice.document)).toEqual(names(once.document));
    expect(thrice.layer.style).toBe(once.layer.style);
    expect(thrice.layer.modes).toEqual(once.layer.modes);
    expect(looks(thrice.layer)).toEqual(expected);
  });

  it("uses what has the same id and content, though it was renamed or has a mode more", () => {
    const target = pasted(empty("other")).document;
    target.token_collections![0]!.name = "Marka";
    target.token_collections![0]!.modes!.push({ id: "e", name: "East" });
    target.tokens.find((item) => item.id.value === "gap")!.mode_values!.e = { value: 12 };
    target.tokens.find((item) => item.id.value === "gap")!.name = "odstep";
    target.styles![0]!.name = "Karta";
    const { document, layer } = pasted(target);
    expect(names(document)).toEqual(names(target));
    expect(layer.modes).toEqual({ brand: "b" });
    expect(layer.style).toBe("card");
    expect(looks(layer)).toEqual(expected);
  });
});
