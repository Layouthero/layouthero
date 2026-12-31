// V5-F11 (0.4.10) "Copy the look": a pasted style shows what the source shows.
import { describe, expect, it } from "vitest";
import { buildApplyStyleOperations, clipboardStyleParts, copyNodeStyle, styleTargetGaps, copyStylePiece, type StylePiece, parseClipboardStyle, serializeClipboardStyle } from "./clipboard";
import { DocumentStore, FORMAT_VERSION, parseId, resolveNodeCorners, resolveNodePaint, styledNode, createFollowingStore, resolveInstance, type Component, type Document, type Node, type SavedStyle, type Token } from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const PICTURE = "a".repeat(64);
const solid = (id: string, color = rgb(9, 9, 9)) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color } });
const gradient = (id: string) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: `${id}-1`, offset: 0, color: rgb(255, 0, 0) }, { id: `${id}-2`, offset: 1, color: rgb(0, 0, 255) }] } } });
const stroke = (id: string) => ({ id, visible: true, thickness: 3, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(1, 2, 3) });
const shadow = (id: string) => ({ id, visible: true, kind: "outer" as const, blur: 8, spread: 0, offset_x: 2, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 120 } });
const corners = { radii: [12, 12, 12, 12] as [number, number, number, number], smooth: 0, proportion_lock: true };
const blur = { kind: "layer" as const, radius: 2 };
const blend = { mode: "multiply" as const, isolated: false };

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const word = (id: string, extra: Partial<Node> = {}) => node(id, { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, ...extra });

const everything = { fills: [gradient("g"), solid("s")], strokes: [stroke("k")], shadows: [shadow("d")], blur, blend, corners };
const rich = () => node("rich", { kind: "rect", opacity: 0.5, surface: structuredClone(everything) });
/** A layer that already has a look of its own, all of which must give way. */
const busy = (id: string, kind: Node["kind"] = "rect") =>
  node(id, { kind, paint: { kind: "solid", r: 0, g: 200, b: 0, a: 255 }, opacity: 0.9, surface: { fills: [solid("old")], strokes: [stroke("oldk")], shadows: [shadow("oldd")], corners: { radii: [2, 2, 2, 2], smooth: 0, proportion_lock: true } } });

function document(nodes: Node[], extra: Partial<Document> = {}): Document {
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens: [],
    components: [],
    ...extra,
  };
}
const layer = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;

/** What a person sees of a layer: everything "the look" is made of. */
const look = (doc: Document, id: string) => {
  const stored = layer(doc, id);
  const shown = styledNode(doc, stored);
  const surface = shown.surface ?? {};
  return {
    paint: resolveNodePaint(doc, shown, "light"),
    fills: surface.fills ?? [],
    strokes: surface.strokes ?? [],
    shadows: surface.shadows ?? [],
    blur: surface.blur ?? null,
    blend: surface.blend?.mode ?? "normal",
    corners: (resolveNodeCorners(doc, shown, "light") ?? surface.corners)?.radii ?? [0, 0, 0, 0],
    opacity: shown.opacity ?? 1,
  };
};

/** Copies from one layer, through the text the system clipboard holds, and pastes onto others. */
function paste(source: Document, from: string, to: string | string[], target: Document = source) {
  const style = parseClipboardStyle(serializeClipboardStyle(copyNodeStyle(layer(source, from), source)))!;
  const plan = buildApplyStyleOperations(target, style, [to].flat());
  if (!plan.ok) throw new Error(plan.message);
  const store = new DocumentStore({ document: structuredClone(target) });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!result.ok) throw new Error(result.error.message);
  return { after: store.getDocument(), skipped: plan.applications[0]?.skipped ?? [], plan, style, store };
}

