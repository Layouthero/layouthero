// The scaled copy of a document is made here, for the editor and for anything else that draws one. What a saved
// style, a mode or a number variable gives is a length too, and is scaled with the rest.
import { describe, expect, it } from "vitest";
import { boundNode, FORMAT_VERSION, parseId, resolveNodeLayout, resolveNodeTypography, validate, type Document, type Node, type Token } from "@layouthero/core";
import { scaledDocument } from "./index";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const size = parseId("size");
const number = (id: string, value: number, big: number): Token => ({ id: parseId(id), name: id, kind: { kind: "number" }, value, alias: null, collection: size, mode_values: { big: { value: big } } });

function given(): Document {
  const nodes = [
    node("plain", { layout: { kind: "column", gap: 1, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: { width: parseId("w"), gap: parseId("space") } }),
    node("moded", { modes: { size: "big" }, token_bindings: { width: parseId("w") } }),
    node("dressed", { style: "card" }),
  ];
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    token_collections: [{ id: size, name: "Size", modes: [{ id: "small", name: "Small" }, { id: "big", name: "Big" }] }],
    tokens: [number("w", 240, 300), { ...number("space", 8, 16), kind: { kind: "spacing" } }],
    styles: [{
      id: parseId("card"), name: "Card", kind: "appearance",
      fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "tile", status: "ok", scale_mode: "tile", tile_scale: 1 } }],
      shadows: [{ id: "s", visible: true, kind: "outer", blur: 4, spread: 1, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 255 } }],
    }],
    components: [],
  } as unknown as Document;
}

const layer = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const seen = (document: Document, id: string) => boundNode(document, layer(document, id), "light");

describe("a scaled copy of a document", () => {
  it("keeps reverse, stacking and stack_order, which are not lengths", () => {
    const doc = given();
    doc.manifest.pages[0]!.nodes[0]!.layout = { kind: "column", gap: 1, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start", reverse: true, stacking: "first_on_top" };
    doc.manifest.pages[0]!.nodes[0]!.stack_order = -4;
    const twice = scaledDocument(doc, 2);
    expect(layer(twice, "plain").layout).toMatchObject({ reverse: true, stacking: "first_on_top" });
    expect(layer(twice, "plain").stack_order).toBe(-4);
    expect(layer(twice, "plain").layout).toMatchObject({ gap: 2 });
  });
  it("scales what variables, their modes and saved styles give", () => {
    const read = validate(given());
    expect(read.ok ? "" : read.error.message).toBe("");

    const twice = scaledDocument(given(), 2);
    expect(seen(twice, "plain").geometry.width).toBe(480);
    expect(seen(twice, "moded").geometry.width).toBe(600);
    expect(resolveNodeLayout(twice, layer(twice, "plain"), "light")).toMatchObject({ gap: 16 });
    expect(seen(twice, "dressed").surface).toMatchObject({ fills: [{ paint: { tile_scale: 2 } }], shadows: [{ blur: 8, spread: 2, offset_y: 4 }] });
    expect(validate(twice).ok).toBe(true);
  });

  it("leaves the document given as it was, and at scale 1 gives it back", () => {
    const document = given();
    scaledDocument(document, 2);
    expect(document).toEqual(given());
    expect(scaledDocument(document, 1)).toBe(document);
  });
});

describe("a scaled copy with a negative gap", () => {
  // The -1000 floor is for what a person types; a scaled copy is derived, never
  // saved, and the engine takes the scaled value. So -600 scales to -1200 at 2x
  // and -1800 at 3x, in the layout, in an override and in a width range alike.
  const withGap = (extra: Partial<Node> = {}): Document => ({
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", required_features: ["layout.space.1"], pages: [{ id: parseId("page"), name: "Page 1", nodes: [node("frame", { layout: { kind: "row", gap: -600, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }, ...extra })], ordered_root_ids: [parseId("frame")] }], active_branch: null, revision: 1 },
    tokens: [], components: [],
  } as unknown as Document);

  it.each([2, 3])("scales a gap of -600 to %sx without the -1000 floor", (factor) => {
    const scaled = scaledDocument(withGap(), factor);
    expect(layer(scaled, "frame").layout).toMatchObject({ gap: -600 * factor });
    // The authored floor stays in document validation; only the derived copy,
    // which the engine projects without re-validating, carries the scaled gap.
    expect(validate(withGap()).ok).toBe(true);
  });

  it("scales the boxes with the gap, so a 2x picture is twice a 1x one", () => {
    const document = withGap();
    document.manifest.pages[0]!.nodes.push(node("child", { parent_id: parseId("frame"), geometry: { x: 10, y: 5, width: 40, height: 20, rotation: 0 } }));
    const twice = scaledDocument(document, 2);
    expect(layer(twice, "child").geometry).toMatchObject({ x: 20, y: 10, width: 80, height: 40 });
    expect(layer(twice, "frame").layout).toMatchObject({ gap: -1200 });
  });

  it("scales a negative gap given by an override and by a width range", () => {
    const layout = { kind: "row", gap: -600, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
    const document = withGap({
      overrides: { "frame.layout": layout },
      width_overrides: [{ range_ids: [parseId("range")], set: { layout } }],
    } as Partial<Node>);
    const scaled = scaledDocument(document, 2);
    expect(layer(scaled, "frame").overrides).toMatchObject({ "frame.layout": { gap: -1200 } });
    expect(layer(scaled, "frame").width_overrides?.[0]?.set.layout).toMatchObject({ gap: -1200 });
  });
});

describe("a scaled copy with color emoji", () => {
  const withEmoji = (): Document => ({
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{
        id: parseId("page"), name: "Page 1",
        nodes: [node("t", { kind: "text", text: { characters: "Hi 😀", font_id: "inter-regular-4.0", font_size: 20, line_height: 24, letter_spacing: 1, paragraph_spacing: 4, runs: [{ start: 0, end: 2, font_size: 24, underline_thickness: 2 }] } as never })],
        ordered_root_ids: [parseId("t")],
      }],
      active_branch: null, revision: 1, required_features: ["text.emoji.1"],
    },
    tokens: [], components: [], script_fonts: { emoji: true },
  } as unknown as Document);

  it("keeps the switch and the characters, and scales the lengths at 2x and 3x", () => {
    for (const scale of [2, 3]) {
      const scaled = scaledDocument(withEmoji(), scale);
      expect(scaled.script_fonts).toEqual({ emoji: true });
      const text = layer(scaled, "t").text!;
      expect(text.characters).toBe("Hi 😀");
      expect(text.font_size).toBe(20 * scale);
      expect(text.line_height).toBe(24 * scale);
      expect(text.letter_spacing).toBe(scale);
      expect(text.paragraph_spacing).toBe(4 * scale);
      expect(text.runs?.[0]).toMatchObject({ start: 0, end: 2, font_size: 24 * scale, underline_thickness: 2 * scale });
    }
  });
});

