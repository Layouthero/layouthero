// V5-F05 (0.3.1): a value written where a variable sets it is stored and not seen; whoever wrote it is told.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  boundNode,
  dropTokenReferences,
  nodeForRange,
  hiddenByStyles,
  hiddenByStyleMessage,
  hiddenByTokens,
  hiddenByTokenMessage,
  hiddenByTokenMessages,
  itemTokenUses,
  parseId,
  type Document,
  type Node,
  type NodeSurface,
  type Operation,
  type Token,
  type TokenKind,
} from "./index";

const BLACK = { r: 0, g: 0, b: 0, a: 255 };
const token = (id: string, name: string, kind: TokenKind["kind"], value: unknown): Token => ({ id: parseId(id), name, kind: { kind }, value, alias: null });

const SURFACE: NodeSurface = {
  strokes: [{ id: "stroke-1", visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: BLACK }],
};

const node = (id: string, name: string): Node => ({
  id: parseId(id), kind: "rect", name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});

function store(): DocumentStore {
  const made = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
        created_at: "0", updated_at: "0", pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  apply(made, [
    { kind: "CreateToken", token: token("wide", "card.wide", "number", 200) },
    { kind: "CreateToken", token: token("brand", "brand", "color", { r: 200, g: 100, b: 50, a: 255 }) },
    { kind: "CreateNode", page_id: parseId("page-1"), node: node("box", "Card") },
    { kind: "UpdateNode", id: parseId("box"), patch: { surface: SURFACE } },
    { kind: "BindToken", node_id: parseId("box"), property: "width", token_id: parseId("wide") },
    { kind: "BindToken", node_id: parseId("box"), property: "fill", token_id: parseId("brand") },
    { kind: "BindItemToken", node_id: parseId("box"), list: "strokes", item: "stroke-1", property: "color", token_id: parseId("brand") },
  ]);
  return made;
}
function apply(on: DocumentStore, operations: Operation[]): void {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}
function after(operations: Operation[]) {
  const on = store();
  const before = on.getDocument();
  apply(on, operations);
  return hiddenByTokens(before, on.getDocument());
}
const box = parseId("box");
const geometry = { x: 0, y: 0, width: 320, height: 80, rotation: 0 };

describe("a change that a variable hides", () => {
  it("names the layer, the field, the variable and the way to detach", () => {
    const [found, ...more] = after([{ kind: "UpdateNode", id: box, patch: { geometry } }]);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ layer: "Card", field: "width", token: "card.wide" });
    expect(found!.detach).toEqual({ kind: "BindToken", node_id: box, property: "width", token_id: null });
    expect(hiddenByTokenMessage(found!)).toBe(
      'Layer "Card" (box): width was stored but does not show, because the token "card.wide" sets it. To show the new value, detach the token first: BindToken with node_id "box", property "width", token_id null.',
    );
  });

  it("is told for a paint and for the color of a stroke", () => {
    const found = after([
      { kind: "UpdateNode", id: box, patch: { paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 } } },
      { kind: "UpdateNode", id: box, patch: { surface: { strokes: [{ ...SURFACE.strokes![0]!, color: { r: 9, g: 9, b: 9, a: 255 }, color_token: "brand" } as never] } } },
    ]);
    expect(found.map((item) => item.field)).toEqual(["fill", "color of strokes item stroke-1"]);
    expect(found[1]!.detach).toEqual({ kind: "BindItemToken", node_id: box, list: "strokes", item: "stroke-1", property: "color", token_id: null });
    expect(hiddenByTokenMessage(found[1]!)).toContain('BindItemToken with node_id "box", list "strokes", item "stroke-1", property "color", token_id null');
  });

  it("says nothing of a field without a variable, or once the variable is detached", () => {
    expect(after([{ kind: "UpdateNode", id: box, patch: { geometry: { ...geometry, width: 100, height: 90 } } }])).toEqual([]);
    expect(
      after([
        { kind: "BindToken", node_id: box, property: "width", token_id: null },
        { kind: "UpdateNode", id: box, patch: { geometry } },
      ]),
    ).toEqual([]);
  });
});

