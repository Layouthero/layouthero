// Deliver's diagnostics in both languages, on the sentences the real exporters write for real documents.
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_CHECK_RULES } from "@layouthero/export";
import { BUNDLED_FACES, parseId, type Component, type Document, type FillLayer, type Node, type NodeSurface, type StrokeLayer } from "@layouthero/core";
import { exportFittedWebsite, exportHtml, exportReact, exportTailwind, exportTokenFiles, type ExportDiagnostic } from "@layouthero/export";
import { buildExportBundle } from "../export/exportBundle.ts";
import { en } from "./en.ts";
import { pl } from "./pl.ts";
import { findingText } from "./engineMessages.ts";
import { TRANSLATED_EXPORT_RULES, exportDiagnosticText, type LayerNames } from "./exportMessages.ts";

const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
/** Words of an English sentence; CSS words such as conic-gradient are not among them. */
const ENGLISH = /\b(the|is|are|not|of|and|with|has|layer|export|exported|editor|instead|which)\b/i;
const red = { r: 255, g: 0, b: 0, a: 255 };
const clear = { r: 0, g: 0, b: 255, a: 40 };

const layer = (id: string, over: Partial<Node> = {}): Node =>
  ({
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    text: null, surface: null, ...over,
  }) as Node;
const fill = (paint: unknown, over: Partial<FillLayer> = {}) => ({ id: "f1", visible: true, opacity: 1, blend: "normal", paint, ...over }) as FillLayer;
const solid = fill({ kind: "solid", color: red });
const image = (over: object = {}, more: Partial<FillLayer> = {}) => fill({ kind: "image", asset_ref: "a".repeat(64), status: "ready", ...over }, more);
const gradient = (value: object) => fill({ kind: "gradient", gradient: { stops: [{ id: "a", offset: 0, color: red }, { id: "b", offset: 1, color: clear }], ...value } });
const angular = gradient({ kind: "angular", cx: 0.5, cy: 0.5, rotation: 0 });
const ramp = gradient({ kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0 }).paint as never;
const stroke = (over: Partial<StrokeLayer> = {}) =>
  ({ id: "s1", visible: true, thickness: 4, align: "center", cap: "butt", join: "miter", dash: [], color: red, ...over }) as StrokeLayer;
const shadow = (over: object = {}) => ({ id: "d1", kind: "outer", visible: true, dx: 1, dy: 1, blur: 0, spread: 0, color: red, ...over });
const network = {
  vertices: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 100, y: 0 }, { id: "c", x: 100, y: 80 }],
  edges: [{ id: "ab", a: "a", b: "b" }, { id: "bc", a: "b", b: "c" }, { id: "ca", a: "c", b: "a" }],
  regions: [{ id: "r", edge_ids: ["ab", "bc", "ca"], open: false }],
};
const surface = (value: object) => ({ surface: value as NodeSurface });
const text = (characters: string) => ({ kind: "text" as const, text: { characters, typography_token: null, font_family: "Lato", font_size: 16, line_height: 20 } as unknown as Node["text"] });

function documentOf(nodes: Node[], components: Component[] = [], more: object = {}): Document {
  const inside = new Set(nodes.flatMap((node) => node.children.map((child) => child.value)));
  for (const node of nodes) for (const child of nodes) if (node.children.some((id) => id.value === child.id.value)) child.parent_id = node.id;
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-messages"), project_id: parseId("proj-messages"), title: "Messages",
      created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: nodes.filter((node) => !inside.has(node.id.value)).map((node) => node.id), ...more }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}
const component = (id: string, nodes: Node[], whitelist: string[] = []) => {
  documentOf(nodes); // sets the parents
  return { id: parseId(id), name: id, group: "g", root_node_id: nodes[0]!.id, nodes, overrides_whitelist: whitelist, variant_axes: [], variants: [] } as unknown as Component;
};
const instance = (id: string, source: string | null, overrides: object = {}) =>
  layer(id, { kind: "instance", component_ref: source ? parseId(source) : null, overrides } as Partial<Node>);