describe("the look goes whole", () => {
  it("a gradient box gives its gradient, not an empty paint", () => {
    const doc = document([rich(), busy("to")]);
    const { after, skipped } = paste(doc, "rich", "to");
    expect(look(after, "to")).toEqual(look(doc, "rich"));
    expect(skipped).toEqual([]);
  });

  it("takes away what the source does not have", () => {
    const doc = document([node("bare", { kind: "rect", paint: { kind: "solid", r: 5, g: 6, b: 7, a: 255 } }), busy("to")]);
    expect(look(paste(doc, "bare", "to").after, "to")).toEqual(look(doc, "bare"));
  });

  it.each([["rect", "frame"], ["frame", "rect"], ["rect", "image"], ["frame", "frame"]] as const)("from a %s onto a %s", (from, to) => {
    const source = node("from", { kind: from, opacity: 0.5, paint: { kind: "solid", r: 5, g: 6, b: 7, a: 255 }, surface: { strokes: [stroke("k")], shadows: [shadow("d")], blur, blend: { mode: "multiply", isolated: false } } });
    const doc = document([source, node("to", { kind: to })]);
    const { after } = paste(doc, "from", "to");
    expect(look(after, "to")).toMatchObject({ paint: look(doc, "from").paint, strokes: [stroke("k")], shadows: [shadow("d")], blur, blend: "multiply", opacity: 0.5 });
  });

  it("onto a text: letters take the fills and strokes, and what letters cannot hold is named", () => {
    const doc = document([rich(), word("to")]);
    const { after, skipped } = paste(doc, "rich", "to");
    expect(layer(after, "to").surface).toMatchObject({ on_content: true, fills: everything.fills, strokes: [stroke("k")], shadows: [shadow("d")], blur });
    expect(layer(after, "to").opacity).toBe(0.5);
    expect(skipped).toContain("surface.corners");
  });

  it("onto a group: opacity and blend, the rest named", () => {
    const doc = document([rich(), node("to", { kind: "group" })]);
    const { after, skipped } = paste(doc, "rich", "to");
    expect(look(after, "to")).toMatchObject({ opacity: 0.5, blend: "multiply", fills: [], strokes: [], shadows: [] });
    expect(skipped).toEqual(expect.arrayContaining(["surface.fills", "surface.strokes", "surface.shadows", "surface.blur", "surface.corners"]));
  });

  it("a group gives its opacity alone and leaves the paint of the target", () => {
    const doc = document([node("from", { kind: "group", opacity: 0.25 }), busy("to")]);
    const { after, skipped } = paste(doc, "from", "to");
    expect(look(after, "to")).toEqual({ ...look(doc, "to"), opacity: 0.25 });
    expect(skipped).toEqual([]);
  });

  it("takes the typography between texts", () => {
    const doc = document([word("from", { paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, text: { characters: "Head", font_size: 40, font_id: "inter-bold-4.0" } }), word("to")]);
    expect(layer(paste(doc, "from", "to").after, "to").text).toMatchObject({ characters: "Hi", font_size: 40, font_id: "inter-bold-4.0" });
  });

  it("takes a picture fill where the project has the picture, and names it where it has not", () => {
    const fill = { id: "p", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "image" as const, asset_ref: PICTURE, status: "ok" as const } };
    const doc = document([node("from", { kind: "rect", surface: { fills: [fill] } }), node("to", { kind: "rect" })]);
    expect(layer(paste(doc, "from", "to").after, "to").surface?.fills).toEqual([fill]);
    const other = document([node("to", { kind: "rect" })]);
    const away = paste(doc, "from", "to", other);
    expect(layer(away.after, "to").surface?.fills).toBeUndefined();
    expect(away.skipped).toContain("picture");
  });

  it("takes the variables of fill, corners, opacity and of the items", () => {
    const tokens: Token[] = [
      { id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(10, 20, 30), alias: null },
      { id: parseId("round"), name: "Round", kind: { kind: "radius" }, value: 20, alias: null },
      { id: parseId("faint"), name: "Faint", kind: { kind: "number" }, value: 40, alias: null },
    ];
    const from = node("from", { kind: "rect", paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, token_bindings: { fill: parseId("brand"), radius: parseId("round"), opacity: parseId("faint") }, surface: { strokes: [{ ...stroke("k"), color_token: "brand" }] } });
    const doc = document([from, busy("to")], { tokens });
    const here = paste(doc, "from", "to").after;
    expect(layer(here, "to").token_bindings).toEqual(from.token_bindings);
    expect(layer(here, "to").surface?.strokes?.[0]?.color_token).toBe("brand");

    // Another project without those variables shows the same values, and names what stayed behind.
    const other = document([busy("to")]);
    const away = paste(doc, "from", "to", other);
    expect(layer(away.after, "to").token_bindings ?? null).toBeNull();
    expect(look(away.after, "to")).toMatchObject({ paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, corners: [20, 20, 20, 20], opacity: 0.4 });
    expect(look(away.after, "to").strokes[0]!.color).toEqual(rgb(10, 20, 30));
    expect(away.plan.applications[0]!.missing).toEqual(expect.arrayContaining(["Brand", "Round", "Faint"]));
  });

  it("into a project without the saved style: the values as they were seen, and the style named", () => {
    const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [gradient("g")], strokes: [stroke("k")], shadows: [shadow("d")] };
    const doc = document([node("from", { kind: "rect", style: "card" }), busy("to")], { styles: [card] });
    const other = document([busy("to")]);
    const away = paste(doc, "from", "to", other);
    expect(look(away.after, "to")).toEqual(look(doc, "from"));
    expect(away.skipped).toContain("style");
    expect(away.plan.applications[0]!.missing).toContain("Card");
  });

  it("an instance as the source gives what is seen of it", () => {
    const root = node("root", { kind: "rect", surface: structuredClone(everything), opacity: 0.5 });
    const component: Component = { id: parseId("comp"), name: "Card", root_node_id: parseId("root"), nodes: [root], overrides_whitelist: ["root.paint"] };
    const instance = node("inst", { kind: "instance", component_ref: parseId("comp"), opacity: 0.5, overrides: { "root.paint": { kind: "solid", r: 7, g: 8, b: 9, a: 255 } } });
    const doc = document([instance, busy("to")], { components: [component] });
    const { after } = paste(doc, "inst", "to");
    expect(look(after, "to")).toMatchObject({ paint: { kind: "solid", r: 7, g: 8, b: 9, a: 255 }, fills: [], strokes: [stroke("k")], shadows: [shadow("d")], corners: [12, 12, 12, 12], opacity: 0.25 });
    // Without a color of its own the instance shows, and gives, the fills of its component.
    const plain = paste(document([{ ...instance, overrides: {} }, busy("to")], { components: [component] }), "inst", "to").after;
    expect(look(plain, "to")).toMatchObject({ fills: everything.fills, strokes: [stroke("k")], opacity: 0.25 });
  });

  it("still pastes a style that an older version copied", () => {
    const old = JSON.stringify({ kind: "layouthero.style", format_version: 1, source_kind: "rect", fields: { paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000] } });
    const doc = document([busy("to")]);
    const plan = buildApplyStyleOperations(doc, parseClipboardStyle(old)!, ["to"]);
    if (!plan.ok) throw new Error(plan.message);
    const patch = plan.applications[0]!.patch;
    expect(patch.paint).toEqual({ kind: "solid", r: 9, g: 9, b: 9, a: 255 });
    // What the old text does not say stays as it is.
    expect(patch).not.toHaveProperty("surface");
    expect(patch).not.toHaveProperty("opacity");
  });

  it("keeps the fields an older version reads, with their meaning", () => {
    const { fields } = copyNodeStyle(rich(), document([rich()]));
    expect(fields.paint).toEqual({ kind: "none" });
    expect(fields.strokes).toEqual([stroke("k")]);
    expect(fields.effects).toEqual({ shadows: [shadow("d")], blur, blend });
    // An older version would paint these on letters only: a box keeps them out of its way.
    expect(fields.content_fills).toBeUndefined();
  });
});

