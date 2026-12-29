// V5-F11 0.4.10 part A: changing values across a selection, one batch, one undo step.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  replaceValue,
  selectionValues,
  type Document,
  type Node,
  type Operation,
} from "./index";

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const fill = (id: string, color: ReturnType<typeof rgb>, extra: Record<string, unknown> = {}) => ({
  id, visible: true, opacity: 0.5, blend: "normal", paint: { kind: "solid" as const, color, ...extra },
});
const gradientFill = (id: string, stops: Array<[string, number, ReturnType<typeof rgb>]>) => ({
  id, visible: true, opacity: 1, blend: "normal",
  paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: stops.map(([sid, offset, color]) => ({ id: sid, offset, color })) } },
});
const stroke = (id: string, color: ReturnType<typeof rgb>) => ({
  id, visible: true, thickness: 3, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color,
});
const shadow = (id: string, color: ReturnType<typeof rgb>, blur = 4) => ({
  id, visible: true, kind: "outer" as const, blur, spread: 2, offset_x: 1, offset_y: 3, color,
});

function layer(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function docWith(nodes: Node[], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [], ...extra,
  };
}

function apply(store: DocumentStore, operations: Operation[]): void {
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!made.ok) throw new Error(made.error.message);
}
const byId = (store: DocumentStore, id: string) => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const storeOf = (doc: Document) => new DocumentStore({ document: structuredClone(doc) });

