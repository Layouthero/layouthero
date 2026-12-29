// 0.4.5: what "Copy style" gives is what the source shows. Repairs of later versions, without their features.
import { describe, expect, it } from "vitest";
import { buildApplyStyleOperations, copyNodeStyle, LOOK_STYLE_PARTS, STYLE_PARTS, parseClipboardStyle, serializeClipboardStyle } from "./clipboard";
import { DocumentStore, FORMAT_VERSION, parseId, resolveNodeCorners, resolveNodePaint, styledNode, type Component, type Document, type Node, type SavedStyle, type StylePart, type Token } from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const solid = (id: string, color = rgb(9, 9, 9)) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color } });
const gradient = (id: string) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: `${id}-1`, offset: 0, color: rgb(255, 0, 0) }, { id: `${id}-2`, offset: 1, color: rgb(0, 0, 255) }] } } });
const stroke = (id: string) => ({ id, visible: true, thickness: 3, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(1, 2, 3), sides: ["top", "bottom"] as Array<"top" | "bottom"> });
const shadow = (id: string) => ({ id, visible: true, kind: "outer" as const, behind: true as const, blur: 8, spread: 2, offset_x: 2, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 120 } });
const blur = { kind: "layer" as const, radius: 2 };
const green = { kind: "solid" as const, r: 0, g: 200, b: 0, a: 255 };
const red = { kind: "solid" as const, r: 200, g: 0, b: 0, a: 255 };

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const word = (id: string, extra: Partial<Node> = {}) => node(id, { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, ...extra });
/** "Layout and sizes" of "Paste parts…": "Paste style" leaves them alone since 0.4.10. */
const SIZES: ReadonlySet<StylePart> = new Set(["layout"]);
/** A layer that already has a look of its own, all of which must give way. */
const busy = (id: string, extra: Partial<Node> = {}) => node(id, { kind: "rect", paint: green, surface: { fills: [solid("old")], strokes: [stroke("oldk")], shadows: [shadow("oldd")] }, ...extra });

function document(nodes: Node[], extra: Partial<Document> = {}): Document {
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens: [],
    components: [],
    ...extra,
  };
}
const layer = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;

/** What a person sees of a layer: everything a copied style gives. */
const look = (doc: Document, id: string) => {
  const shown = styledNode(doc, layer(doc, id));
  const surface = shown.surface ?? {};
  return {
    paint: resolveNodePaint(doc, shown, doc.manifest.artwork_theme ?? "light"),
    fills: surface.fills ?? [],
    strokes: surface.strokes ?? [],
    shadows: surface.shadows ?? [],
    blur: surface.blur ?? null,
  };
};

/** Copies from one layer, through the text the system clipboard holds, and pastes onto another. */
function paste(source: Document, from: string, to: string, target: Document = source, parts?: ReadonlySet<StylePart>) {
  const style = parseClipboardStyle(serializeClipboardStyle(copyNodeStyle(layer(source, from), source)))!;
  const plan = buildApplyStyleOperations(target, style, [to], parts);
  if (!plan.ok) throw new Error(plan.message);
  const store = new DocumentStore({ document: structuredClone(target) });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!result.ok) throw new Error(result.error.message);
  return { after: store.getDocument(), application: plan.applications[0]!, style, plan };
}

const component = (root: Node, extra: Partial<Component> = {}): Component => ({ id: parseId("comp"), name: "Card", root_node_id: root.id, nodes: [root], overrides_whitelist: ["root.paint"], ...extra });
const instance = (extra: Partial<Node> = {}) => node("inst", { kind: "instance", component_ref: parseId("comp"), ...extra });
const full = { paint: red, surface: { fills: [gradient("g")], strokes: [stroke("k")], shadows: [shadow("d")], blur } };