/** Layers that lose something in the export; each id says what. */
const surfaces: Node[] = [
  layer("alpha", surface({ fills: [gradient({ kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0 })] })),
  layer("diagonal", { size_mode: ["fill", "fixed"], ...surface({ fills: [gradient({ kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1 })] }) }),
  layer("angular", surface({ fills: [angular] })),
  layer("angular-fluid", { size_mode: ["fill", "fixed"], ...surface({ fills: [angular] }) }),
  layer("tiles", surface({ fills: [image({ scale_mode: "tile", tile_scale: 1.5 })] })),
  layer("broken", surface({ fills: [image({ status: "broken" })] })),
  layer("pale", surface({ fills: [image({}, { opacity: 0.5 })] })),
  layer("blend", surface({ fills: [fill({ kind: "solid", color: clear }, { blend: "multiply" })] })),
  layer("unknown-fill", surface({ fills: [solid, fill({ kind: "solid", color: red }, { id: "f2", blend: "vivid-light" })] })),
  layer("unknown-mode", surface({ blend: { mode: "vivid-light" } })),
  layer("group", { kind: "frame", children: [parseId("child-1"), parseId("child-2")], ...surface({ blend: { mode: "multiply", isolated: false } }) }),
  layer("child-1"), layer("child-2"),
  layer("vector-stroke", surface({ strokes: [stroke()], path_open: true })),
  layer("headed-fluid", { size_mode: ["fill", "fixed"], ...surface({ strokes: [stroke({ end_head: "arrow" })], path_open: true, curves: [{ id: "c1", p0: { x: 0, y: 50 }, c1: { x: 0, y: 50 }, c2: { x: 200, y: 50 }, p1: { x: 200, y: 50 } }] }) }),
  layer("dash", surface({ strokes: [stroke({ dash: [9, 2, 1] })] })),
  layer("two-dashes", surface({ strokes: [stroke({ dash: [8, 4], cap: "round" }), stroke({ id: "s2", dash: [8, 4], cap: "square" })] })),
  layer("join", surface({ strokes: [stroke({ join: "bevel" })] })),
  layer("smooth", surface({ corners: { radii: [8, 8, 8, 8], smooth: 0.6 } })),
  layer("blur", surface({ blur: { kind: "layer", radius: 9 } })),
  layer("blur-behind", surface({ blur: { kind: "background", radius: 8 } })),
  layer("mask", surface({ mask: { source_id: parseId("tiles"), kind: "alpha" } })),
  layer("boolean", surface({ boolean: { op: "union", operand_ids: [] } })),
  layer("adjust", surface({ image_adjust: { exposure: 0.2, saturation: 0, contrast: 0 } })),
  layer("net-image", surface({ network, fills: [image({ scale_mode: "crop" })] })),
  layer("net-angular", surface({ network, fills: [angular] })),
  layer("net-empty", surface({ network, fills: [fill({ kind: "solid", color: red }, { blend: "multiply" })] })),
  layer("net-blend", surface({ network, fills: [solid, fill({ kind: "solid", color: clear }, { id: "f2", blend: "multiply" })] })),
  layer("net-rotated", { geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 30 }, ...surface({ network, fills: [gradient({ kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0 })] }) }),
  layer("net-hug", { size_mode: ["fill", "fixed"], ...surface({ network, fills: [gradient({ kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0 })] }) }),
  layer("net-shadow", surface({ network, fills: [solid], shadows: [shadow({ kind: "inner" }), shadow({ id: "d2", blur: 4 }), shadow({ id: "d3", spread: -2 })] })),
  layer("net-frame", { kind: "frame", children: [parseId("net-child")], ...surface({ network, fills: [solid] }) }),
  layer("net-child"),
  layer("turned", { kind: "frame", geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 20 }, children: [parseId("turned-child")] }),
  layer("turned-child", surface({ blend: { mode: "multiply" } })),
  layer("words", { ...text("well-known"), ...surface({ strokes: [stroke()], shadows: [shadow()], fills: [solid], blur: { kind: "layer", radius: 4 }, blend: { mode: "multiply" }, curves: [{ id: "c1", p0: { x: 0, y: 0 }, c1: { x: 9, y: 0 }, c2: { x: 20, y: 9 }, p1: { x: 30, y: 30 } }] }) }),
  layer("grid", { kind: "frame", layout: { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } as Node["layout"], children: [parseId("wide")] }),
  layer("wide", { grid_span: { columns: 5 } } as Partial<Node>),
  layer("photo", { kind: "image", asset_ref: "b".repeat(64) }),
  // Parts of a text that ask for what cannot be written.
  layer("italics", { kind: "text", text: { characters: "Kawa", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, italic: true }, { start: 2, end: 4, font_family: "Nowhere" }] } as Node["text"] }),
  layer("linked-button", { kind: "text", semantic_role: "button", text: { characters: "Kawa", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 4, link: "https://example.org/" }] } as Node["text"] }),
  // Strokes of chosen sides and painted strokes, and the letters of a text (V5-F04).
  layer("three-boxes", surface({ strokes: [stroke({ sides: ["top"] }), stroke({ id: "s2", sides: ["left"] }), stroke({ id: "s3", sides: ["right"] })] })),
  layer("plain-over", surface({ strokes: [stroke({ sides: ["top"] }), stroke({ id: "s2" })] })),
  layer("painted-dashes", surface({ strokes: [stroke({ dash: [8, 4], paint: ramp })] })),
  layer("cut-frame", { kind: "frame", children: [parseId("cut-child")], ...surface({ strokes: [stroke({ align: "outer", paint: ramp })] }) }),
  layer("cut-child"),
  layer("two-outlines", { ...text("Kawa"), ...surface({ on_content: true, strokes: [stroke(), stroke({ id: "s2" })] }) }),
  layer("painted-outline", { ...text("Kawa"), ...surface({ on_content: true, strokes: [stroke({ paint: ramp })] }) }),
  layer("inner-outline", { ...text("Kawa"), ...surface({ on_content: true, strokes: [stroke({ align: "inner" })] }) }),
  layer("outer-outline", { ...text("Kawa"), ...surface({ on_content: true, fills: [solid], strokes: [stroke({ align: "outer" })] }) }),
  layer("progressive", surface({ blur: { kind: "layer", radius: 9, progressive: { x0: 0, y0: 0, x1: 0, y1: 1, start: 0 } }, more_blur: [{ kind: "background", radius: 8, progressive: { x0: 0, y0: 0, x1: 0, y1: 1, start: 2 } }] })),
  layer("behind-fluid", { size_mode: ["fill", "fixed"], ...surface({ shadows: [shadow({ behind: true, offset_x: 1, offset_y: 1 })] }) }),
  layer("faint-words", { ...text("Kawa"), ...surface({ on_content: true, fills: [fill({ kind: "solid", color: clear })], shadows: [shadow({ offset_x: 1, offset_y: 1 })] }) }),
  layer("mixed-words", { ...text("Kawa"), ...surface({ on_content: true, fills: [solid, fill({ kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: red }, { id: "b", offset: 1, color: red }] } }, { id: "f2", blend: "difference" })] }) }),
  layer("net-stroke-image", surface({ network, strokes: [stroke({ paint: image({ scale_mode: "crop" }).paint as never })] })),
  layer("net-stroke-broken", surface({ network, strokes: [stroke({ paint: image({ status: "broken" }).paint as never })] })),
  layer("net-stroke-angular", surface({ network, strokes: [stroke({ paint: angular.paint as never })] })),
  layer("odd-kind", { kind: "hologram" as Node["kind"] }),
  layer("odd-layout", { kind: "frame", layout: { kind: "spiral" } as unknown as Node["layout"] }),
];

