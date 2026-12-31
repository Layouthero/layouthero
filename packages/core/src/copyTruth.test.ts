// What a copy of layers in one project leaves behind or bends when it lands in another project, and in the same one.
// Every case fills the target with the same ids for other things, so a field that keeps an id by mistake shows up.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  LICENSE_NOT_STATED,
  PINNED_FONT_ID,
  canonicalJson,
  parseId,
  planClipboardPaste,
  projectFaceId,
  parseProjectFace,
  serializeClipboard,
  validateStrict,
  type AssetEntry,
  type Component,
  type ComponentSet,
  type Document,
  type FillLayer,
  type Id,
  type Node,
  type Page,
  type ProjectFont,
  type SavedStyle,
  type ShadowEffect,
  type StrokeLayer,
  type Token,
  type TokenCollection,
} from "./index";

type Extra = Record<string, unknown>;
const black = { r: 0, g: 0, b: 0, a: 255 };
const red = { r: 170, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 170, b: 0, a: 255 };

function node(id: string, kind: Node["kind"] = "rect", parent: string | null = null, extra: Extra = {}): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: parent ? parseId(parent) : null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", ...black },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
    ...extra,
  } as unknown as Node;
}

function frame(id: string, children: string[], extra: Extra = {}): Node {
  const root = node(id, "frame", null, { children: children.map(parseId), ...extra });
  return root;
}

function rootNodes(nodes: Node[]): string[] {
  return nodes.filter((item) => !item.parent_id).map((item) => item.id.value);
}

function pageOf(id: string, nodes: Node[], extra: Extra = {}): Page {
  return { id: parseId(id), name: id, nodes, ordered_root_ids: rootNodes(nodes).map(parseId), ...extra } as Page;
}

function documentOf(
  id: string,
  parts: Pick<Document, "tokens" | "components"> & Partial<Pick<Document, "styles" | "token_collections" | "component_sets" | "fonts">>,
  nodes: Node[] = [],
  manifestExtra: Extra = {},
): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId(`doc-${id}`),
      project_id: parseId(`proj-${id}`),
      title: id,
      created_at: "0",
      updated_at: "0",
      active_branch: null,
      revision: 1,
      pages: [pageOf("page", nodes)],
      ...manifestExtra,
    },
    tokens: parts.tokens,
    components: parts.components,
    ...(parts.styles !== undefined ? { styles: parts.styles } : {}),
    ...(parts.token_collections !== undefined ? { token_collections: parts.token_collections } : {}),
    ...(parts.component_sets !== undefined ? { component_sets: parts.component_sets } : {}),
    ...(parts.fonts !== undefined ? { fonts: parts.fonts } : {}),
  } as Document;
}

const fill = (id: string, color: typeof black = black, extra: Extra = {}): FillLayer => ({
  id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color, ...extra },
}) as unknown as FillLayer;
const gradientFill = (id: string, token: string): FillLayer => ({
  id, visible: true, opacity: 1, blend: "normal",
  paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops: [{ id: "s0", offset: 0, color: black, color_token: token }, { id: "s1", offset: 1, color: black }] } },
}) as unknown as FillLayer;
const stroke = (id: string, extra: Extra = {}): StrokeLayer => ({
  id, visible: true, color: black, thickness: 1, align: "inner", cap: "butt", join: "miter", dash: [], ...extra,
}) as unknown as StrokeLayer;
const shadow = (id: string, extra: Extra = {}): ShadowEffect => ({
  id, kind: "outer", visible: true, offset_x: 0, offset_y: 1, blur: 2, spread: 0, color: black, blend: "normal", ...extra,
}) as unknown as ShadowEffect;

const colorToken = (id: string, name: string, value: unknown = "#aa0000", extra: Extra = {}): Token =>
  ({ id: parseId(id), name, kind: { kind: "color" }, value, alias: null, ...extra }) as unknown as Token;
const numberToken = (id: string, name: string, value: number, extra: Extra = {}): Token =>
  ({ id: parseId(id), name, kind: { kind: "number" }, value, alias: null, ...extra }) as unknown as Token;
const textToken = (id: string, name: string, value: string, extra: Extra = {}): Token =>
  ({ id: parseId(id), name, kind: { kind: "text" }, value, alias: null, ...extra }) as unknown as Token;
const typeValue = (size = 14, family = "Inter") => ({ font_family: family, font_size: size, line_height: size + 6, font_weight: 400 });
const typographyToken = (id: string, name: string, size = 14, extra: Extra = {}): Token =>
  ({ id: parseId(id), name, kind: { kind: "typography" }, value: typeValue(size), alias: null, ...extra }) as unknown as Token;

const simpleComponent = (id: string, name: string, nodes?: Node[], extra: Extra = {}): Component =>
  ({
    id: parseId(id),
    name,
    root_node_id: parseId(`${id}-root`),
    nodes: nodes ?? [frame(`${id}-root`, [])],
    overrides_whitelist: [],
    ...extra,
  }) as unknown as Component;

function withValidate(document: Document, which: string): Document {
  const valid = validateStrict(document);
  if (!valid.ok) throw new Error(`${which} document is not valid: ${valid.error.message}`);
  return document;
}

interface PasteOptions {
  componentChoices?: Record<string, "use-existing" | "keep-both">;
  assets?: Record<string, AssetEntry>;
  targetAssetHashes?: string[];
  targetFontBytes?: number;
  sourcePage?: string;
  targetPage?: string;
  parentId?: string;
}

interface PasteResult {
  document: Document;
  source: Document;
  target: Document;
  root: Node;
}

let freshCounter = 0;
function pasteAcross(source: Document, target: Document, selected: readonly string[], options: PasteOptions = {}): PasteResult {
  withValidate(source, "source");
  withValidate(target, "target");
  const sourcePage = options.sourcePage ?? source.manifest.pages[0]!.id.value;
  const targetPage = options.targetPage ?? target.manifest.pages[0]!.id.value;
  const payload = serializeClipboard(source, sourcePage, selected, options.assets ? { assets: options.assets } : undefined);
  const auto = Object.fromEntries(payload.components.map((component) => [component.id.value, "keep-both" as const]));
  const planned = planClipboardPaste({
    document: target,
    pageId: targetPage,
    payload,
    idFactory: () => ({ value: `fresh-${freshCounter++}` }),
    componentChoices: options.componentChoices ?? auto,
    ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
    targetAssetHashes: options.targetAssetHashes ?? [],
    ...(options.targetFontBytes === undefined ? {} : { targetFontBytes: options.targetFontBytes }),
  });
  if (!planned.ok) throw new Error(`${planned.code}: ${planned.message}`);
  const store = new DocumentStore({ document: target });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
  if (!applied.ok) throw new Error(applied.error.message);
  const result = store.getDocument();
  withValidate(result, "result");
  const page = result.manifest.pages.find((item) => item.id.value === targetPage)!;
  const root = page.nodes.find((item) => item.id.value === planned.root_ids[0]!.value)!;
  return { document: result, source, target, root };
}

const byId = <T extends { id: { value: string } }>(items: readonly T[] | undefined, id: string | null | undefined): T | undefined =>
  items?.find((item) => item.id.value === id);
const nameOf = (items: readonly { id: { value: string }; name: string }[] | undefined, id: string | null | undefined): string | undefined =>
  byId(items, id)?.name;
const componentNamed = (document: Document, name: string): Component => document.components.find((item) => item.name === name)!;
const nodeNamed = (document: Document, name: string): Node => {
  for (const page of document.manifest.pages) {
    const found = page.nodes.find((item) => item.name === name);
    if (found) return found;
  }
  for (const component of document.components) {
    const found = component.nodes.find((item) => item.name === name);
    if (found) return found;
  }
  throw new Error(`no layer named ${name}`);
};
const componentOfPageNode = (document: Document, layer: Node): Component => byId(document.components, layer.component_ref!.value)!;
const tokenNameInLayer = (document: Document, binding: { value: string } | null | undefined) => nameOf(document.tokens, binding?.value);

interface Case {
  name: string;
  field: string;
  place: string;
  run: () => void;
}

const cases: Case[] = [];
function addCase(field: string, place: string, name: string, run: () => void): void {
  cases.push({ name, field, place, run });
}

// --- Node, on a layer of the page ------------------------------------------------------------------------------
addCase("Node.component_ref", "page layer", "points at the copied component, not the target component with the same id", () => {
  const source = documentOf("source", { tokens: [], components: [simpleComponent("card", "Card")] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  expect(componentOfPageNode(document, root).name).toBe("Card (copy)");
});

addCase("Node.token_bindings", "page layer", "points at the copied variables, not the target ones with the same ids", () => {
  const source = documentOf("source", {
    tokens: [colorToken("brand", "Brand"), numberToken("width", "Width", 10)],
    components: [],
  }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("brand"), width: parseId("width") } }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("brand", "Other Brand", "#00aa00"), numberToken("width", "Other Width", 99)],
    components: [],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  expect(tokenNameInLayer(document, root.token_bindings!.fill!)).toBe("Brand (copy)");
  expect(tokenNameInLayer(document, root.token_bindings!.width!)).toBe("Width (copy)");
});

