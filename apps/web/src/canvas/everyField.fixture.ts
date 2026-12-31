// Copy of packages/core/src/__fixtures__/everyFieldDocument.ts of a later version, with the run fields
// this version does not have left out.
// V5-A02, 0.6.2: the withheld fixture with every field of the format filled in. What belongs to withheld things holds a
// word that must reach no answer in each text, name and id, and "4747" in its numbers (`SECRET`). What is in sight
// quotes the names of withheld layers wherever a person can write a note.
import { parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { layer, withheldFixture } from "./everyFieldBase.fixture.ts";

export const SECRET = /zz-|quokka|walrus|zebra|4747/i;

const id = parseId;
const PICTURE = "4747".repeat(16);
const rgba = { r: 47, g: 47, b: 47, a: 147 };
const solid = { kind: "solid", color: rgba, color_token: "zz-token-secret", color_opacity: 0.4747 } as never;
const fills = [
  { id: "zz-fill-a", visible: true, opacity: 0.4747, blend: "multiply", paint: solid },
  { id: "zz-fill-b", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: PICTURE, status: "ok", repair_ref: PICTURE, scale_mode: "tile", tile_scale: 4.747 } },
  { id: "zz-fill-c", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0.4747, y0: 0, x1: 1, y1: 1, rotation: 47.47, stops: [{ id: "zz-stop", offset: 0.4747, color: rgba }, { id: "zz-stop-2", offset: 1, color: rgba }] } } },
] as never;
const strokes = [{ id: "zz-stroke", visible: true, thickness: 4.747, align: "inner", cap: "butt", join: "miter", dash: [47, 47], color: rgba, sides: ["top"], dash_fit: "corners", width_token: "zz-token-size", color_token: "zz-token-secret" }] as never;
const shadows = [{ id: "zz-shadow", visible: true, kind: "outer", blur: 47, spread: 4.747, offset_x: 47.47, offset_y: 47, color: rgba, behind: true, color_token: "zz-token-secret" }] as never;
const blur = { kind: "layer", radius: 47, progressive: { x0: 0, y0: 0, x1: 0, y1: 1, start: 0.4747 } } as never;
const corners = { radii: [47, 47, 47, 47], smooth: 0.4747, proportion_lock: true } as never;
const textBody = {
  characters: "Quokka field words 🦘\nQuokka second line", font_size: 47.47, font_id: `font:${"c".repeat(64)}@400`, align: "center", line_height: 47.47,
  letter_spacing: 4.747, language: "qaa-x-quokka", features: { ss07: 1 }, axes: { QUKA: 4747 }, paragraph_spacing: 47.47, paragraph_indent: 47.47, justify: true,
  vertical_align: "bottom", trim: "cap", list_items: [{ paragraph: 0, kind: "bullet", bullet: "Q" }, { paragraph: 1, kind: "number", level: 1, start: 4747, prefix: "Quokka(", suffix: ")4747" }],
  list_spacing: 47, hanging_bullets: true, line_limit: 47, wrap: "balance",
  runs: [{ start: 0, end: 6, font_family: "Quokka Serif", font_weight: 700, italic: true, font_size: 47.47, color: rgba, underline: true, link: "https://quokka.example/4747" }],
} as never;
/** Every field a layer has beside those `layer` fills, spread over several withheld layers. */
const secretLayers = (): Node[] => [
  layer("zz-f-text", {
    parent: "zz-private", name: "Quokka fields text", text: textBody, locked: true,
    geometry: { x: 4747, y: 4747, width: 474.7, height: 47.47, rotation: 47.47 }, min: [4.747, 4.747], max: [4747, 4747],
    style: "zz-style-secret", effect_style: "zz-effect-secret", modes: { "zz-collection-secret": "zz-mode-b" },
    token_bindings: { font_size: id("zz-token-size"), fill: id("zz-token-secret") }, opacity: 0.4747, fill_color_opacity: 0.4747,
    stack_order: 47, align_self: "center", margin: { top: 47 }, keeps_space: true,
    size_rel: { width: { percent: 47.47, of: "parent" } }, grid_span: { columns: 4 }, grid_cell: { column: 4, row: 7, rows: 4, justify: "center", align: "end" },
    width_overrides: [{ range_ids: [id("phone")], set: { size: { width: 4747 }, text: { font_size: 47.47 }, margin: { top: 47.47 } } }],
    accessibility: { label: "Quokka label 4747", selected: true },
    export_settings: [{ format: "png", size: { by: "width", value: 4747 }, quality: 47, lossless: false, prefix: "Quokka-", suffix: "-4747" }],
    element: { tag: "button", submit: true },
  }),
  layer("zz-f-frame", {
    parent: "zz-private", name: "Quokka fields frame", kids: [], clip_content: false, asset_ref: PICTURE,
    layout: { kind: "grid", columns: 2, gap: 4747, row_gap: 4747, padding: { top: 47, right: 47, bottom: 47, left: 47 }, align: "start", column_tracks: [{ kind: "px", value: 4747 }, { kind: "fr", value: 1 }], row_tracks: [{ kind: "auto" }] },
    size_mode: ["fixed", "fill"], paint: { kind: "solid", r: 47, g: 47, b: 47, a: 147 }, placement: { x: { kind: "start", offset: 4747 }, y: { kind: "stretch", start: 47, end: 47 } },
    layout_grids: [{ id: id("zz-grid"), kind: "columns", count: 47, margin: 47, gutter: 47, visible: true }],
    guides: [{ id: id("zz-guide"), axis: "x", position: 4747, locked: true, color: { r: 47, g: 47, b: 47, a: 255 } }],
    baseline_grid: { offset: 47, step: 47, visible: true, typography_token_id: id("zz-token-type") },
    surface: { corners, fills, strokes, shadows, blur, more_blur: [{ kind: "background", radius: 47 }], blend: { mode: "multiply", isolated: true }, image_adjust: { exposure: 0.4747, saturation: 0.4747, contrast: 0.4747, decode: "ok", last_good: rgba }},
  }),
  layer("zz-f-shape", { parent: "zz-private", name: "Quokka fields shape", accessibility: { alt: "Quokka alt", decorative: true } }),
  layer("zz-f-image", { parent: "zz-private", kind: "image", name: "Quokka fields image", asset_ref: PICTURE,  }),
  layer("zz-f-icon", { parent: "zz-private", name: "Quokka fields icon", icon: { set: "quokka-set", name: "quokka-glyph", version: "4747", license: "Quokka icon license", weight: "bold", label: "Quokka icon label", detached: true } }),
  layer("zz-f-other", { parent: "zz-private", kind: "instance", name: "Quokka other instance", component_ref: id("zz-comp-var") }),
  layer("zz-f-instance", {
    parent: "zz-private", kind: "instance", name: "Quokka fields instance", component_ref: id("zz-comp-secret"), slot: "zz-slot", own_size: [true, false],
    variant: { "Quokka axis": "Quokka big" }, variant_tokens: { "Quokka axis": "zz-token-text" },
    overrides: { "zz-s-inner.name": "Quokka override name", "zz-s-inner.visible": false },
  }),
];