describe("the style of an instance is the one that is seen", () => {
  it("takes fills, strokes, shadows and blur of the component", () => {
    const root = node("root", structuredClone(full));
    const doc = document([instance(), busy("to")], { components: [component(root)] });
    const { after } = paste(doc, "inst", "to");
    expect(look(after, "to")).toEqual({ paint: red, ...full.surface });
  });

  it("takes the own colour of the instance over that of the component", () => {
    const root = node("root", { paint: red });
    const doc = document([instance({ overrides: { "root.paint": { kind: "solid", r: 7, g: 8, b: 9, a: 255 } } }), busy("to")], { components: [component(root)] });
    expect(look(paste(doc, "inst", "to").after, "to").paint).toEqual({ kind: "solid", r: 7, g: 8, b: 9, a: 255 });
  });

  it("takes the text look of a component that is a text", () => {
    const root = word("root", { paint: red, text: { characters: "Big", font_size: 40, font_id: "inter-bold-4.0", align: "center" } });
    const doc = document([instance(), word("to")], { components: [component(root)] });
    const { after } = paste(doc, "inst", "to");
    expect(layer(after, "to").text).toMatchObject({ characters: "Hi", font_size: 40, font_id: "inter-bold-4.0", align: "center" });
  });

  it("takes the corner variable and the saved style of the component", () => {
    const radius: Token = { id: parseId("round"), name: "round", kind: { kind: "radius" }, value: 12, alias: null };
    const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [solid("f")], strokes: [], shadows: [] };
    const root = node("root", { style: "card", token_bindings: { radius: parseId("round") } });
    const doc = document([instance(), busy("to", { surface: undefined })], { components: [component(root)], tokens: [radius], styles: [card] });
    const { after } = paste(doc, "inst", "to");
    expect(layer(after, "to").style).toBe("card");
    expect(resolveNodeCorners(after, layer(after, "to"), "light")?.radii).toEqual([12, 12, 12, 12]);
  });
});

describe("a variable that turns a layer is not part of its style", () => {
  const spin: Token = { id: parseId("spin"), name: "spin", kind: { kind: "number" }, value: 45, alias: null };

  it("does not turn the layer the style is pasted onto", () => {
    const doc = document([node("from", { paint: red, token_bindings: { rotation: parseId("spin") } }), node("to", { kind: "rect" })], { tokens: [spin] });
    const { after, style } = paste(doc, "from", "to");
    expect(style.fields).not.toHaveProperty("token_bindings");
    expect(layer(after, "to").token_bindings?.rotation).toBeUndefined();
  });

  it("is left alone on the target, also with a text that an older version copied", () => {
    const doc = document([node("to", { kind: "rect", token_bindings: { rotation: parseId("spin") } })], { tokens: [spin, { ...spin, id: parseId("other"), name: "other" }] });
    const old = parseClipboardStyle(JSON.stringify({ kind: "layouthero.style", format_version: 1, source_kind: "frame", fields: { paint: red, token_bindings: { rotation: { value: "other" } } } }))!;
    const plan = buildApplyStyleOperations(doc, old, ["to"]);
    expect(plan.ok && plan.applications[0]!.patch.token_bindings).toEqual({ rotation: parseId("spin") });
  });
});