it("Node.modes (page layer): a collection with the same id is the same collection, whatever its name is now", () => {
  const source = documentOf("source", {
    tokens: [],
    components: [],
    token_collections: [{ id: parseId("theme"), name: "Theme", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }],
  }, [
    node("layer", "rect", null, { name: "Layer", modes: { theme: "night" } }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [],
    token_collections: [{ id: parseId("theme"), name: "Other Theme", modes: [{ id: "t-day", name: "Day" }, { id: "t-night", name: "Night" }] }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const [collectionId, modeId] = Object.entries(root.modes ?? {})[0]!;
  expect(nameOf(document.token_collections, collectionId)).toBe("Other Theme");
  expect(byId(document.token_collections, collectionId)?.modes?.find((mode) => mode.id === modeId)?.name).toBe("Night");
});

addCase("Node.style", "page layer", "points at the copied style, not the target style with the same id", () => {
  const source = documentOf("source", {
    tokens: [],
    components: [],
    styles: [{ id: parseId("look"), name: "Look", kind: "appearance", fills: [fill("f", red)] }],
  }, [
    node("layer", "rect", null, { name: "Layer", style: "look" }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [],
    styles: [{ id: parseId("look"), name: "Other Look", kind: "appearance", fills: [fill("f", green)] }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  expect(nameOf(document.styles, root.style)).toBe("Look");
});

addCase("Node.effect_style", "page layer", "points at the copied effect style, not the target style with the same id", () => {
  const source = documentOf("source", {
    tokens: [],
    components: [],
    styles: [{ id: parseId("fx"), name: "Glow", kind: "effects", shadows: [shadow("s")] }],
  }, [
    node("layer", "rect", null, { name: "Layer", effect_style: "fx" }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [],
    styles: [{ id: parseId("fx"), name: "Other Glow", kind: "effects", shadows: [shadow("s", { blur: 9 })] }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  expect(nameOf(document.styles, root.effect_style)).toBe("Glow");
});

addCase("Node.baseline_grid.typography_token_id", "page layer", "points at the copied text style, not the target variable with the same id", () => {
  const source = documentOf("source", {
    tokens: [typographyToken("body", "Body", 14)],
    components: [],
  }, [
    node("sheet", "frame", null, { name: "Sheet", baseline_grid: { offset: 0, step: 24, visible: true, typography_token_id: parseId("body") } }),
  ]);
  const target = documentOf("target", {
    tokens: [typographyToken("body", "Other Body", 40)],
    components: [],
  });
  const { document, root } = pasteAcross(source, target, ["sheet"]);
  expect(nameOf(document.tokens, root.baseline_grid?.typography_token_id?.value)).toBe("Body (copy)");
});

addCase("Node.variant_tokens", "page layer", "points at the copied variable, not the target variable with the same id", () => {
  const source = documentOf("source", {
    tokens: [textToken("tone-var", "Tone Var", "loud")],
    components: [simpleComponent("chip", "Chip", [frame("chip-root", [])], {
      variant_axes: [{ name: "tone", values: ["quiet", "loud"], default_value: "quiet" }],
      variants: [{ combination: { tone: "quiet" }, properties: {} }, { combination: { tone: "loud" }, properties: {} }],
    })],
  }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("chip"), variant_tokens: { tone: "tone-var" } }),
  ]);
  const target = documentOf("target", {
    tokens: [textToken("tone-var", "Other Tone", "quiet")],
    components: [simpleComponent("chip", "Other Chip", undefined, {
      variant_axes: [{ name: "tone", values: ["quiet", "loud"], default_value: "quiet" }],
      variants: [{ combination: { tone: "quiet" }, properties: {} }, { combination: { tone: "loud" }, properties: {} }],
    })],
  });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  expect(nameOf(document.tokens, root.variant_tokens?.tone)).toBe("Tone Var (copy)");
});

addCase("Node.surface token refs", "page layer", "fill, gradient stop, stroke, stroke width and shadow point at the copied variables", () => {
  const source = documentOf("source", {
    tokens: [colorToken("brand", "Brand"), numberToken("w", "Stroke Width", 2)],
    components: [],
  }, [
    node("layer", "rect", null, {
      name: "Layer",
      surface: {
        fills: [fill("f", black, { color_token: "brand" }), gradientFill("g", "brand")],
        strokes: [stroke("s", { color_token: "brand", width_token: "w" })],
        shadows: [shadow("sh", { color_token: "brand" })],
      },
    }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("brand", "Other Brand", "#00aa00"), numberToken("w", "Other Width", 9)],
    components: [],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const surface = root.surface as unknown as {
    fills: Array<{ paint: { color_token?: string; gradient?: { stops: Array<{ color_token?: string }> } } }>;
    strokes: Array<{ color_token?: string; width_token?: string }>;
    shadows: Array<{ color_token?: string }>;
  };
  expect(nameOf(document.tokens, surface.fills[0]!.paint.color_token)).toBe("Brand (copy)");
  expect(nameOf(document.tokens, surface.fills[1]!.paint.gradient!.stops[0]!.color_token)).toBe("Brand (copy)");
  expect(nameOf(document.tokens, surface.strokes[0]!.color_token)).toBe("Brand (copy)");
  expect(nameOf(document.tokens, surface.strokes[0]!.width_token)).toBe("Stroke Width (copy)");
  expect(nameOf(document.tokens, surface.shadows[0]!.color_token)).toBe("Brand (copy)");
});

addCase("Node.width_overrides", "page layer", "is taken off when the target does not have the source width range", () => {
  const source = documentOf("source", { tokens: [], components: [] }, [
    node("layer", "rect", null, { name: "Layer", width_overrides: [{ range_ids: [parseId("bp")], set: { visible: false } }] }),
  ], { breakpoints: [{ id: parseId("bp"), name: "Tablet", min_width: 600, max_width: 900 }] });
  const target = documentOf("target", { tokens: [], components: [] });
  const { root } = pasteAcross(source, target, ["layer"]);
  expect(root.width_overrides).toBeUndefined();
});

// --- Node, inside a component ----------------------------------------------------------------------------------
addCase("Node.component_ref", "component layer", "nested instance points at the copied component, not the target component with the same id", () => {
  const inner = simpleComponent("chip", "Chip");
  const outer = simpleComponent("card", "Card", [
    frame("card-root", ["inner"]),
    node("inner", "instance", "card-root", { name: "Inner", component_ref: parseId("chip") }),
  ]);
  const source = documentOf("source", { tokens: [], components: [outer, inner] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const card = componentNamed(document, "Card (copy)");
  expect(componentOfPageNode(document, card.nodes.find((item) => item.name === "Inner")!).name).toBe("Chip (copy)");
});

addCase("Node.token_bindings", "component layer", "points at the copied variables, not the target ones with the same ids", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["box"]),
    node("box", "rect", "card-root", { name: "Box", token_bindings: { fill: parseId("brand") }, surface: { fills: [fill("f", black, { color_token: "brand" })] } }),
  ]);
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand")], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [colorToken("brand", "Other Brand", "#00aa00")], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const box = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Box")!;
  expect(nameOf(document.tokens, box.token_bindings?.fill?.value)).toBe("Brand (copy)");
  expect(nameOf(document.tokens, ((box.surface as unknown as { fills: Array<{ paint: { color_token?: string } }> })).fills[0]!.paint.color_token)).toBe("Brand (copy)");
});

addCase("Node.baseline_grid.typography_token_id", "component layer", "points at the copied text style, not the target variable with the same id", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", [], { name: "Root", baseline_grid: { offset: 0, step: 24, visible: true, typography_token_id: parseId("body") } }),
  ]);
  const source = documentOf("source", { tokens: [typographyToken("body", "Body", 14)], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [typographyToken("body", "Other Body", 40)], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const root = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Root")!;
  expect(nameOf(document.tokens, root.baseline_grid?.typography_token_id?.value)).toBe("Body (copy)");
});

addCase("Node.surface token refs", "component layer", "surface variables point at the copied variables, not the target ones with the same ids", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["box"]),
    node("box", "rect", "card-root", { name: "Box", surface: { fills: [fill("f", black, { color_token: "brand" })] } }),
  ]);
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand")], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [colorToken("brand", "Other Brand", "#00aa00")], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const box = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Box")!;
  expect(nameOf(document.tokens, ((box.surface as unknown as { fills: Array<{ paint: { color_token?: string } }> })).fills[0]!.paint.color_token)).toBe("Brand (copy)");
});


// --- Node, plain fields ----------------------------------------------------------------------------------------
addCase("Node plain fields", "page layer", "required and optional fields that hold plain values stay equal", () => {
  const rich = node("rich", "frame", "parent", {
    name: "Rich Layer",
    visible: true,
    locked: true,
    geometry: { x: 12, y: 34, width: 120, height: 80, rotation: 15 },
    layout: { kind: "row", gap: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "center" },
    size_mode: ["fixed", "fixed"],
    min: [10, 20],
    max: [500, 600],
    paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    semantic_role: "decoration",
    layout_grids: [
      { id: parseId("cols"), kind: "columns", count: 3, margin: 8, gutter: 4, visible: true },
      { id: parseId("squares"), kind: "square", size: 8, visible: false },
    ],
    guides: [{ id: parseId("g1"), axis: "x", position: 12, locked: true, color: { r: 1, g: 2, b: 3, a: 255 } }],
    baseline_grid: { offset: 2, step: 8, visible: true },
    surface: {
      corners: { radii: [1, 2, 3, 4], smooth: 0.5, proportion_lock: true },
      fills: [fill("f", black)],
      strokes: [stroke("s")],
      shadows: [shadow("sh")],
      blur: { kind: "layer", radius: 4 },
      more_blur: [{ kind: "background", radius: 2 }],
      blend: { mode: "multiply", isolated: true },
    },
    placement: { x: { kind: "start", offset: 5 }, y: { kind: "end", offset: 3 } },
    grid_span: { columns: 2 },
    stack_order: 3,
    align_self: "center",
    margin: { top: 1, right: 2, bottom: 3, left: 4 },
    keeps_space: true,
    size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 25, of: "main_frame" } },
    grid_cell: { column: 2, row: 1, rows: 2, justify: "center", align: "end" },
    opacity: 0.5,
    fill_color_opacity: 0.8,
    clip_content: false,
    icon: { set: "lucide", name: "star", version: "1.0.0", license: "MIT", weight: "regular", label: "Star" },
    export_settings: [{ format: "png", suffix: "-x" }],
    element: { tag: "section", role: "group" },
    accessibility: { label: "Board" },
  });
  const parent = frame("parent", ["rich"], { name: "Parent", layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } });
  const source = documentOf("source", { tokens: [], components: [] }, [parent, rich]);
  const target = documentOf("target", { tokens: [], components: [] });
  const { document } = pasteAcross(source, target, ["parent"]);
  const pasted = document.manifest.pages[0]!.nodes.find((item) => item.name === "Rich Layer")!;
  const { id: _sid, parent_id: _sp, children: _sc, ...sourcePlain } = rich;
  const { id: _rid, parent_id: _rp, children: _rc, ...pastedPlain } = pasted;
  expect(pastedPlain).toEqual(sourcePlain);
});

addCase("Node.text", "page layer", "text body and its plain fields stay equal", () => {
  const body = {
    characters: "Hello world\nSecond line",
    font_size: 18,
    font_id: PINNED_FONT_ID,
    align: "center",
    line_height: 24,
    letter_spacing: 1,
    language: "ja",
    paragraph_spacing: 8,
    paragraph_indent: 4,
    justify: true,
    vertical_align: "middle",
    trim: "cap",
    list_items: [{ paragraph: 0, kind: "bullet" }],
    list_spacing: 6,
    hanging_bullets: true,
    line_limit: 4,
    wrap: "pretty",
    runs: [{ start: 0, end: 5, font_weight: 700, underline: true }],
  };
  const source = documentOf("source", { tokens: [], components: [] }, [node("words", "text", null, { name: "Words", text: body })]);
  const target = documentOf("target", { tokens: [], components: [] });
  const { root } = pasteAcross(source, target, ["words"]);
  expect(root.text).toEqual(body);
});

addCase("Node.asset_ref", "page layer", "an image layer keeps its picture id and carries its manifest entry", () => {
  const sha = "a".repeat(64);
  const entry: AssetEntry = { sha256: sha, mime_type: "image/png", byte_size: 100, dimensions: { width: 10, height: 10 } };
  const layer = node("photo", "image", null, { name: "Photo", asset_ref: sha });
  const source = documentOf("source", { tokens: [], components: [] }, [layer]);
  const target = documentOf("target", { tokens: [], components: [] });
  const { document, root } = pasteAcross(source, target, ["photo"], { assets: { [sha]: entry } });
  expect(root.asset_ref).toBe(sha);
  expect(document.manifest.pages[0]!.nodes.some((item) => item.asset_ref === sha)).toBe(true);
});

addCase("Node plain fields", "component layer", "all plain fields of a layer inside a component stay equal", () => {
  const rich = node("rich", "frame", "card-root", { name: "Rich Layer", locked: true, geometry: { x: 1, y: 2, width: 30, height: 40, rotation: 5 }, opacity: 0.5, clip_content: false, element: { tag: "div" }, accessibility: { label: "Inner" } });
  const card = simpleComponent("card", "Card", [frame("card-root", ["rich"]), rich]);
  const source = documentOf("source", { tokens: [], components: [card] }, [node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") })]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Rich Layer")!;
  const { id: _sid, parent_id: _sp, children: _sc, ...sourcePlain } = rich;
  const { id: _rid, parent_id: _rp, children: _rc, ...pastedPlain } = copy;
  expect(pastedPlain).toEqual(sourcePlain);
});

addCase("Node.text", "component layer", "text body of a layer inside a component stays equal", () => {
  const body = { characters: "Inner", font_size: 12, font_id: PINNED_FONT_ID, line_height: 16, letter_spacing: 0.5 };
  const card = simpleComponent("card", "Card", [frame("card-root", ["label"]), node("label", "text", "card-root", { name: "Label", text: body })]);
  const source = documentOf("source", { tokens: [], components: [card] }, [node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") })]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  expect(componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Label")!.text).toEqual(body);
});

addCase("Node.own_size", "instance on page", "own_size stays equal", () => {
  const card = simpleComponent("card", "Card");
  const source = documentOf("source", { tokens: [], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), own_size: [true, false] }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { root } = pasteAcross(source, target, ["inst"]);
  expect(root.own_size).toEqual([true, false]);
});

// --- Node width overrides with same id range ------------------------------------------------------------------
it("Node.width_overrides (page layer): a width range with the same id is the same range, whatever its name is now", () => {
  const source = documentOf("source", { tokens: [], components: [] }, [
    node("layer", "rect", null, { name: "Layer", width_overrides: [{ range_ids: [parseId("bp")], set: { visible: false } }] }),
  ], { breakpoints: [{ id: parseId("bp"), name: "Tablet", min_width: 600, max_width: 900 }] });
  const target = documentOf("target", { tokens: [], components: [] }, [], {
    breakpoints: [{ id: parseId("bp"), name: "Phone", min_width: 0, max_width: 400 }],
  });
  const { root } = pasteAcross(source, target, ["layer"]);
  expect(root.width_overrides).toEqual([{ range_ids: [parseId("bp")], set: { visible: false } }]);
});

// --- Instance overrides -----------------------------------------------------------------------------------------
addCase("Node.overrides (own layer)", "instance overrides", "a key on an own layer follows the copied layer id and keeps its value", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["label"]),
    node("label", "text", "card-root", { name: "Label" }),
  ], { overrides_whitelist: ["label.text.characters"] });
  const source = documentOf("source", { tokens: [], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { "label.text.characters": "Changed" } }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const label = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Label")!;
  expect(root.overrides).toEqual({ [`${label.id.value}.text.characters`]: "Changed" });
});

addCase("Node.overrides (token binding value)", "instance overrides", "a value that names a variable points at the copied variable", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["box"]),
    node("box", "rect", "card-root", { name: "Box" }),
  ], { overrides_whitelist: ["box.token_bindings.fill"] });
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand")], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { "box.token_bindings.fill": { token_id: "brand" } } }),
  ]);
  const target = documentOf("target", { tokens: [colorToken("brand", "Other Brand", "#00aa00")], components: [simpleComponent("card", "Other Card")] });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const box = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Box")!;
  const value = root.overrides[`${box.id.value}.token_bindings.fill`] as { token_id: string };
  expect(nameOf(document.tokens, value.token_id)).toBe("Brand (copy)");
});

addCase("Node.overrides (surface value)", "instance overrides", "fills set by an override carry their variable to the copy", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["box"]),
    node("box", "rect", "card-root", { name: "Box" }),
  ], { overrides_whitelist: ["box.surface.fills"] });
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand")], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { "box.surface.fills": [fill("f", black, { color_token: "brand" })] } }),
  ]);
  const target = documentOf("target", { tokens: [colorToken("brand", "Other Brand", "#00aa00")], components: [simpleComponent("card", "Other Card")] });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const box = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Box")!;
  const fills = root.overrides[`${box.id.value}.surface.fills`] as Array<{ paint: { color_token?: string } }>;
  expect(nameOf(document.tokens, fills[0]!.paint.color_token)).toBe("Brand (copy)");
});

addCase("Node.overrides (style value)", "instance overrides", "a saved style set by an override points at the copied style", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["box"]),
    node("box", "rect", "card-root", { name: "Box" }),
  ], { overrides_whitelist: ["box.style", "box.effect_style"] });
  const source = documentOf("source", {
    tokens: [],
    components: [card],
    styles: [
      { id: parseId("look"), name: "Look", kind: "appearance", fills: [fill("f", red)] },
      { id: parseId("fx"), name: "Glow", kind: "effects", shadows: [shadow("s")] },
    ],
  }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { "box.style": "look", "box.effect_style": "fx" } }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [simpleComponent("card", "Other Card")],
    styles: [
      { id: parseId("look"), name: "Other Look", kind: "appearance", fills: [fill("f", green)] },
      { id: parseId("fx"), name: "Other Glow", kind: "effects", shadows: [shadow("s", { blur: 9 })] },
    ],
  });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const box = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Box")!;
  expect(nameOf(document.styles, root.overrides[`${box.id.value}.style`] as string)).toBe("Look");
  expect(nameOf(document.styles, root.overrides[`${box.id.value}.effect_style`] as string)).toBe("Glow");
});

addCase("Node.overrides (nested layer)", "instance overrides", "a key through a nested instance follows both copied layers", () => {
  const chip = simpleComponent("chip", "Chip", [
    frame("chip-root", ["label"]),
    node("label", "text", "chip-root", { name: "Label" }),
  ], { overrides_whitelist: ["label.text.characters"] });
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["inner"]),
    node("inner", "instance", "card-root", { name: "Inner", component_ref: parseId("chip") }),
  ]);
  const source = documentOf("source", { tokens: [], components: [card, chip] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { "inner/label.text.characters": "Nested" } }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip")] });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const inner = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Inner")!;
  const label = componentNamed(document, "Chip (copy)").nodes.find((item) => item.name === "Label")!;
  expect(root.overrides).toEqual({ [`${inner.id.value}/${label.id.value}.text.characters`]: "Nested" });
});

addCase("Node.overrides (nested property)", "instance overrides", "a key through a nested instance follows the copied layer and property", () => {
  const chip = simpleComponent("chip", "Chip", [
    frame("chip-root", ["label"]),
    node("label", "text", "chip-root", { name: "Label" }),
  ], { properties: [{ id: "chip-prop", name: "Text", type: "text", default: "Default", targets: ["label.text.characters"] }] });
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["inner"]),
    node("inner", "instance", "card-root", { name: "Inner", component_ref: parseId("chip") }),
  ]);
  const source = documentOf("source", { tokens: [], components: [card, chip] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { "inner/chip-prop": "Prop Value" } }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip")] });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const inner = componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Inner")!;
  expect(root.overrides).toEqual({ [`${inner.id.value}/chip-prop`]: "Prop Value" });
});

addCase("Node.overrides (swap value)", "instance overrides", "a value that swaps a nested component points at the copied component", () => {
  const chip = simpleComponent("chip", "Chip", [frame("chip-root", [])]);
  const dot = simpleComponent("dot", "Dot");
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["inner"]),
    node("inner", "instance", "card-root", { name: "Inner", component_ref: parseId("chip") }),
  ], {
    properties: [{ id: "swap", name: "Swap", type: "instance", default: "chip", targets: ["inner.component"], preferred: ["dot"] }],
  });
  const source = documentOf("source", { tokens: [], components: [card, chip, dot] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card"), overrides: { swap: "dot" } }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip"), simpleComponent("dot", "Other Dot")],
  });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  expect(nameOf(document.components, root.overrides.swap as string)).toBe("Dot (copy)");
});