describe("layout and sizes are a part of their own", () => {
  const column = { kind: "column" as const, gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" as const };
  const tokens: Token[] = [
    { id: parseId("space"), name: "Space", kind: { kind: "spacing" }, value: 12, alias: null },
    { id: parseId("narrow"), name: "Narrow", kind: { kind: "spacing" }, value: 3, alias: null },
  ];
  const doc = () =>
    document(
      [
        node("from", { layout: column, size_mode: ["hug", "fill"], min: [10, 11], max: [200, 201], opacity: 0.5, token_bindings: { gap: parseId("space") } }),
        node("to", { token_bindings: { padding: parseId("narrow") } }),
      ],
      { tokens },
    );

  it("stay on the target after Paste style, with their variables", () => {
    const { after } = paste(doc(), "from", "to");
    const { layout, size_mode, min, max, token_bindings, opacity } = layer(after, "to");
    expect({ layout, size_mode, min, max, token_bindings }).toEqual({ layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], token_bindings: { padding: parseId("narrow") } });
    expect(opacity).toBe(0.5);
  });

  it("stay on the target after Paste style of an older text", () => {
    const old = JSON.stringify({ kind: "layouthero.style", format_version: 1, source_kind: "frame", fields: { paint: { kind: "none" }, layout: column, size_mode: ["hug", "hug"], min: [1, 1], max: [2, 2], token_bindings: { gap: { value: "space" } } } });
    const plan = buildApplyStyleOperations(doc(), parseClipboardStyle(old)!, ["to"]);
    if (!plan.ok) throw new Error(plan.message);
    const patch = plan.applications[0]!.patch;
    for (const key of ["layout", "size_mode", "min", "max"]) expect(patch).not.toHaveProperty(key);
    expect(patch.token_bindings ?? { padding: parseId("narrow") }).toEqual({ padding: parseId("narrow") });
  });

  it("are pasted when asked for, and are still on the clipboard for an older version", () => {
    const style = copyNodeStyle(layer(doc(), "from"), doc());
    expect(style.fields).toMatchObject({ layout: column, size_mode: ["hug", "fill"], min: [10, 11], max: [200, 201] });
    const plan = buildApplyStyleOperations(doc(), style, ["to"], new Set(["layout"]));
    if (!plan.ok) throw new Error(plan.message);
    expect(plan.applications[0]!.patch).toEqual({ layout: column, size_mode: ["hug", "fill"], min: [10, 11], max: [200, 201], token_bindings: { gap: parseId("space") } });
  });
});

