// V5-F05: a picture at 2x scales the number variables that are lengths, and only those.
import { describe, expect, it } from "vitest";
import {
  boundNode,
  FORMAT_VERSION,
  parseId,
  resolveInstance,
  resolveNodeLayout,
  resolveNodeRadius,
  resolveNodeTypography,
  validate,
  type Document,
  type Node,
  type Token,
} from "@layouthero/core";
import { buildPixelPreviewDocument } from "./pixelPreview.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const number = (id: string, value: number, extra: Partial<Token> = {}): Token => ({ id: parseId(id), name: id, kind: { kind: "number" }, value, alias: null, ...extra });
const bind = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([key, id]) => [key, parseId(id)])) as Node["token_bindings"];
const textBody = { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" };

const document = (): Document => {
  const nodes = [
    node("box", { layout: { kind: "column", gap: 1, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: bind({ width: "w", gap: "space", padding: "space", radius: "space" }) }),
    node("label", { kind: "text", text: textBody, token_bindings: bind({ font_size: "size", line_height: "linked", font_weight: "weight", width: "weight" }) }),
    node("plain-one", { kind: "instance", component_ref: parseId("chip"), geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 } }),
    node("changed", { kind: "instance", component_ref: parseId("chip"), geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 }, overrides: { "part.token_bindings.width": { token_id: "w" } } }),
  ];
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens: [number("w", 240), number("space", 8, { modes: { dark: 12 } }), number("size", 20), number("linked", 1, { alias: parseId("line") }), number("line", 30), number("weight", 400)],
    components: [{
      id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: ["part.token_bindings.width"],
      nodes: [node("chip-root", { children: [parseId("part")] }), node("part", { parent_id: parseId("chip-root"), token_bindings: bind({ height: "size" }) })],
    }],
  };
};

const layer = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;

describe("number variables in a picture at 2x", () => {
  const twice = buildPixelPreviewDocument(document(), 2);

  it("are doubled where they are lengths, in every theme and through a reference", () => {
    expect(boundNode(twice, layer(twice, "box"), "light").geometry.width).toBe(480);
    expect(resolveNodeLayout(twice, layer(twice, "box"), "light")).toMatchObject({ gap: 16, padding: { top: 16, left: 16 } });
    expect(resolveNodeLayout(twice, layer(twice, "box"), "dark")).toMatchObject({ gap: 24 });
    expect(resolveNodeRadius(twice, layer(twice, "box"), "light")).toBe(16);
    expect(boundNode(twice, layer(twice, "label"), "light").text).toMatchObject({ font_size: 40, line_height: 60 });
  });

  it("stay as they are where they are not: the same variable is a weight and a width", () => {
    const label = boundNode(twice, layer(twice, "label"), "light");
    expect(label.geometry.width).toBe(800);
    expect(label.text!.font_id).toBe(boundNode(document(), layer(document(), "label"), "light").text!.font_id);
  });

  it("are doubled inside an instance, also the one the instance chose", () => {
    const parts = (id: string) => resolveInstance(twice, layer(twice, id), "light").resolved_nodes[1]!.node.geometry;
    expect(parts("plain-one").height).toBe(40);
    expect(parts("changed")).toMatchObject({ width: 480, height: 40 });
  });

  it("leaves a document that can still be read, and the one given as it was", () => {
    const given = document();
    const made = buildPixelPreviewDocument(given, 2);
    expect(validate(made).ok ? "" : JSON.stringify(validate(made))).toBe("");
    expect(given).toEqual(document());
  });
});