addCase("Node.overrides (value for another variant)", "instance overrides", "a value that waits for another variant follows the copied layer of that variant", () => {
  const small = simpleComponent("small", "Small", [frame("small-root", ["small-label"]), node("small-label", "rect", "small-root", { name: "Small Label" })]);
  const large = simpleComponent("large", "Large", [frame("large-root", ["large-badge"]), node("large-badge", "rect", "large-root", { name: "Badge" })], {
    overrides_whitelist: ["large-badge.visible"],
  });
  const set: ComponentSet = {
    id: parseId("buttons"),
    name: "Button",
    axes: [{ name: "Size", values: ["Small", "Large"] }],
    members: [{ component_id: parseId("small"), values: ["Small"] }, { component_id: parseId("large"), values: ["Large"] }],
  };
  const source = documentOf("source", { tokens: [], components: [small, large], component_sets: [set] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("small"), overrides: { "large-badge.visible": false } }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [simpleComponent("small", "Other Small"), simpleComponent("large", "Other Large")],
  });
  const { document, root } = pasteAcross(source, target, ["inst"]);
  const largeCopy = componentNamed(document, "Large (copy)");
  const badge = largeCopy.nodes.find((item) => item.name === "Badge")!;
  expect(root.overrides).toEqual({ [`${badge.id.value}.visible`]: false });
});

// --- Variant properties ----------------------------------------------------------------------------------------
addCase("Component.variants[].properties", "variant properties", "layer keys, variables and saved styles point at the copied things", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["box", "label"]),
    node("box", "rect", "card-root", { name: "Box" }),
    node("label", "text", "card-root", { name: "Label" }),
  ], {
    overrides_whitelist: [],
    variant_axes: [{ name: "Tone", values: ["Base", "Tint"], default_value: "Base" }],
    variants: [
      { combination: { Tone: "Base" }, properties: {} },
      {
        combination: { Tone: "Tint" },
        properties: {
          "box.surface.fills": [fill("f", black, { color_token: "brand" })],
          "label.text.characters": "Tinted",
          "box.style": "look",
          "token_bindings.fill": { token_id: "brand" },
        },
      },
    ],
  });
  const source = documentOf("source", {
    tokens: [colorToken("brand", "Brand")],
    components: [card],
    styles: [{ id: parseId("look"), name: "Look", kind: "appearance", fills: [fill("f", red)] }],
  }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("brand", "Other Brand", "#00aa00")],
    components: [simpleComponent("card", "Other Card")],
    styles: [{ id: parseId("look"), name: "Other Look", kind: "appearance", fills: [fill("f", green)] }],
  });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  const box = copy.nodes.find((item) => item.name === "Box")!;
  const label = copy.nodes.find((item) => item.name === "Label")!;
  const props = copy.variants![1]!.properties;
  const fills = props[`${box.id.value}.surface.fills`] as Array<{ paint: { color_token?: string } }>;
  expect(nameOf(document.tokens, fills[0]!.paint.color_token)).toBe("Brand (copy)");
  expect(props[`${label.id.value}.text.characters`]).toBe("Tinted");
  expect(nameOf(document.styles, props[`${box.id.value}.style`] as string)).toBe("Look");
  expect(nameOf(document.tokens, (props["token_bindings.fill"] as { token_id: string }).token_id)).toBe("Brand (copy)");
});

// --- Component fields ------------------------------------------------------------------------------------------
addCase("Component plain fields", "component", "name, flags, words, property definitions and combinations stay equal", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", ["box"]), node("box", "rect", "card-root", { name: "Box" })], {
    overrides_whitelist: ["box.visible"],
    locked_overrides: ["box.visible"],
    update_by_hand: true,
    group: "Group",
    description: "Card description",
    keywords: ["one", "two"],
    variant_axes: [{ name: "Tone", values: ["Base", "Tint"], default_value: "Base" }],
    variants: [{ combination: { Tone: "Base" }, properties: {} }, { combination: { Tone: "Tint" }, properties: { "box.visible": false } }],
    properties: [{ id: "flag", name: "Flag", type: "boolean", default: false, targets: ["box.visible"] }],
  });
  const source = documentOf("source", { tokens: [], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  expect(copy.update_by_hand).toBe(true);
  expect(copy.group).toBe("Group");
  expect(copy.description).toBe("Card description");
  expect(copy.keywords).toEqual(["one", "two"]);
  expect(copy.variant_axes).toEqual(card.variant_axes);
  expect(copy.variants![1]!.combination).toEqual({ Tone: "Tint" });
  expect(copy.properties![0]).toMatchObject({ id: "flag", name: "Flag", type: "boolean", default: false });
});

addCase("Component.overrides_whitelist / locked_overrides", "component", "keys follow the copied layer ids", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", ["box"]), node("box", "rect", "card-root", { name: "Box" })], {
    overrides_whitelist: ["box.visible"],
    locked_overrides: ["box.visible"],
  });
  const source = documentOf("source", { tokens: [], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  const box = copy.nodes.find((item) => item.name === "Box")!;
  expect(copy.overrides_whitelist).toEqual([`${box.id.value}.visible`]);
  expect(copy.locked_overrides).toEqual([`${box.id.value}.visible`]);
});

addCase("Component.properties[].target / targets", "component", "property targets follow the copied layer ids", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", ["box", "label"]), node("box", "rect", "card-root", { name: "Box" }), node("label", "text", "card-root", { name: "Label" })], {
    properties: [
      { name: "OldTarget", type: "boolean", default: false, target: "box.visible" },
      { id: "text-prop", name: "Text", type: "text", default: "Default", targets: ["label.text.characters"] },
    ],
  });
  const source = documentOf("source", { tokens: [], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  const box = copy.nodes.find((item) => item.name === "Box")!;
  const label = copy.nodes.find((item) => item.name === "Label")!;
  expect(copy.properties![0]!.target).toBe(`${box.id.value}.visible`);
  expect(copy.properties![1]!.targets).toEqual([`${label.id.value}.text.characters`]);
});

addCase("Component.properties[].default / preferred", "component", "instance property default and preferred name the copied components", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", ["inner"]), node("inner", "instance", "card-root", { name: "Inner", component_ref: parseId("chip") })], {
    properties: [{ id: "pick", name: "Pick", type: "instance", default: "chip", targets: ["inner.component"], preferred: ["chip"] }],
  });
  const chip = simpleComponent("chip", "Chip");
  const source = documentOf("source", { tokens: [], components: [card, chip] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  const chipCopy = componentNamed(document, "Chip (copy)");
  const inner = copy.nodes.find((item) => item.name === "Inner")!;
  expect(copy.properties![0]).toMatchObject({ default: chipCopy.id.value, preferred: [chipCopy.id.value], targets: [`${inner.id.value}.component`] });
});

addCase("Component.slots fields", "component", "slot node, allowed and preferred components follow the copies", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", ["host"]), frame("host", [], { parent_id: undefined } as Extra)], {
    slots: [],
  });
  // Build the slot host as a child of the root, with the slot fields filled.
  card.nodes = [
    frame("card-root", ["host"]),
    frame("host", [], { parent_id: parseId("card-root"), name: "Host" }),
  ];
  card.slots = [{
    id: "content",
    name: "Content",
    node_id: parseId("host"),
    allowed_kinds: ["instance"],
    allowed_components: [parseId("chip")],
    min: 0,
    max: 5,
    description: "Slot description",
    preferred: [parseId("chip")],
  }];
  const chip = simpleComponent("chip", "Chip");
  const source = documentOf("source", { tokens: [], components: [card, chip] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  const host = copy.nodes.find((item) => item.name === "Host")!;
  const chipCopy = componentNamed(document, "Chip (copy)");
  expect(copy.slots![0]).toMatchObject({
    id: "content",
    name: "Content",
    node_id: host.id,
    allowed_kinds: ["instance"],
    allowed_components: [chipCopy.id],
    preferred: [chipCopy.id],
    min: 0,
    max: 5,
    description: "Slot description",
  });
});

it("Component.slots[].preferred (component): a component with the same id is the same component, whatever its name is now", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", ["host"]), frame("host", [], { parent_id: parseId("card-root"), name: "Host" })], {
    slots: [{ id: "content", name: "Content", node_id: parseId("host"), allowed_kinds: ["instance"], preferred: [parseId("fav")] }],
  });
  const fav = simpleComponent("fav", "Favourite");
  const source = documentOf("source", { tokens: [], components: [card, fav] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("fav", "Other Favourite")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  expect(componentNamed(document, "Card (copy)").slots![0]!.preferred).toEqual([parseId("fav")]);
});

it("Component.deprecation.replacement_id (component): a replacement with the same id is the same component, whatever its name is now", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", [])], {
    deprecation: { message: "Use the new one", date: "2026-01-01", replacement_id: parseId("better") },
  });
  const better = simpleComponent("better", "Better");
  const source = documentOf("source", { tokens: [], components: [card, better] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("better", "Other Better")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  expect(componentNamed(document, "Card (copy)").deprecation?.replacement_id).toEqual(parseId("better"));
});

addCase("Component.deprecation.replacement_id", "component", "a replacement that travels names the copied component", () => {
  const card = simpleComponent("card", "Card", [frame("card-root", [])], {
    deprecation: { message: "Use the new one", date: "2026-01-01", replacement_id: parseId("better") },
  });
  const better = simpleComponent("better", "Better");
  const source = documentOf("source", { tokens: [], components: [card, better] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
    node("other", "instance", null, { name: "Other", component_ref: parseId("better") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("better", "Other Better")] });
  const { document } = pasteAcross(source, target, ["inst", "other"]);
  expect(nameOf(document.components, componentNamed(document, "Card (copy)").deprecation?.replacement_id?.value)).toBe("Better (copy)");
});

addCase("Component.nested_properties", "component", "nested property paths follow the copied layers", () => {
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["inner"]),
    node("inner", "instance", "card-root", { name: "Inner", component_ref: parseId("chip") }),
  ], { nested_properties: ["inner", "inner/label"] });
  const chip = simpleComponent("chip", "Chip", [frame("chip-root", ["label"]), node("label", "rect", "chip-root", { name: "Label" })]);
  const source = documentOf("source", { tokens: [], components: [card, chip] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card"), simpleComponent("chip", "Other Chip")] });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copy = componentNamed(document, "Card (copy)");
  const inner = copy.nodes.find((item) => item.name === "Inner")!;
  const label = componentNamed(document, "Chip (copy)").nodes.find((item) => item.name === "Label")!;
  expect(copy.nested_properties).toEqual([inner.id.value, `${inner.id.value}/${label.id.value}`]);
});

// --- Component set ---------------------------------------------------------------------------------------------
addCase("ComponentSet fields", "set", "id is fresh under a collision and axes, states, width axis, members and values are right", () => {
  const small = simpleComponent("small", "Small");
  const large = simpleComponent("large", "Large");
  const set: ComponentSet = {
    id: parseId("family"),
    name: "Family",
    axes: [
      { name: "Size", values: ["Small", "Large"], switch_on: "Large" },
      { name: "Tone", values: ["Light", "Dark"], states: { hover: "Dark" } },
    ],
    members: [
      { component_id: parseId("small"), values: ["Small", "Light"] },
      { component_id: parseId("large"), values: ["Large", "Dark"] },
    ],
  };
  const source = documentOf("source", { tokens: [], components: [small, large], component_sets: [set] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("small") }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [simpleComponent("small", "Other Small"), simpleComponent("large", "Other Large")],
    component_sets: [{
      id: parseId("family"), name: "Other Family", axes: [{ name: "Kind", values: ["X", "Y"] }],
      members: [{ component_id: parseId("small"), values: ["X"] }, { component_id: parseId("large"), values: ["Y"] }],
    }],
  });
  const { document } = pasteAcross(source, target, ["inst"]);
  const copied = document.component_sets!.find((item) => item.name === "Family")!;
  expect(copied.id.value).not.toBe("family");
  expect(copied.axes).toEqual(set.axes);
  expect(copied.members.map((member) => nameOf(document.components, member.component_id.value))).toEqual(["Small (copy)", "Large (copy)"]);
  expect(copied.members.map((member) => member.values)).toEqual([["Small", "Light"], ["Large", "Dark"]]);
});

// --- Tokens ----------------------------------------------------------------------------------------------------
addCase("Token plain fields", "token", "name, kind, value, tier, extensions, description and scopes stay equal", () => {
  const sourceToken = colorToken("brand", "Brand", "#aa0000", {
    tier: "semantic",
    extensions: { vendor: { note: "kept" } },
    description: "Brand colour",
    scopes: ["fill", "stroke"],
  });
  const source = documentOf("source", { tokens: [sourceToken], components: [] }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("brand") } }),
  ]);
  const target = documentOf("target", { tokens: [colorToken("brand", "Other Brand", "#00aa00", { description: "Other" })], components: [] });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)!;
  expect(copy).toMatchObject({
    name: "Brand (copy)",
    kind: { kind: "color" },
    value: "#aa0000",
    tier: "semantic",
    extensions: { vendor: { note: "kept" } },
    description: "Brand colour",
    scopes: ["fill", "stroke"],
  });
});

addCase("Token.alias", "token", "an alias points at the copied token, not the target token with the same id", () => {
  const source = documentOf("source", {
    tokens: [colorToken("brand", "Brand"), colorToken("alias-tok", "Alias", "#000000", { alias: parseId("brand") })],
    components: [],
  }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("alias-tok") } }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("brand", "Other Brand", "#00aa00"), colorToken("alias-tok", "Other Alias", "#00aa00")],
    components: [],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)!;
  expect(copy.name).toBe("Alias (copy)");
  expect(nameOf(document.tokens, copy.alias?.value)).toBe("Brand (copy)");
});

addCase("Token.modes", "token", "a theme alias points at the copied token, not the target token with the same id", () => {
  const ink = colorToken("ink", "Ink", "#aa0000", { modes: { dark: { alias: "brand" } } }) as unknown as Token;
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand"), ink], components: [] }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("ink") } }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("brand", "Other Brand", "#00aa00"), colorToken("ink", "Other Ink", "#00aa00")],
    components: [],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)! as unknown as { modes?: { dark?: { alias?: string } } };
  expect(nameOf(document.tokens, copy.modes?.dark?.alias)).toBe("Brand (copy)");
});