describe("Paste parts", () => {
  const held = (source: Node, extra: Partial<Document> = {}) => clipboardStyleParts(copyNodeStyle(source, document([source], extra)));

  it("lists only what the clipboard holds", () => {
    expect(held(rich())).toEqual(["fill", "stroke", "shadows", "blur", "blend", "corners", "opacity"]);
    expect(held(node("bare", { kind: "rect" }))).toEqual([]);
    expect(held(node("open", { clip_content: false, layout: { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }))).toEqual(["clip", "layout"]);
    expect(held(word("w", { paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 } }))).toEqual(["fill", "typography"]);
    expect(held(node("sized", { kind: "rect", size_mode: ["hug", "fixed"] }))).toEqual(["layout"]);
    const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [solid("f")], shadows: [shadow("d")] };
    expect(held(node("styled", { kind: "rect", style: "card" }), { styles: [card] })).toEqual(["fill", "shadows"]);
  });

  it("pastes the chosen parts alone", () => {
    const doc = document([rich(), busy("to")]);
    const style = copyNodeStyle(layer(doc, "rich"), doc);
    const plan = buildApplyStyleOperations(doc, style, ["to"], new Set(["shadows", "opacity"]));
    if (!plan.ok) throw new Error(plan.message);
    expect(plan.applications[0]!.patch).toEqual({ opacity: 0.5, surface: { ...layer(doc, "to").surface, shadows: [shadow("d")] } });
  });

  it("says beforehand what the chosen layers cannot hold", () => {
    const doc = document([rich(), word("letters"), node("team", { kind: "group" }), busy("to")]);
    const style = copyNodeStyle(layer(doc, "rich"), doc);
    expect(styleTargetGaps(doc, style, ["to"])).toEqual({});
    expect(styleTargetGaps(doc, style, ["letters", "team", "to"])).toEqual({
      fill: { none: 1, partly: 0 },
      stroke: { none: 1, partly: 0 },
      shadows: { none: 1, partly: 0 },
      blur: { none: 1, partly: 0 },
      corners: { none: 2, partly: 0 },
    });
  });
});