describe("a saved style that the other project does not have", () => {
  const stops = gradient("g");
  const card: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [stops], strokes: [{ ...stroke("k"), sides: undefined }], shadows: [shadow("d")], blur };
  const raised: SavedStyle = { id: parseId("raised"), name: "Raised", kind: "effects", shadows: [shadow("r")] };
  const styled = (extra: Partial<Node> = {}) => node("from", { style: "card", ...extra });

  it("comes as the values that were seen", () => {
    const source = document([styled()], { styles: [card] });
    const other = document([busy("to")]);
    const { after, application } = paste(source, "from", "to", other);
    expect(application.skipped).toContain("style");
    expect(look(after, "to")).toEqual(look(source, "from"));
  });

  it("takes away the target's strokes and shadows where the style had none", () => {
    const bare: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [solid("f")] };
    const source = document([styled()], { styles: [bare] });
    const other = document([busy("to")]);
    const after = paste(source, "from", "to", other).after;
    expect(look(after, "to")).toEqual(look(source, "from"));
  });

  it("takes off the saved style that the target layer itself has", () => {
    const own: SavedStyle = { id: parseId("own"), name: "Own", kind: "effects", shadows: [shadow("o")] };
    const source = document([styled()], { styles: [card] });
    const other = document([node("to", { kind: "rect", effect_style: "own" })], { styles: [own] });
    const after = paste(source, "from", "to", other).after;
    expect(layer(after, "to").effect_style ?? null).toBeNull();
    expect(look(after, "to")).toEqual(look(source, "from"));
  });

  it("comes whole as values when only the effect style is missing", () => {
    const source = document([styled({ effect_style: "raised" })], { styles: [card, raised] });
    const other = document([busy("to")], { styles: [card] });
    const { after, application } = paste(source, "from", "to", other);
    expect(application.skipped).toContain("effect_style");
    expect(look(after, "to")).toEqual(look(source, "from"));
  });

  it("gives the shadows that were seen when only an effect style is there to miss", () => {
    const source = document([node("from", { paint: red, effect_style: "raised" })], { styles: [raised] });
    const other = document([busy("to")]);
    const after = paste(source, "from", "to", other).after;
    expect(look(after, "to").shadows).toEqual(raised.shadows);
    expect(look(after, "to").paint).toEqual(red);
  });

  it("keeps the colour of the mode that was seen", () => {
    const tint: Token = { id: parseId("tint"), name: "tint", kind: { kind: "color" }, value: "#c80000", alias: null, collection: parseId("set"), mode_values: { night: { value: "#0000c8" } } };
    const inked: SavedStyle = { id: parseId("card"), name: "Card", kind: "appearance", fills: [{ ...solid("f"), paint: { kind: "solid", color: rgb(200, 0, 0), color_token: "tint" } }] };
    const source = document(
      [node("board", { modes: { set: "night" }, children: [parseId("from")] }), styled({ parent_id: parseId("board") })],
      { styles: [inked], tokens: [tint], token_collections: [{ id: parseId("set"), name: "Set", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }] },
    );
    const after = paste(source, "from", "to", document([busy("to")])).after;
    expect(look(after, "to").fills.map((fill) => fill.paint)).toEqual([{ kind: "solid", color: rgb(0, 0, 200) }]);
  });
});

describe("values from variables that the other project does not have", () => {
  const set = { token_collections: [{ id: parseId("set"), name: "Set", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }] };
  const number = (id: string, day: number, night: number): Token => ({ id: parseId(id), name: id, kind: { kind: "number" }, value: day, alias: null, collection: parseId("set"), mode_values: { night: { value: night } } });
  /** `from` stands in a frame that is seen in the night mode. */
  const inNight = (from: Node, tokens: Token[]) =>
    document([node("board", { modes: { set: "night" }, children: [from.id] }), { ...from, parent_id: parseId("board") }], { tokens, ...set });
  const sizes = () => [number("size", 20, 30), number("line", 24, 36), number("space", 1, 2)];
  const bound = () => word("from", { text: { characters: "Head", font_size: 11, font_id: "inter-regular-4.0" }, token_bindings: { font_size: parseId("size"), line_height: parseId("line"), letter_spacing: parseId("space") } });

  it("gives a text the size and spacing that were seen", () => {
    const after = paste(inNight(bound(), sizes()), "from", "to", document([word("to")])).after;
    expect(layer(after, "to").text).toMatchObject({ font_size: 30, line_height: 36, letter_spacing: 2 });
  });

  it("keeps the variables where the project has them", () => {
    const source = inNight(bound(), sizes());
    const after = paste(source, "from", "to", document([word("to")], { tokens: sizes(), ...set })).after;
    expect(layer(after, "to").token_bindings).toEqual(bound().token_bindings);
  });

  it("gives the values of a text style that was a variable", () => {
    const heading: Token = { id: parseId("heading"), name: "heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Inter", font_size: 32, line_height: 40, font_weight: 700 } };
    const source = document([word("from", { token_bindings: { typography: parseId("heading") } })], { tokens: [heading] });
    const after = paste(source, "from", "to", document([word("to")])).after;
    expect(layer(after, "to").text).toMatchObject({ font_size: 32, line_height: 40, font_id: "inter-bold-4.0" });
  });

  it("gives the colour, gap and padding that were seen", () => {
    const tint: Token = { id: parseId("tint"), name: "tint", kind: { kind: "color" }, value: "#c80000", alias: null, collection: parseId("set"), mode_values: { night: { value: "#0000c8" } } };
    const gap: Token = { ...number("gap", 4, 16), kind: { kind: "spacing" } };
    const layout = { kind: "column" as const, gap: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" as const };
    const from = node("from", { paint: red, layout, token_bindings: { fill: parseId("tint"), gap: parseId("gap"), padding: parseId("gap") } });
    const source = inNight(from, [tint, gap]);
    const styled = paste(source, "from", "to", document([node("to")])).after;
    expect(layer(styled, "to").paint).toEqual({ kind: "solid", ...rgb(0, 0, 200) });
    expect(layer(styled, "to").layout).toEqual({ kind: "none" });
    const sized = paste(source, "from", "to", document([node("to")]), SIZES).after;
    expect(layer(sized, "to").layout).toMatchObject({ gap: 16, padding: { top: 16, right: 16, bottom: 16, left: 16 } });
  });

  it("gives the smallest width that was seen", () => {
    const source = inNight(node("from", { token_bindings: { min_width: parseId("narrow") } }), [number("narrow", 40, 60)]);
    expect(layer(paste(source, "from", "to", document([node("to")])).after, "to").min).toEqual([0, 0]);
    expect(layer(paste(source, "from", "to", document([node("to")]), SIZES).after, "to").min).toEqual([60, 0]);
  });

  it("gives the colour of a fill and the shadow that were seen", () => {
    const tint: Token = { id: parseId("tint"), name: "tint", kind: { kind: "color" }, value: "#c80000", alias: null, collection: parseId("set"), mode_values: { night: { value: "#0000c8" } } };
    const cast = { kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 255 } };
    const lift: Token = { id: parseId("lift"), name: "lift", kind: { kind: "shadow" }, value: [cast], alias: null };
    const fills = [{ ...solid("f"), paint: { kind: "solid" as const, color: rgb(200, 0, 0), color_token: "tint" } }];
    const from = node("from", { surface: { fills }, token_bindings: { shadow: parseId("lift") } });
    const after = paste(inNight(from, [tint, lift]), "from", "to", document([node("to", { kind: "rect" })])).after;
    expect(look(after, "to").fills.map((fill) => fill.paint)).toEqual([{ kind: "solid", color: rgb(0, 0, 200) }]);
    expect(look(after, "to").shadows).toMatchObject([{ blur: 4, offset_y: 2 }]);
  });
});

