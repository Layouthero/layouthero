// V5-F05 (0.3.2): saved styles of appearance and of effects.
import { describe, expect, it } from "vitest";
import { addedFeaturesOf } from "./addedFeatures";
import {
  applyNodeStyle,
  copyNodeStyle,
  detachedStylePatch,
  DocumentStore,
  FORMAT_VERSION,
  parseDocumentJson,
  parseId,
  resolveInstance,
  styledNode,
  toJson,
  validate,
  withBoundValues,
  type Document,
  type Node,
  type Operation,
  type SavedStyle,
} from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const solid = (id: string, color = rgb(9, 9, 9), token?: string) => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color, ...(token ? { color_token: token } : {}) } });
const stroke = (id: string) => ({ id, visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(1, 1, 1) });
const shadow = (id: string, blur: number) => ({ id, visible: true, kind: "outer" as const, blur, spread: 0, offset_x: 0, offset_y: 1, color: rgb(0, 0, 0) });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [solid("f", rgb(9, 9, 9), "brand-color")], strokes: [stroke("s")], shadows: [shadow("a", 4)] };
const raised: SavedStyle = { id: parseId("raised"), name: "Raised", kind: "effects", shadows: [shadow("b", 12)] };

const document = (change: (doc: Document) => void = () => {}): Document => {
  const nodes = [node("box", { style: "card" }), node("lifted", { style: "card", effect_style: "raised" }), node("title", { kind: "text", style: "card", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" } }), node("plain")];
  const doc: Document = {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens: [{ id: parseId("brand-color"), name: "brand", kind: { kind: "color" }, value: rgb(200, 0, 0), alias: null }],
    components: [],
    styles: structuredClone([card, raised]),
  };
  change(doc);
  return doc;
};
const layers = (doc: Document) => doc.manifest.pages[0]!.nodes;
const refusal = (change: (doc: Document) => void) => {
  const held = validate(document(change));
  return held.ok ? "accepted" : held.error.message;
};

describe("saved styles in a document", () => {
  it("are written and read back as they are", () => {
    const text = toJson(document());
    const read = parseDocumentJson(text);
    if (!read.ok) throw read.error;
    expect(validate(read.value).ok).toBe(true);
    expect(read.value.styles).toEqual(document().styles);
    expect(layers(read.value).map((item) => [item.style, item.effect_style])).toEqual([["card", undefined], ["card", "raised"], ["card", undefined], [undefined, undefined]]);
    expect(toJson(read.value)).toBe(text);
  });

  it.each([
    ["a style that is not there", (doc: Document) => { layers(doc)[0]!.style = "gone"; }, "unknown style gone"],
    ["a style of the other kind", (doc: Document) => { layers(doc)[0]!.style = "raised"; }, "not an appearance style"],
    ["a token that is not there", (doc: Document) => { doc.tokens = []; }, "unknown token brand-color"],
    ["a style without a name", (doc: Document) => { doc.styles![0]!.name = " "; }, "needs a name"],
    ["a wrong item", (doc: Document) => { doc.styles![0]!.strokes![0]!.thickness = -1; }, "thickness"],
  ])("refuse %s", (_, change, said) => {
    expect(refusal(change)).toContain(said);
  });

  it("refuses a kind of style it does not know, by name, and drops nothing", () => {
    const text = JSON.parse(toJson(document())) as { styles: { kind: string }[] };
    text.styles[1]!.kind = "grid";
    const read = parseDocumentJson(JSON.stringify(text));
    expect(read.ok ? "read" : read.error.message).toContain("'grid'");
  });
});

describe("a layer with a style", () => {
  it("looks as the style says, with the token's value, and keeps what is stored", () => {
    const doc = document();
    const [box, lifted, title, plain] = layers(withBoundValues(doc));
    expect(box!.paint).toEqual({ kind: "none" });
    expect(box!.surface).toMatchObject({ fills: [{ paint: { color: rgb(200, 0, 0) } }], strokes: [{ id: "s" }], shadows: [{ blur: 4 }] });
    expect(lifted!.surface).toMatchObject({ fills: [{ id: "f" }], shadows: [{ blur: 12 }] });
    expect(title!.surface).toMatchObject({ on_content: true, fills: [{ id: "f" }], shadows: [{ blur: 4 }] });
    // Letters cast the style's shadow, with no spread.
    expect(title!.surface!.shadows).toEqual([shadow("a", 4)]);
    expect(plain).toBe(layers(doc)[3]);
    expect(layers(doc)[0]).toEqual(layers(document())[0]);
    expect(styledNode(doc, layers(doc)[3]!)).toBe(layers(doc)[3]);
  });

  it("looks the same after the style is taken off it", () => {
    const doc = document((change) => { layers(change)[1]!.token_bindings = { fill: parseId("brand-color") }; });
    for (const index of [0, 1, 2]) {
      const store = new DocumentStore({ document: doc });
      const layer = layers(doc)[index]!;
      const patch = detachedStylePatch(doc, layer, ["style", "effect_style"]);
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: layer.id, patch }] });
      expect(made.ok ? "" : made.error.message).toBe("");
      const after = layers(store.getDocument())[index]!;
      expect([after.style, after.effect_style]).toEqual([undefined, undefined]);
      const look = (item: Node) => [item.paint, item.surface];
      // The token stays on the item that used it.
      expect(look(layers(withBoundValues(store.getDocument()))[index]!)).toEqual(look(layers(withBoundValues(doc))[index]!));
    }
  });
});