const instances = documentOf(
  [
    instance("no-source", null),
    instance("lost-source", "comp-gone"),
    instance("kept", "comp-a", { "a-dot.locked": true }),
    instance("ghosted", "comp-a", { "ghost/b-dot.visible": false }),
    instance("loop", "comp-loop"),
    { ...instance("odd-variant", "comp-a"), variant: { size: "xl" } } as Node,
    { ...instance("chosen-by-token", "comp-a"), variant_tokens: { size: parseId("v-size") } } as Node,
  ],
  [
    component("comp-a", [layer("a-root", { kind: "frame", children: [parseId("a-dot")] }), layer("a-dot")]),
    component("comp-loop", [layer("loop-root", { kind: "frame", children: [parseId("loop-inner")] }), instance("loop-inner", "comp-loop")]),
  ],
);

const perWidth = { width_overrides: [{ range_ids: [parseId("phone")], set: { visible: false } }] } as unknown as Partial<Node>;
const ranges = documentOf([
  layer("fluid", { kind: "frame", size_mode: ["fill", "fixed"], children: [parseId("fluid-child")] }),
  layer("fluid-child", perWidth),
  layer("phone-frame", { kind: "frame", ...perWidth }),
]);
ranges.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 320, max_width: 768 }];

const tokens = documentOf([layer("styled", { ...text("Bold"), token_bindings: { typography: parseId("token-type") } } as unknown as Partial<Node>), layer("bound", { token_bindings: { fill: parseId("token-gone") } } as unknown as Partial<Node>), layer("net-token", { token_bindings: { fill: parseId("token-red") }, ...surface({ network, fills: [solid] }) } as unknown as Partial<Node>)]);
tokens.tokens = [
  { id: parseId("token-red"), name: "red", kind: { kind: "color" }, value: { r: 255, g: 0, b: 0, a: 255 } },
  { id: parseId("token-type"), name: "type", kind: { kind: "typography" }, value: { font_family: "Lato", font_size: 16, line_height: 20, font_weight: 700, letter_spacing: 0 } },
  { id: parseId("token-lost"), name: "lost", kind: { kind: "color" }, value: { alias: parseId("token-gone") } },
] as unknown as Document["tokens"];