describe("copying one item, one list or the corners", () => {
  function pasteOne(source: Document, piece: StylePiece, target: Document = source, to = "to") {
    const style = parseClipboardStyle(serializeClipboardStyle(copyStylePiece(layer(source, "rich"), source, piece)))!;
    const plan = buildApplyStyleOperations(target, style, [to]);
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document: structuredClone(target) });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
    if (!result.ok) throw new Error(result.error.message);
    return { after: store.getDocument(), style, plan };
  }
  const doc = () => document([rich(), busy("to")]);
  const surfaceOf = (from: Document) => layer(from, "to").surface!;

  it("adds one item on top and leaves the rest of the layer", () => {
    const before = surfaceOf(doc());
    expect(surfaceOf(pasteOne(doc(), { kind: "shadow", id: "d" }).after)).toEqual({ ...before, shadows: [...before.shadows!, shadow("d")] });
    expect(surfaceOf(pasteOne(doc(), { kind: "stroke", id: "k" }).after)).toEqual({ ...before, strokes: [...before.strokes!, stroke("k")] });
    expect(surfaceOf(pasteOne(doc(), { kind: "fill", id: "g" }).after)).toEqual({ ...before, fills: [...before.fills!, gradient("g")] });
    expect(surfaceOf(pasteOne(doc(), { kind: "blur", index: 0 }).after)).toEqual({ ...before, blur });
  });

  it("gives an added item an id of its own where the layer has that id", () => {
    const twice = pasteOne(pasteOne(doc(), { kind: "shadow", id: "d" }).after, { kind: "shadow", id: "d" }).after;
    expect(surfaceOf(twice).shadows!.map((item) => item.id)).toEqual(["oldd", "d", "d-2"]);
  });

  it("adds the plain paint of the source as a fill, with its variable", () => {
    const tokens: Token[] = [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(10, 20, 30), alias: null }];
    const source = document([node("rich", { kind: "rect", paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, token_bindings: { fill: parseId("brand") } }), busy("to")], { tokens });
    const after = pasteOne(source, { kind: "paint" }).after;
    expect(surfaceOf(after).fills!.at(-1)!.paint).toEqual({ kind: "solid", color: rgb(10, 20, 30), color_token: "brand" });
    expect(layer(after, "to").paint).toEqual(layer(source, "to").paint);
  });

  it("replaces the list with a copied list, and nothing else", () => {
    const before = surfaceOf(doc());
    expect(surfaceOf(pasteOne(doc(), { kind: "shadows" }).after)).toEqual({ ...before, shadows: [shadow("d")] });
    expect(surfaceOf(pasteOne(doc(), { kind: "strokes" }).after)).toEqual({ ...before, strokes: [stroke("k")] });
    expect(surfaceOf(pasteOne(doc(), { kind: "blurs" }).after)).toEqual({ ...before, blur });
    const fills = pasteOne(doc(), { kind: "fills" }).after;
    expect(surfaceOf(fills)).toEqual({ ...before, fills: everything.fills });
    expect(layer(fills, "to").paint).toEqual({ kind: "none" });
  });

  it("pastes corners alone", () => {
    expect(surfaceOf(pasteOne(doc(), { kind: "corners" }).after)).toEqual({ ...surfaceOf(doc()), corners });
  });

  it("takes a saved style off the layer it adds to, and says which", () => {
    const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [solid("c")], shadows: [shadow("cd")] };
    const source = document([rich(), node("to", { kind: "rect", style: "card" })], { styles: [card] });
    const { after, plan } = pasteOne(source, { kind: "shadow", id: "d" });
    expect(layer(after, "to").style ?? null).toBeNull();
    expect(look(after, "to")).toMatchObject({ fills: [solid("c")], shadows: [shadow("cd"), shadow("d")] });
    expect(plan.applications[0]!.detached).toEqual(["Card"]);
  });

  it("gives nothing to an older version for one item, which would replace a list with it", () => {
    const { fields } = copyStylePiece(rich(), document([rich()]), { kind: "shadow", id: "d" });
    for (const old of ["paint", "strokes", "content_fills", "effects", "layout", "token_bindings"]) expect(fields).not.toHaveProperty(old);
  });

  it("lists one item as its part", () => {
    const style = copyStylePiece(rich(), document([rich()]), { kind: "shadow", id: "d" });
    expect(clipboardStyleParts(style)).toEqual(["shadows"]);
  });
});