describe("a style and an instance", () => {
  it("shows the component's style, and the one put on the instance over it", () => {
    const doc = document((change) => {
      change.components = [{ id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root", { style: "card" })] }];
      change.styles!.push({ id: parseId("green"), name: "Green", kind: "appearance", fills: [solid("g", rgb(0, 200, 0))] });
      for (const [id, extra] of [["as-made", {}], ["green-one", { style: "green" }]] as const) {
        layers(change).push(node(id, { kind: "instance", component_ref: parseId("chip"), ...extra }));
        change.manifest.pages[0]!.ordered_root_ids.push(parseId(id));
      }
    });
    const colour = (id: string) => resolveInstance(doc, layers(doc).find((item) => item.id.value === id)!, "light").resolved_nodes[0]!.node.surface!.fills![0]!.paint;
    expect([colour("as-made"), colour("green-one")]).toMatchObject([{ color: rgb(200, 0, 0) }, { color: rgb(0, 200, 0) }]);
  });
});

describe("the commands for styles", () => {
  const apply = (store: DocumentStore, ...operations: Operation[]) => store.applyBatch({ expected_revision: store.getRevision(), operations });

  it("make, change and apply a style; a change shows on every layer that has it, and undo takes it back", () => {
    const store = new DocumentStore({ document: document() });
    const made = apply(store, { kind: "CreateStyle", style: { id: parseId("line"), name: "Line", kind: "appearance", strokes: [stroke("s")] } }, { kind: "UpdateNode", id: parseId("plain"), patch: { style: "line" } });
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(apply(store, { kind: "UpdateStyle", id: parseId("card"), patch: { name: "Panel", shadows: null } }).ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.styles!.map((style) => style.name)).toEqual(["Panel", "Raised", "Line"]);
    expect(layers(withBoundValues(doc))[0]!.surface!.shadows).toBeUndefined();
    store.undo();
    expect(layers(withBoundValues(store.getDocument()))[0]!.surface!.shadows).toHaveLength(1);
  });

  it("does not delete a style that layers have, unless told to; then they keep their look", () => {
    const store = new DocumentStore({ document: document() });
    const refused = apply(store, { kind: "DeleteStyle", id: parseId("card") });
    expect(refused.ok ? "applied" : [refused.error.code, (refused.error.details as { node_ids: string[] }).node_ids]).toEqual(["STYLE_IN_USE", ["box", "lifted", "title"]]);
    const before = layers(withBoundValues(store.getDocument())).map((item) => [item.paint, item.surface]);
    const made = apply(store, { kind: "DeleteStyle", id: parseId("card"), detach: true });
    expect(made.ok ? "" : made.error.message).toBe("");
    const doc = store.getDocument();
    expect([doc.styles!.map((style) => style.name), layers(doc).map((item) => item.style)]).toEqual([["Raised"], [undefined, undefined, undefined, undefined]]);
    expect(layers(withBoundValues(doc)).map((item) => [item.paint, item.surface])).toEqual(before);
  });

  it("does not delete a token a style uses", () => {
    const store = new DocumentStore({ document: document() });
    const refused = apply(store, { kind: "DeleteToken", id: parseId("brand-color") });
    expect(refused.ok ? "applied" : [refused.error.code, refused.error.message]).toEqual(["TOKEN_IN_USE", expect.stringContaining("style Card")]);
  });
});

describe("a saved style and the effects of 0.2.7", () => {
  const blur = (radius: number, kind: "layer" | "background" = "layer") => ({ kind, radius, visible: true });
  const soft: SavedStyle = { id: parseId("soft"), name: "Soft", kind: "effects", shadows: [{ ...shadow("c", 6), spread: 3, behind: true }], blur: blur(3, "background"), more_blur: [blur(5)] };
  const flat: SavedStyle = { id: parseId("flat"), name: "Flat", kind: "effects", blur: blur(2) };
  const word = { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" };

  const withLayers = (...nodes: Node[]): Document =>
    document((doc) => {
      doc.styles = structuredClone([card, raised, soft, flat]);
      doc.manifest.pages[0]!.nodes = nodes;
      doc.manifest.pages[0]!.ordered_root_ids = nodes.map((item) => item.id);
    });
  const read = (doc: Document) => {
    const parsed = parseDocumentJson(toJson(doc));
    if (!parsed.ok) throw parsed.error;
    const held = validate(parsed.value);
    if (!held.ok) throw held.error;
    return parsed.value;
  };
  const shown = (doc: Document, index = 0) => layers(withBoundValues(doc))[index]!.surface;
  /** Takes the styles off the first layer and returns what it then stores and shows. */
  const detached = (doc: Document) => {
    const store = new DocumentStore({ document: doc });
    const layer = layers(doc)[0]!;
    const patch = detachedStylePatch(doc, layer, ["style", "effect_style"]);
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: layer.id, patch }] });
    if (!made.ok) throw made.error;
    return shown(store.getDocument());
  };

  it("holds further blurs, is read back with them, and gives them", () => {
    const doc = read(withLayers(node("box", { effect_style: "soft" })));
    expect(doc.styles!.find((style) => style.id.value === "soft")!.more_blur).toEqual([blur(5)]);
    expect(shown(doc)).toMatchObject({ blur: blur(3, "background"), more_blur: [blur(5)] });
    expect(detached(doc)).toEqual(shown(doc));
  });

  it("leaves no further blur of the layer where the style has one blur or none", () => {
    const own = { surface: { blur: blur(1), more_blur: [blur(8)] } };
    for (const style of ["flat", "raised"]) {
      const doc = read(withLayers(node("box", { ...own, effect_style: style })));
      expect(shown(doc)!.more_blur, style).toBeUndefined();
      expect(detached(doc), style).toEqual(shown(doc));
    }
    // The layer keeps what it stores.
    expect(layers(withLayers(node("box", { ...own, effect_style: "raised" })))[0]!.surface).toEqual(own.surface);
  });

  it("gives letters its shadows and blurs, as letters can draw them", () => {
    const doc = read(withLayers(node("title", { kind: "text", text: word, effect_style: "soft" })));
    // No spread, no shadow behind and nothing blurred behind the letters.
    expect(shown(doc)).toEqual({ on_content: true, shadows: [shadow("c", 6)], blur: blur(5) });
    expect(detached(doc)).toEqual(shown(doc));
  });

  it("does not bring out what an unmarked text holds and nothing draws", () => {
    const stale = { fills: [solid("old")], strokes: [stroke("old-s")], blur: blur(9), blend: { mode: "multiply" as const, isolated: false } };
    const doc = read(withLayers(node("title", { kind: "text", text: word, surface: stale, effect_style: "raised" })));
    expect(shown(doc)).toEqual({ on_content: true, shadows: [shadow("b", 12)] });
    expect(detached(doc)).toEqual(shown(doc));
  });

  it("keeps the blend mode a text draws with", () => {
    const blend = { mode: "multiply" as const, isolated: false };
    const doc = read(withLayers(node("title", { kind: "text", text: word, surface: { on_content: true, blend }, style: "card" })));
    expect(shown(doc)).toMatchObject({ on_content: true, blend, shadows: [{ blur: 4 }], fills: [{ id: "f" }] });
    expect(detached(doc)).toEqual(shown(doc));
  });

  it("gives a layer only what its kind can hold", () => {
    const sided: SavedStyle = { id: parseId("sided"), name: "Sided", kind: "appearance", strokes: [{ ...stroke("s"), sides: ["top"], dash: [4, 2], dash_fit: "corners" }], shadows: [{ ...shadow("d", 2), behind: true }] };
    const path = { curves: [{ id: "c0", p0: { x: 0, y: 0 }, c1: { x: 1, y: 1 }, c2: { x: 2, y: 2 }, p1: { x: 3, y: 3 } }] };
    const doc = withLayers(node("line", { kind: "rect", surface: path, style: "sided" }));
    doc.styles!.push(sided);
    const surface = shown(read(doc))!;
    expect(surface.strokes![0]).not.toHaveProperty("sides");
    expect(surface.strokes![0]).not.toHaveProperty("dash_fit");
    expect(surface.shadows![0]).not.toHaveProperty("behind");
    expect(detached(read(doc))).toEqual(surface);
  });

  it("is updated with further blurs, and they are taken away again", () => {
    const store = new DocumentStore({ document: withLayers(node("box", { effect_style: "flat" })) });
    const change = (patch: Record<string, unknown>) => {
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateStyle", id: parseId("flat"), patch } as Operation] });
      expect(made.ok ? "" : made.error.message).toBe("");
      return shown(store.getDocument());
    };
    expect(change({ more_blur: [blur(7)] })!.more_blur).toEqual([blur(7)]);
    expect(change({ more_blur: null })!.more_blur).toBeUndefined();
  });

  it("goes with a copied style instead of the hidden effects of the layer", () => {
    const blend = { mode: "multiply" as const, isolated: false };
    const layer = node("box", { effect_style: "soft", surface: { shadows: [{ ...shadow("o", 2), behind: true }], blur: blur(1), more_blur: [blur(8)], blend } });
    const copied = copyNodeStyle(layer, withLayers(layer));
    expect(copied.fields.effects).toEqual({ blend });
  });

  it("comes off a layer that effects are pasted onto, so that they show", () => {
    const source = node("from", { surface: { shadows: [{ ...shadow("o", 2), behind: true }] } });
    const doc = withLayers(node("box", { effect_style: "raised" }), source);
    const { patch } = applyNodeStyle(doc, copyNodeStyle(source), layers(doc)[0]!);
    expect(patch.effect_style).toBeNull();
    const store = new DocumentStore({ document: doc });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: parseId("box"), patch }] });
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(shown(store.getDocument())!.shadows).toEqual([{ ...shadow("o", 2), behind: true }]);
  });
});