describe("replaceValue with a value", () => {
  it("changes one color in paint, two gradient stops, a stroke and a shadow as one patch", () => {
    const old = rgb(200, 0, 0);
    const doc = docWith([layer("box", {
      paint: { kind: "solid", ...old },
      surface: {
        fills: [gradientFill("g", [["s1", 0.25, old], ["s2", 0.75, old]])],
        strokes: [stroke("st", old)],
        shadows: [shadow("sh", old, 9)],
      },
    })]);
    const result = replaceValue(doc, [
      { layer: "box", property: "paint", field: "color" },
      { layer: "box", property: "fill", item: "g", stop: "s1", field: "color" },
      { layer: "box", property: "fill", item: "g", stop: "s2", field: "color" },
      { layer: "box", property: "stroke", item: "st", field: "color" },
      { layer: "box", property: "shadow", item: "sh", field: "color" },
    ], { kind: "value", value: rgb(0, 0, 200) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.batch.operations).toHaveLength(1);
    expect(result.batch.operations[0]).toMatchObject({ kind: "UpdateNode", id: { value: "box" } });
    expect(result.unlinked).toBe(0);
    expect(result.detached).toBe(0);
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    const after = byId(store, "box");
    expect(after.paint).toEqual({ kind: "solid", ...rgb(0, 0, 200) });
    const stops = (after.surface!.fills![0]!.paint as { gradient: { stops: Array<{ id: string; offset: number; color: unknown }> } }).gradient.stops;
    expect(stops).toEqual([
      { id: "s1", offset: 0.25, color: rgb(0, 0, 200) },
      { id: "s2", offset: 0.75, color: rgb(0, 0, 200) },
    ]);
    expect(after.surface!.strokes![0]).toMatchObject({ thickness: 3, color: rgb(0, 0, 200) });
    expect(after.surface!.shadows![0]).toMatchObject({ blur: 9, spread: 2, offset_x: 1, offset_y: 3, color: rgb(0, 0, 200) });
  });

  it("takes a variable off a place and writes the new value, counting the link", () => {
    const doc = docWith(
      [layer("bound", { paint: { kind: "solid", ...rgb(1, 1, 1) }, token_bindings: { fill: parseId("brand") } })],
      { tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }] },
    );
    const result = replaceValue(doc, [{ layer: "bound", property: "paint", field: "color", binding: "fill" }], { kind: "value", value: rgb(9, 9, 9) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unlinked).toBe(1);
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "bound").paint).toEqual({ kind: "solid", ...rgb(9, 9, 9) });
    expect(byId(store, "bound").token_bindings).toBeUndefined();
  });

  it("detaches a style by its helper and changes only the replaced value", () => {
    const doc = docWith(
      [layer("styled", { style: "card" })],
      { styles: [{ id: parseId("card"), name: "Card", kind: "appearance", fills: [fill("f", rgb(9, 8, 7))], strokes: [stroke("s", rgb(1, 1, 1))] }] },
    );
    const result = replaceValue(doc, [{ layer: "styled", property: "fill", item: "f", field: "color" }], { kind: "value", value: rgb(5, 6, 7) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.detached).toBe(1);
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    const after = byId(store, "styled");
    expect(after.style).toBeUndefined();
    expect(after.surface!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(5, 6, 7) });
    expect(after.surface!.strokes![0]!.color).toEqual(rgb(1, 1, 1));
  });

  it("rewrites text parts and leaves the rest of the text alone", () => {
    const doc = docWith([layer("words", {
      kind: "text",
      text: {
        characters: "Hello", font_size: 16, font_id: "inter-regular-4.0",
        runs: [
          { start: 0, end: 2, color: rgb(200, 0, 0), font_size: 24 },
          { start: 2, end: 5, color: rgb(200, 0, 0), underline: true, underline_color: rgb(1, 2, 3) },
        ],
      },
    })]);
    const result = replaceValue(doc, [
      { layer: "words", property: "text", range: { start: 0, end: 2 }, field: "color" },
      { layer: "words", property: "text", range: { start: 2, end: 5 }, field: "underline_color" },
      { layer: "words", property: "text", range: { start: 0, end: 2 }, field: "font_size" },
    ], { kind: "value", value: rgb(0, 0, 200) });
    expect(result).toMatchObject({ ok: false, reason: "mixed_kinds" });
    // A color and a size are different kinds of value; one call takes one kind.
    const colorOnly = replaceValue(doc, [
      { layer: "words", property: "text", range: { start: 0, end: 2 }, field: "color" },
      { layer: "words", property: "text", range: { start: 2, end: 5 }, field: "underline_color" },
    ], { kind: "value", value: rgb(0, 0, 200) });
    expect(colorOnly.ok).toBe(true);
    if (!colorOnly.ok) return;
    const store = storeOf(doc);
    apply(store, colorOnly.batch.operations);
    expect(byId(store, "words").text!.runs).toEqual([
      { start: 0, end: 2, color: rgb(0, 0, 200), font_size: 24 },
      { start: 2, end: 5, color: rgb(200, 0, 0), underline: true, underline_color: rgb(0, 0, 200) },
    ]);
    expect(byId(store, "words").text!.characters).toBe("Hello");
  });

  it("changes a gap, unbinding the variable that gave it", () => {
    const doc = docWith(
      [layer("row", {
        layout: { kind: "row", gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" },
        token_bindings: { gap: parseId("space") },
      })],
      { tokens: [{ id: parseId("space"), name: "Space", kind: { kind: "spacing" }, value: 8, alias: null }] },
    );
    const result = replaceValue(doc, [{ layer: "row", property: "layout", field: "gap", binding: "gap" }], { kind: "value", value: 12 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unlinked).toBe(1);
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "row").layout).toEqual({ kind: "row", gap: 12, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" });
    expect(byId(store, "row").token_bindings).toBeUndefined();
  });

  it("changes four paddings as one value", () => {
    const doc = docWith([layer("row", { layout: { kind: "row", gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" } })]);
    const result = replaceValue(doc, [{ layer: "row", property: "layout", field: "padding_sides" }], { kind: "value", value: [12, 10, 8, 6] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "row").layout).toEqual({ kind: "row", gap: 4, padding: { top: 12, right: 10, bottom: 8, left: 6 }, align: "start" });
  });
});

describe("replaceValue on a covered paint", () => {
  it("refuses a paint an appearance style with fills covers", () => {
    const doc = docWith(
      [layer("textStyled", { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, style: "fillsOnly" })],
      { styles: [{ id: parseId("fillsOnly"), name: "Fills only", kind: "appearance", fills: [fill("f", rgb(9, 8, 7))] }] },
    );
    expect(replaceValue(doc, [{ layer: "textStyled", property: "paint", field: "color" }], { kind: "value", value: rgb(0, 0, 200) }))
      .toMatchObject({ ok: false, reason: "unknown_place" });
  });
});

describe("replaceValue on a shadow variable", () => {
  it("changes every shadow of the variable with the same color, not only the first", () => {
    const doc = docWith(
      [layer("box", { surface: {}, token_bindings: { shadow: parseId("shadow3") } })],
      { tokens: [{ id: parseId("shadow3"), name: "Shadow triple", kind: { kind: "shadow" }, value: [
        { kind: "outer", offset_x: 0, offset_y: 1, blur: 4, spread: 0, color: rgb(200, 0, 0) },
        { kind: "outer", offset_x: 0, offset_y: 2, blur: 6, spread: 0, color: rgb(200, 0, 0) },
        { kind: "outer", offset_x: 0, offset_y: 4, blur: 10, spread: 0, color: rgb(0, 200, 0) },
      ], alias: null }] },
    );
    const result = replaceValue(doc, [
      { layer: "box", property: "shadow", item: "shadow3-1", field: "color", binding: "shadow" },
      { layer: "box", property: "shadow", item: "shadow3-2", field: "color", binding: "shadow" },
    ], { kind: "value", value: rgb(0, 0, 200) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "box").surface!.shadows!.map((entry) => entry.color)).toEqual([rgb(0, 0, 200), rgb(0, 0, 200), rgb(0, 200, 0)]);
    expect(byId(store, "box").token_bindings).toBeUndefined();
  });
});

describe("replaceValue on a text style", () => {
  const typoDoc = (bindings: Record<string, string>) => docWith(
    [layer("words", { kind: "text", text: { characters: "Hello", font_size: 16, font_id: "inter-regular-4.0" }, token_bindings: Object.fromEntries(Object.entries(bindings).map(([property, id]) => [property, parseId(id)])) })],
    { tokens: [
      { id: parseId("typo"), name: "Typo", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 16, line_height: 22, font_weight: 400, letter_spacing: 1 }, alias: null },
      { id: parseId("size20"), name: "Size 20", kind: { kind: "number" }, value: 20, alias: null },
      { id: parseId("famAmiri"), name: "Amiri", kind: { kind: "font_family" }, value: "Amiri", alias: null },
    ] },
  );

  it("keeps the line height and letter spacing a typography variable gave when the face changes", () => {
    const doc = typoDoc({ typography: "typo" });
    const result = replaceValue(doc, [{ layer: "words", property: "text", field: "font", binding: "typography" }], { kind: "value", value: { family: "Amiri", weight: 700, italic: false } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "words").text).toMatchObject({ font_size: 16, line_height: 22, letter_spacing: 1, font_id: "amiri-regular-1.001" });
    expect(byId(store, "words").token_bindings).toBeUndefined();
  });

  it("lets a new size win over a typography variable standing under a size variable", () => {
    const doc = typoDoc({ typography: "typo", font_size: "size20" });
    const result = replaceValue(doc, [{ layer: "words", property: "text", field: "font_size", binding: "font_size" }], { kind: "value", value: 28 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "words").text).toMatchObject({ font_size: 28, line_height: 22, letter_spacing: 1 });
    expect(byId(store, "words").token_bindings).toBeUndefined();
  });

  it("lets a new face win over a typography variable standing under a family variable", () => {
    const doc = typoDoc({ typography: "typo", font_family: "famAmiri" });
    const result = replaceValue(doc, [{ layer: "words", property: "text", field: "font", binding: "font_family" }], { kind: "value", value: { family: "Inter", weight: 700, italic: false } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "words").text).toMatchObject({ font_size: 16, line_height: 22, letter_spacing: 1, font_id: "inter-bold-4.0" });
    expect(byId(store, "words").token_bindings).toBeUndefined();
  });
});

describe("replaceValue with a variable", () => {
  it("binds the paint and a surface item to the variable", () => {
    const doc = docWith(
      [layer("box", { paint: { kind: "solid", ...rgb(1, 1, 1) }, surface: { fills: [fill("f", rgb(2, 2, 2))] } })],
      { tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }] },
    );
    const result = replaceValue(doc, [
      { layer: "box", property: "paint", field: "color" },
      { layer: "box", property: "fill", item: "f", field: "color" },
    ], { kind: "token", token_id: "brand" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.batch.operations).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "BindToken", property: "fill" }),
      expect.objectContaining({ kind: "BindItemToken", list: "fills", item: "f", property: "color" }),
    ]));
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "box").token_bindings).toEqual({ fill: { value: "brand" } });
    expect((byId(store, "box").surface!.fills![0]!.paint as { color_token?: string }).color_token).toBe("brand");
  });
});