// A font of the project whose letter heights the caller did not give.
const ownFont = { sha256: "c".repeat(64), family: "Own", name: "own.ttf", weight: 400, license: "OFL-1.1", source: { kind: "file" } };
const trimmed = documentOf([layer("trimmed", { kind: "text", text: { ...text("Bold").text, trim: "cap", font_id: `font:${ownFont.sha256}@400` } as unknown as Node["text"] })]);
trimmed.fonts = [ownFont] as unknown as Document["fonts"];

// A button whose text is a list.
const listed = documentOf([
  layer("listed", { kind: "text", semantic_role: "button", text: { ...text("Buy").text, list_items: [{ paragraph: 0, kind: "bullet" }] } as unknown as Node["text"] }),
]);

// Values of variables that an export can only write as they are (V5-F05).
const variables = documentOf([
  layer("varied", { ...text("Kawa"), token_bindings: { characters: parseId("v-title"), visible: parseId("v-on"), width: parseId("v-wide") } } as unknown as Partial<Node>),
]);
variables.tokens = [
  { id: parseId("v-title"), name: "title", kind: { kind: "text" }, value: "Herbata" },
  { id: parseId("v-on"), name: "on", kind: { kind: "boolean" }, value: true },
  { id: parseId("v-wide"), name: "wide", kind: { kind: "number" }, value: -5 },
] as unknown as Document["tokens"];

// A gradient that fades cannot keep the color token of one of its stops.
const fading = documentOf([
  layer("fading", surface({ fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: { r: 0, g: 0, b: 0, a: 255 }, color_token: "v-ink" }, { id: "b", offset: 1, color: { r: 0, g: 0, b: 0, a: 0 } }] } } } as never] })),
]);
fading.tokens = [{ id: parseId("v-ink"), name: "ink", kind: { kind: "color" }, value: { r: 10, g: 20, b: 30, a: 255 } }] as unknown as Document["tokens"];

// Two collections with more combinations of modes than the token files write.
const modes = Array.from({ length: 9 }, (_, index) => ({ id: `m${index}`, name: `M${index}` }));
const manyModes = documentOf([]);
manyModes.token_collections = [{ id: parseId("one"), name: "One", modes }, { id: parseId("two"), name: "Two", modes }];
manyModes.tokens = [
  { id: parseId("v-a"), name: "a", kind: { kind: "number" }, value: 1, collection: parseId("one"), mode_values: { m1: { value: 2 } } },
  { id: parseId("v-b"), name: "b", kind: { kind: "number" }, value: null, alias: parseId("v-a"), collection: parseId("two"), mode_values: { m1: { value: 5 } } },
] as unknown as Document["tokens"];