describe("a scaled copy with a mode set on a frame", () => {
  const type = (font_size: number) => ({ font_family: "Inter", font_size, line_height: font_size + 4, font_weight: 400, letter_spacing: font_size / 16 });
  const shadow = (blur: number) => [{ kind: "outer" as const, offset_x: blur / 4, offset_y: blur / 2, blur, spread: 1, color: { r: 0, g: 0, b: 0, a: 255 } }];
  const modeDoc = (): Document => {
    const frame = node("frame", { modes: { size: "big" }, layout: { kind: "column", gap: 1, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: { gap: parseId("gap") } });
    const label = node("label", { kind: "text", parent_id: parseId("frame"), text: { characters: "Hi", font_size: 16, font_id: "x" } as never, token_bindings: { typography: parseId("title") } });
    const lifted = node("lifted", { parent_id: parseId("frame"), token_bindings: { shadow: parseId("lift") } });
    frame.children = [parseId("label"), parseId("lifted")];
    return {
      manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes: [frame, label, lifted], ordered_root_ids: [parseId("frame")] }], active_branch: null, revision: 1 },
      components: [],
      token_collections: [{ id: size, name: "Size", modes: [{ id: "small", name: "Small" }, { id: "big", name: "Big" }] }],
      tokens: [
        { id: parseId("gap"), name: "gap", kind: { kind: "spacing" }, value: 8, alias: null, collection: size, mode_values: { big: { value: 16 } } },
        { id: parseId("title"), name: "title", kind: { kind: "typography" }, value: type(16), alias: null, collection: size, mode_values: { big: { value: type(32) } } },
        { id: parseId("lift"), name: "lift", kind: { kind: "shadow" }, value: shadow(8), alias: null, collection: size, mode_values: { big: { value: shadow(16) } } },
      ],
    } as unknown as Document;
  };

  it("scales the spacing a mode gives a frame", () => {
    const read = validate(modeDoc());
    expect(read.ok ? "" : read.error.message).toBe("");
    const twice = scaledDocument(modeDoc(), 2);
    expect(resolveNodeLayout(twice, layer(twice, "frame"), "light")).toMatchObject({ gap: 32 });
  });

  it("scales the typography a mode gives a layer of a frame", () => {
    const twice = scaledDocument(modeDoc(), 2);
    expect(resolveNodeTypography(twice, layer(twice, "label"), "light")).toMatchObject({ font_size: 64, line_height: 72, letter_spacing: 4 });
  });

  it("scales the shadow a mode gives a layer of a frame", () => {
    const twice = scaledDocument(modeDoc(), 2);
    expect(seen(twice, "lifted").surface!.shadows).toMatchObject([{ offset_x: 8, offset_y: 16, blur: 32, spread: 2 }]);
  });

  it("keeps the angle a spacing variable gives in a mode, and enlarges the width it gives", () => {
    const frame = node("frame", { modes: { size: "big" } });
    const turned = node("turned", { parent_id: parseId("frame"), token_bindings: { rotation: parseId("named"), width: parseId("named") } });
    frame.children = [parseId("turned")];
    const base: Token = { id: parseId("base"), name: "base", kind: { kind: "spacing" }, value: 30, alias: null, collection: size, mode_values: { big: { value: 40, modes: { dark: 50 } } } };
    const named: Token = { ...base, id: parseId("named"), name: "named", alias: parseId("base") };
    const document = {
      manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes: [frame, turned], ordered_root_ids: [parseId("frame")] }], active_branch: null, revision: 1 },
      components: [], token_collections: [{ id: size, name: "Size", modes: [{ id: "small", name: "Small" }, { id: "big", name: "Big" }] }], tokens: [base, named],
    } as unknown as Document;
    const read = validate(document);
    expect(read.ok ? "" : read.error.message).toBe("");
    const twice = scaledDocument(document, 2);
    expect(seen(twice, "turned").geometry).toMatchObject({ rotation: 40, width: 80 });
    expect(validate(twice).ok).toBe(true);
  });
});