describe("a value bound by the same change", () => {
  it("is not told for a field: who binds the variable wants what it gives", () => {
    expect(
      after([
        { kind: "CreateToken", token: token("tall", "card.tall", "number", 300) },
        { kind: "UpdateNode", id: box, patch: { geometry: { ...geometry, width: 100, height: 90 } } },
        { kind: "BindToken", node_id: box, property: "height", token_id: parseId("tall") },
      ]),
    ).toEqual([]);
  });

  it("is not told for an item of the appearance either", () => {
    expect(
      after([
        { kind: "UpdateNode", id: box, patch: { surface: { strokes: [{ ...SURFACE.strokes![0]!, thickness: 4, color_token: "brand" } as never] } } },
        { kind: "BindItemToken", node_id: box, list: "strokes", item: "stroke-1", property: "width", token_id: parseId("wide") },
      ]),
    ).toEqual([]);
  });
});

describe("a value of one width range", () => {
  it("shows over the variable of the layer, so nothing is told", () => {
    const on = store();
    const narrow = parseId("narrow");
    apply(on, [
      { kind: "CreateNode", page_id: parseId("page-1"), node: { ...node("column", "Column"), kind: "frame", layout: { kind: "column", gap: 2, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" } } as Node },
      { kind: "BindToken", node_id: parseId("column"), property: "padding", token_id: parseId("wide") },
      { kind: "CreateToken", token: token("on", "promo.shown", "boolean", true) },
      { kind: "BindToken", node_id: parseId("column"), property: "visible", token_id: parseId("on") },
      { kind: "BindToken", node_id: parseId("column"), property: "width", token_id: parseId("wide") },
      { kind: "DefineBreakpoint", breakpoint: { id: narrow, name: "Narrow", min_width: 0, max_width: 500 } },
    ]);
    const before = on.getDocument();
    apply(on, [
      {
        kind: "SetWidthOverride",
        id: parseId("column"),
        range_ids: [narrow],
        set: { visible: false, size: { width: 70 }, layout: { kind: "column", gap: 2, padding: { top: 9, right: 9, bottom: 9, left: 9 }, align: "start" } },
      },
    ]);
    expect(hiddenByTokens(before, on.getDocument())).toEqual([]);
    const stored = on.getDocument().manifest.pages[0]!.nodes.find((entry) => entry.id.value === "column")!;
    const seen = boundNode(on.getDocument(), nodeForRange(stored, "narrow"), "light");
    expect(seen.visible).toBe(false);
    expect(seen.geometry.width).toBe(70);
    expect(seen.layout.kind === "none" ? null : seen.layout.padding.top).toBe(9);
    // In the other widths the variables still give the values.
    expect(boundNode(on.getDocument(), stored, "light").geometry.width).toBe(200);
  });
});

describe("references of a kind", () => {
  it("are removed from the fields and the items in one call", () => {
    const on = store();
    const layer = structuredClone(on.getDocument().manifest.pages[0]!.nodes[0]!);
    expect(dropTokenReferences(layer, (id) => id === "brand")).toBe(2);
    expect(layer.token_bindings).toEqual({ width: parseId("wide") });
    expect(itemTokenUses(layer.surface)).toEqual([]);
    expect(dropTokenReferences(layer, () => true)).toBe(1);
    expect(layer.token_bindings).toBeUndefined();
    expect(boundNode(on.getDocument(), layer, "light")).toBe(layer);
  });

  it("keeps a look list when one item names a gone token, and drops a whole {token_id} value", () => {
    const layer = structuredClone(store().getDocument().manifest.pages[0]!.nodes[0]!);
    layer.overrides = {
      "box.surface.fills": [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 }, color_token: "brand" } }],
      "box.token_bindings.fill": { token_id: "brand" },
    };
    expect(dropTokenReferences(layer, (id) => id === "brand")).toBe(4); // two in the overrides, two on the layer itself
    expect(layer.overrides).toEqual({
      "box.surface.fills": [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }],
    });
  });

  it("are removed from the values of properties too", () => {
    const layer = structuredClone(store().getDocument().manifest.pages[0]!.nodes[0]!);
    layer.overrides = { p1: { token_id: "brand" }, "inner/p2": { token_id: "brand" }, p3: "brand", p4: { token_id: "wide" } };
    expect(dropTokenReferences(layer, (id) => id === "brand")).toBe(4);
    expect(layer.overrides).toEqual({ p3: "brand", p4: { token_id: "wide" } });
  });
});