describe("a picture at 2x with modes, saved styles and stroke widths from variables", () => {
  const size = parseId("size");
  const stroke = (id: string, thickness: number, extra: Record<string, unknown> = {}) =>
    ({ id, visible: true, thickness, align: "inner", cap: "butt", join: "miter", dash: [4, 2], color: { r: 1, g: 1, b: 1, a: 255 }, ...extra });
  const given = (): Document => {
    const base = document();
    const nodes = [
      node("moded", { modes: { size: "big" }, layout: { kind: "column", gap: 1, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: bind({ width: "w", gap: "space" }) }),
      node("dressed", { style: "card" }),
      node("moded-dressed", { modes: { size: "big" }, style: "card" }),
      node("own", { surface: { strokes: [stroke("s", 1, { width_token: "line" })] } } as Partial<Node>),
    ];
    return {
      ...base,
      components: [],
      token_collections: [{ id: size, name: "Size", modes: [{ id: "small", name: "Small" }, { id: "big", name: "Big" }] }],
      tokens: [
        number("w", 240, { collection: size, mode_values: { big: { value: 300 } } }),
        number("space", 8, { kind: { kind: "spacing" }, collection: size, mode_values: { big: { value: 16 } } }),
        number("line", 3, { collection: size, mode_values: { big: { value: 5 } } }),
      ],
      styles: [{
        id: parseId("card"), name: "Card", kind: "appearance",
        strokes: [stroke("a", 1, { width_token: "line" })],
        shadows: [{ id: "b", visible: true, kind: "outer", blur: 4, spread: 1, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 255 } }],
      }],
      manifest: { ...base.manifest, pages: [{ ...base.manifest.pages[0]!, nodes, ordered_root_ids: nodes.map((item) => item.id) }] },
    } as Document;
  };
  const seen = (doc: Document, id: string) => boundNode(doc, layer(doc, id), "light");

  it("doubles what a mode, a style or a stroke width gives", () => {
    const read = validate(given());
    expect(read.ok ? "" : read.error.message).toBe("");
    const twice = buildPixelPreviewDocument(given(), 2);
    expect(seen(twice, "moded").geometry.width).toBe(600);
    expect(resolveNodeLayout(twice, layer(twice, "moded"), "light")).toMatchObject({ gap: 32 });
    expect(seen(twice, "own").surface!.strokes![0]).toMatchObject({ thickness: 6, dash: [8, 4] });
    expect(seen(twice, "dressed").surface).toMatchObject({ strokes: [{ thickness: 6, dash: [8, 4] }], shadows: [{ blur: 8, spread: 2, offset_y: 4 }] });
    expect(seen(twice, "moded-dressed").surface!.strokes![0]!.thickness).toBe(10);
    expect(validate(twice)).toEqual(expect.objectContaining({ ok: true }));
  });
});

describe("a picture at 2x with text sizes and shadows from variables", () => {
  const size = parseId("size");
  const type = (font_size: number) => ({ font_family: "Inter", font_size, line_height: font_size + 4, font_weight: 400, letter_spacing: font_size / 16 });
  const shadow = (blur: number) => [{ kind: "outer", offset_x: blur / 4, offset_y: blur / 2, blur, spread: 1, color: { r: 0, g: 0, b: 0, a: 255 } }];
  const given = (): Document => {
    const base = document();
    const nodes = [
      node("head", { kind: "text", text: textBody, token_bindings: bind({ typography: "title" }) }),
      node("head-big", { kind: "text", text: textBody, modes: { size: "big" }, token_bindings: bind({ typography: "title" }) }),
      node("lifted", { token_bindings: bind({ shadow: "lift" }) }),
      node("lifted-big", { modes: { size: "big" }, token_bindings: bind({ shadow: "lift" }) }),
    ];
    return {
      ...base,
      components: [],
      token_collections: [{ id: size, name: "Size", modes: [{ id: "small", name: "Small" }, { id: "big", name: "Big" }] }],
      tokens: [
        { id: parseId("title"), name: "title", kind: { kind: "typography" }, value: type(16), alias: null, collection: size, mode_values: { big: { value: type(32) } } },
        { id: parseId("lift"), name: "lift", kind: { kind: "shadow" }, value: shadow(8), alias: null, collection: size, mode_values: { big: { value: shadow(16) } } },
      ],
      manifest: { ...base.manifest, pages: [{ ...base.manifest.pages[0]!, nodes, ordered_root_ids: nodes.map((item) => item.id) }] },
    } as unknown as Document;
  };
  const seen = (doc: Document, id: string) => boundNode(doc, layer(doc, id), "light");

  it("doubles them in every mode", () => {
    const read = validate(given());
    expect(read.ok ? "" : read.error.message).toBe("");
    const twice = buildPixelPreviewDocument(given(), 2);
    const style = (id: string) => resolveNodeTypography(twice, layer(twice, id), "light");
    expect(style("head")).toMatchObject({ font_size: 32, line_height: 40, letter_spacing: 2 });
    expect(style("head-big")).toMatchObject({ font_size: 64, line_height: 72, letter_spacing: 4 });
    expect(seen(twice, "lifted").surface!.shadows).toMatchObject([{ offset_x: 4, offset_y: 8, blur: 16, spread: 2 }]);
    expect(seen(twice, "lifted-big").surface!.shadows).toMatchObject([{ offset_x: 8, offset_y: 16, blur: 32, spread: 2 }]);
    expect(validate(twice)).toEqual(expect.objectContaining({ ok: true }));
  });
});