addCase("Token.mode_values", "token", "mode values name the target mode and the copied token", () => {
  const collection: TokenCollection = { id: parseId("theme"), name: "Theme", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }], default_mode: "day" };
  const surface = colorToken("surface", "Surface", "#aa0000", { collection: parseId("theme"), mode_values: { night: { alias: "brand" } } }) as unknown as Token;
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand"), surface], components: [], token_collections: [collection] }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("surface") } }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("brand", "Other Brand", "#00aa00"), colorToken("surface", "Other Surface", "#00aa00")],
    components: [],
    token_collections: [{ id: parseId("theme"), name: "Other Theme", modes: [{ id: "td", name: "Day" }, { id: "tn", name: "Night" }], default_mode: "td" }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)!;
  const [modeId, entry] = Object.entries(copy.mode_values ?? {})[0]! as [string, { alias?: string }];
  const collectionId = copy.collection!.value;
  expect(byId(document.token_collections, collectionId)?.modes?.find((mode) => mode.id === modeId)?.name).toBe("Night");
  expect(nameOf(document.tokens, entry.alias)).toBe("Brand (copy)");
});

it("Token.collection (token): a collection with modes and the same id is the same collection, whatever its name is now", () => {
  const collection: TokenCollection = { id: parseId("theme"), name: "Theme", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] };
  const ink = colorToken("ink", "Ink", "#aa0000", { collection: parseId("theme") });
  const source = documentOf("source", { tokens: [ink], components: [], token_collections: [collection] }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("ink") } }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("ink", "Other Ink", "#00aa00")],
    components: [],
    token_collections: [{ id: parseId("theme"), name: "Other Theme", modes: [{ id: "td", name: "Day" }, { id: "tn", name: "Night" }] }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)!;
  expect(copy.collection?.value).toBe("theme");
  expect(nameOf(document.token_collections, copy.collection?.value)).toBe("Other Theme");
});

it("Token.collection (token): a collection without modes and with the same id is the same collection, whatever its name is now", () => {
  const collection: TokenCollection = { id: parseId("plain"), name: "Plain" };
  const ink = colorToken("ink", "Ink", "#aa0000", { collection: parseId("plain") });
  const source = documentOf("source", { tokens: [ink], components: [], token_collections: [collection] }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("ink") } }),
  ]);
  const target = documentOf("target", {
    tokens: [colorToken("ink", "Other Ink", "#00aa00")],
    components: [],
    token_collections: [{ id: parseId("plain"), name: "Other Plain" }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)!;
  expect(copy.collection?.value).toBe("plain");
  expect(nameOf(document.token_collections, copy.collection?.value)).toBe("Other Plain");
});

addCase("TokenCollection fields", "collection", "a copied collection keeps its name, description, modes and default mode", () => {
  const collection: TokenCollection = { id: parseId("theme"), name: "Theme", description: "Our modes", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }], default_mode: "day" };
  const ink = colorToken("ink", "Ink", "#aa0000", { collection: parseId("theme") });
  const source = documentOf("source", { tokens: [ink], components: [], token_collections: [collection] }, [
    node("layer", "rect", null, { name: "Layer", token_bindings: { fill: parseId("ink") } }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [],
    token_collections: [{ id: parseId("theme"), name: "Other Theme", modes: [{ id: "x", name: "X" }] }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.tokens, root.token_bindings!.fill!.value)!;
  const copiedCollection = byId(document.token_collections, copy.collection?.value)!;
  expect(copiedCollection).toMatchObject({ name: "Theme", description: "Our modes", modes: collection.modes, default_mode: "day" });
  expect(copiedCollection.id.value).not.toBe("theme");
});

// --- Saved styles ----------------------------------------------------------------------------------------------
addCase("SavedStyle plain fields", "saved style", "name, description, kind, fills, strokes, shadows, blur, more blur and corners stay equal", () => {
  const style: SavedStyle = {
    id: parseId("look"),
    name: "Look",
    description: "Our look",
    kind: "appearance",
    fills: [fill("f", black)],
    strokes: [stroke("s")],
    shadows: [shadow("sh")],
    blur: { kind: "layer", radius: 3 },
    more_blur: [{ kind: "background", radius: 1 }],
    corners: { radii: [1, 2, 3, 4], smooth: 0.5, proportion_lock: true },
  };
  const source = documentOf("source", { tokens: [], components: [], styles: [style] }, [
    node("layer", "rect", null, { name: "Layer", style: "look" }),
  ]);
  const target = documentOf("target", { tokens: [], components: [], styles: [{ id: parseId("look"), name: "Other Look", kind: "appearance", fills: [fill("f", green)] }] });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.styles, root.style)!;
  expect(copy).toMatchObject({
    name: "Look",
    description: "Our look",
    kind: "appearance",
    fills: style.fills,
    strokes: style.strokes,
    shadows: style.shadows,
    blur: style.blur,
    more_blur: style.more_blur,
    corners: style.corners,
  });
});

addCase("SavedStyle token refs", "saved style", "variables in fills, strokes and shadows point at the copied variables", () => {
  const style: SavedStyle = {
    id: parseId("look"),
    name: "Look",
    kind: "appearance",
    fills: [fill("f", black, { color_token: "brand" })],
    strokes: [stroke("s", { color_token: "brand", width_token: "w" })],
    shadows: [shadow("sh", { color_token: "brand" })],
  };
  const source = documentOf("source", { tokens: [colorToken("brand", "Brand"), numberToken("w", "Width", 2)], components: [], styles: [style] }, [
    node("layer", "rect", null, { name: "Layer", style: "look" }),
  ]);
  const target = documentOf("target", { tokens: [colorToken("brand", "Other Brand", "#00aa00"), numberToken("w", "Other Width", 9)], components: [], styles: [{ id: parseId("look"), name: "Other Look", kind: "appearance", fills: [fill("f", green)] }] });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.styles, root.style)! as unknown as {
    fills: Array<{ paint: { color_token?: string } }>;
    strokes: Array<{ color_token?: string; width_token?: string }>;
    shadows: Array<{ color_token?: string }>;
  };
  expect(nameOf(document.tokens, copy.fills[0]!.paint.color_token)).toBe("Brand (copy)");
  expect(nameOf(document.tokens, copy.strokes[0]!.color_token)).toBe("Brand (copy)");
  expect(nameOf(document.tokens, copy.strokes[0]!.width_token)).toBe("Width (copy)");
  expect(nameOf(document.tokens, copy.shadows[0]!.color_token)).toBe("Brand (copy)");
});

it("Node.style / SavedStyle.name (saved style): a saved style with the same id is the same style, whatever its name and description are now", () => {
  const source = documentOf("source", {
    tokens: [],
    components: [],
    styles: [{ id: parseId("quote"), name: "Quote", description: "Source description", kind: "appearance", fills: [fill("f", black)] }],
  }, [
    node("layer", "rect", null, { name: "Layer", style: "quote" }),
  ]);
  const target = documentOf("target", {
    tokens: [],
    components: [],
    styles: [{ id: parseId("quote"), name: "Target Quote", description: "Target description", kind: "appearance", fills: [fill("f", black)] }],
  });
  const { document, root } = pasteAcross(source, target, ["layer"]);
  const copy = byId(document.styles, root.style)!;
  expect(copy.id.value).toBe("quote");
  expect(copy.name).toBe("Target Quote");
  expect(copy.description).toBe("Target description");
});

// --- Project fonts ---------------------------------------------------------------------------------------------
const fontSha = "f".repeat(64);
const sourceFont: ProjectFont = {
  sha256: fontSha,
  family: "Box Sans",
  name: "box.ttf",
  weight: 400,
  weight_range: [100, 900],
  license: "OFL-1.1",
  source: { kind: "google_fonts", commit: "a".repeat(40), path: "ofl/box/box.ttf" },
};
const fontAsset: AssetEntry = { sha256: fontSha, mime_type: "font/ttf", byte_size: 1000, dimensions: { width: 0, height: 0 } };

addCase("Node.text.font_id", "page layer", "a project font face brings its project font entry and file", () => {
  const face = projectFaceId(fontSha, 400);
  const source = documentOf("source", { tokens: [], components: [], fonts: [sourceFont] }, [
    node("words", "text", null, { name: "Words", text: { characters: "A", font_size: 14, font_id: face } }),
  ]);
  const target = documentOf("target", { tokens: [], components: [] });
  const { document, root } = pasteAcross(source, target, ["words"], { assets: { [fontSha]: fontAsset } });
  expect(root.text!.font_id).toBe(face);
  expect(document.fonts).toEqual([sourceFont]);
});

addCase("Node.text.font_id", "component layer", "a project font used inside a component brings its entry", () => {
  const face = projectFaceId(fontSha, 400);
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["label"]),
    node("label", "text", "card-root", { name: "Label", text: { characters: "A", font_size: 14, font_id: face } }),
  ]);
  const source = documentOf("source", { tokens: [], components: [card], fonts: [sourceFont] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const target = documentOf("target", { tokens: [], components: [simpleComponent("card", "Other Card")] });
  const { document } = pasteAcross(source, target, ["inst"], { assets: { [fontSha]: fontAsset } });
  expect(componentNamed(document, "Card (copy)").nodes.find((item) => item.name === "Label")!.text!.font_id).toBe(face);
  expect(document.fonts).toEqual([sourceFont]);
});

it("Node.text.font_id (page layer): a font with the same sha256 is the same font, whatever its family is now", () => {
  const face = projectFaceId(fontSha, 400);
  const source = documentOf("source", { tokens: [], components: [], fonts: [sourceFont] }, [
    node("words", "text", null, { name: "Words", text: { characters: "A", font_size: 14, font_id: face } }),
  ]);
  const target = documentOf("target", { tokens: [], components: [], fonts: [{ ...sourceFont, family: "Other Face" }] });
  const { document, root } = pasteAcross(source, target, ["words"]);
  const font = document.fonts?.find((entry) => parseProjectFace(root.text!.font_id)?.sha256 === entry.sha256);
  expect(font?.family).toBe("Other Face");
});


it("Node.surface.mask.mask_id (page layer): a mask layer with the same id is the same layer, whatever its name is now", () => {
  const maskShape = node("mask-source", "rect", null, { name: "Source Mask Shape" });
  const masked = node("masked", "rect", null, {
    name: "Masked",
    surface: { mask: { kind: "alpha", mask_id: "mask-source" } } as unknown as Node["surface"],
  });
  const source = documentOf("source", { tokens: [], components: [] }, [maskShape, masked]);
  const target = documentOf("target", { tokens: [], components: [] }, [
    node("mask-source", "rect", null, { name: "Other Mask Shape", geometry: { x: 200, y: 0, width: 10, height: 10, rotation: 0 } }),
  ]);
  const { root } = pasteAcross(source, target, ["masked"]);
  expect(root.surface?.mask?.mask_id).toBe("mask-source");
  const maskLayer = byId(target.manifest.pages[0]!.nodes, "mask-source");
  expect(maskLayer?.name).toBe("Other Mask Shape");
});

addCase("Node.surface.boolean.argument_ids", "page layer", "boolean arguments point at the copied layers", () => {
  const shape = frame("shape", ["left", "right"], {
    name: "Shape",
    surface: { boolean: { op: "union", argument_ids: ["left", "right"] } } as unknown as Node["surface"],
  });
  const source = documentOf("source", { tokens: [], components: [] }, [
    shape,
    node("left", "rect", "shape", { name: "Left" }),
    node("right", "rect", "shape", { name: "Right" }),
  ]);
  const target = documentOf("target", { tokens: [], components: [] });
  const { root } = pasteAcross(source, target, ["shape"]);
  expect(root.surface?.boolean?.argument_ids).toEqual(root.children.map((id) => id.value));
});

addCase("Node.slot", "page layer", "a slot key is taken off a layer pasted onto a page", () => {
  const layer = node("slotted", "rect", null, { name: "Slotted", slot: "content" });
  const source = documentOf("source", { tokens: [], components: [] }, [layer]);
  const target = documentOf("target", { tokens: [], components: [] });
  const { root } = pasteAcross(source, target, ["slotted"]);
  expect(root.slot).toBeUndefined();
});

addCase("Node.slot", "instance slot", "a slot key stays when the target instance has that slot", () => {
  const slotted = node("slotted", "rect", null, { name: "Slotted", slot: "content" });
  const source = documentOf("source", { tokens: [], components: [] }, [slotted]);
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["head", "host"]),
    frame("head", [], { parent_id: parseId("card-root"), name: "Head" }),
    frame("host", [], { parent_id: parseId("card-root"), name: "Host" }),
  ], {
    slots: [
      { id: "header", name: "Header", node_id: parseId("head"), allowed_kinds: ["rect"] },
      { id: "content", name: "Content", node_id: parseId("host"), allowed_kinds: ["rect"] },
    ],
  });
  const target = documentOf("target", { tokens: [], components: [card] }, [
    node("inst", "instance", null, { name: "Instance", component_ref: parseId("card") }),
  ]);
  const { root } = pasteAcross(source, target, ["slotted"], { parentId: "inst" });
  expect(root.slot).toBe("content");
});

// --- Page fields -----------------------------------------------------------------------------------------------
addCase("Page fields", "target page", "page fields that name target layers stay the target's own; plain page fields stay equal", () => {
  const sourceBoard = frame("board", ["source-child"], {
    name: "Source Board",
    geometry: { x: 10, y: 20, width: 300, height: 200, rotation: 0 },
  });
  const source = documentOf("source", { tokens: [], components: [] }, [
    sourceBoard,
    node("source-child", "rect", "board", { name: "Source Child" }),
  ]);
  source.manifest.pages[0] = {
    ...source.manifest.pages[0]!,
    name: "Source Page",
    guides: [{ id: parseId("g"), axis: "x", position: 5, locked: true, color: { r: 1, g: 2, b: 3, a: 255 } }],
    canvas_color: { r: 10, g: 20, b: 30, a: 255 },
    language: "pl",
    sections: [{ id: parseId("sec"), name: "Source Section", frame_ids: [parseId("board")] }],
    export_areas: [{ id: parseId("area"), name: "Source Area", rect: { x: 0, y: 0, width: 100, height: 100 } }],
    prototype: { start_frame_id: parseId("board"), links: [] },
  };
  const target = documentOf("target", { tokens: [], components: [] }, [
    frame("board", ["target-child"], { name: "Other Board", geometry: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } }),
    node("target-child", "rect", "board", { name: "Target Child" }),
  ]);
  target.manifest.pages[0] = {
    ...target.manifest.pages[0]!,
    name: "Target Page",
    guides: [{ id: parseId("g"), axis: "y", position: 9, color: { r: 9, g: 8, b: 7, a: 255 } }],
    canvas_color: { r: 99, g: 98, b: 97, a: 255 },
    language: "pl",
    sections: [{ id: parseId("sec"), name: "Target Section", frame_ids: [parseId("board")] }],
    export_areas: [{ id: parseId("area"), name: "Target Area", rect: { x: 1, y: 2, width: 30, height: 40 } }],
    prototype: { start_frame_id: parseId("board"), links: [] },
  };
  const beforePage = target.manifest.pages[0]!;
  const { document } = pasteAcross(source, target, ["board"]);
  const afterPage = document.manifest.pages[0]!;
  const plain = (page: Page) => {
    const { nodes: _n, ordered_root_ids: _o, ...rest } = page;
    return rest;
  };
  expect(plain(afterPage)).toEqual(plain(beforePage));
  const start = afterPage.prototype?.start_frame_id;
  expect(byId(afterPage.nodes, start?.value)?.name).toBe("Other Board");
  const sectionFrame = afterPage.sections?.[0]?.frame_ids[0];
  expect(byId(afterPage.nodes, sectionFrame?.value)?.name).toBe("Other Board");
});

