// V5-F05 (0.3.1): tokens on the items of a surface, and a color with a factor of its own.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  applyNodeStyle,
  boundNode,
  computeRequiredFeatures,
  copyNodeStyle,
  parseDocumentJson,
  itemTokenUses,
  parseId,
  planClipboardPaste,
  resolveNodePaint,
  serializeClipboard,
  toJson,
  tokenUsage,
  type Node,
  type NodeSurface,
  type Operation,
  type SurfaceItemRef,
  type Token,
  type TokenKind,
} from "./index";

const BLACK = { r: 0, g: 0, b: 0, a: 255 };
const token = (id: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, ...extra });

const SURFACE: NodeSurface = {
  fills: [
    { id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: BLACK } },
    { id: "fill-2", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "stop-1", offset: 0, color: BLACK }, { id: "stop-2", offset: 1, color: BLACK }] } } },
  ],
  strokes: [{ id: "stroke-1", visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: BLACK }],
  shadows: [{ id: "shadow-1", visible: true, kind: "outer", offset_x: 0, offset_y: 2, blur: 4, spread: 0, color: BLACK }],
};

const node = (id: string): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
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
    ...[
      token("brand", "color", { r: 200, g: 100, b: 50, a: 128 }),
      token("line", "color", { r: 9, g: 9, b: 9, a: 255 }, { scopes: ["stroke"] }),
      token("thick", "number", 6),
    ].map((item): Operation => ({ kind: "CreateToken", token: item })),
    { kind: "CreateNode", page_id: parseId("page-1"), node: node("box") },
    { kind: "UpdateNode", id: parseId("box"), patch: { surface: SURFACE } },
  ]);
  return made;
}
function apply(on: DocumentStore, operations: Operation[]): void {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}
const refused = (on: DocumentStore, operation: Operation): string => {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations: [operation] });
  return result.ok ? "" : `${result.error.code}: ${result.error.message}`;
};
const item = (ref: SurfaceItemRef, tokenId: string | null, property: "color" | "width" = "color", layer = "box"): Operation =>
  ({ kind: "BindItemToken", node_id: parseId(layer), ...ref, property, token_id: tokenId === null ? null : parseId(tokenId) });
const stored = (on: DocumentStore): Node => on.getDocument().manifest.pages[0]!.nodes[0]!;
const seen = (on: DocumentStore): Node => boundNode(on.getDocument(), stored(on), "light");

const FILL: SurfaceItemRef = { list: "fills", item: "fill-1" };
const STOP: SurfaceItemRef = { list: "fills", item: "fill-2", stop: "stop-2" };
const STROKE: SurfaceItemRef = { list: "strokes", item: "stroke-1" };
const SHADOW: SurfaceItemRef = { list: "shadows", item: "shadow-1" };