describe("corners in an appearance style (styles.corners.1)", () => {
  const corners = { radii: [8, 8, 8, 8] as [number, number, number, number], smooth: 0.5, proportion_lock: true };
  const withCorners = (doc: Document) => { doc.styles![0]!.corners = structuredClone(corners); return doc; };

  it("gives the corners, and the layer's radius variable no longer paints over", () => {
    const doc = withCorners(document());
    const layer = node("box", { style: "card", surface: { corners: { radii: [1, 1, 1, 1], smooth: 0, proportion_lock: false } }, token_bindings: { radius: parseId("round"), fill: parseId("brand-color") } });
    const shown = styledNode(doc, layer);
    expect(shown.surface?.corners).toEqual(corners);
    expect(shown.token_bindings?.radius).toBeUndefined();
  });

  it("detaches with the corners, and takes the radius binding off", () => {
    const doc = withCorners(document());
    const layer = node("box", { style: "card", token_bindings: { radius: parseId("round") } });
    const patch = detachedStylePatch(doc, layer, ["style"]);
    expect(patch.surface?.corners).toEqual(corners);
    expect(patch.token_bindings).toEqual({});
    const doc2 = document();
    const layer2 = node("box", { style: "card", surface: { corners: { radii: [2, 2, 2, 2], smooth: 0, proportion_lock: false } }, token_bindings: { radius: parseId("round") } });
    const untouched = detachedStylePatch(doc2, layer2, ["style"]);
    expect(untouched.surface?.corners).toEqual({ radii: [2, 2, 2, 2], smooth: 0, proportion_lock: false });
    expect(untouched.token_bindings).toBeUndefined();
  });

  it("is ignored by a text and by an ellipse, and keeps their own corners", () => {
    const doc = withCorners(document());
    const own = { radii: [3, 3, 3, 3] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const text = node("t", { kind: "text", style: "card", surface: { corners: own }, text: { characters: "Hi", font_size: 16, font_id: "f" } });
    expect(styledNode(doc, text).surface?.corners).toEqual(own);
    const ellipse = node("e", { kind: "ellipse", style: "card", surface: { corners: own } });
    expect(styledNode(doc, ellipse).surface?.corners).toEqual(own);
    const image = node("i", { kind: "image", style: "card" });
    expect(styledNode(doc, image).surface?.corners).toEqual(corners);
  });

  it("taking the corners away leaves the feature and gives layers their own corners back", () => {
    const own = { radii: [3, 3, 3, 3] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const doc = withCorners(document());
    layers(doc)[0]!.surface = { corners: structuredClone(own) };
    expect(styledNode(doc, layers(doc)[0]!).surface?.corners).toEqual(corners);
    expect(addedFeaturesOf(JSON.parse(toJson(doc)))).toContain("styles.corners.1");
    const store = new DocumentStore({ document: doc });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateStyle", id: parseId("card"), patch: { corners: null } }] });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    const after = store.getDocument();
    expect(after.styles![0]!.corners).toBeUndefined();
    const written = JSON.parse(toJson(after)) as { manifest: { required_features?: string[] } };
    expect(written.manifest.required_features ?? []).not.toContain("styles.corners.1");
    expect(styledNode(after, layers(after)[0]!).surface?.corners).toEqual(own);
  });

  it("an instance value naming a cornered style draws its corners, through push and reset", () => {
    const own = { radii: [3, 3, 3, 3] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const doc = document();
    doc.styles = [{ id: parseId("cornered"), name: "Cornered", kind: "appearance", fills: [solid("f")], corners: structuredClone(corners) }];
    doc.components = [{ id: parseId("chip"), name: "Chip", root_node_id: parseId("root"), nodes: [node("root", { surface: { corners: structuredClone(own) } })], overrides_whitelist: ["root.style"] }];
    const instance = node("inst", { kind: "instance", component_ref: parseId("chip"), overrides: { "root.style": "cornered" } });
    doc.manifest.pages[0]!.nodes = [instance];
    doc.manifest.pages[0]!.ordered_root_ids = [instance.id];
    const drawn = () => resolveInstance(storeDoc(), instance).resolved_nodes[0]!.node.surface?.corners;
    const storeDoc = () => store.getDocument();
    const store = new DocumentStore({ document: doc });
    expect(drawn()).toEqual(corners);
    const pushed = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "PushOverrides", instance_id: parseId("inst"), confirm: true }] });
    expect(pushed.ok ? "" : pushed.error.message).toBe("");
    expect(storeDoc().components[0]!.nodes[0]!.style).toBe("cornered");
    expect(storeDoc().manifest.pages[0]!.nodes[0]!.overrides).toEqual({});
    expect(drawn()).toEqual(corners);
    const reset = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "ResetOverride", instance_id: parseId("inst"), key: "root.style" }] });
    expect(reset.ok ? "" : reset.error.message).toBe("");
    expect(drawn()).toEqual(corners);
  });

  it("refuses corners in an effect style and bad numbers, and needs the feature", () => {
    const effect = document((doc) => { doc.styles![1]!.corners = structuredClone(corners); });
    const heldEffect = validate(effect);
    expect(heldEffect.ok ? "accepted" : heldEffect.error.message).toContain("corners");
    const bad = document((doc) => { doc.styles![0]!.corners = { radii: [1, 2, 3], smooth: 0, proportion_lock: false } as unknown as typeof corners; });
    const heldBad = validate(bad);
    expect(heldBad.ok ? "accepted" : heldBad.error.message).toContain("corners");
    const fromAdded = addedFeaturesOf(JSON.parse(toJson(withCorners(document()))));
    expect(fromAdded).toContain("styles.corners.1");
    expect(fromAdded).toContain("styles.saved.1");
  });
});