describe("Part 1: every field, across projects with colliding ids", () => {
  for (const item of cases) {
    it(`${item.field} (${item.place}): ${item.name}`, () => item.run());
  }
});

// --- A mask copied without its mask layer ---------------------------------------------------------------------
function maskFixture() {
  const maskShape = node("mask-source", "rect", null, { name: "Source Mask Shape" });
  const masked = node("masked", "rect", null, {
    name: "Masked",
    surface: { mask: { kind: "alpha", mask_id: "mask-source" } } as unknown as Node["surface"],
  });
  return documentOf("mask-project", { tokens: [], components: [] }, [maskShape, masked]);
}

describe("A masked layer copied without its mask layer", () => {
  it("into another page of the same project: the paste is accepted, validateStrict accepts it, and the mask is left off", () => {
    const source = maskFixture();
    const sourcePage = source.manifest.pages[0]!;
    const page2 = pageOf("p2", [], { name: "Second Page" });
    const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [sourcePage, page2] } })) as Document;
    const { document, root } = pasteAcross(source, target, ["masked"], { sourcePage: "page", targetPage: "p2" });
    expect(validateStrict(document).ok).toBe(true);
    expect(root.surface?.mask).toBeUndefined();
    expect(document.manifest.pages[0]!.nodes.some((item) => item.id.value === "mask-source")).toBe(true);
  });

  it("into a new empty project: the paste is accepted, validateStrict accepts it, and the mask is left off", () => {
    const source = maskFixture();
    const target = documentOf("empty", { tokens: [], components: [] });
    const { document, root } = pasteAcross(source, target, ["masked"]);
    expect(validateStrict(document).ok).toBe(true);
    expect(root.surface?.mask).toBeUndefined();
    expect(document.manifest.pages[0]!.nodes.some((item) => item.id.value === "mask-source")).toBe(false);
  });
});

// --- Part 2: same project, another page ------------------------------------------------------------------------
function sameProjectFixture() {
  const face = projectFaceId(fontSha, 400);
  const collection: TokenCollection = {
    id: parseId("theme"),
    name: "Theme",
    description: "Modes of the project",
    modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }],
    default_mode: "day",
  };
  const brand = colorToken("brand", "Brand", "#aa0000");
  const alias = colorToken("ink", "Ink", "#000000", { alias: parseId("brand") });
  const surface = colorToken("surface", "Surface", "#bbbbbb", {
    collection: parseId("theme"),
    mode_values: { night: { alias: "brand" } },
  }) as unknown as Token;
  const title = typographyToken("title", "Title", 20);
  const width = numberToken("w", "Width", 2);
  const look: SavedStyle = {
    id: parseId("look"),
    name: "Look",
    description: "Main look",
    kind: "appearance",
    fills: [fill("f", black, { color_token: "brand" })],
    strokes: [stroke("s", { color_token: "brand", width_token: "w" })],
    shadows: [shadow("sh", { color_token: "brand" })],
  };
  const card = simpleComponent("card", "Card", [
    frame("card-root", ["label"]),
    node("label", "text", "card-root", { name: "Label", text: { characters: "Label", font_size: 14, font_id: face } }),
  ], {
    overrides_whitelist: ["label.text.characters"],
    properties: [{ id: "text", name: "Text", type: "text", default: "Label", targets: ["label.text.characters"] }],
  });
  const small = simpleComponent("small", "Small");
  const large = simpleComponent("large", "Large");
  const set: ComponentSet = {
    id: parseId("family"),
    name: "Family",
    axes: [{ name: "Size", values: ["Small", "Large"] }],
    members: [
      { component_id: parseId("small"), values: ["Small"] },
      { component_id: parseId("large"), values: ["Large"] },
    ],
  };
  const board = frame("board", ["box", "words", "inst", "variant"], {
    name: "Board",
    geometry: { x: 10, y: 20, width: 300, height: 200, rotation: 0 },
    baseline_grid: { offset: 0, step: 8, visible: true, typography_token_id: parseId("title") },
  });
  const box = node("box", "rect", "board", {
    name: "Box",
    geometry: { x: 1, y: 2, width: 50, height: 40, rotation: 0 },
    token_bindings: { fill: parseId("brand"), gap: parseId("w"), radius: parseId("w") },
    modes: { theme: "night" },
    style: "look",
    width_overrides: [{ range_ids: [parseId("bp")], set: { visible: false } }],
    surface: {
      fills: [gradientFill("g", "surface")],
      strokes: [stroke("s", { color_token: "brand", width_token: "w" })],
      shadows: [shadow("sh", { color_token: "brand" })],
    },
  });
  const words = node("words", "text", "board", {
    name: "Words",
    geometry: { x: 60, y: 2, width: 120, height: 40, rotation: 0 },
    token_bindings: { fill: parseId("brand") },
    text: {
      characters: "Hello world\nSecond line",
      font_size: 18,
      font_id: face,
      align: "center",
      line_height: 24,
      letter_spacing: 1,
      language: "ja",
      paragraph_spacing: 8,
      paragraph_indent: 4,
      justify: true,
      vertical_align: "middle",
      trim: "cap",
      list_items: [{ paragraph: 0, kind: "bullet" }],
      list_spacing: 6,
      hanging_bullets: true,
      line_limit: 4,
      wrap: "pretty",
      runs: [{ start: 0, end: 5, font_weight: 700, underline: true }],
    },
  });
  const inst = node("inst", "instance", "board", {
    name: "Inst",
    geometry: { x: 190, y: 2, width: 100, height: 40, rotation: 0 },
    component_ref: parseId("card"),
    overrides: { "label.text.characters": "Changed", "token_bindings.fill": { token_id: "brand" } },
    token_bindings: { fill: parseId("brand") },
  });
  const variant = node("variant", "instance", "board", {
    name: "Variant",
    geometry: { x: 190, y: 60, width: 80, height: 40, rotation: 0 },
    component_ref: parseId("small"),
  });
  const source = documentOf("project", {
    tokens: [brand, alias, surface, title, width],
    components: [card, small, large],
    styles: [look],
    token_collections: [collection],
    component_sets: [set],
    fonts: [sourceFont],
  }, [board, box, words, inst, variant], {
    breakpoints: [{ id: parseId("bp"), name: "Tablet", min_width: 600, max_width: 900 }],
  });
  const page2 = pageOf("p2", [
    frame("other-frame", ["other-child"], { name: "Other Board", geometry: { x: 500, y: 0, width: 40, height: 40, rotation: 0 } }),
    node("other-child", "rect", "other-frame", { name: "Other Child" }),
  ], { name: "Second Page" });
  const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [source.manifest.pages[0]!, page2] } })) as Document;
  return { source, target, face };
}

function resourcesOf(document: Document) {
  return canonicalJson({
    tokens: document.tokens,
    styles: document.styles ?? [],
    components: document.components,
    component_sets: document.component_sets ?? [],
    token_collections: document.token_collections ?? [],
    fonts: document.fonts ?? [],
  });
}

function normalizeCopiedNode(value: unknown, nodeNames: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeCopiedNode(item, nodeNames));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 1 && keys[0] === "value" && typeof record.value === "string" && nodeNames.has(record.value)) {
      return { value: `node:${nodeNames.get(record.value)}` };
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(record)) out[key] = normalizeCopiedNode(item, nodeNames);
    return out;
  }
  return value;
}

function comparableNode(node: Node, nodeNames: ReadonlyMap<string, string>) {
  const { id: _id, parent_id: _parent, geometry: _geometry, ...rest } = node;
  return normalizeCopiedNode(rest, nodeNames) as Record<string, unknown>;
}

function subtreeNodes(page: Page, rootId: string): Map<string, string> {
  const out = new Map<string, string>();
  const byId = new Map(page.nodes.map((item) => [item.id.value, item]));
  const walk = (id: string) => {
    const item = byId.get(id);
    if (!item) return;
    out.set(id, item.name);
    for (const child of item.children) walk(child.value);
  };
  walk(rootId);
  return out;
}

describe("Part 2: same project, another page", () => {
  it("adds no variables, styles, components, sets, collections or fonts and keeps every field equal except ids and place", () => {
    const { source, target } = sameProjectFixture();
    const before = resourcesOf(target);
    const p1Before = canonicalJson(target.manifest.pages[0]);
    const otherBefore = canonicalJson(target.manifest.pages[1]!.nodes.find((item) => item.id.value === "other-frame"));
    const { document, root } = pasteAcross(source, target, ["board"], { sourcePage: "page", targetPage: "p2" });
    expect(resourcesOf(document)).toBe(before);
    expect(canonicalJson(document.manifest.pages[0])).toBe(p1Before);
    expect(canonicalJson(document.manifest.pages[1]!.nodes.find((item) => item.id.value === "other-frame"))).toBe(otherBefore);
    const sourcePage = source.manifest.pages[0]!;
    const pastedPage = document.manifest.pages.find((item) => item.id.value === "p2")!;
    expect(pastedPage.ordered_root_ids.map((id) => id.value)).toContain(root.id.value);
    const sourceNames = subtreeNodes(sourcePage, "board");
    const pastedNames = subtreeNodes(pastedPage, root.id.value);
    expect([...pastedNames.values()].sort()).toEqual([...sourceNames.values()].sort());
    const sourceById = new Map(sourcePage.nodes.map((item) => [item.id.value, item]));
    const pastedById = new Map(pastedPage.nodes.map((item) => [item.id.value, item]));
    for (const [oldId, name] of sourceNames) {
      const oldNode = sourceById.get(oldId)!;
      const newNode = [...pastedById.values()].find((item) => item.name === name)!;
      expect(comparableNode(newNode, pastedNames)).toEqual(comparableNode(oldNode, sourceNames));
    }
    // Tokens, styles and components referenced by the copies keep the same ids; only layer ids are fresh.
    expect(root.id.value).not.toBe("board");
    expect(root.children.map((id) => id.value)).not.toContain("box");
  });

  it("a second copy on the same page adds no second variables, styles or components", () => {
    const { source, target } = sameProjectFixture();
    const before = resourcesOf(target);
    const first = pasteAcross(source, target, ["board"], { sourcePage: "page", targetPage: "p2" });
    expect(resourcesOf(first.document)).toBe(before);
    const second = pasteAcross(source, first.document, ["board"], { sourcePage: "page", targetPage: "p2" });
    expect(resourcesOf(second.document)).toBe(before);
    const page = second.document.manifest.pages.find((item) => item.id.value === "p2")!;
    expect(page.nodes.filter((item) => item.name === "Board")).toHaveLength(2);
    expect(second.root.id.value).not.toBe(first.root.id.value);
  });
});

// --- Part 3: seeded random designs -----------------------------------------------------------------------------
function seeded32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

function randomId(next: () => number, prefix: string): Id {
  const first = next().toString(16).padStart(8, "0");
  const second = next().toString(16).padStart(8, "0");
  return parseId(`${prefix}-${first}${second}`);
}