// Color emoji in an export that was not given the emoji font (V5-E03).
const emoji = documentOf([layer("emoji", text("Kawa \u2615"))]);
emoji.script_fonts = { emoji: true };

// Japanese in an export that was not given its font (V5-E03).
const asian = documentOf([layer("asian", text("\u304B\u306A"))]);
asian.script_fonts = { cjk: "ja" };

// Tags that cannot be written as asked (`export.elements.1`); the instance has a tag its frame cannot take.
const tag = (value: string, over: Partial<Node> = {}) => ({ kind: "frame" as const, element: { tag: value }, ...over }) as Partial<Node>;
const tagged = documentOf(
  [
    instance("odd-tag", "comp-tag"),
    layer("item", tag("li")),
    layer("press", tag("button", { children: [parseId("press-link")] })), layer("press-link", tag("a")),
    layer("outer-form", tag("form", { children: [parseId("inner-form")] })), layer("inner-form", tag("form")),
    layer("menu", tag("ul", { children: [parseId("menu-nav")] })), layer("menu-nav", tag("nav")),
  ],
  [component("comp-tag", [layer("tag-root", { kind: "frame" })])],
);
tagged.manifest.pages[0]!.nodes[0]!.element = { tag: "h1" };

// What a screen reader is told and cannot be (`export.reading.1`).
const unheard = documentOf([
  layer("named-box", { kind: "frame", accessibility: { label: "Offer" }, children: [parseId("named-words")] }), layer("named-words", text("Kawa")),
  layer("hidden-press", { kind: "frame", element: { tag: "button" }, accessibility: { decorative: true } }),
  layer("chosen-box", { accessibility: { selected: true } }),
]);

// Percents of sides that hug their content (release 0.5.1): of the parent and of the main frame.
const hugRow = { kind: "row", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } as Node["layout"];
const percent = (id: string, of: string, mode: string) => layer(id, { size_mode: [mode, "fixed"], size_rel: { width: { of, percent: 50 } } } as unknown as Partial<Node>);
const hugging = documentOf([
  layer("hugger", { kind: "frame", size_mode: ["hug", "fixed"], layout: hugRow, children: [parseId("own"), parseId("own-fill"), parseId("inner")] }),
  percent("own", "parent", "fixed"),
  percent("own-fill", "parent", "fill"),
  layer("inner", { kind: "frame", layout: hugRow, children: [parseId("deep"), parseId("deep-fill")] }),
  percent("deep", "main_frame", "fixed"),
  percent("deep-fill", "main_frame", "fill"),
]);

function exported(document: Document): ExportDiagnostic[] {
  return [
    ...exportHtml(document, { format: "html" }).diagnostics,
    ...exportReact(document, { format: "react" }).diagnostics,
    ...exportTailwind(document).diagnostics,
    ...(exportFittedWebsite(document, { format: "html" })?.diagnostics ?? []),
  ].filter((entry) => !(entry.ruleId.startsWith("TAILWIND_") && entry.severity === "info"));
}

/** With an engine that does not open, and with the image it would have drawn. */
async function angularFills(): Promise<ExportDiagnostic[]> {
  const failed = await buildExportBundle(documentOf([layer("angular", surface({ fills: [angular] }))]), {}, () => Promise.reject(new Error("no wasm")));
  if (!failed.ok) throw new Error(failed.error);
  const drawn = documentOf([layer("angular-fluid", { size_mode: ["fill", "fixed"], ...surface({ fills: [angular] }) }), layer("angular", surface({ fills: [angular] }))]);
  const image = { path: "assets/x.png", width: 400, height: 200 };
  return [
    ...failed.value.diagnostics.map(({ ruleId, severity, message }) => ({ ruleId, severity, message })),
    ...exportHtml(drawn, { format: "html", rasterFills: { "angular-fluid:f1": image, "angular:f1": image } }).diagnostics,
  ];
}