describe("a scaled copy with a saved style on a rectangle", () => {
  const styledDoc = (): Document => {
    const rect = node("box", { kind: "rect", style: "card" });
    return {
      manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes: [rect], ordered_root_ids: [parseId("box")] }], active_branch: null, revision: 1 },
      components: [], tokens: [],
      styles: [{
        id: parseId("card"), name: "Card", kind: "appearance",
        fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "tile", status: "ok", scale_mode: "tile", tile_scale: 1 } }],
        strokes: [{ id: "s", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [4, 2], color: { r: 0, g: 0, b: 0, a: 255 }, paint: { kind: "image", asset_ref: "tile", status: "ok", scale_mode: "tile", tile_scale: 4 } }],
        shadows: [{ id: "sh", visible: true, kind: "outer", blur: 4, spread: 1, offset_x: 2, offset_y: 3, color: { r: 0, g: 0, b: 0, a: 255 } }],
        blur: { kind: "layer", radius: 5, progressive: { x0: 0, y0: 0, x1: 1, y1: 1, start: 6 } },
      }],
    } as unknown as Document;
  };

  it.each([2, 3])("scales its shadow, stroke and blur at %sx", (factor) => {
    const read = validate(styledDoc());
    expect(read.ok ? "" : read.error.message).toBe("");
    const scaled = scaledDocument(styledDoc(), factor);
    expect(scaled.styles).toMatchObject([{
      fills: [{ paint: { tile_scale: factor } }],
      strokes: [{ thickness: 2 * factor, dash: [4 * factor, 2 * factor], paint: { tile_scale: 4 * factor } }],
      shadows: [{ blur: 4 * factor, spread: factor, offset_x: 2 * factor, offset_y: 3 * factor }],
      blur: { radius: 5 * factor, progressive: { start: 6 * factor } },
    }]);
    expect(seen(scaled, "box").surface).toMatchObject({
      fills: [{ paint: { tile_scale: factor } }],
      strokes: [{ thickness: 2 * factor, dash: [4 * factor, 2 * factor], paint: { tile_scale: 4 * factor } }],
      shadows: [{ blur: 4 * factor, spread: factor, offset_x: 2 * factor, offset_y: 3 * factor }],
    });
    expect(validate(scaled).ok).toBe(true);
  });
});

describe("grid track sizes at 2x and 3x", () => {
  it("scales a px track and leaves an fr share as it is", () => {
    const document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
        created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId("grid")], nodes: [{
          id: parseId("grid"), kind: "frame", name: "grid", parent_id: null, children: [], visible: true, locked: false,
          geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
          layout: { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", column_tracks: [{ kind: "px", value: 40 }, { kind: "fr", value: 2 }], row_tracks: [{ kind: "px", value: 20 }] },
          size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
        }] }],
      },
      tokens: [], components: [],
    } as unknown as Document;
    const scaled = scaledDocument(document, 2);
    const layout = scaled.manifest.pages[0]!.nodes[0]!.layout;
    expect(layout).toMatchObject({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 2 }], row_tracks: [{ kind: "px", value: 40 }] });
  });
});