function randomDesign(next: () => number, index: number, label: string): { source: Document; layerCount: number; componentCount: number; setCount: number; selected: string[] } {
  const rnd = (max: number) => next() % max;
  const pick = <T>(items: readonly T[]): T => items[rnd(items.length)]!;
  const hex = () => "#" + [0, 0, 0].map(() => (next() & 255).toString(16).padStart(2, "0")).join("");
  const layerCount = 3 + rnd(38);
  const componentCount = rnd(5);
  const collectionId = randomId(next, "col");
  const dayMode = randomId(next, "mode").value;
  const nightMode = randomId(next, "mode").value;
  const collection: TokenCollection = {
    id: collectionId,
    name: `${label} Theme`,
    description: `${label} theme modes`,
    modes: [{ id: dayMode, name: "Day" }, { id: nightMode, name: "Night" }],
    default_mode: dayMode,
  };
  const brandId = randomId(next, "tok");
  const inkId = randomId(next, "tok");
  const surfaceId = randomId(next, "tok");
  const widthId = randomId(next, "tok");
  const titleId = randomId(next, "tok");
  const tokens: Token[] = [
    colorToken(brandId.value, `${label} Brand`, hex()),
    colorToken(inkId.value, `${label} Ink`, "#112233", { alias: brandId }),
    colorToken(surfaceId.value, `${label} Surface`, hex(), {
      collection: collectionId,
      mode_values: { [nightMode]: { alias: brandId.value } },
      description: `${label} surface token`,
    }) as unknown as Token,
    numberToken(widthId.value, `${label} Width`, 1 + rnd(8)),
    typographyToken(titleId.value, `${label} Title`, 12 + rnd(20)),
  ];
  const styles: SavedStyle[] = [];
  const styleIds: Id[] = [];
  const styleCount = 1 + rnd(3);
  for (let s = 0; s < styleCount; s += 1) {
    const id = randomId(next, "sty");
    styleIds.push(id);
    const fillId = randomId(next, "fill").value;
    if (s % 2 === 0) {
      styles.push({
        id,
        name: `${label} Look ${s}`,
        description: `${label} look description ${s}`,
        kind: "appearance",
        fills: [fill(fillId, black, { color_token: pick([brandId.value, inkId.value, surfaceId.value]) })],
        ...(rnd(2) === 0 ? { strokes: [stroke(`st-${id.value}`, { color_token: brandId.value, width_token: widthId.value })] } : {}),
      });
    } else {
      styles.push({
        id,
        name: `${label} Effect ${s}`,
        kind: "effects",
        shadows: [{ ...shadow(`sh-${id.value}`), color_token: pick([brandId.value, surfaceId.value]) } as unknown as ShadowEffect],
      } as SavedStyle);
    }
  }
  const appearanceStyles = styles.filter((style) => style.kind === "appearance");
  const effectStyles = styles.filter((style) => style.kind === "effects");
  const components: Component[] = [];
  const compIds: Id[] = [];
  const labelIds: string[] = [];
  for (let c = 0; c < componentCount; c += 1) {
    const compId = randomId(next, "comp");
    compIds.push(compId);
    const rootId = randomId(next, "cr").value;
    const labelId = randomId(next, "cl").value;
    labelIds.push(labelId);
    const nestedId = randomId(next, "cn").value;
    const labelNode = node(labelId, "text", rootId, {
      name: `${label} Label ${c}`,
      text: { characters: `${label} Label ${c}`, font_size: 12 + rnd(8), font_id: PINNED_FONT_ID },
    });
    const nested = c > 0
      ? node(nestedId, "instance", rootId, {
        name: `${label} Nested ${c}`,
        component_ref: compIds[c - 1]!,
        overrides: { [`${labelIds[c - 1]!}.text.characters`]: `${label} nested ${c}` },
      })
      : undefined;
    const root = frame(rootId, nested ? [labelId, nestedId] : [labelId], {
      name: `${label} Component ${c}`,
      geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      layout: { kind: "row", gap: rnd(8), padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const component = simpleComponent(compId.value, `${label} Component ${c}`, nested ? [root, labelNode, nested] : [root, labelNode], {
      overrides_whitelist: [`${labelId}.text.characters`],
      properties: [{ id: randomId(next, "prop").value, name: "Text", type: "text", default: "Default", targets: [`${labelId}.text.characters`] }],
    });
    component.root_node_id = parseId(rootId);
    components.push(component);
  }
  const componentSets: ComponentSet[] = [];
  for (let c = 0; c + 1 < componentCount; c += 2) {
    componentSets.push({
      id: randomId(next, "set"),
      name: `${label} Set ${c}`,
      axes: [{ name: "State", values: ["A", "B"] }],
      members: [
        { component_id: compIds[c]!, values: ["A"] },
        { component_id: compIds[c + 1]!, values: ["B"] },
      ],
    });
  }
  const breakpointId = randomId(next, "bp");
  const nodes: Node[] = [];
  const roots: Node[] = [];
  const rootCount = 1 + rnd(Math.min(3, layerCount - 1));
  const bindings = (): Extra => {
    const out: Extra = {};
    if (rnd(3) !== 0) out.fill = pick([brandId, inkId, surfaceId]);
    if (rnd(2) === 0) out.gap = widthId;
    if (rnd(2) === 0) out.radius = widthId;
    return Object.keys(out).length > 0 ? { token_bindings: out } : {};
  };
  const decorations = (kind: "frame" | "rect" | "text"): Extra => {
    const out: Extra = {};
    if (rnd(2) === 0) out.modes = { [collectionId.value]: pick([dayMode, nightMode]) };
    if (kind !== "text" && rnd(2) === 0 && appearanceStyles.length > 0) out.style = pick(appearanceStyles).id.value;
    if (kind !== "text" && rnd(3) === 0 && effectStyles.length > 0) out.effect_style = pick(effectStyles).id.value;
    if (kind !== "text" && rnd(3) === 0) out.width_overrides = [{ range_ids: [breakpointId], set: { visible: false } }];
    return out;
  };
  for (let r = 0; r < rootCount; r += 1) {
    const id = randomId(next, "root").value;
    const created = frame(id, [], {
      name: `${label} Frame ${r}`,
      geometry: { x: rnd(500), y: rnd(400), width: 100 + rnd(300), height: 80 + rnd(200), rotation: rnd(2) === 0 ? 15 : 0 },
      layout: rnd(2) === 0
        ? { kind: "row", gap: rnd(16), padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }
        : { kind: "none" },
      visible: rnd(5) !== 0,
      locked: false,
      ...bindings(),
      ...decorations("frame"),
      ...(rnd(2) === 0 ? { baseline_grid: { offset: rnd(4), step: 8, visible: true, typography_token_id: titleId } } : {}),
      ...(rnd(3) === 0 ? { surface: { fills: [fill(randomId(next, "fill").value, black, { color_token: pick([brandId.value, surfaceId.value]) })], corners: { radii: [2, 2, 2, 2], smooth: 0, proportion_lock: false } } } : {}),
    });
    roots.push(created);
    nodes.push(created);
  }
  const frames: Node[] = [...roots];
  for (let i = rootCount; i < layerCount; i += 1) {
    const parent = pick(frames);
    let kind: Node["kind"];
    if (i === rootCount && componentCount > 0) kind = "instance";
    else {
      const roll = rnd(10);
      if (roll < 2 && frames.length < 4) kind = "frame";
      else if (roll < 5) kind = "rect";
      else if (roll < 8) kind = "text";
      else kind = componentCount > 0 ? "instance" : "rect";
    }
    const id = randomId(next, "node").value;
    const base: Extra = {
      name: `${label} ${kind === "instance" ? "Instance" : kind === "text" ? "Text" : kind === "frame" ? "Frame" : "Rect"} ${i}`,
      geometry: { x: rnd(300), y: rnd(200), width: 20 + rnd(180), height: 16 + rnd(120), rotation: rnd(5) === 0 ? 10 : 0 },
      visible: rnd(5) !== 0,
      locked: kind === "frame" ? false : rnd(9) === 0,
    };
    let created: Node;
    if (kind === "instance") {
      const comp = i === rootCount ? componentCount - 1 : rnd(componentCount);
      const overrides: Extra = { [`${labelIds[comp]!}.text.characters`]: `${label} changed ${i}` };
      if (comp > 0) overrides[`${components[comp]!.nodes.find((item) => item.kind === "instance")!.id.value}/${labelIds[comp - 1]!}.text.characters`] = `${label} nested change ${i}`;
      created = node(id, "instance", parent.id.value, {
        ...base,
        component_ref: compIds[comp]!,
        overrides,
        ...(rnd(3) === 0 ? { own_size: [rnd(2) === 0, rnd(2) === 0] } : {}),
      });
    } else if (kind === "text") {
      created = node(id, "text", parent.id.value, {
        ...base,
        ...bindings(),
        ...decorations("text"),
        text: {
          characters: `${label} Words ${i}${rnd(3) === 0 ? "\nSecond line" : ""}`,
          font_size: 10 + rnd(20),
          font_id: PINNED_FONT_ID,
          ...(rnd(2) === 0 ? { align: pick(["left", "center", "right"]) } : {}),
          line_height: 14 + rnd(20),
          ...(rnd(4) === 0 ? { language: pick(["ja", "zh-Hans", "ko"]) } : {}),
          ...(rnd(5) === 0 ? { letter_spacing: rnd(3) } : {}),
          ...(rnd(5) === 0 ? { wrap: pick(["pretty", "balance"]) } : {}),
          ...(rnd(5) === 0 ? { runs: [{ start: 0, end: 3, font_weight: 700 }] } : {}),
        },
      });
    } else if (kind === "frame") {
      created = node(id, "frame", parent.id.value, {
        ...base,
        layout: { kind: "row", gap: rnd(12), padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
        ...bindings(),
        ...decorations("frame"),
      });
      frames.push(created);
    } else {
      created = node(id, "rect", parent.id.value, {
        ...base,
        ...bindings(),
        ...decorations("rect"),
        ...(rnd(3) === 0
          ? { surface: { fills: [fill(randomId(next, "fill").value, black, { color_token: pick([brandId.value, inkId.value, surfaceId.value]) })], strokes: [stroke(`s-${id}`, { color_token: brandId.value, width_token: widthId.value })] } }
          : {}),
      });
    }
    parent.children.push(parseId(id));
    nodes.push(created);
  }
  const source = documentOf(`design-${index}`, {
    tokens,
    components,
    styles,
    token_collections: [collection],
    ...(componentSets.length > 0 ? { component_sets: componentSets } : {}),
  }, nodes, {
    breakpoints: [{ id: breakpointId, name: `${label} Tablet`, min_width: 600, max_width: 900 }],
  });
  return { source, layerCount: nodes.length, componentCount, setCount: componentSets.length, selected: roots.map((root) => root.id.value) };
}

function changedCopy(next: () => number, source: Document): Document {
  const target = JSON.parse(JSON.stringify(source)) as Document;
  target.manifest.document_id = randomId(next, "doc");
  target.manifest.project_id = randomId(next, "proj");
  target.manifest.title = `${source.manifest.title} changed`;
  const page = target.manifest.pages[0]!;
  page.name = `${page.name} changed`;
  const brand = target.tokens[0] as unknown as { name: string; value: string };
  const oldBrand = brand.value;
  brand.name = `${brand.name} changed`;
  do {
    brand.value = "#" + [0, 0, 0].map(() => (next() & 255).toString(16).padStart(2, "0")).join("");
  } while (brand.value === oldBrand || !/^#[0-9a-f]{6}$/.test(brand.value));
  (target.tokens[3] as unknown as { name: string; value: number }).name += " changed";
  (target.tokens[3] as unknown as { value: number }).value += 1;
  const title = target.tokens[4] as unknown as { name: string; value: Record<string, unknown> };
  title.name += " changed";
  title.value = { ...title.value, font_size: Number(title.value.font_size) + 1, line_height: Number(title.value.line_height) + 1 };
  const collection = target.token_collections![0]!;
  collection.name += " changed";
  collection.description = `${collection.description ?? ""} changed`;
  const style0 = target.styles![0] as unknown as { name: string; description?: string; fills?: Array<{ opacity: number }> };
  style0.name += " changed";
  style0.description = `${style0.description ?? ""} changed`;
  if (style0.fills?.[0]) style0.fills[0].opacity = 0.5;
  if (target.components.length > 0) {
    const component = target.components[0]!;
    component.name += " changed";
    const label = component.nodes.find((item) => item.kind === "text");
    if (label?.text) label.text.characters = `${String(label.text.characters)} changed`;
  }
  if (target.component_sets?.length) target.component_sets[0]!.name += " changed";
  const firstRoot = page.nodes.find((item) => !item.parent_id);
  if (firstRoot) firstRoot.name += " changed";
  const firstRect = page.nodes.find((item) => item.kind === "rect");
  if (firstRect) firstRect.opacity = 0.5;
  return target;
}

function danglingReferences(document: Document): string[] {
  const problems: string[] = [];
  const tokenIds = new Set(document.tokens.map((token) => token.id.value));
  const styleIds = new Set((document.styles ?? []).map((style) => style.id.value));
  const componentIds = new Set(document.components.map((component) => component.id.value));
  const collections = new Map((document.token_collections ?? []).map((collection) => [collection.id.value, collection]));
  const breakpointIds = new Set((document.manifest.breakpoints ?? []).map((range) => range.id.value));
  const token = (id: string | undefined, where: string) => {
    if (id !== undefined && !tokenIds.has(id)) problems.push(`${where} token ${id} is missing`);
  };
  const tokenFields = (value: unknown, where: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, at) => tokenFields(item, `${where}[${at}]`));
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    for (const key of ["color_token", "width_token", "token_id"]) {
      if (typeof record[key] === "string") token(record[key] as string, `${where}.${key}`);
    }
    for (const [key, item] of Object.entries(record)) {
      if (key !== "color_token" && key !== "width_token" && item && typeof item === "object") tokenFields(item, `${where}.${key}`);
    }
  };
  for (const page of document.manifest.pages) {
    const pageIds = new Set(page.nodes.map((item) => item.id.value));
    for (const layer of page.nodes) {
      const where = `page ${page.id.value} layer ${layer.id.value}`;
      if (layer.parent_id && !pageIds.has(layer.parent_id.value)) problems.push(`${where} parent ${layer.parent_id.value} is missing`);
      for (const child of layer.children) {
        if (!pageIds.has(child.value)) problems.push(`${where} child ${child.value} is missing`);
      }
      if (layer.component_ref && !componentIds.has(layer.component_ref.value)) problems.push(`${where} component ${layer.component_ref.value} is missing`);
      if (layer.style && !styleIds.has(layer.style)) problems.push(`${where} style ${layer.style} is missing`);
      if (layer.effect_style && !styleIds.has(layer.effect_style)) problems.push(`${where} effect style ${layer.effect_style} is missing`);
      for (const [property, binding] of Object.entries(layer.token_bindings ?? {})) {
        if (binding) token(binding.value, `${where} token_bindings.${property}`);
      }
      const gridToken = layer.baseline_grid?.typography_token_id;
      if (gridToken) token(gridToken.value, `${where} baseline_grid`);
      for (const [collectionId, modeId] of Object.entries(layer.modes ?? {})) {
        const collection = collections.get(collectionId);
        if (!collection) problems.push(`${where} mode collection ${collectionId} is missing`);
        else if (collection.modes && !collection.modes.some((mode) => mode.id === modeId)) {
          problems.push(`${where} mode ${modeId} is missing in collection ${collectionId}`);
        }
      }
      for (const override of layer.width_overrides ?? []) {
        for (const range of override.range_ids) {
          if (!breakpointIds.has(range.value)) problems.push(`${where} width range ${range.value} is missing`);
        }
      }
      tokenFields(layer.surface, `${where}.surface`);
      const maskId = layer.surface?.mask?.mask_id;
      if (maskId !== undefined && !pageIds.has(maskId)) problems.push(`${where} mask ${maskId} is missing`);
      for (const argument of layer.surface?.boolean?.argument_ids ?? []) {
        if (!pageIds.has(argument)) problems.push(`${where} boolean argument ${argument} is missing`);
      }
    }
  }
  for (const component of document.components) {
    const componentIdsIn = new Set(component.nodes.map((item) => item.id.value));
    if (!componentIdsIn.has(component.root_node_id.value)) problems.push(`component ${component.id.value} root is missing`);
    for (const layer of component.nodes) {
      const where = `component ${component.id.value} layer ${layer.id.value}`;
      if (layer.parent_id && !componentIdsIn.has(layer.parent_id.value)) problems.push(`${where} parent ${layer.parent_id.value} is missing`);
      for (const child of layer.children) {
        if (!componentIdsIn.has(child.value)) problems.push(`${where} child ${child.value} is missing`);
      }
      if (layer.component_ref && !componentIds.has(layer.component_ref.value)) problems.push(`${where} component ${layer.component_ref.value} is missing`);
      if (layer.style && !styleIds.has(layer.style)) problems.push(`${where} style ${layer.style} is missing`);
      if (layer.effect_style && !styleIds.has(layer.effect_style)) problems.push(`${where} effect style ${layer.effect_style} is missing`);
      for (const [property, binding] of Object.entries(layer.token_bindings ?? {})) {
        if (binding) token(binding.value, `${where} token_bindings.${property}`);
      }
      tokenFields(layer.surface, `${where}.surface`);
    }
    for (const slot of component.slots ?? []) {
      if (!componentIdsIn.has(slot.node_id.value)) problems.push(`component ${component.id.value} slot node ${slot.node_id.value} is missing`);
      for (const allowed of slot.allowed_components ?? []) {
        if (!componentIds.has(allowed.value)) problems.push(`component ${component.id.value} slot allowed ${allowed.value} is missing`);
      }
      for (const preferred of slot.preferred ?? []) {
        if (!componentIds.has(preferred.value)) problems.push(`component ${component.id.value} slot preferred ${preferred.value} is missing`);
      }
    }
    for (const property of component.properties ?? []) {
      if (property.type !== "instance") continue;
      for (const id of [property.default, ...(property.preferred ?? [])]) {
        if (typeof id === "string" && !componentIds.has(id)) problems.push(`component ${component.id.value} property ${property.name} names component ${id} that is missing`);
      }
    }
    const replacement = component.deprecation?.replacement_id;
    if (replacement && !componentIds.has(replacement.value)) problems.push(`component ${component.id.value} replacement ${replacement.value} is missing`);
  }
  for (const set of document.component_sets ?? []) {
    for (const member of set.members) {
      if (!componentIds.has(member.component_id.value)) problems.push(`set ${set.id.value} member ${member.component_id.value} is missing`);
    }
  }
  for (const tokenValue of document.tokens) {
    const where = `token ${tokenValue.id.value}`;
    if (tokenValue.alias) token(tokenValue.alias.value, `${where}.alias`);
    if (tokenValue.collection) {
      const collection = collections.get(tokenValue.collection.value);
      if (!collection) problems.push(`${where} collection ${tokenValue.collection.value} is missing`);
      else {
        for (const modeId of Object.keys(tokenValue.mode_values ?? {})) {
          if (collection.modes && !collection.modes.some((mode) => mode.id === modeId)) {
            problems.push(`${where} mode value ${modeId} is missing in collection ${collection.id.value}`);
          }
        }
      }
    }
    for (const [mode, entry] of Object.entries(tokenValue.mode_values ?? {})) tokenFields(entry, `${where}.mode_values.${mode}`);
    for (const [mode, entry] of Object.entries(tokenValue.modes ?? {})) tokenFields(entry, `${where}.modes.${mode}`);
  }
  for (const style of document.styles ?? []) tokenFields(style, `style ${style.id.value}`);
  return problems;
}

function stableDocument(document: Document): string {
  const { revision: _revision, updated_at: _updatedAt, ...manifest } = document.manifest;
  return canonicalJson({ ...document, manifest });
}

describe("Part 3: 200 seeded random designs", () => {
  function checkPaste(
    tag: string,
    source: Document,
    target: Document,
    selected: string[],
    firstChoice: "use-existing" | null,
    nextId: () => Id,
  ): void {
    const sourceValid = validateStrict(source);
    if (!sourceValid.ok) throw new Error(`${tag}: source is not valid: ${sourceValid.error.message}`);
    const targetValid = validateStrict(target);
    if (!targetValid.ok) throw new Error(`${tag}: target is not valid: ${targetValid.error.message}`);
    const payload = serializeClipboard(source, "page", selected);
    const choiceFor = (choice: "use-existing") =>
      Object.fromEntries(payload.components.map((component) => [component.id.value, choice]));
    const before = stableDocument(target);
    const store = new DocumentStore({ document: target });
    const firstPlan = planClipboardPaste({
      document: store.getDocument(),
      pageId: "page",
      payload,
      idFactory: nextId,
      ...(firstChoice ? { componentChoices: choiceFor(firstChoice) } : {}),
      targetAssetHashes: [],
    });
    if (!firstPlan.ok) throw new Error(`${tag}: first paste refused: ${firstPlan.code}: ${firstPlan.message}`);
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: firstPlan.operations });
    if (!applied.ok) throw new Error(`${tag}: first paste not accepted: ${applied.error.message}`);
    const afterFirst = store.getDocument();
    const firstValid = validateStrict(afterFirst);
    if (!firstValid.ok) throw new Error(`${tag}: result is not valid: ${firstValid.error.message}`);
    expect(danglingReferences(afterFirst)).toEqual([]);
    const resources = resourcesOf(afterFirst);
    const beforeSecond = stableDocument(afterFirst);
    const secondPlan = planClipboardPaste({
      document: afterFirst,
      pageId: "page",
      payload,
      idFactory: nextId,
      componentChoices: choiceFor("use-existing"),
      targetAssetHashes: [],
    });
    if (!secondPlan.ok) throw new Error(`${tag}: second paste refused: ${secondPlan.code}: ${secondPlan.message}`);
    const secondStore = new DocumentStore({ document: afterFirst });
    const secondApplied = secondStore.applyBatch({ expected_revision: secondStore.getRevision(), operations: secondPlan.operations });
    if (!secondApplied.ok) throw new Error(`${tag}: second paste not accepted: ${secondApplied.error.message}`);
    const afterSecond = secondStore.getDocument();
    const secondValid = validateStrict(afterSecond);
    if (!secondValid.ok) throw new Error(`${tag}: second result is not valid: ${secondValid.error.message}`);
    expect(danglingReferences(afterSecond)).toEqual([]);
    expect(resourcesOf(afterSecond)).toBe(resources);
    const undoneSecond = secondStore.undo();
    if (!undoneSecond.ok) throw new Error(`${tag}: second undo failed: ${undoneSecond.error.message}`);
    expect(stableDocument(secondStore.getDocument())).toBe(beforeSecond);
    const undoneFirst = store.undo();
    if (!undoneFirst.ok) throw new Error(`${tag}: first undo failed: ${undoneFirst.error.message}`);
    expect(stableDocument(store.getDocument())).toBe(before);
  }

  it("200 designs: random ids differ between source and target", { timeout: 25_000 }, () => {
    const next = seeded32(0xc0ffee01);
    let idCounter = 0;
    const nextId = (): Id => ({ value: `id-${idCounter++}` });
    let layerTotal = 0;
    let componentTotal = 0;
    let setTotal = 0;
    for (let i = 0; i < 200; i += 1) {
      const design = randomDesign(next, i, "Source");
      const other = randomDesign(next, i + 5000, "Other");
      layerTotal += design.layerCount;
      componentTotal += design.componentCount;
      setTotal += design.setCount;
      checkPaste(`random ${i}`, design.source, other.source, design.selected, null, nextId);
    }
    expect(layerTotal).toBeGreaterThanOrEqual(600);
    expect(layerTotal).toBeLessThanOrEqual(8000);
    expect(componentTotal).toBeGreaterThan(0);
    expect(setTotal).toBeGreaterThan(0);
  });

  it("200 designs: target is a changed copy of the source, with the same ids", { timeout: 25_000 }, () => {
    const next = seeded32(0x1234abcd);
    let idCounter = 100_000;
    const nextId = (): Id => ({ value: `id-${idCounter++}` });
    let layerTotal = 0;
    let componentTotal = 0;
    let setTotal = 0;
    for (let i = 0; i < 200; i += 1) {
      const design = randomDesign(next, i + 10_000, "Source");
      const target = changedCopy(next, design.source);
      layerTotal += design.layerCount;
      componentTotal += design.componentCount;
      setTotal += design.setCount;
      checkPaste(`changed ${i}`, design.source, target, design.selected, "use-existing", nextId);
    }
    expect(layerTotal).toBeGreaterThanOrEqual(600);
    expect(layerTotal).toBeLessThanOrEqual(8000);
    expect(componentTotal).toBeGreaterThan(0);
    expect(setTotal).toBeGreaterThan(0);
  });
});

// --- Last round: fields left uncovered -------------------------------------------------------------------------
function pageNodeCalled(page: Page, name: string): Node {
  const found = page.nodes.find((item) => item.name === name);
  if (!found) throw new Error(`no layer named ${name} on page ${page.id.value}`);
  return found;
}

// --- ComponentSet.width_axis and state keys, ComponentProperty.options, Node.variant ---------------------------
function setFieldsFixture() {
  const small = simpleComponent("small", "Small");
  const large = simpleComponent("large", "Large");
  const family: ComponentSet = {
    id: parseId("family"),
    name: "Family",
    axes: [
      { name: "Tone", states: { focus: "Focus", pressed: "Pressed", disabled: "Disabled", hover: "Hover" }, values: ["Primary", "Hover", "Focus", "Pressed", "Disabled"] },
      { name: "Size", values: ["Small", "Large"] },
    ],
    width_axis: "Size",
    members: [
      { component_id: parseId("small"), values: ["Primary", "Small"] },
      { component_id: parseId("large"), values: ["Primary", "Large"] },
    ],
  } as unknown as ComponentSet;
  const card = simpleComponent(
    "card",
    "Card",
    [
      frame("card-root", ["label"]),
      node("label", "text", "card-root", { name: "Label", text: { characters: "Calm", font_size: 14, font_id: PINNED_FONT_ID } }),
    ],
    {
      overrides_whitelist: ["label.text.characters"],
      properties: [
        { id: "mood", name: "Mood", type: "select", default: "calm", options: ["calm", "bold"], targets: ["label.text.characters"] },
      ],
    },
  );
  const button = simpleComponent("button", "Button", [frame("button-root", [])], {
    variant_axes: [{ name: "tone", values: ["base", "tint"], default_value: "base" }],
    variants: [
      { combination: { tone: "base" }, properties: {} },
      { combination: { tone: "tint" }, properties: {} },
    ],
  });
  const source = documentOf(
    "set-source",
    { tokens: [], components: [small, large, card, button], component_sets: [family] },
    [
      node("inst-small", "instance", null, { name: "Small Instance", component_ref: parseId("small") }),
      node("inst-card", "instance", null, { name: "Card Instance", component_ref: parseId("card") }),
      node("inst-variant", "instance", null, { name: "Variant Instance", component_ref: parseId("button"), variant: { tone: "tint" } }),
    ],
  );
  return { source, family, card, button };
}

function setFieldsTarget(): Document {
  const small = simpleComponent("small", "Target Small");
  const large = simpleComponent("large", "Target Large");
  const family: ComponentSet = {
    id: parseId("family"),
    name: "Target Family",
    axes: [
      { name: "Tone", states: { focus: "Focus" }, values: ["Primary", "Focus"] },
      { name: "Density", values: ["Narrow", "Wide"] },
    ],
    width_axis: "Density",
    members: [
      { component_id: parseId("small"), values: ["Primary", "Narrow"] },
      { component_id: parseId("large"), values: ["Primary", "Wide"] },
    ],
  } as unknown as ComponentSet;
  const card = simpleComponent(
    "card",
    "Target Card",
    [
      frame("card-root", ["label"]),
      node("label", "text", "card-root", { name: "Target Label", text: { characters: "Quiet", font_size: 14, font_id: PINNED_FONT_ID } }),
    ],
    {
      overrides_whitelist: ["label.text.characters"],
      properties: [
        { id: "mood", name: "Mood", type: "select", default: "quiet", options: ["quiet", "flat"], targets: ["label.text.characters"] },
      ],
    },
  );
  const button = simpleComponent("button", "Target Button", [frame("button-root", [])], {
    variant_axes: [{ name: "tone", values: ["base"], default_value: "base" }],
    variants: [{ combination: { tone: "base" }, properties: {} }],
  });
  return documentOf(
    "set-target",
    { tokens: [], components: [small, large, card, button], component_sets: [family] },
    [frame("target-main", [], { name: "Target Main" })],
  );
}

describe("ComponentSet.width_axis and states, ComponentProperty.options, Node.variant", () => {
  it("across two projects with different ids: copied set, property options and variant equal the source, not the target with the same ids", () => {
    const { source, family, button } = setFieldsFixture();
    const target = setFieldsTarget();
    const targetSetBefore = canonicalJson(byId(target.component_sets, "family"));
    const targetCardOptions = byId(target.components, "card")!.properties?.find((item) => item.name === "Mood")?.options;
    const { document } = pasteAcross(source, target, ["inst-small", "inst-card", "inst-variant"]);
    const copiedSmall = componentOfPageNode(document, nodeNamed(document, "Small Instance"));
    const copiedSet = document.component_sets!.find((item) => item.members.some((member) => member.component_id.value === copiedSmall.id.value))!;
    expect(copiedSet.width_axis).toBe("Size");
    expect(copiedSet.axes).toEqual(family.axes);
    expect(copiedSet.members.map((member) => member.values)).toEqual(family.members.map((member) => member.values));
    for (const member of copiedSet.members) expect(byId(document.components, member.component_id.value)).toBeDefined();
    const copiedCard = componentOfPageNode(document, nodeNamed(document, "Card Instance"));
    expect(copiedCard.properties?.find((item) => item.name === "Mood")?.options).toEqual(["calm", "bold"]);
    const copiedButton = componentOfPageNode(document, nodeNamed(document, "Variant Instance"));
    expect(copiedButton.variant_axes).toEqual(button.variant_axes);
    expect(nodeNamed(document, "Variant Instance").variant).toEqual({ tone: "tint" });
    expect(canonicalJson(byId(document.component_sets, "family"))).toBe(targetSetBefore);
    expect(byId(document.components, "card")!.properties?.find((item) => item.name === "Mood")?.options).toEqual(targetCardOptions);
  });

  it("into the same project, another page: adds no resources and keeps the copied set fields, property options and variant equal", () => {
    const { source, family } = setFieldsFixture();
    const p1 = source.manifest.pages[0]!;
    const p2 = pageOf("p2", [frame("other-frame", [], { name: "Other Page Frame" })], { name: "Second Page" });
    const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [p1, p2] } })) as Document;
    const before = resourcesOf(target);
    const { document } = pasteAcross(source, target, ["inst-small", "inst-card", "inst-variant"], { sourcePage: "page", targetPage: "p2" });
    const page2 = document.manifest.pages.find((item) => item.id.value === "p2")!;
    expect(resourcesOf(document)).toBe(before);
    expect(pageNodeCalled(page2, "Small Instance").component_ref?.value).toBe("small");
    expect(pageNodeCalled(page2, "Card Instance").component_ref?.value).toBe("card");
    expect(pageNodeCalled(page2, "Variant Instance").component_ref?.value).toBe("button");
    expect(pageNodeCalled(page2, "Variant Instance").variant).toEqual({ tone: "tint" });
    expect(byId(document.component_sets, "family")!.width_axis).toBe("Size");
    expect(byId(document.component_sets, "family")!.axes).toEqual(family.axes);
    const card = componentOfPageNode(document, pageNodeCalled(page2, "Card Instance"));
    expect(card.properties?.find((item) => item.name === "Mood")?.options).toEqual(["calm", "bold"]);
  });

  it("into a new empty project: the copied set keeps width_axis and all state keys, the property keeps options, and the variant stays", () => {
    const { source, family, button } = setFieldsFixture();
    const target = documentOf("set-empty", { tokens: [], components: [] });
    const { document } = pasteAcross(source, target, ["inst-small", "inst-card", "inst-variant"]);
    const page = document.manifest.pages[0]!;
    const copiedSmall = componentOfPageNode(document, pageNodeCalled(page, "Small Instance"));
    const copiedSet = document.component_sets!.find((item) => item.members.some((member) => member.component_id.value === copiedSmall.id.value))!;
    expect(copiedSet.width_axis).toBe("Size");
    expect(copiedSet.axes).toEqual(family.axes);
    const copiedCard = componentOfPageNode(document, pageNodeCalled(page, "Card Instance"));
    expect(copiedCard.properties?.find((item) => item.name === "Mood")?.options).toEqual(["calm", "bold"]);
    const copiedButton = componentOfPageNode(document, pageNodeCalled(page, "Variant Instance"));
    expect(copiedButton.variant_axes).toEqual(button.variant_axes);
    expect(pageNodeCalled(page, "Variant Instance").variant).toEqual({ tone: "tint" });
  });
});