describe("what the other project does not have is named", () => {
  it("gives the names of the variables and the saved style, not their ids", () => {
    const tint: Token = { id: parseId("t1"), name: "Brand", kind: { kind: "color" }, value: "#c80000", alias: null };
    const wide: Token = { id: parseId("t2"), name: "Wide", kind: { kind: "number" }, value: 40, alias: null };
    const raised: SavedStyle = { id: parseId("e1"), name: "Raised", kind: "effects", shadows: [shadow("r")] };
    const fills = [{ ...solid("f"), paint: { kind: "solid" as const, color: rgb(200, 0, 0), color_token: "t1" } }];
    const source = document([node("from", { effect_style: "e1", surface: { fills }, token_bindings: { min_width: parseId("t2") } })], { tokens: [tint, wide], styles: [raised] });
    expect(paste(source, "from", "to", document([node("to")])).application.missing).toEqual(["Raised", "Brand"]);
    const parts: ReadonlySet<StylePart> = new Set([...LOOK_STYLE_PARTS, ...SIZES]);
    expect(paste(source, "from", "to", document([node("to")]), parts).application.missing).toEqual(["Wide", "Raised", "Brand"]);
  });

  it("names nothing where the project has everything", () => {
    const wide: Token = { id: parseId("t2"), name: "Wide", kind: { kind: "number" }, value: 40, alias: null };
    const source = document([node("from", { token_bindings: { min_width: parseId("t2") } }), node("to")], { tokens: [wide] });
    expect(paste(source, "from", "to").application.missing).toEqual([]);
  });
});