describe("a token on an item of a surface", () => {
  it("gives the item its color or width, and leaves the stored surface but the reference", () => {
    const on = store();
    apply(on, [item(FILL, "brand"), item(STOP, "brand"), item(STROKE, "line"), item(STROKE, "thick", "width"), item(SHADOW, "brand")]);
    const drawn = seen(on).surface!;
    const brand = { r: 200, g: 100, b: 50, a: 128 };
    expect(drawn.fills![0]!.paint).toMatchObject({ color: brand, color_token: "brand" });
    expect((drawn.fills![1]!.paint as { gradient: { stops: unknown[] } }).gradient.stops).toMatchObject([{ color: BLACK }, { color: brand }]);
    expect(drawn.strokes![0]).toMatchObject({ color: { r: 9, g: 9, b: 9, a: 255 }, thickness: 6, color_token: "line", width_token: "thick" });
    expect(drawn.shadows![0]!.color).toEqual(brand);
    expect(stored(on).surface!.strokes![0]).toMatchObject({ color: BLACK, thickness: 1, color_token: "line" });
  });

  it("multiplies the alpha of the token by the factor of the item", () => {
    const on = store();
    apply(on, [item(FILL, "brand")]);
    const surface = structuredClone(stored(on).surface!);
    (surface.fills![0]!.paint as { color_opacity?: number }).color_opacity = 0.5;
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { surface } }]);
    expect((seen(on).surface!.fills![0]!.paint as { color: { a: number } }).color.a).toBe(64);
  });

  it("takes the reference away, with its factor", () => {
    const on = store();
    apply(on, [item(FILL, "brand")]);
    apply(on, [item(FILL, null)]);
    expect(stored(on).surface).toEqual(SURFACE);
  });

  it("refuses a place that is not there, a wrong kind and a token outside its scope", () => {
    const on = store();
    expect(refused(on, item({ list: "fills", item: "gone" }, "brand"))).toContain("fill 'gone'");
    expect(refused(on, item(FILL, "thick"))).toContain("color");
    expect(refused(on, item(STROKE, "brand", "width"))).toContain("number");
    expect(refused(on, item(FILL, "thick", "width"))).toContain("has no width");
    expect(refused(on, item(FILL, "line"))).toContain("TOKEN_OUT_OF_SCOPE");
    expect(refused(on, item(FILL, "missing"))).toContain("TOKEN_NOT_FOUND");
  });

  it("refuses a new use outside the scope that comes with a whole surface, and keeps one that is there", () => {
    const on = store();
    const surface = structuredClone(SURFACE);
    (surface.fills![0]!.paint as { color_token?: string }).color_token = "line";
    expect(refused(on, { kind: "UpdateNode", id: parseId("box"), patch: { surface } })).toContain("TOKEN_OUT_OF_SCOPE");

    apply(on, [item(FILL, "brand")]);
    apply(on, [{ kind: "UpdateToken", id: parseId("brand"), patch: { scopes: ["stroke"] } }]);
    const kept = structuredClone(stored(on).surface!);
    kept.shadows = [];
    kept.fills!.push({ ...structuredClone(kept.fills![0]!), id: "fill-3" });
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { surface: kept } }]);
    expect(stored(on).surface!.fills).toHaveLength(3);
  });

  it("counts as a use: the token cannot be deleted, and the layer is named", () => {
    const on = store();
    apply(on, [item(STOP, "brand")]);
    expect(tokenUsage(on.getDocument(), parseId("brand")).node_bindings).toMatchObject([
      { node_id: parseId("box"), property: "fill", item: STOP },
    ]);
    expect(refused(on, { kind: "DeleteToken", id: parseId("brand") })).toContain("box");
  });

  it("is declared by name, reads back and refuses a factor on its own", () => {
    const on = store();
    const used = () => computeRequiredFeatures(on.getDocument()).filter((name) => name.startsWith("tokens."));
    apply(on, [item(STROKE, "line")]);
    expect(used()).toEqual(["tokens.bindings.3", "tokens.library.1", "tokens.types.1"]);
    const text = toJson(on.getDocument());
    const read = parseDocumentJson(text);
    expect(read.ok && toJson(read.value)).toBe(text);

    const surface = structuredClone(stored(on).surface!);
    (surface.strokes![0] as { color_opacity?: number }).color_opacity = 0.25;
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { surface } }]);
    expect(used()).toEqual(["tokens.bindings.3", "tokens.library.1", "tokens.types.1", "tokens.types.2"]);

    const loose = structuredClone(SURFACE);
    (loose.strokes![0] as { color_opacity?: number }).color_opacity = 0.25;
    expect(refused(on, { kind: "UpdateNode", id: parseId("box"), patch: { surface: loose } })).toContain("color_opacity");
  });
});