// --- Page.modes and ProjectFont.source kind file ----------------------------------------------------------------
function pageModesFixture(): Document {
  const collection: TokenCollection = {
    id: parseId("theme"),
    name: "Theme",
    modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }],
    default_mode: "day",
  } as unknown as TokenCollection;
  const source = documentOf("modes-source", { tokens: [], components: [], token_collections: [collection] }, [
    node("layer", "rect", null, { name: "Mode Layer" }),
  ]);
  (source.manifest.pages[0] as Page).modes = { theme: "night" };
  return source;
}

describe("Page.modes across a paste", () => {
  it("across two projects with different ids: the target page keeps its own modes and the source page keeps its own", () => {
    const source = pageModesFixture();
    const target = documentOf("modes-target", {
      tokens: [],
      components: [],
      token_collections: [{ ...source.token_collections![0]!, name: "Other Theme" }],
    });
    (target.manifest.pages[0] as Page).modes = { theme: "day" };
    const { document } = pasteAcross(source, target, ["layer"]);
    expect(document.manifest.pages[0]!.modes).toEqual({ theme: "day" });
    expect(source.manifest.pages[0]!.modes).toEqual({ theme: "night" });
  });

  it("into the same project, another page: each page keeps its own modes", () => {
    const source = pageModesFixture();
    const p1 = source.manifest.pages[0]!;
    const p2 = pageOf("p2", [frame("other-frame", [], { name: "Other Page Frame" })], { name: "Second Page", modes: { theme: "day" } });
    const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [p1, p2] } })) as Document;
    const { document } = pasteAcross(source, target, ["layer"], { sourcePage: "page", targetPage: "p2" });
    expect(document.manifest.pages.find((item) => item.id.value === "page")!.modes).toEqual({ theme: "night" });
    expect(document.manifest.pages.find((item) => item.id.value === "p2")!.modes).toEqual({ theme: "day" });
  });

  it("into a new empty project: the pasted page has no modes", () => {
    const source = pageModesFixture();
    const target = documentOf("modes-empty", { tokens: [], components: [] });
    const { document } = pasteAcross(source, target, ["layer"]);
    expect(validateStrict(document).ok).toBe(true);
    expect(document.manifest.pages[0]!.modes).toBeUndefined();
  });
});