describe("MoveStyle", () => {
  const apply = (store: DocumentStore, ...operations: Operation[]) => store.applyBatch({ expected_revision: store.getRevision(), operations });
  const order = (store: DocumentStore) => store.getDocument().styles!.map((style) => style.id.value);

  it("moves to both ends and onto itself, and undo takes it back", () => {
    const store = new DocumentStore({ document: document() });
    expect(apply(store, { kind: "MoveStyle", id: parseId("raised"), index: 0 }).ok).toBe(true);
    expect(order(store)).toEqual(["raised", "card"]);
    expect(apply(store, { kind: "MoveStyle", id: parseId("raised"), index: 1 }).ok).toBe(true);
    expect(order(store)).toEqual(["card", "raised"]);
    expect(apply(store, { kind: "MoveStyle", id: parseId("raised"), index: 1 }).ok).toBe(true);
    expect(order(store)).toEqual(["card", "raised"]);
    store.undo();
    expect(order(store)).toEqual(["card", "raised"]);
    store.undo();
    expect(order(store)).toEqual(["raised", "card"]);
  });

  it("refuses an index out of range and an unknown id", () => {
    const store = new DocumentStore({ document: document() });
    const tooFar = apply(store, { kind: "MoveStyle", id: parseId("card"), index: 2 });
    expect(tooFar.ok ? "applied" : tooFar.error.code).toBe("VALIDATION");
    const negative = apply(store, { kind: "MoveStyle", id: parseId("card"), index: -1 });
    expect(negative.ok ? "applied" : negative.error.code).toBe("VALIDATION");
    const unknown = apply(store, { kind: "MoveStyle", id: parseId("gone"), index: 0 });
    expect(unknown.ok ? "applied" : unknown.error.code).toBe("VALIDATION");
    expect(order(store)).toEqual(["card", "raised"]);
  });
});