describe("onto an instance: what its component allows", () => {
  const rootNode = (extra: Partial<Node> = {}) => node("root", { kind: "rect", paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, surface: { strokes: [stroke("rootk")] }, ...extra });
  function withInstance(whitelist: string[], extra: Partial<Component> = {}, root = rootNode(), own: Partial<Node> = {}, more: Partial<Document> = {}) {
    const component: Component = { id: parseId("comp"), name: "Card", root_node_id: parseId("root"), nodes: [root], overrides_whitelist: whitelist, ...extra };
    const instance = node("to", { kind: "instance", component_ref: parseId("comp"), ...own });
    return document([rich(), instance], { components: [component], ...more });
  }
  /** What the instance shows. */
  const shown = (doc: Document) => {
    const instance = layer(doc, "to");
    const resolved = resolveInstance(doc, instance, "light");
    const root = resolved.resolved_nodes[0]!;
    const surface = styledNode(doc, root.node).surface ?? {};
    return { paint: root.effective_paint, fills: surface.fills ?? [], strokes: surface.strokes ?? [], shadows: surface.shadows ?? [], blur: surface.blur ?? null, opacity: instance.opacity ?? 1, blend: instance.surface?.blend?.mode ?? "normal" };
  };

  it("gives it the allowed look as its own values, and names the rest", () => {
    const doc = withInstance(["root.paint"]);
    const { after, skipped } = paste(doc, "rich", "to");
    expect(shown(after)).toMatchObject({ paint: { kind: "none" }, fills: everything.fills, strokes: [stroke("k")], shadows: [shadow("d")], blur, opacity: 0.5, blend: "multiply" });
    expect(skipped).toEqual(["surface.corners"]);
    expect(after.components).toEqual(doc.components);
  });

  it("changes only its own opacity and blend where the component allows nothing, and names the rest", () => {
    const { after, skipped } = paste(withInstance([]), "rich", "to");
    expect(layer(after, "to").overrides).toEqual({});
    expect(shown(after)).toMatchObject({ opacity: 0.5, blend: "multiply" });
    expect(skipped).toEqual(expect.arrayContaining(["paint", "surface.strokes", "surface.fills", "surface.shadows", "surface.blur", "surface.corners"]));
  });

  it("leaves a locked value and gives the others", () => {
    const { after, skipped } = paste(withInstance(["root.paint"], { locked_overrides: ["root.surface.strokes"] }), "rich", "to");
    expect(shown(after)).toMatchObject({ fills: everything.fills, strokes: [stroke("rootk")] });
    expect(skipped).toContain("surface.strokes");
  });

  it("gives all four corners at once where the component allows a radius", () => {
    const { after, skipped } = paste(withInstance(["root.radius"]), "rich", "to");
    expect(layer(after, "to").overrides).toEqual({ "root.radius": 12 });
    expect(skipped).not.toContain("surface.corners");
  });

  it("takes the source's opacity whole where the component fades its own root", () => {
    const { after } = paste(withInstance(["root.paint"], {}, rootNode({ opacity: 0.8 })), "rich", "to");
    expect(layer(after, "to").opacity).toBeCloseTo(0.625, 10);
  });

  it("gives letters of the component their type where it allows that", () => {
    const root = word("root", { paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } });
    const doc = withInstance(["root.text.font_size"], {}, root);
    doc.manifest.pages[0]!.nodes[0] = word("rich", { paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, text: { characters: "Big", font_size: 40, font_id: "inter-bold-4.0" } });
    const { after, skipped } = paste(doc, "rich", "to");
    expect(layer(after, "to").overrides).toEqual({ "root.text.font_size": 40 });
    expect(skipped).toContain("text.font_id");
  });

  it("gives it the saved style, and a plain look where the source has none under a styled root", () => {
    const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [solid("c")] };
    const styled = withInstance(["root.paint"], {}, rootNode({ style: "card", surface: {} }), {}, { styles: [card] });
    const off = paste(styled, "rich", "to");
    expect(shown(off.after)).toMatchObject({ fills: everything.fills, strokes: [stroke("k")] });
    expect(off.plan.applications[0]!.detached).toEqual(["Card"]);

    const source = withInstance(["root.paint"], {}, rootNode(), {}, { styles: [card] });
    source.manifest.pages[0]!.nodes[0] = node("rich", { kind: "rect", style: "card" });
    const on = paste(source, "rich", "to");
    expect(layer(on.after, "to").overrides["root.style"]).toBe("card");
    expect(shown(on.after)).toMatchObject({ fills: [solid("c")], strokes: [] });
  });

  it("keeps the variant and the states of a control", () => {
    const off = rootNode();
    const component: Component = { id: parseId("comp"), name: "Button", root_node_id: parseId("root"), nodes: [off], overrides_whitelist: ["root.paint"], variant_axes: [{ name: "State", values: ["Default", "Hover"] }], variants: [{ combination: { State: "Hover" }, properties: { "root.paint": { kind: "solid", r: 2, g: 2, b: 2, a: 255 } } }] };
    const instance = node("to", { kind: "instance", component_ref: parseId("comp"), variant: { State: "Hover" } });
    const doc = document([rich(), instance], { components: [component], component_sets: [{ id: parseId("set"), name: "Button", axes: [{ name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }], members: [{ component_id: parseId("comp"), values: ["Hover"] }] }] as unknown as Document["component_sets"] });
    const plan = buildApplyStyleOperations(doc, copyNodeStyle(layer(doc, "rich"), doc), ["to"]);
    if (!plan.ok) throw new Error(plan.message);
    for (const operation of plan.operations) expect(["SetOverride", "UpdateNode"]).toContain(operation.kind);
    for (const operation of plan.operations) if (operation.kind === "UpdateNode") expect(Object.keys(operation.patch).filter((key) => key.startsWith("variant"))).toEqual([]);
  });
});