describe("a change that hides many values", () => {
  const item = (index: number) => ({
    node_id: `box-${index}`, layer: `Card ${index}`, field: "width", token: "card.wide",
    detach: { kind: "BindToken" as const, node_id: parseId(`box-${index}`), property: "width" as const, token_id: null },
  });
  const many = (count: number) => hiddenByTokenMessages(Array.from({ length: count }, (_, index) => item(index)));

  it("says the first twenty and counts the rest", () => {
    expect(many(20)).toHaveLength(20);
    const said = many(2003);
    expect(said).toHaveLength(21);
    expect(said[0]).toBe(hiddenByTokenMessage(item(0)));
    expect(said[19]).toBe(hiddenByTokenMessage(item(19)));
    expect(said[20]).toBe("Not listed: 1983 more values that were stored and do not show because a token sets them.");
  });
});

describe("formatting of a text that a variable gives", () => {
  const label = (): Node => ({
    ...node("label", "Label"), kind: "text",
    text: { characters: "Typed words", font_size: 16, font_id: "inter-regular-4.0" },
  });

  it.each<[string, Operation]>([
    ["a part", { kind: "FormatText", id: parseId("label"), start: 0, end: 5, format: { underline: true } }],
    ["a list", { kind: "FormatList", id: parseId("label"), from: 0, to: 1, list: { kind: "bullet" } }],
  ])("is told for %s, since it does not show", (_, operation) => {
    const on = store();
    apply(on, [
      { kind: "CreateToken", token: token("words", "card.words", "text", "From a variable") },
      { kind: "CreateNode", page_id: parseId("page-1"), node: label() },
      { kind: "BindToken", node_id: parseId("label"), property: "characters", token_id: parseId("words") },
    ]);
    const before = on.getDocument();
    apply(on, [operation]);
    const [found, ...more] = hiddenByTokens(before, on.getDocument());
    expect(more).toEqual([]);
    expect(found).toMatchObject({ layer: "Label", field: "characters", token: "card.words" });
    expect(hiddenByTokenMessage(found!)).toContain("the text or its formatting was stored but does not show");
  });
});

// V5-F05 (0.3.2): the same for what a saved style gives.
describe("a value written where a saved style gives it", () => {
  const styled = (extra: Partial<Node> = {}): Document => ({
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("p"), name: "P", nodes: [{ ...node("r", "Card"), style: "s1", ...extra }], ordered_root_ids: [parseId("r")] }],
      active_branch: null, revision: 1,
    },
    styles: [
      { id: parseId("s1"), name: "Panel", kind: "appearance", fills: [] },
      { id: parseId("s2"), name: "Lift", kind: "effects", shadows: [] },
    ],
    tokens: [], components: [],
  });
  const after = (patch: Partial<Node>, extra: Partial<Node> = {}) => {
    const before = styled(extra);
    const next = structuredClone(before);
    Object.assign(next.manifest.pages[0]!.nodes[0]!, patch);
    return hiddenByStyles(before, next);
  };
  const paint = { kind: "solid", r: 9, g: 9, b: 9, a: 255 } as const;

  it("is told with the style and how to take it off", () => {
    const [found] = after({ paint });
    expect(found).toMatchObject({ node_id: "r", layer: "Card", field: "paint", style: "Panel", detach: { kind: "UpdateNode", id: parseId("r"), patch: { style: null } } });
    expect(hiddenByStyleMessage(found!)).toBe(
      'Layer "Card" (r): paint was stored but does not show, because the saved style "Panel" gives it. To show the new value, take the style off the layer first: UpdateNode with id "r" and patch {"style":null}.',
    );
  });

  it("names the style that gives the shadows", () => {
    const shadows = { surface: { shadows: [{ id: "a", kind: "outer" as const, visible: true, offset_x: 1, offset_y: 1, blur: 0, spread: 0, color: BLACK }] } };
    expect(after(shadows).map((item) => item.style)).toEqual(["Panel"]);
    expect(after(shadows, { effect_style: "s2" }).map((item) => [item.style, item.detach.patch])).toEqual([["Lift", { effect_style: null }]]);
  });

  it("says nothing when the style changes with the value, or the value is not the style's", () => {
    expect(after({ paint, style: "other" })).toEqual([]);
    expect(after({ name: "Other", opacity: 0.5 })).toEqual([]);
  });
});