describe("a factor beside the fill token of a layer", () => {
  it("multiplies, is declared, and goes when the token is taken away", () => {
    const on = store();
    apply(on, [
      { kind: "BindToken", node_id: parseId("box"), property: "fill", token_id: parseId("brand") },
      { kind: "UpdateNode", id: parseId("box"), patch: { fill_color_opacity: 0.5 } },
    ]);
    expect(resolveNodePaint(on.getDocument(), stored(on), "light")).toEqual({ kind: "solid", r: 200, g: 100, b: 50, a: 64 });
    expect(computeRequiredFeatures(on.getDocument())).toContain("tokens.types.2");
    const text = toJson(on.getDocument());
    const read = parseDocumentJson(text);
    expect(read.ok && toJson(read.value)).toBe(text);
    apply(on, [{ kind: "BindToken", node_id: parseId("box"), property: "fill", token_id: null }]);
    expect(stored(on).fill_color_opacity).toBeUndefined();
  });

  it("is a number from 0 to 1; 1 and null leave no field", () => {
    const on = store();
    expect(refused(on, { kind: "UpdateNode", id: parseId("box"), patch: { fill_color_opacity: 2 } })).toContain("fill_color_opacity");
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { fill_color_opacity: 0.5 } }]);
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { fill_color_opacity: 1 } }]);
    expect(stored(on).fill_color_opacity).toBeUndefined();
  });
});

describe("a style copied from a layer whose token was limited afterwards", () => {
  it("is pasted without that reference, and says so", () => {
    const on = store();
    apply(on, [
      { kind: "UpdateNode", id: parseId("box"), patch: { surface: { strokes: [{ ...SURFACE.strokes![0]!, sides: ["top"] }] } } },
      item(STROKE, "brand"),
      { kind: "UpdateToken", id: parseId("brand"), patch: { scopes: ["fill"] } },
      { kind: "CreateNode", page_id: parseId("page-1"), node: node("other") },
    ]);
    const style = copyNodeStyle(stored(on));
    const applied = applyNodeStyle(on.getDocument(), style, on.getDocument().manifest.pages[0]!.nodes[1]!);
    expect(applied.skipped).toContain("surface.tokens");
    apply(on, [{ kind: "UpdateNode", id: parseId("other"), patch: applied.patch }]);
    expect(itemTokenUses(on.getDocument().manifest.pages[0]!.nodes[1]!.surface)).toEqual([]);
    // The layer that already holds the reference keeps it.
    const again = applyNodeStyle(on.getDocument(), style, stored(on));
    expect(again.skipped).not.toContain("surface.tokens");
  });
});

describe("references travel with the layer", () => {
  const bound = () => {
    const on = store();
    apply(on, [item(FILL, "brand"), item(STROKE, "thick", "width")]);
    return on;
  };

  it("is copied into another project with its tokens, and keeps them", () => {
    const source = bound().getDocument();
    const payload = serializeClipboard(source, "page-1", ["box"]);
    expect(payload.tokens.map((entry) => entry.id.value).sort()).toEqual(["brand", "thick"]);

    const empty = store().getDocument();
    const target = new DocumentStore({ document: { ...empty, tokens: [], manifest: { ...empty.manifest, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }] } } });
    const plan = planClipboardPaste({ document: target.getDocument(), payload, pageId: "page-1" });
    if (!plan.ok) throw new Error(plan.message);
    apply(target, plan.operations);
    const pasted = target.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(itemTokenUses(pasted.surface).map((use) => use.token_id).sort()).toEqual(target.getDocument().tokens.map((entry) => entry.id.value).sort());
  });
});


describe("a reference of an item that is null", () => {
  // `token_kinds.rs` of the native core reads the same file.
  const { surfaces } = JSON.parse(readFileSync(new URL("./__fixtures__/item-token-refused.json", import.meta.url), "utf8")) as { surfaces: unknown[] };

  it("is refused", () => {
    for (const surface of surfaces) {
      const file = JSON.parse(toJson(store().getDocument())) as { manifest: { pages: { nodes: { surface: unknown }[] }[] } };
      file.manifest.pages[0]!.nodes[0]!.surface = surface;
      expect(parseDocumentJson(JSON.stringify(file)).ok, JSON.stringify(surface)).toBe(false);
    }
  });
});