describe("the layers that are chosen", () => {
  it("leaves out locked and hidden ones, also inside a locked or hidden frame, and counts them", () => {
    const doc = document([
      rich(),
      node("shut", { locked: true, children: [parseId("inside")] }),
      node("inside", { kind: "rect", parent_id: parseId("shut") }),
      node("dark", { visible: false }),
      node("to", { kind: "rect" }),
    ]);
    const { plan } = paste(doc, "rich", ["shut", "inside", "dark", "to"]);
    expect(plan.operations.map((operation) => (operation.kind === "UpdateNode" ? operation.id.value : ""))).toEqual(["to"]);
    expect(plan.left).toEqual({ locked: 2, hidden: 1 });
    expect(styleTargetGaps(doc, plan.style, ["shut", "dark"])).toEqual({});
  });

  it("pastes onto a private layer like onto any other", () => {
    const doc = document([rich(), node("to", { kind: "rect", semantic_role: "private" })]);
    expect(look(paste(doc, "rich", "to").after, "to")).toEqual(look(doc, "rich"));
  });

  it("is one batch and one undo step for a source that instances follow", () => {
    const source = node("src-root", { name: "root", kind: "frame", paint: { kind: "solid", r: 3, g: 3, b: 3, a: 255 } });
    const template = node("root", { kind: "frame", paint: source.paint });
    const component: Component = { id: parseId("comp"), name: "src", root_node_id: parseId("root"), nodes: [template], overrides_whitelist: [] };
    const doc = document([rich(), source, node("inst", { kind: "instance", component_ref: parseId("comp") })], { components: [component] });
    const plan = buildApplyStyleOperations(doc, copyNodeStyle(layer(doc, "rich"), doc), ["src-root"]);
    if (!plan.ok) throw new Error(plan.message);
    const store = createFollowingStore({ document: structuredClone(doc) });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations }).ok).toBe(true);
    expect(store.getDocument().components[0]!.nodes[0]!.surface?.fills).toEqual(everything.fills);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().components[0]).toEqual(component);
    expect(layer(store.getDocument(), "src-root")).toEqual(source);
  });
});