describe("style folders by name", () => {
  const named = (id: string, name: string): SavedStyle => ({ id: parseId(id), name, kind: "appearance" });
  const folders = (doc: Document) => doc.styles!.map((style) => style.name);

  it("gives the tree in the order of the list, a folder where its first style stands", async () => {
    const { styleFolders } = await import("./styles");
    const tree = styleFolders([named("a", "Card"), named("b", "Buttons/Primary"), named("c", "Buttons/Secondary"), named("d", "Forms/Input"), named("e", "Buttons/Ghost")]);
    expect(tree.map((entry) => entry.kind === "style" ? entry.style.name : entry.name)).toEqual(["Card", "Buttons", "Forms"]);
    const buttons = tree[1] as { children: { style: SavedStyle }[] };
    expect(buttons.children.map((child) => child.style.name)).toEqual(["Buttons/Primary", "Buttons/Secondary", "Buttons/Ghost"]);
  });

  it("empty parts and spaces do not make a nameless folder; a name of only slashes stays a name", async () => {
    const { styleFolders } = await import("./styles");
    const tree = styleFolders([named("a", " / Primary / "), named("b", "///"), named("c", "Buttons//Secondary")]);
    expect(tree).toHaveLength(3);
    expect((tree[0] as { style: SavedStyle }).style.id.value).toBe("a");
    expect((tree[1] as { style: SavedStyle }).style.name).toBe("///");
    expect((tree[2] as { children: { style: SavedStyle }[] }).children[0]!.style.id.value).toBe("c");
  });

  it("renameStyleFolder gives one batch of UpdateStyle, and to empty leaves the folder", async () => {
    const { renameStyleFolder } = await import("./styles");
    const doc = document((doc) => { doc.manifest.pages[0]!.nodes = []; doc.manifest.pages[0]!.ordered_root_ids = []; doc.styles = [named("a", "Buttons/Primary"), named("b", "Buttons/Secondary"), named("c", "Card")]; });
    const batch = renameStyleFolder(doc, "Buttons", "Actions");
    expect(batch.operations).toEqual([
      { kind: "UpdateStyle", id: parseId("a"), patch: { name: "Actions/Primary" } },
      { kind: "UpdateStyle", id: parseId("b"), patch: { name: "Actions/Secondary" } },
    ]);
    const store = new DocumentStore({ document: doc });
    const left = renameStyleFolder(doc, "Buttons", "");
    expect(store.applyBatch(left!).ok).toBe(true);
    expect(folders(store.getDocument())).toEqual(["Primary", "Secondary", "Card"]);
  });

  it("renameStyleFolder renames a folder at any depth, part by part, and empty to lifts one level", async () => {
    const { renameStyleFolder } = await import("./styles");
    const doc = document((doc) => { doc.manifest.pages[0]!.nodes = []; doc.manifest.pages[0]!.ordered_root_ids = []; doc.styles = [
      named("a", "Buttons/Small/Primary"), named("b", "Buttons/Small/Deep/X"), named("c", "Buttons/Primary"),
      named("d", "Other/Small/Y"), named("e", "Buttons/Small"), named("f", " Buttons / Small / Primary "),
    ]; });
    const batch = renameStyleFolder(doc, " Buttons / Small ", "Buttons/Tiny");
    expect(batch.operations).toEqual([
      { kind: "UpdateStyle", id: parseId("a"), patch: { name: "Buttons/Tiny/Primary" } },
      { kind: "UpdateStyle", id: parseId("b"), patch: { name: "Buttons/Tiny/Deep/X" } },
      { kind: "UpdateStyle", id: parseId("f"), patch: { name: "Buttons/Tiny/Primary" } },
    ]);
    const lifted = renameStyleFolder(doc, "Buttons/Small", "");
    expect(lifted.operations).toEqual([
      { kind: "UpdateStyle", id: parseId("a"), patch: { name: "Buttons/Primary" } },
      { kind: "UpdateStyle", id: parseId("b"), patch: { name: "Buttons/Deep/X" } },
      { kind: "UpdateStyle", id: parseId("f"), patch: { name: "Buttons/Primary" } },
    ]);
    const moved = renameStyleFolder(doc, "Buttons/Small", " Actions / Mini ");
    expect(moved.operations[0]).toEqual({ kind: "UpdateStyle", id: parseId("a"), patch: { name: "Actions/Mini/Primary" } });
  });

  it("renameStyleFolder with a kind renames only the styles of that kind", async () => {
    const { renameStyleFolder } = await import("./styles");
    const doc = document((doc) => { doc.manifest.pages[0]!.nodes = []; doc.manifest.pages[0]!.ordered_root_ids = []; doc.styles = [
      named("a", "Brand/Primary"), { ...named("b", "Brand/Soft"), kind: "effects" as const }, named("c", "Brand/Other"),
    ]; });
    const batch = renameStyleFolder(doc, "Brand", "Actions", "appearance");
    expect(batch.operations).toEqual([
      { kind: "UpdateStyle", id: parseId("a"), patch: { name: "Actions/Primary" } },
      { kind: "UpdateStyle", id: parseId("c"), patch: { name: "Actions/Other" } },
    ]);
    const effectsOnly = renameStyleFolder(doc, "Brand", "Actions", "effects");
    expect(effectsOnly.operations).toEqual([{ kind: "UpdateStyle", id: parseId("b"), patch: { name: "Actions/Soft" } }]);
  });

  it("duplicateStyle copies with new item ids and puts the copy right after the original", async () => {
    const { duplicateStyle } = await import("./styles");
    const doc = document();
    const batch = duplicateStyle(doc, "card", "Card copy");
    expect(batch).not.toBeNull();
    const ops = batch!.operations;
    expect(ops[0]!.kind).toBe("CreateStyle");
    const created = (ops[0] as { style: SavedStyle }).style;
    expect(created.name).toBe("Card copy");
    expect(created.id.value).not.toBe("card");
    expect(created.fills![0]!.id).not.toBe("f");
    expect(created.strokes![0]!.id).not.toBe("s");
    expect(created.shadows![0]!.id).not.toBe("a");
    expect(ops[1]).toEqual({ kind: "MoveStyle", id: created.id, index: 1 });
    const store = new DocumentStore({ document: doc });
    expect(store.applyBatch(batch!).ok).toBe(true);
    expect(store.getDocument().styles!.map((style) => style.name)).toEqual(["Card", "Card copy", "Raised"]);
  });
});