function fileFontFixture() {
  const face = projectFaceId(fontSha, 400);
  const fileFont: ProjectFont = {
    sha256: fontSha,
    family: "Box File",
    name: "box-file.ttf",
    weight: 400,
    license: LICENSE_NOT_STATED,
    source: { kind: "file" },
  };
  const source = documentOf("font-file-source", { tokens: [], components: [], fonts: [fileFont] }, [
    node("words", "text", null, { name: "Words", text: { characters: "A", font_size: 14, font_id: face } }),
  ]);
  return { source, fileFont, face };
}

describe("ProjectFont.source with kind file across a paste", () => {
  it("across two projects with different ids: brings the file font entry equal and keeps the target font", () => {
    const { source, fileFont } = fileFontFixture();
    const otherSha = "e".repeat(64);
    const otherFont: ProjectFont = {
      sha256: otherSha,
      family: "Other Sans",
      name: "other.ttf",
      weight: 400,
      license: LICENSE_NOT_STATED,
      source: { kind: "file" },
    };
    const target = documentOf("font-file-target", { tokens: [], components: [], fonts: [otherFont] });
    const { document } = pasteAcross(source, target, ["words"], { assets: { [fontSha]: fontAsset } });
    expect(document.fonts!.find((item) => item.sha256 === fontSha)).toEqual(fileFont);
    expect(document.fonts!.find((item) => item.sha256 === otherSha)).toEqual(otherFont);
    expect(pageNodeCalled(document.manifest.pages[0]!, "Words").text?.font_id).toBe(projectFaceId(fontSha, 400));
  });

  it("into the same project, another page: adds no font and the copied text keeps the file font face", () => {
    const { source, fileFont, face } = fileFontFixture();
    const p1 = source.manifest.pages[0]!;
    const p2 = pageOf("p2", [frame("other-frame", [], { name: "Other Page Frame" })], { name: "Second Page" });
    const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [p1, p2] } })) as Document;
    const before = resourcesOf(target);
    const { document } = pasteAcross(source, target, ["words"], { sourcePage: "page", targetPage: "p2" });
    const page2 = document.manifest.pages.find((item) => item.id.value === "p2")!;
    expect(resourcesOf(document)).toBe(before);
    expect(pageNodeCalled(page2, "Words").text?.font_id).toBe(face);
    expect(document.fonts!.find((item) => item.sha256 === fontSha)).toEqual(fileFont);
  });

  it("into a new empty project: the file font entry is equal and the copied text has its face", () => {
    const { source, fileFont, face } = fileFontFixture();
    const target = documentOf("font-file-empty", { tokens: [], components: [] });
    const { document } = pasteAcross(source, target, ["words"], { assets: { [fontSha]: fontAsset } });
    expect(document.fonts).toEqual([fileFont]);
    expect(pageNodeCalled(document.manifest.pages[0]!, "Words").text?.font_id).toBe(face);
  });
});

// --- Node.surface fields equal after the paste -----------------------------------------------------------------
function surfaceFixture() {
  const curve = { id: "c0", p0: { x: 2, y: 2 }, c1: { x: 9, y: 2 }, c2: { x: 15, y: 2 }, p1: { x: 22, y: 2 } };
  const curvePath = node("curve-path", "rect", null, {
    name: "Curve Path",
    icon: { set: "lucide", name: "bell", version: "1", license: "ISC" },
    surface: { curves: [curve], drawing_box: { width: 24, height: 24, line_width: 2 }, fill_rule: "nonzero" } as unknown as Node["surface"],
  });
  const networkPath = node("network-path", "rect", null, {
    name: "Network Path",
    surface: {
      network: {
        vertices: [{ id: "v", x: 0, y: 0 }, { id: "a", x: 10, y: 0 }, { id: "b", x: 0, y: 10 }, { id: "c", x: 10, y: 10 }],
        edges: [{ id: "e1", a: "v", b: "a" }, { id: "e2", a: "v", b: "b" }, { id: "e3", a: "v", b: "c" }, { id: "e4", a: "a", b: "b" }],
        regions: [{ id: "r", edge_ids: ["e1", "e4", "e2"], open: false }],
      },
    } as unknown as Node["surface"],
  });
  const adjusted = node("adjusted", "rect", null, {
    name: "Adjusted",
    surface: { image_adjust: { exposure: 1, saturation: 0.2, contrast: 0.5, decode: "ok", last_good: null } } as unknown as Node["surface"],
  });
  const composed = node("composed", "text", null, {
    name: "Composed",
    text: { characters: "مرحبا 12 abc", font_size: 16, font_id: PINNED_FONT_ID },
    surface: { text_composition: { direction: "auto", ligatures: true, fallback_font_id: "amiri-regular-1.001" } } as unknown as Node["surface"],
  });
  const openPath = node("open-path", "rect", null, {
    name: "Open Path",
    surface: { path_open: true, strokes: [stroke("s", { align: "center" })] } as unknown as Node["surface"],
  });
  const lettered = node("lettered", "text", null, {
    name: "Lettered",
    text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID },
    surface: { on_content: true, fills: [fill("f")] } as unknown as Node["surface"],
  });
  return { nodes: [curvePath, networkPath, adjusted, composed, openPath, lettered] };
}

const surfaceFields: ReadonlyArray<readonly [string, keyof NonNullable<Node["surface"]>]> = [
  ["Curve Path", "curves"],
  ["Curve Path", "drawing_box"],
  ["Curve Path", "fill_rule"],
  ["Network Path", "network"],
  ["Adjusted", "image_adjust"],
  ["Composed", "text_composition"],
  ["Open Path", "path_open"],
  ["Lettered", "on_content"],
];

function expectSurfaceFields(sourcePage: Page, pastedPage: Page): void {
  for (const [name, field] of surfaceFields) {
    const before = pageNodeCalled(sourcePage, name);
    const after = pageNodeCalled(pastedPage, name);
    expect(after.surface?.[field]).toEqual(before.surface?.[field]);
  }
}

describe("Node.surface fields equal after the paste", () => {
  it("across two projects with different ids: each field equals the source, not the target layers with the same ids", () => {
    const fixture = surfaceFixture();
    const source = documentOf("surface-source", { tokens: [], components: [] }, fixture.nodes);
    const target = documentOf("surface-target", { tokens: [], components: [] }, [
      node("curve-path", "rect", null, { name: "Target Curve Path" }),
      node("network-path", "rect", null, { name: "Target Network" }),
      node("adjusted", "rect", null, { name: "Target Adjusted" }),
      node("composed", "text", null, { name: "Target Composed" }),
      node("open-path", "rect", null, { name: "Target Open Path" }),
      node("lettered", "text", null, { name: "Target Lettered" }),
    ]);
    const { document } = pasteAcross(source, target, fixture.nodes.map((item) => item.id.value));
    expectSurfaceFields(source.manifest.pages[0]!, document.manifest.pages[0]!);
  });

  it("into the same project, another page: each field equals the source", () => {
    const fixture = surfaceFixture();
    const source = documentOf("surface-source", { tokens: [], components: [] }, fixture.nodes);
    const p1 = source.manifest.pages[0]!;
    const p2 = pageOf("p2", [frame("other-frame", [], { name: "Other Page Frame" })], { name: "Second Page" });
    const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [p1, p2] } })) as Document;
    const { document } = pasteAcross(source, target, fixture.nodes.map((item) => item.id.value), { sourcePage: "page", targetPage: "p2" });
    const page2 = document.manifest.pages.find((item) => item.id.value === "p2")!;
    expectSurfaceFields(source.manifest.pages[0]!, page2);
  });

  it("into a new empty project: each field equals the source", () => {
    const fixture = surfaceFixture();
    const source = documentOf("surface-source", { tokens: [], components: [] }, fixture.nodes);
    const target = documentOf("surface-empty", { tokens: [], components: [] });
    const { document } = pasteAcross(source, target, fixture.nodes.map((item) => item.id.value));
    expectSurfaceFields(source.manifest.pages[0]!, document.manifest.pages[0]!);
  });
});

// --- A text on a path, whose path is copied, and whose path stays behind ----------------------------------------
function pathTextFixture(): Document {
  const curve = { id: "c0", p0: { x: 2, y: 2 }, c1: { x: 9, y: 2 }, c2: { x: 15, y: 2 }, p1: { x: 22, y: 2 } };
  const path = node("text-path", "rect", null, { name: "Path", surface: { curves: [curve] } as unknown as Node["surface"] });
  const words = node("words", "text", null, {
    name: "Words",
    text: { characters: "On a path", font_size: 14, font_id: PINNED_FONT_ID },
    surface: {
      on_content: true,
      fills: [fill("f")],
      mask: { kind: "alpha", mask_id: "text-path" },
    } as unknown as Node["surface"],
  });
  return documentOf("path-text-source", { tokens: [], components: [] }, [path, words]);
}

describe("A text on a path, whose path is copied and whose path stays behind", () => {
  it("across two projects with different ids: copied path remaps the mask, stayed-behind path drops it and leaves the target path alone", () => {
    const source = pathTextFixture();
    const target = documentOf("path-text-target", { tokens: [], components: [] }, [
      node("target-path", "rect", null, { name: "Target Path" }),
    ]);
    const both = pasteAcross(source, target, ["words", "text-path"]);
    const bothPage = both.document.manifest.pages[0]!;
    const pastedWords = pageNodeCalled(bothPage, "Words");
    const pastedPath = pageNodeCalled(bothPage, "Path");
    expect(pastedWords.surface?.on_content).toBe(true);
    expect(pastedWords.surface?.mask?.mask_id).toBe(pastedPath.id.value);
    expect(pastedPath.id.value).not.toBe("text-path");
    expect(pageNodeCalled(bothPage, "Target Path").id.value).toBe("target-path");
    const alone = pasteAcross(source, target, ["words"]);
    const alonePage = alone.document.manifest.pages[0]!;
    const loneWords = pageNodeCalled(alonePage, "Words");
    expect(loneWords.surface?.mask).toBeUndefined();
    expect(alonePage.nodes.some((item) => item.name === "Path")).toBe(false);
    expect(alonePage.nodes.some((item) => item.id.value === "text-path")).toBe(false);
    expect(pageNodeCalled(alonePage, "Target Path").surface?.mask).toBeUndefined();
  });

  it("into the same project, another page: copied path remaps the mask and a stayed-behind path drops it", () => {
    const source = pathTextFixture();
    const p1 = source.manifest.pages[0]!;
    const p2 = pageOf("p2", [], { name: "Second Page" });
    const target = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [p1, p2] } })) as Document;
    const both = pasteAcross(source, target, ["words", "text-path"], { sourcePage: "page", targetPage: "p2" });
    const bothPage = both.document.manifest.pages.find((item) => item.id.value === "p2")!;
    const pastedWords = pageNodeCalled(bothPage, "Words");
    const pastedPath = pageNodeCalled(bothPage, "Path");
    expect(pastedWords.surface?.on_content).toBe(true);
    expect(pastedWords.surface?.mask?.mask_id).toBe(pastedPath.id.value);
    const target2 = JSON.parse(JSON.stringify({ ...source, manifest: { ...source.manifest, pages: [p1, pageOf("p2", [], { name: "Second Page" })] } })) as Document;
    const alone = pasteAcross(source, target2, ["words"], { sourcePage: "page", targetPage: "p2" });
    const alonePage = alone.document.manifest.pages.find((item) => item.id.value === "p2")!;
    expect(pageNodeCalled(alonePage, "Words").surface?.mask).toBeUndefined();
    expect(alonePage.nodes.some((item) => item.name === "Path")).toBe(false);
  });

  it("into a new empty project: copied path remaps the mask and a stayed-behind path drops it", () => {
    const source = pathTextFixture();
    const target = documentOf("path-text-empty", { tokens: [], components: [] });
    const both = pasteAcross(source, target, ["words", "text-path"]);
    const bothPage = both.document.manifest.pages[0]!;
    const pastedWords = pageNodeCalled(bothPage, "Words");
    const pastedPath = pageNodeCalled(bothPage, "Path");
    expect(pastedWords.surface?.on_content).toBe(true);
    expect(pastedWords.surface?.mask?.mask_id).toBe(pastedPath.id.value);
    const alone = pasteAcross(source, target, ["words"]);
    const alonePage = alone.document.manifest.pages[0]!;
    expect(pageNodeCalled(alonePage, "Words").surface?.mask).toBeUndefined();
    expect(alonePage.nodes.some((item) => item.name === "Path")).toBe(false);
  });
});