it("names a layer whose id has spaces, in both languages and in a sentence that is not known", () => {
  const spaced: LayerNames = { layer: (id) => (id === "Round shape" ? "Badge" : id), readable: (value) => value, spacedIds: ["Round", "Round shape"] };
  const known = { ruleId: "SURFACE_BOOLEAN_NOT_EXPORTED", message: "Boolean shapes on Round shape cannot be written as CSS and are not part of this export." };
  expect(exportDiagnosticText(known, "en", spaced)).toBe(exportDiagnosticText({ ...known, message: known.message.replace("Round shape", "x1") }, "en", { layer: () => "Badge", readable: (value) => value }));
  expect(exportDiagnosticText(known, "pl", spaced)).toContain("„Badge”");
  expect(exportDiagnosticText({ ruleId: "BRAND_NEW", message: "Look at Round shape." }, "pl", spaced)).toBe("Look at Badge.");
});

const names: LayerNames = { layer: (id) => `L-${id}`, readable: (value) => value };

const isChild = (node: Node) => surfaces.some((other) => other.children.some((id) => id.value === node.id.value));
const root = layer("root", { kind: "frame", children: surfaces.filter((node) => !isChild(node)).map((node) => node.id) });
const real = [
  ...(() => {
    const doc = documentOf([layer("tiny", text("Kawa"))]);
    doc.manifest.site = { url: "https://example.com/sklep", icon: { asset_ref: "a".repeat(64) } };
    doc.manifest.pages[0]!.web = { image: { asset_ref: "b".repeat(64) } };
    return exportHtml(doc, { format: "html" }).diagnostics;
  })(),
  ...[documentOf([root, ...surfaces]), instances, ranges, tokens, trimmed, listed, variables, fading, emoji, asian, tagged, unheard, hugging].flatMap(exported), ...exportHtml(documentOf([layer("plain", text("Kawa"))]), { format: "html", fonts: BUNDLED_FACES }).diagnostics, ...exportHtml(documentOf([layer("gone", { ...text("Read on"), link: { to: "page:missing" } }), layer("nest", { ...text("Outer"), link: { to: "https://example.org" }, children: [parseId("inner")] }), layer("inner", { ...text("See more"), parent_id: parseId("nest"), link: { to: "https://example.org/in" } })]), { format: "html" }).diagnostics, ...(await angularFills()), ...exportTokenFiles(tokens).diagnostics, ...exportTokenFiles(manyModes).diagnostics];

