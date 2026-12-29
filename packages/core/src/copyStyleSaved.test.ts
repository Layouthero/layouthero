// V5-F05: copy and paste of a style from and onto a layer that uses a saved style. What is pasted is what was
// seen, and it is seen after the paste.
import { describe, expect, it } from "vitest";
import { applyNodeStyle, buildApplyStyleOperations, copyNodeStyle, parseClipboardStyle, serializeClipboardStyle } from "./clipboard";
import { DocumentStore, FORMAT_VERSION, parseId, styledNode, type Document, type Node, type SavedStyle } from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const fill = (id: string) => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: rgb(9, 9, 9) } });
const stroke = (id: string) => ({ id, visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(1, 1, 1) });
const shadow = (id: string, blur: number) => ({ id, visible: true, kind: "outer" as const, blur, spread: 0, offset_x: 0, offset_y: 1, color: rgb(0, 0, 0) });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const word = (id: string, extra: Partial<Node> = {}) => node(id, { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, ...extra });
const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [fill("f")], strokes: [stroke("s")], shadows: [shadow("a", 4)] };
const raised: SavedStyle = { id: parseId("raised"), name: "Raised", kind: "effects", shadows: [shadow("b", 12)] };
const green = { kind: "solid" as const, r: 0, g: 200, b: 0, a: 255 };

function document(styles: SavedStyle[] = [card, raised]): Document {
  const named = styles.length > 0;
  const nodes = [
    node("box", named ? { style: "card" } : {}),
    node("lifted", named ? { style: "card", effect_style: "raised" } : {}),
    node("plain", { paint: green }),
    word("title", named ? { style: "card" } : {}),
    word("note", { paint: green }),
  ];
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens: [],
    components: [],
    styles: structuredClone(styles),
  };
}

const layer = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const seen = (doc: Document, id: string) => {
  const { paint, surface } = styledNode(doc, layer(doc, id));
  return { paint, surface };
};

/** Copies from one layer, through the text the system clipboard holds, and pastes onto another. */
function paste(from: string, to: string, source = document(), target = source) {
  const style = parseClipboardStyle(serializeClipboardStyle(copyNodeStyle(layer(source, from), source)))!;
  const plan = buildApplyStyleOperations(target, style, [to]);
  if (!plan.ok) throw new Error(plan.message);
  const store = new DocumentStore({ document: structuredClone(target) });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!result.ok) throw new Error(result.error.message);
  return { after: store.getDocument(), skipped: plan.applications[0]!.skipped };
}

describe("copying the style of a layer that uses a saved style", () => {
  it("gives the other layer the saved style, not the values hidden under it", () => {
    const { after, skipped } = paste("box", "plain");
    expect(layer(after, "plain").style).toBe("card");
    expect(layer(after, "plain").paint).toEqual(green);
    expect(seen(after, "plain")).toEqual(seen(document(), "box"));
    expect(skipped).toEqual([]);
  });

  it("takes the effect style along, and takes it away where the source has none", () => {
    expect(seen(paste("lifted", "plain").after, "plain")).toEqual(seen(document(), "lifted"));
    const back = paste("box", "lifted").after;
    expect(layer(back, "lifted").effect_style ?? null).toBeNull();
    expect(seen(back, "lifted")).toEqual(seen(document(), "box"));
  });

  it("says so in a project that does not have the style, and gives the values that were seen", () => {
    const other = document([]);
    const { after, skipped } = paste("box", "plain", document(), other);
    expect(skipped).toContain("style");
    expect(layer(after, "plain").style).toBeUndefined();
    expect(seen(after, "plain").surface).toEqual(seen(document(), "box").surface);
  });

  it("does not take another style that only has the same id", () => {
    const other = document([{ ...card, name: "Banner" }, raised]);
    expect(paste("box", "plain", document(), other).skipped).toContain("style");
  });
});

describe("pasting a style onto a layer that uses a saved style", () => {
  /** A text that says the paint alone, as an older version wrote it. */
  function pastePaintAlone(to: string): Document {
    const doc = document();
    const style = parseClipboardStyle(JSON.stringify({ kind: "layouthero.style", format_version: 1, source_kind: "frame", fields: { paint: green } }))!;
    const plan = buildApplyStyleOperations(doc, style, [to]);
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document: doc });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations }).ok).toBe(true);
    return store.getDocument();
  }

  it("is seen: the style is taken off, and what was not pasted stays", () => {
    const after = pastePaintAlone("box");
    expect(layer(after, "box").style ?? null).toBeNull();
    expect(seen(after, "box")).toEqual({ paint: green, surface: { strokes: card.strokes, shadows: card.shadows } });
    // A whole look takes what the source does not have.
    expect(seen(paste("plain", "box").after, "box")).toEqual({ paint: green, surface: undefined });
  });

  it("keeps the effect style, which the paste brings nothing against", () => {
    const after = pastePaintAlone("lifted");
    expect(layer(after, "lifted").effect_style).toBe("raised");
    expect(seen(after, "lifted").surface?.shadows).toEqual(raised.shadows);
    expect(layer(paste("plain", "lifted").after, "lifted").effect_style ?? null).toBeNull();
  });

  it("shows the pasted colour on letters too", () => {
    const after = paste("note", "title").after;
    expect(layer(after, "title").style ?? null).toBeNull();
    expect(seen(after, "title").paint).toEqual(green);
    expect(seen(after, "title").surface?.fills ?? []).toEqual([]);
  });

  it("takes off an effect style that a pasted shadow variable would lie under", () => {
    const doc = document();
    doc.tokens = [{ id: parseId("lift"), name: "lift", kind: { kind: "shadow" }, value: null, alias: null }];
    layer(doc, "plain").token_bindings = { shadow: parseId("lift") };
    const { patch } = applyNodeStyle(doc, copyNodeStyle(layer(doc, "plain"), doc), layer(doc, "lifted"));
    expect(patch).toMatchObject({ style: null, effect_style: null, token_bindings: { shadow: { value: "lift" } } });
  });
});