describe("into another project", () => {
  const other = (extra: Partial<Document> = {}) => document([busy("to"), word("letters")], extra);
  const away = (source: Document, to = "to", target = other()) => paste(source, "from", to, target);

  it("gives the sizes of a text style that stays behind", () => {
    const tokens: Token[] = [{ id: parseId("head"), name: "Heading", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 30, line_height: 36, font_weight: 400 }, alias: null }];
    const source = document([word("from", { paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, text: { characters: "Head", font_size: 12, font_id: "inter-regular-4.0" }, token_bindings: { typography: parseId("head") } })], { tokens });
    const { after, plan } = away(source, "letters");
    expect(layer(after, "letters").text).toMatchObject({ characters: "Hi", font_size: 30, line_height: 36 });
    expect(layer(after, "letters").token_bindings ?? null).toBeNull();
    expect(plan.applications[0]!.missing).toEqual(["Heading"]);
  });

  it("gives the shadows of a shadow variable and of an effect style that stay behind, and names both", () => {
    const tokens: Token[] = [{ id: parseId("lift"), name: "Lift", kind: { kind: "shadow" }, value: [{ kind: "outer", blur: 6, spread: 0, offset_x: 0, offset_y: 2, color: rgb(0, 0, 0) }], alias: null }];
    const bound = away(document([node("from", { kind: "rect", token_bindings: { shadow: parseId("lift") } })], { tokens }));
    expect(look(bound.after, "to").shadows).toMatchObject([{ blur: 6, offset_y: 2 }]);
    expect(bound.plan.applications[0]!.missing).toEqual(["Lift"]);

    const raised: SavedStyle = { id: parseId("raised"), name: "Raised", kind: "effects", shadows: [shadow("d")], blur };
    const styled = away(document([node("from", { kind: "rect", effect_style: "raised" })], { styles: [raised] }));
    expect(look(styled.after, "to")).toMatchObject({ shadows: [shadow("d")], blur });
    expect(layer(styled.after, "to").effect_style ?? null).toBeNull();
    expect(styled.plan.applications[0]!.missing).toEqual(["Raised"]);
  });

  it("does not bind a variable of another kind under the same id", () => {
    const tokens: Token[] = [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(10, 20, 30), alias: null }];
    const source = document([node("from", { kind: "rect", paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, token_bindings: { fill: parseId("brand") }, surface: { strokes: [{ ...stroke("k"), color_token: "brand" }] } })], { tokens });
    const target = other({ tokens: [{ id: parseId("brand"), name: "Gap", kind: { kind: "spacing" }, value: 4, alias: null }] });
    const { after, skipped } = away(source, "to", target);
    expect(layer(after, "to").token_bindings ?? null).toBeNull();
    expect(look(after, "to").paint).toEqual({ kind: "solid", r: 10, g: 20, b: 30, a: 255 });
    expect(look(after, "to").strokes[0]!.color).toEqual(rgb(10, 20, 30));
    expect(skipped).toEqual(expect.arrayContaining(["token_bindings.fill"]));
  });

  it("keeps the letters' own font where the project does not have the imported one, and names it", () => {
    const fonts = [{ sha256: PICTURE, family: "Brand Sans", name: "brand.ttf", weight: 400, license: "OFL", source: { kind: "file" } }] as unknown as Document["fonts"];
    const source = document([word("from", { paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 }, text: { characters: "Own", font_size: 24, font_id: `font:${PICTURE}@400` } })], { fonts });
    const { after, plan } = away(source, "letters");
    expect(layer(after, "letters").text).toMatchObject({ font_size: 24, font_id: "inter-regular-4.0" });
    expect(plan.applications[0]!.skipped).toContain("text.font_id");
    expect(plan.applications[0]!.missing).toEqual(["Brand Sans"]);
    // The project that has the file takes the font.
    expect(layer(away(source, "letters", other({ fonts })).after, "letters").text?.font_id).toBe(`font:${PICTURE}@400`);
  });

  it("takes strokes without the picture the project does not have", () => {
    const picture = { kind: "image" as const, asset_ref: PICTURE, status: "ok" as const };
    const source = document([node("from", { kind: "rect", surface: { strokes: [{ ...stroke("k"), paint: picture }] as never } })]);
    const { after, skipped } = away(source);
    expect(layer(after, "to").surface?.strokes).toEqual([stroke("k")]);
    expect(skipped).toContain("picture");
  });
});

describe("many layers", () => {
  it("a paste onto many layers of a large project does not read the whole project for each of them", { timeout: 60_000 }, () => {
    const doc = document([rich(), ...Array.from({ length: 5000 }, (_, index) => busy(`n${index}`))]);
    const ids = Array.from({ length: 200 }, (_, index) => `n${index * 25}`);
    const style = copyNodeStyle(layer(doc, "rich"), doc);
    const start = performance.now();
    const plan = buildApplyStyleOperations(doc, style, ids);
    const gaps = styleTargetGaps(doc, style, ids);
    const took = performance.now() - start;
    console.log(`paste onto 200 of 5000 layers and its gaps: ${Math.round(took)} ms`);
    expect(plan.ok && plan.operations).toHaveLength(200);
    expect(gaps).toEqual({});
    // Reading the project again for each layer took 15 s here.
    expect(took).toBeLessThan(3000);
  });
});