describe("a font file that the other project does not have", () => {
  const sha = "d".repeat(64);
  const fonts: NonNullable<Document["fonts"]> = [{ sha256: sha, family: "Box Sans", name: "box.ttf", weight: 700, license: "Not stated", source: { kind: "file" } }];
  const own = () => word("to", { text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" } });
  const boxed = () => word("from", { text: { characters: "Head", font_size: 30, font_id: `font:${sha}@700` } });

  it("leaves the letters their own font, and is named", () => {
    const { after, application, plan } = paste(document([boxed()], { fonts }), "from", "to", document([own()]));
    expect(layer(after, "to").text).toMatchObject({ font_size: 30, font_id: "inter-regular-4.0" });
    expect(application.applied).not.toContain("text.font_id");
    expect(application.skipped).toContain("text.font_id");
    expect(plan.applications[0]!.missing).toEqual(["Box Sans"]);
  });

  it("gives a layer that had no letters yet the font of the editor", () => {
    const empty = word("to", { text: null });
    const after = paste(document([boxed()], { fonts }), "from", "to", document([empty])).after;
    expect(layer(after, "to").text?.font_id).toBe("inter-regular-4.0");
  });

  it("stays behind also with a text that an older version copied", () => {
    const old = parseClipboardStyle(JSON.stringify({ kind: "layouthero.style", format_version: 1, source_kind: "text", fields: { typography: { font_size: 30, font_id: `font:${sha}@700`, extras: {} } } }))!;
    const plan = buildApplyStyleOperations(document([own()]), old, ["to"]);
    expect(plan.ok && plan.applications[0]!.patch.text).toMatchObject({ font_id: "inter-regular-4.0" });
  });

  it("comes along where the project has the file", () => {
    const after = paste(document([boxed(), own()], { fonts }), "from", "to").after;
    expect(layer(after, "to").text?.font_id).toBe(`font:${sha}@700`);
  });

  it("is named also where it came from a text style that was a variable", () => {
    const heading: Token = { id: parseId("heading"), name: "Heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Box Sans", font_size: 32, line_height: 40, font_weight: 700 } };
    const from = word("from", { token_bindings: { typography: parseId("heading") } });
    const { application } = paste(document([from], { fonts, tokens: [heading] }), "from", "to", document([own()]));
    expect(application.missing).toEqual(["Heading", "Box Sans"]);
  });
});

describe("beside the repairs", () => {
  it("keeps the opacity variable of the instance itself", () => {
    const faded: Token = { id: parseId("faded"), name: "faded", kind: { kind: "number" }, value: 40, alias: null };
    const doc = document([instance({ token_bindings: { opacity: parseId("faded") } }), busy("to")], { components: [component(node("root", { paint: red }))], tokens: [faded] });
    expect(layer(paste(doc, "inst", "to").after, "to").token_bindings).toEqual({ opacity: parseId("faded") });
  });

  it("takes a text of a later version that saw no shadows or strokes", () => {
    const later = parseClipboardStyle(JSON.stringify({ kind: "layouthero.style", format_version: 1, source_kind: "group", fields: { style: { id: "card", name: "Card" }, token_bindings: { fill: { value: "gone" } }, parts: ["fill"], seen: { opacity: 1 } } }))!;
    const plan = buildApplyStyleOperations(document([busy("to")]), later, ["to"]);
    expect(plan.ok && plan.applications[0]!.skipped).toContain("style");
  });
});

describe("what is seen beyond the layer's own values", () => {
  const set = { token_collections: [{ id: parseId("set"), name: "Set", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }] };

  it("gives the colour of the mode an instance stands in", () => {
    const tint: Token = { id: parseId("tint"), name: "tint", kind: { kind: "color" }, value: "#c80000", alias: null, collection: parseId("set"), mode_values: { night: { value: "#0000c8" } } };
    const fills = [{ ...solid("f"), paint: { kind: "solid" as const, color: rgb(200, 0, 0), color_token: "tint" } }];
    const root = node("root", { surface: { fills }, token_bindings: { fill: parseId("tint") } });
    const doc = document([node("board", { modes: { set: "night" }, children: [parseId("inst")] }), instance({ parent_id: parseId("board") })], { components: [component(root)], tokens: [tint], ...set });
    const after = paste(doc, "inst", "to", document([busy("to")])).after;
    expect(look(after, "to").paint).toEqual({ kind: "solid", ...rgb(0, 0, 200) });
    expect(look(after, "to").fills.map((fill) => fill.paint)).toEqual([{ kind: "solid", color: rgb(0, 0, 200) }]);
  });

  it("gives the opacity an instance shows through its own variable", () => {
    const faded: Token = { id: parseId("faded"), name: "faded", kind: { kind: "number" }, value: 40, alias: null };
    const doc = document([instance({ token_bindings: { opacity: parseId("faded") } })], { components: [component(node("root", { paint: red }))], tokens: [faded] });
    expect(layer(paste(doc, "inst", "to", document([busy("to")])).after, "to").opacity).toBe(0.4);
  });

  it("takes the fading of the component into what an instance shows through its variable", () => {
    const faded: Token = { id: parseId("faded"), name: "faded", kind: { kind: "number" }, value: 40, alias: null };
    const doc = document([instance({ token_bindings: { opacity: parseId("faded") } })], { components: [component(node("root", { paint: red, opacity: 0.5 }))], tokens: [faded] });
    expect(layer(paste(doc, "inst", "to", document([busy("to")])).after, "to").opacity).toBe(0.2);
  });

  describe("pasted onto an instance", () => {
    const number = (id: string, value: number): Token => ({ id: parseId(id), name: id, kind: { kind: "number" }, value, alias: null });
    const onto = (from: Partial<Node>, target: Partial<Node>, rootOpacity?: number) => {
      const root = node("root", { paint: green, ...(rootOpacity === undefined ? {} : { opacity: rootOpacity }) });
      const doc = document([node("from", { paint: red, ...from }), instance(target)], { components: [component(root)], tokens: [number("t40", 40), number("t80", 80)] });
      const { after, application } = paste(doc, "from", "inst");
      const { opacity, token_bindings } = layer(after, "inst");
      return { opacity, variable: token_bindings?.opacity?.value, skipped: application.skipped };
    };
    const own = { token_bindings: { opacity: parseId("t80") } };
    const t40 = { token_bindings: { opacity: parseId("t40") } };

    it("takes the instance's own opacity variable away, so the pasted value is seen", () => {
      expect(onto({ opacity: 0.5 }, own)).toEqual({ opacity: 0.5, variable: undefined, skipped: [] });
      expect(onto({}, own)).toEqual({ opacity: undefined, variable: undefined, skipped: [] });
      expect(onto({ opacity: 0.4 }, own, 0.5)).toEqual({ opacity: 0.8, variable: undefined, skipped: [] });
    });

    it("gives the variable of the source", () => {
      expect(onto(t40, {})).toEqual({ opacity: undefined, variable: "t40", skipped: [] });
      expect(onto(t40, own)).toEqual({ opacity: undefined, variable: "t40", skipped: [] });
      expect(onto(t40, { opacity: 0.3 })).toEqual({ opacity: undefined, variable: "t40", skipped: [] });
    });

    it("gives the value of the variable, and says so, where the component fades by itself", () => {
      expect(onto(t40, own, 0.5)).toEqual({ opacity: 0.8, variable: undefined, skipped: ["token_bindings.opacity"] });
    });

    it("says that a component which fades more keeps its fading", () => {
      expect(onto({}, {}, 0.5)).toEqual({ opacity: undefined, variable: undefined, skipped: ["opacity"] });
    });
  });

  it("gives the face of a weight variable", () => {
    const heavy: Token = { id: parseId("heavy"), name: "heavy", kind: { kind: "font_weight" }, value: 700, alias: null };
    const source = document([word("from", { token_bindings: { font_weight: parseId("heavy") } })], { tokens: [heavy] });
    expect(layer(paste(source, "from", "to", document([word("to")])).after, "to").text?.font_id).toBe("inter-bold-4.0");
  });
});

/** Texts as the code of 0.4.5 wrote them. */
const FROM_045 = {
  bound: '{"kind":"layouthero.style","format_version":1,"source_kind":"frame","fields":{"paint":{"kind":"solid","r":200,"g":0,"b":0,"a":255},"layout":{"kind":"column","gap":1,"padding":{"top":0,"right":0,"bottom":0,"left":0},"align":"start"},"size_mode":["fixed","fixed"],"min":[0,0],"max":[10000,10000],"token_bindings":{"fill":{"value":"tint"},"gap":{"value":"gap"},"padding":{"value":"gap"},"min_width":{"value":"narrow"},"opacity":{"value":"fade"}},"clip_content":true,"fills":[],"seen":{"layout":{"kind":"column","gap":16,"padding":{"top":16,"right":16,"bottom":16,"left":16},"align":"start"},"min":[60,0],"max":[10000,10000],"paint":{"kind":"solid","r":0,"g":0,"b":200,"a":255},"fills":[],"strokes":[],"shadows":[],"blurs":[]},"variables":{"tint":"Tint","gap":"gap","narrow":"narrow","fade":"fade"}}}',
  text: '{"kind":"layouthero.style","format_version":1,"source_kind":"text","fields":{"paint":{"kind":"none"},"layout":{"kind":"none"},"size_mode":["fixed","fixed"],"min":[0,0],"max":[10000,10000],"token_bindings":{"font_size":{"value":"size"},"line_height":{"value":"line"},"letter_spacing":{"value":"space"}},"typography":{"font_size":16,"font_id":"inter-regular-4.0","extras":{}},"fills":[],"seen":{"layout":{"kind":"none"},"min":[0,0],"max":[10000,10000],"typography":{"font_size":30,"font_id":"inter-regular-4.0","line_height":36,"letter_spacing":2},"paint":{"kind":"none"},"fills":[],"strokes":[],"shadows":[],"blurs":[]},"variables":{"size":"size","line":"line","space":"space"}}}',
  heading: '{"kind":"layouthero.style","format_version":1,"source_kind":"text","fields":{"paint":{"kind":"none"},"layout":{"kind":"none"},"size_mode":["fixed","fixed"],"min":[0,0],"max":[10000,10000],"token_bindings":{"typography":{"value":"heading"}},"typography":{"font_size":16,"font_id":"inter-regular-4.0","extras":{}},"fills":[],"seen":{"family":"Box Sans","layout":{"kind":"none"},"min":[0,0],"max":[10000,10000],"typography":{"font_size":32,"font_id":"font:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd@700","line_height":40},"paint":{"kind":"none"},"fills":[],"strokes":[],"shadows":[],"blurs":[]},"variables":{"heading":"Heading"}}}',
  styled: '{"kind":"layouthero.style","format_version":1,"source_kind":"frame","fields":{"layout":{"kind":"none"},"size_mode":["fixed","fixed"],"min":[0,0],"max":[10000,10000],"clip_content":true,"style":{"id":"card","name":"Card"},"seen":{"layout":{"kind":"none"},"min":[0,0],"max":[10000,10000],"paint":{"kind":"none"},"fills":[{"id":"f","visible":true,"opacity":1,"blend":"normal","paint":{"kind":"solid","color":{"r":9,"g":9,"b":9,"a":255}}}],"strokes":[],"shadows":[{"id":"d","visible":true,"kind":"outer","behind":true,"blur":8,"spread":2,"offset_x":2,"offset_y":4,"color":{"r":0,"g":0,"b":0,"a":120}}],"blurs":[{"kind":"layer","radius":2}]}}}',
};

describe("a style that was copied in 0.4.5", () => {
  const pasted = (text: string, target: Node) => {
    const before = document([target]);
    const plan = buildApplyStyleOperations(before, parseClipboardStyle(text)!, ["to"], new Set(STYLE_PARTS));
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document: structuredClone(before) });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
    if (!result.ok) throw new Error(result.error.message);
    return { after: store.getDocument(), missing: plan.applications[0]!.missing };
  };

  it("gives the colour, gap, padding and smallest width that were seen", () => {
    const { after, missing } = pasted(FROM_045.bound, node("to"));
    expect(layer(after, "to").paint).toEqual({ kind: "solid", ...rgb(0, 0, 200) });
    expect(layer(after, "to").layout).toMatchObject({ gap: 16, padding: { top: 16, right: 16, bottom: 16, left: 16 } });
    expect(layer(after, "to").min).toEqual([60, 0]);
    expect(missing).toEqual(["Tint", "gap", "narrow", "fade"]);
  });

  it("gives a text the size and spacing that were seen", () => {
    expect(layer(pasted(FROM_045.text, word("to")).after, "to").text).toMatchObject({ font_size: 30, line_height: 36, letter_spacing: 2 });
  });

  it("gives the sizes of a text style and names the font that was seen", () => {
    const { after, missing } = pasted(FROM_045.heading, word("to"));
    expect(layer(after, "to").text).toMatchObject({ font_size: 32, line_height: 40, font_id: "inter-regular-4.0" });
    expect(missing).toEqual(["Heading", "Box Sans"]);
  });

  it("gives the look of a saved style that is not here", () => {
    const { after, missing } = pasted(FROM_045.styled, busy("to"));
    expect(look(after, "to")).toMatchObject({ fills: [{ id: "f" }], strokes: [], shadows: [{ id: "d" }], blur: { kind: "layer", radius: 2 } });
    expect(missing).toEqual(["Card"]);
  });
});