describe("replaceValue with a variable on a styled or bound place", () => {
  it("detaches a style that gives the fill before binding the variable", () => {
    const doc = docWith(
      [layer("styled", { style: "card" })],
      {
        styles: [{ id: parseId("card"), name: "Card", kind: "appearance", fills: [fill("f", rgb(9, 8, 7))] }],
        tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }],
      },
    );
    const result = replaceValue(doc, [{ layer: "styled", property: "fill", item: "f", field: "color" }], { kind: "token", token_id: "brand" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.detached).toBe(1);
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "styled").style).toBeUndefined();
    expect((byId(store, "styled").surface!.fills![0]!.paint as { color_token?: string }).color_token).toBe("brand");
  });

  it("binds a typography variable over a family binding and takes the family binding off", () => {
    const doc = docWith(
      [layer("words", { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, token_bindings: { typography: parseId("typo"), font_family: parseId("famAmiri") } })],
      { tokens: [
        { id: parseId("typo"), name: "Typo", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 16, line_height: 22, font_weight: 400, letter_spacing: 1 }, alias: null },
        { id: parseId("typo2"), name: "Typo 2", kind: { kind: "typography" }, value: { font_family: "Amiri", font_size: 20, line_height: 28, font_weight: 700, letter_spacing: 2 }, alias: null },
        { id: parseId("famAmiri"), name: "Amiri", kind: { kind: "font_family" }, value: "Amiri", alias: null },
      ] },
    );
    const result = replaceValue(doc, [{ layer: "words", property: "text", field: "font", binding: "font_family" }], { kind: "token", token_id: "typo2" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unlinked).toBeGreaterThanOrEqual(1);
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "words").token_bindings).toEqual({ typography: { value: "typo2" } });
  });

  it("takes four sides that one variable gives each on its own, as selectionValues lists them", () => {
    const sides = { padding_top: parseId("space"), padding_right: parseId("space"), padding_bottom: parseId("space"), padding_left: parseId("space") };
    const doc = docWith(
      [layer("row", { layout: { kind: "row", gap: 4, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: sides })],
      { tokens: [{ id: parseId("space"), name: "Space", kind: { kind: "spacing" }, value: 8, alias: null }] },
    );
    const row = selectionValues(doc, doc.manifest.pages[0]!.id, [parseId("row")]).rows.find((item) => item.kind === "padding")!;
    expect(row).toMatchObject({ value: 8, source: { id: "space" } });
    const result = replaceValue(doc, row.uses, { kind: "value", value: 5 });
    expect(result).toMatchObject({ ok: true, unlinked: 4 });
  });

  it("lets a padding variable win over the side bindings", () => {
    const doc = docWith(
      [layer("row", { layout: { kind: "row", gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" },
        token_bindings: { padding_top: parseId("padTop"), padding_right: parseId("padRight"), padding_bottom: parseId("padBottom"), padding_left: parseId("padLeft") } })],
      { tokens: [
        { id: parseId("padTop"), name: "Pad top", kind: { kind: "spacing" }, value: 4, alias: null },
        { id: parseId("padRight"), name: "Pad right", kind: { kind: "spacing" }, value: 6, alias: null },
        { id: parseId("padBottom"), name: "Pad bottom", kind: { kind: "spacing" }, value: 8, alias: null },
        { id: parseId("padLeft"), name: "Pad left", kind: { kind: "spacing" }, value: 10, alias: null },
        { id: parseId("space2"), name: "Space 2", kind: { kind: "spacing" }, value: 16, alias: null },
      ] },
    );
    const result = replaceValue(doc, [{ layer: "row", property: "layout", field: "padding_sides" }], { kind: "token", token_id: "space2" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "row").token_bindings).toEqual({ padding: { value: "space2" } });
  });

  it("binds a shadow variable to a place a shadow variable gives", () => {
    const doc = docWith(
      [layer("box", { surface: {}, token_bindings: { shadow: parseId("shadow2") } })],
      { tokens: [
        { id: parseId("shadow2"), name: "Shadow pair", kind: { kind: "shadow" }, value: [{ kind: "outer", offset_x: 0, offset_y: 1, blur: 4, spread: 0, color: rgb(200, 0, 0) }], alias: null },
        { id: parseId("shadowAlt"), name: "Shadow alt", kind: { kind: "shadow" }, value: [{ kind: "outer", offset_x: 1, offset_y: 2, blur: 5, spread: 0, color: rgb(0, 180, 0) }], alias: null },
      ] },
    );
    const result = replaceValue(doc, [{ layer: "box", property: "shadow", item: "shadow2-1", field: "color", binding: "shadow" }], { kind: "token", token_id: "shadowAlt" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const store = storeOf(doc);
    apply(store, result.batch.operations);
    expect(byId(store, "box").token_bindings).toEqual({ shadow: { value: "shadowAlt" } });
  });
});

describe("replaceValue does not trust the caller", () => {
  const wordsDoc = () => docWith([layer("words", {
    kind: "text",
    text: { characters: "Hello", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, font_size: 24 }] },
  })]);

  it("refuses a wrong binding, a run that does not carry the field, and a base text color", () => {
    const doc = docWith([layer("box")]);
    expect(replaceValue(doc, [{ layer: "box", property: "paint", field: "color", binding: "gap" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toMatchObject({ ok: false, reason: "unknown_place" });
    expect(replaceValue(doc, [{ layer: "box", property: "fill", item: "f", field: "color", binding: "fill" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toMatchObject({ ok: false, reason: "unknown_place" });
    expect(replaceValue(wordsDoc(), [{ layer: "words", property: "text", range: { start: 0, end: 2 }, field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toMatchObject({ ok: false, reason: "unknown_place" });
    expect(replaceValue(wordsDoc(), [{ layer: "words", property: "text", field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toMatchObject({ ok: false, reason: "unknown_place" });
    expect(replaceValue(wordsDoc(), [{ layer: "words", property: "text", range: { start: -1, end: 2 }, field: "font_size" }], { kind: "value", value: 20 }))
      .toMatchObject({ ok: false, reason: "unknown_place" });
  });

  it("counts a place given twice once", () => {
    const doc = docWith(
      [layer("bound", { paint: { kind: "solid", ...rgb(1, 1, 1) }, token_bindings: { fill: parseId("brand") } })],
      { tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }] },
    );
    const use = { layer: "bound", property: "paint", field: "color", binding: "fill" } as const;
    const result = replaceValue(doc, [use, use], { kind: "value", value: rgb(9, 9, 9) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unlinked).toBe(1);
    expect(result.batch.operations).toHaveLength(1);
  });
});

describe("replaceValue when everything is already so", () => {
  it("gives an empty batch and no layers for a value already seen", () => {
    const doc = docWith([layer("box", { paint: { kind: "solid", ...rgb(9, 9, 9) } })]);
    const result = replaceValue(doc, [{ layer: "box", property: "paint", field: "color" }], { kind: "value", value: rgb(9, 9, 9) });
    expect(result).toEqual({ ok: true, batch: { expected_revision: 1, operations: [] }, unlinked: 0, detached: 0, layers: [] });
  });

  it("gives an empty batch and no layers for a variable already bound", () => {
    const doc = docWith(
      [layer("box", { token_bindings: { fill: parseId("brand") } })],
      { tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }] },
    );
    const result = replaceValue(doc, [{ layer: "box", property: "paint", field: "color", binding: "fill" }], { kind: "token", token_id: "brand" });
    expect(result).toEqual({ ok: true, batch: { expected_revision: 1, operations: [] }, unlinked: 0, detached: 0, layers: [] });
  });
});

describe("replaceValue refusals", () => {
  const doc = () => docWith([layer("box"), layer("locked", { locked: true }), layer("hidden", { visible: false })]);

  it("refuses an unknown place and a locked or hidden layer, naming the layer", () => {
    expect(replaceValue(doc(), [{ layer: "box", property: "fill", item: "nope", field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toEqual({ ok: false, reason: "unknown_place", layer: { id: "box", name: "box" } });
    expect(replaceValue(doc(), [{ layer: "locked", property: "paint", field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toEqual({ ok: false, reason: "locked", layer: { id: "locked", name: "locked" } });
    expect(replaceValue(doc(), [{ layer: "hidden", property: "paint", field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toEqual({ ok: false, reason: "hidden", layer: { id: "hidden", name: "hidden" } });
    expect(replaceValue(doc(), [{ layer: "gone", property: "paint", field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toEqual({ ok: false, reason: "unknown_layer", layer: { id: "gone", name: "gone" } });
  });

  it("refuses a wrong kind of variable and a value outside its limits", () => {
    const withTokens = docWith(
      [layer("box")],
      { tokens: [{ id: parseId("space"), name: "Space", kind: { kind: "spacing" }, value: 8, alias: null }] },
    );
    expect(replaceValue(withTokens, [{ layer: "box", property: "paint", field: "color" }], { kind: "token", token_id: "space" }))
      .toMatchObject({ ok: false, reason: "token_kind" });
    expect(replaceValue(withTokens, [{ layer: "box", property: "paint", field: "color" }], { kind: "value", value: { r: 300, g: 0, b: 0, a: 255 } }))
      .toMatchObject({ ok: false, reason: "value_out_of_range" });
  });

  it("refuses layers inside instances and parts of a text given a variable", () => {
    const withInstance = docWith([
      layer("inst", { kind: "instance", component_ref: parseId("comp"), children: [parseId("inside")] }),
      layer("inside", { kind: "rect", parent_id: parseId("inst") }),
    ]);
    expect(replaceValue(withInstance, [{ layer: "inside", property: "paint", field: "color" }], { kind: "value", value: rgb(1, 1, 1) }))
      .toMatchObject({ ok: false, reason: "in_instance" });
    const withText = docWith([layer("words", {
      kind: "text",
      text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, color: rgb(1, 1, 1) }] },
    })], { tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(1, 2, 3), alias: null }] });
    expect(replaceValue(withText, [{ layer: "words", property: "text", range: { start: 0, end: 2 }, field: "color" }], { kind: "token", token_id: "brand" }))
      .toMatchObject({ ok: false, reason: "runs_cannot_bind" });
  });

  it("refuses an unknown variable and a family no face has", () => {
    expect(replaceValue(doc(), [{ layer: "box", property: "paint", field: "color" }], { kind: "token", token_id: "gone" }))
      .toMatchObject({ ok: false, reason: "unknown_token" });
    const withText = docWith([layer("words", { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" } })]);
    expect(replaceValue(withText, [{ layer: "words", property: "text", field: "font" }], { kind: "value", value: { family: "No Such Family", weight: 400 } }))
      .toMatchObject({ ok: false, reason: "unknown_font" });
  });

  it("changes nothing when one place of the batch cannot be", () => {
    const store = storeOf(doc());
    const before = JSON.stringify(store.getDocument());
    const result = replaceValue(store.getDocument(), [
      { layer: "box", property: "paint", field: "color" },
      { layer: "locked", property: "paint", field: "color" },
    ], { kind: "value", value: rgb(9, 9, 9) });
    expect(result.ok).toBe(false);
    expect("batch" in result).toBe(false);
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});