const secretToken = (tokenId: string, kind: string, value: unknown, over: Record<string, unknown> = {}): Token =>
  ({ id: id(tokenId), name: `Quokka ${tokenId}`, kind: { kind }, value, alias: null, description: "Quokka token note", ...over }) as never;

export function everyFieldDocument(): Document {
  const document = withheldFixture();
  const nodes = document.manifest.pages[0]!.nodes;
  const secret = secretLayers();
  nodes.push(...secret);
  nodes.find((node) => node.id.value === "zz-private")!.children.push(...secret.map((node) => node.id));

  // What is in sight quotes withheld layers where it has a note.
  const board = nodes.find((node) => node.id.value === "board")!;
  board.guides = [{ id: id("g-1"), axis: "x", position: 8 }];
  const title = nodes.find((node) => node.id.value === "title")!;
  title.accessibility = { label: "Leads to Walrus merger board" };
  title.export_settings = [{ format: "png", prefix: "Quokka private board-" }];
  title.text = { ...(title.text as object), runs: [{ start: 0, end: 3, link: "https://example.com/?from=Quokka%20salary%20line" }] } as never;

  const comps = document.components as Component[];
  const secretComponent = comps.find((entry) => entry.id.value === "zz-comp-secret")!;
  secretComponent.nodes.push(layer("zz-s-text", { parent: "zz-s-root", name: "Quokka component text", text: { characters: "Quokka component words", font_size: 47, font_id: `font:${"c".repeat(64)}@400` } }));
  secretComponent.nodes.push(layer("zz-s-label", { parent: "zz-s-root", name: "Quokka component label", text: { characters: "Quokka small", font_size: 47, font_id: `font:${"c".repeat(64)}@400` } }));
  secretComponent.nodes.find((node) => node.id.value === "zz-s-root")!.children.push(id("zz-s-text"), id("zz-s-label"));
  Object.assign(secretComponent, {
    overrides_whitelist: ["zz-s-inner.name", "zz-s-text.text.characters"], locked_overrides: ["zz-s-inner.visible"], update_by_hand: true, group: "Quokka group",
    description: "Quokka component note", keywords: ["Quokka keyword"],
    variant_axes: [{ name: "Quokka axis", values: ["Quokka small", "Quokka big"], default_value: "Quokka small" }],
    variants: [{ combination: { "Quokka axis": "Quokka big" }, properties: { "zz-s-root.opacity": 0.4747 } }],
    properties: [{ id: "zz-property", name: "Quokka property", type: "text", default: "Quokka default", targets: ["zz-s-text.text.characters"] },
      { id: "zz-choice", name: "Quokka choice", type: "select", default: "Quokka small", options: ["Quokka small"], targets: ["zz-s-label.text.characters"] }],
    slots: [{ id: "zz-slot", name: "Quokka slot", node_id: id("zz-s-root"), allowed_kinds: ["text"], allowed_components: [id("zz-comp-inner")], min: 0, max: 47, description: "Quokka slot note", preferred: [id("zz-comp-inner")] }],
    nested_properties: ["zz-s-inner"], deprecation: { message: "Quokka deprecated", replacement_id: id("zz-comp-inner"), date: "4747-04-07" },
  });
  comps.find((entry) => entry.id.value === "c-unused")!.description = "Copied from Quokka private board";
  comps.find((entry) => entry.id.value === "c-unused")!.keywords = ["badge", "Walrus target"];
  comps.push({ id: id("zz-comp-var"), name: "Quokka other card", root_node_id: id("zz-v-root"), nodes: [layer("zz-v-root", { name: "Quokka other root", kids: [] })], overrides_whitelist: [] });
  document.component_sets = [
    {
      id: id("zz-set"), name: "Quokka set", width_axis: "Quokka width",
      axes: [{ name: "Quokka set axis", values: ["Quokka phone", "Quokka wide"], switch_on: "Quokka wide", states: { hover: "Quokka wide" } }, { name: "Quokka width", values: ["Quokka narrow"] }],
      members: [{ component_id: id("zz-comp-secret"), values: ["Quokka phone", "Quokka narrow"] }, { component_id: id("zz-comp-var"), values: ["Quokka wide", "Quokka narrow"] }],
    },
  ];

  document.token_collections = [
    { id: id("zz-collection-secret"), name: "Quokka collection", description: "Quokka collection note", default_mode: "zz-mode-a", modes: [{ id: "zz-mode-a", name: "Quokka mode" }, { id: "zz-mode-b", name: "Quokka night" }] },
  ];
  const inCollection = { collection: id("zz-collection-secret") };
  document.tokens.push(
    secretToken("zz-token-size", "spacing", { value: 47.47, unit: "px" }, { ...inCollection, scopes: ["spacing"], tier: "base", extensions: { "quokka.vendor": "Quokka 4747" }, mode_values: { "zz-mode-b": { value: { value: 4747, unit: "px" } } } }),
    secretToken("zz-token-type", "typography", { font_family: "Quokka Serif", font_size: 47.47, line_height: 47.47, font_weight: 700, letter_spacing: 4.747 }),
    secretToken("zz-token-text", "text", "Quokka variable words", { modes: { light: "Quokka light words", dark: "Quokka dark words" } }),
    secretToken("zz-token-formula", "spacing", { value: 0, unit: "px" }, { ...inCollection, formula: "{zz-token-size} * 4747" }),
  );
  nodes.find((node) => node.id.value === "zz-private-child")!.token_bindings!.gap = id("zz-token-formula");
  document.tokens.find((token) => token.id.value === "t-unused")!.description = "Was Quokka salary figure";

  document.styles = [
    { id: id("zz-style-secret"), name: "Quokka style", description: "Quokka style note", kind: "appearance", fills, strokes, shadows, corners },
    { id: id("zz-effect-secret"), name: "Quokka effect", kind: "effects", shadows, blur, more_blur: [{ kind: "background", radius: 47 }] },
    { id: id("s-open"), name: "Open style", description: "Like Walrus merger board", kind: "appearance", fills: [] },
  ] as never;
  document.fonts!.find((font) => font.family === "Quokka Serif")!.license = "Quokka license";
  document.fonts!.find((font) => font.family === "Quokka Serif")!.source = { kind: "google_fonts", commit: "4747".repeat(10), path: "ofl/quokka/Quokka-4747.ttf" };
  document.animated_pictures = [PICTURE];
  document.script_fonts = { emoji: true };
  document.export_presets = [{ id: id("preset-1"), name: "For Quokka private board", rows: [{ format: "png" }] }, { id: id("preset-2"), name: "Web", rows: [{ format: "png", suffix: "@2x" }] }];
  document.quality_reviews = [...(document.quality_reviews ?? []), { rule: "quokka-rule", node_id: id("zz-f-text"), fingerprint: "4747", actor: "Quokka reviewer", at: "4747-04-07T00:00:00Z" }];

  const manifest = document.manifest;
  manifest.breakpoints = [{ id: id("phone"), name: "Phone, as in Quokka private board", min_width: 0, max_width: 500 }];
  manifest.language = "en";
  const page = manifest.pages[0]!;
  page.sections = [{ id: id("sec-1"), name: "Quokka private board", frame_ids: [id("zz-private")] }, { id: id("sec-2"), name: "Main", frame_ids: [id("board"), id("zz-confidential")] }];
  page.export_areas = [{ id: id("area-1"), name: "Around Quokka private board", rect: { x: 0, y: 0, width: 100, height: 100 }, export_settings: [{ format: "png", suffix: "Walrus target" }] }];
  page.language = "en";
  page.guides = [{ id: id("g-page"), axis: "y", position: 16 }];
  page.modes = { "zz-collection-secret": "zz-mode-b" };
  page.canvas_color = { r: 1, g: 2, b: 3, a: 255 };
  return document;
}