describe("the export's diagnostics in the chosen language", () => {
  it("says every sentence of real exports in Polish and in English, with the layer's name", () => {
    for (const entry of real) {
      const polish = exportDiagnosticText(entry, "pl", names);
      const english = exportDiagnosticText(entry, "en", names);
      expect(polish, `${entry.ruleId}: ${entry.message}`).not.toMatch(ENGLISH);
      expect(polish, entry.ruleId).not.toBe(entry.message);
      expect(english, entry.ruleId).not.toMatch(POLISH);
      for (const said of [polish, english]) expect(said, entry.ruleId).not.toMatch(/\{\w+\}|undefined/);
    }
  });

  it("real exports reach every rule it translates", () => {
    const reached = new Set(real.map((entry) => entry.ruleId));
    // INSTANCE_INVALID is the exporter's fallback for a resolver code it has no rule for; none exists today.
    // ASSET_PHOTO_DATA and ASSET_STILL_MISSING come from the package around the exporters: exportBundlePhotos.test.ts and exportBundleStill.test.ts read their sentences.
    expect(TRANSLATED_EXPORT_RULES.filter((rule) => !reached.has(rule))).toEqual(["ASSET_PHOTO_DATA", "ASSET_STILL_MISSING", "INSTANCE_INVALID"]);
  });

  it("knows every rule the export package can write", () => {
    const folder = path.resolve(import.meta.dirname, "../../../../packages/export/src");
    const written = new Set<string>();
    for (const file of fs.readdirSync(folder).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
      for (const [, rule] of fs.readFileSync(path.join(folder, file), "utf8").matchAll(/"([A-Z]+(?:_[A-Z]+)+)"/g)) written.add(rule!);
    }
    expect(written.size).toBeGreaterThan(50);
    // Not in Deliver's list: Tailwind notes that go to MAPPING.md, and the single SVG file.
    const elsewhere = ["TAILWIND_VALUE_IN_CSS", "TAILWIND_ARBITRARY_PROPERTY", "TAILWIND_WIDTH_RANGES_IN_CSS", "SVG_FILE_NOT_EXPORTED"];
    // `check_site` findings carry named parts, not export diagnostic sentences, so Deliver does not translate them
    // here; siteChecksCard.test.tsx asks for a name and a sentence of each, quality rules it re-lists included.
    const checks: readonly string[] = SITE_CHECK_RULES;
    expect([...written].filter((rule) => !TRANSLATED_EXPORT_RULES.includes(rule) && !elsewhere.includes(rule) && !checks.includes(rule))).toEqual([]);
  });

  it("has a name for every rule, so no code stands as the title of a remark", () => {
    const names = [pl, en].map((messages) => messages as Record<string, string>);
    expect(TRANSLATED_EXPORT_RULES.filter((rule) => names.some((messages) => !messages[`rule.${rule}`]))).toEqual([]);
  });

  it("keeps the facts: sizes with a decimal comma in Polish, ranges, terms", () => {
    const say = (rule: string, layerId: string, locale: "pl" | "en") =>
      exportDiagnosticText(real.find((entry) => entry.ruleId === rule && entry.message.includes(layerId))!, locale, names);
    expect(say("SURFACE_FILL_IMAGE_TILE_SCALE", "tiles", "pl")).toContain("„L-tiles” powtarza się w skali 1,5×");
    expect(say("SURFACE_FILL_IMAGE_TILE_SCALE", "tiles", "en")).toContain("“L-tiles” tiles at 1.5×");
    expect(say("SURFACE_TEXT_NOT_EXPORTED", "words", "pl")).toContain("warstwy wypełnienia, rozmycie, tryb mieszania");
    expect(say("SURFACE_NETWORK_IMAGE_SCALE", "net-image", "pl")).toContain("„Przytnij”");
    expect(say("BREAKPOINT_RANGE_GAP", "No range", "pl")).toContain("od 768 px wzwyż");
  });

  it("shows a sentence it does not know as the export wrote it", () => {
    const entry = { ruleId: "SURFACE_STROKE_CAP", message: "A new sentence." };
    expect(exportDiagnosticText(entry, "pl", names)).toBe("A new sentence.");
    expect(exportDiagnosticText({ ruleId: "BRAND_NEW", message: "Hello." }, "pl", names)).toBe("Hello.");
  });

  it("the export bundle hands over what the audit findings need to be said in Polish", async () => {
    const one = layer("t-1", { ...text("First text"), geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 } });
    const two = layer("t-2", { ...text("Second text"), geometry: { x: 10, y: 10, width: 120, height: 40, rotation: 0 } });
    const built = await buildExportBundle(documentOf([layer("f-1", { kind: "frame", children: [one.id, two.id] }), one, two]), {} as never);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const overlap = built.value.diagnostics.find((entry) => entry.ruleId === "TEXT_OVERLAP")!;
    expect(overlap.source).toBe("handoff");
    expect(findingText(overlap.issue!, "pl", names)).toMatch(/„L-t-[12]” i „L-t-[12]” nachodzą na siebie/);
  });
});

it("a list of fonts keeps all its names in both languages", () => {
  const finding: ExportDiagnostic = { ruleId: "FONT_EMBEDDED", severity: "info", message: "The packages contain the font Inter, LayoutHero Emoji, Noto Sans JP. Browsers put text lines on whole pixels, so text can sit up to 2 px higher than in the editor." };
  const names: LayerNames = { layer: () => "", readable: (value) => value };
  for (const locale of ["en", "pl"] as const) expect(exportDiagnosticText(finding, locale, names)).toContain(": Inter, LayoutHero Emoji, Noto Sans JP. ");
});
