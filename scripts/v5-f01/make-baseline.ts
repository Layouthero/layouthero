// V5-F01: writes the set of project files as the last build before V4.1 (commit 96403091) saves them.
// Every document starts blank, as `layouthero init` makes it, and changes only through validated
// command batches and the brief functions. The pictures are those `layouthero check` draws with the Rust engine.
//
// Run once, from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f01/make-baseline.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-baseline.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: the set proves that later builds keep
// what an earlier one wrote. A new feature adds a new file.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  computeRequiredFeatures,
  packArchive,
  parseId,
  toJson,
  unpackArchiveBytes,
  validateStrict,
  type AssetEntry,
  type Document,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { addStateException, type BriefDocument } from "../../packages/core/src/brief";
import { buttonTemplate, cardTemplate } from "../../packages/core/src/ds-components.fixture";
import { setNodeSurfaceCommand, type NodeSurface } from "../../packages/core/src/surface";
import { interFace } from "../../packages/core/src/textWeight";
import { encodePng } from "../../packages/cli/src/png";
import { runDesignCheck } from "../../packages/cli/src/check";
import { readValidDesign } from "../../packages/cli/src/designFile";
import { openRustRenderer } from "../../packages/renderer/src/index";
import { exampleBrief } from "../../apps/web/src/kits/exampleBrief";

const ROOT = process.argv[2] ?? process.cwd();
const OUT = join(ROOT, "packages/core/src/__fixtures__/v4-baseline");
const WHEN = "2026-12-24T00:00:00.000Z";

/** Files that exist already: they stay where they are and get a stored form and pictures here. */
const REUSED: Array<{ name: string; file: string; origin: string }> = [
  { name: "reused-design-check", file: "examples/design-check/design.json", origin: "the design check example" },
  { name: "reused-archive-v0", file: "packages/core/src/__fixtures__/archive-v0-doc-v0.lhproj", origin: "core fixture, archive 0 and document 0" },
  { name: "reused-archive-v1", file: "packages/core/src/__fixtures__/archive-v1-doc-v1.lhproj", origin: "core fixture, archive 1" },
  { name: "reused-pf21-mobile", file: "docs/production-plan/evidence/PF21/archives/pf21-kit-mobile.lhproj", origin: "PF21 starter kit, written before archives listed required_features" },
  { name: "reused-p1-b-01", file: "docs/production-plan/evidence/P1-B-01/after/scene.lhproj", origin: "P1-B-01 scene with rounded corners" },
  { name: "reused-d21-brief", file: "docs/production-plan/evidence/D21-BRIEF/browser/exported.lhproj", origin: "D21 export with a brief" },
];

const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const ACCENT = { kind: "solid", r: 88, g: 73, b: 213, a: 255 } as const;
const SOFT = { kind: "solid", r: 233, g: 231, b: 250, a: 255 } as const;
const NONE = { kind: "none" } as const;
const rgba = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const pad = (all: number) => ({ top: all, right: all, bottom: all, left: all });

function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: kind === "text" ? INK : ACCENT, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

const text = (id: string, parent: string, box: [number, number, number, number], characters: string, extra: Record<string, unknown> = {}): Node =>
  node(id, "text", parent, box, { text: { characters, font_size: 16, font_id: PINNED_FONT_ID, ...extra } });

const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });
const frame = (extra: Partial<Node> = {}, width = 360, height = 320): Operation => create(node("frame", "frame", null, [0, 0, width, height], { paint: WHITE, ...extra }));

/** A blank project, the same as `layouthero init` makes, with fixed ids and times. */
function blank(name: string): DocumentStore {
  return new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId(`doc-${name}`), project_id: parseId(`proj-${name}`), title: name,
        created_at: WHEN, updated_at: WHEN, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
}

function apply(store: DocumentStore, ...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

function surface(store: DocumentStore, id: string, value: NodeSurface): void {
  const command = setNodeSurfaceCommand(store.getDocument(), parseId(id), value);
  if (!command.ok) throw new Error(command.message);
  const result = store.applyBatch(command.batch);
  if (!result.ok) throw new Error(result.error.message);
}

interface Built {
  document: Document;
  assets?: Record<string, Uint8Array>;
  assetEntries?: Record<string, AssetEntry>;
  brief?: BriefDocument;
}

function textAndWeights(): Built {
  const store = blank("text");
  apply(
    store,
    frame(),
    create(text("regular", "frame", [16, 16, 328, 24], "Regular: zażółć gęślą jaźń")),
    create(text("medium", "frame", [16, 48, 328, 24], "Medium weight", { font_id: interFace(500).id })),
    create(text("bold", "frame", [16, 80, 328, 32], "Bold heading", { font_id: interFace(700).id, font_size: 22 })),
    create(text("right", "frame", [16, 120, 328, 64], "Aligned to the right with its own line height, on two lines of text.", { align: "right", line_height: 28 })),
    create(text("centre", "frame", [16, 196, 328, 24], "Centred", { align: "center" })),
    create(text("arabic", "frame", [16, 232, 328, 32], "مرحبا بالعالم 2026", { font_size: 20 })),
  );
  surface(store, "arabic", { text_composition: { direction: "auto", ligatures: true, fallback_font_id: "amiri-regular-1.001" } });
  return { document: store.getDocument() };
}

function tokens(): Built {
  const store = blank("tokens");
  const token = (id: string, name: string, kind: string, value: unknown, extra: Record<string, unknown> = {}): Operation =>
    ({ kind: "CreateToken", token: { id: parseId(id), name, kind: { kind }, value, alias: null, ...extra } }) as Operation;
  apply(
    store,
    token("blue", "color.blue", "color", "#2747d9", { modes: { light: "#2747d9", dark: "#8fa2ff" } }),
    token("accent", "color.accent", "color", "#2747d9", { alias: parseId("blue"), tier: "semantic" }),
    token("space", "space.m", "spacing", { value: 16, unit: "px" }),
    token("round", "radius.m", "radius", { value: 12, unit: "px" }),
    token("body", "text.body", "typography", { font_family: "Inter", font_size: 18, line_height: 26, font_weight: 600 }),
    { kind: "SetArtworkTheme", theme: "dark" },
    frame({ layout: { kind: "column", gap: 8, padding: pad(16), align: "start" } }),
    create(node("card", "rect", "frame", [0, 0, 200, 80])),
    create(text("label", "frame", [0, 0, 328, 32], "Bound to a text style")),
  );
  apply(
    store,
    { kind: "BindToken", node_id: parseId("card"), property: "fill", token_id: parseId("accent") },
    { kind: "BindToken", node_id: parseId("card"), property: "radius", token_id: parseId("round") },
    { kind: "BindToken", node_id: parseId("label"), property: "typography", token_id: parseId("body") },
    { kind: "BindToken", node_id: parseId("frame"), property: "gap", token_id: parseId("space") },
    { kind: "BindToken", node_id: parseId("frame"), property: "padding", token_id: parseId("space") },
  );
  return { document: store.getDocument() };
}

function components(): Built {
  const store = blank("components");
  apply(
    store,
    { kind: "CreateComponent", component: buttonTemplate() },
    { kind: "CreateComponent", component: cardTemplate() },
    frame(),
    { kind: "CreateInstance", id: parseId("button-1"), component_id: parseId("comp-btn"), parent_id: parseId("frame"), page_id: parseId("page-1"), geometry: { x: 16, y: 16, width: 160, height: 40, rotation: 0 } },
    { kind: "CreateInstance", id: parseId("button-2"), component_id: parseId("comp-btn"), parent_id: parseId("frame"), page_id: parseId("page-1"), geometry: { x: 16, y: 72, width: 160, height: 40, rotation: 0 } },
    { kind: "CreateInstance", id: parseId("card-1"), component_id: parseId("comp-card"), parent_id: parseId("frame"), page_id: parseId("page-1"), geometry: { x: 16, y: 128, width: 240, height: 120, rotation: 0 } },
  );
  apply(
    store,
    { kind: "SetOverride", instance_id: parseId("button-1"), key: "label", value: "Send invoice" },
    { kind: "SetOverride", instance_id: parseId("button-1"), key: "showIcon", value: false },
    { kind: "SetInstanceVariant", instance_id: parseId("button-2"), variant: { tone: "secondary", state: "default" } },
    { kind: "PublishLibraryRelease", version: "1.0.0" },
  );
  apply(store, { kind: "PinLibraryRelease", version: "1.0.0" });
  return { document: store.getDocument() };
}

function surfaces(): Built {
  const store = blank("surfaces");
  const at = (column: number, row: number): [number, number, number, number] => [16 + column * 116, 16 + row * 100, 100, 84];
  const shapes = ["corners", "linear", "radial", "angular", "stroke", "shadow", "blur", "blend", "curves", "network", "adjust", "boolean"];
  apply(store, frame({}, 480, 420), ...shapes.map((id, index) => create(node(id, "rect", "frame", at(index % 4, Math.floor(index / 4))))));
  apply(
    store,
    create(node("masked", "group", "frame", at(0, 3), { paint: NONE })),
    create(node("mask-shape", "ellipse", "masked", [0, 0, 84, 84])),
    create(node("mask-fill", "rect", "masked", [0, 0, 100, 84], { paint: SOFT })),
    create(node("bool-a", "rect", "boolean", [0, 0, 60, 60])),
    create(node("bool-b", "ellipse", "boolean", [30, 24, 60, 60])),
  );
  const stops = [{ id: "s0", offset: 0, color: rgba(88, 73, 213) }, { id: "s1", offset: 1, color: rgba(20, 184, 166) }];
  const fill = (paint: object) => ({ id: "f1", visible: true, opacity: 1, blend: "normal", paint }) as never;
  surface(store, "corners", { corners: { radii: [24, 4, 24, 4], smooth: 1, proportion_lock: false } });
  surface(store, "linear", { fills: [fill({ kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops } })] });
  surface(store, "radial", { fills: [fill({ kind: "gradient", gradient: { kind: "radial", cx: 0.5, cy: 0.5, r: 0.6, stops } })] });
  surface(store, "angular", { fills: [fill({ kind: "gradient", gradient: { kind: "angular", cx: 0.5, cy: 0.5, rotation: 45, stops } })] });
  surface(store, "stroke", { strokes: [{ id: "k1", visible: true, thickness: 6, align: "inner", cap: "round", join: "round", dash: [10, 4], color: rgba(234, 88, 12) }] });
  surface(store, "shadow", { shadows: [{ id: "h1", visible: true, kind: "outer", blur: 12, spread: 2, offset_x: 4, offset_y: 6, color: rgba(0, 0, 0, 110) }] });
  surface(store, "blur", { blur: { kind: "layer", radius: 6 } });
  surface(store, "blend", { blend: { mode: "multiply", isolated: false } });
  surface(store, "curves", { curves: [{ id: "c1", p0: { x: 0, y: 84 }, c1: { x: 20, y: 0 }, c2: { x: 80, y: 0 }, p1: { x: 100, y: 84 } }], path_open: true, strokes: [{ id: "k2", visible: true, thickness: 4, align: "center", cap: "round", join: "round", dash: [], color: rgba(24, 27, 42) }] });
  surface(store, "network", {
    network: {
      vertices: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 100, y: 20 }, { id: "c", x: 40, y: 84 }],
      edges: [{ id: "ab", a: "a", b: "b" }, { id: "bc", a: "b", b: "c" }, { id: "ca", a: "c", b: "a" }],
      regions: [{ id: "r", edge_ids: ["ab", "bc", "ca"], open: false }],
    },
  });
  surface(store, "adjust", { image_adjust: { exposure: 0.2, saturation: -0.3, contrast: 0.1, decode: "ok", last_good: null } });
  surface(store, "boolean", { boolean: { op: "subtract", argument_ids: ["bool-a", "bool-b"] } });
  surface(store, "mask-fill", { mask: { kind: "vector", mask_id: "mask-shape" } });
  return { document: store.getDocument() };
}

function images(): Built {
  const width = 48;
  const height = 32;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      pixels.set((Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? [88, 73, 213, 255] : [20, 184, 166, 255], (y * width + x) * 4);
    }
  }
  const bytes = encodePng({ width, height, rgba: pixels });
  const hash = createHash("sha256").update(bytes).digest("hex");
  const store = blank("images");
  apply(
    store,
    frame({}, 360, 260),
    create(node("photo", "image", "frame", [16, 16, 160, 100], { asset_ref: hash, paint: NONE })),
    ...(["fill", "fit", "crop", "tile"] as const).map((mode, index) => create(node(`fill-${mode}`, "rect", "frame", [16 + index * 84, 140, 76, 90], { paint: NONE }))),
  );
  for (const mode of ["fill", "fit", "crop", "tile"] as const) {
    surface(store, `fill-${mode}`, {
      fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: hash, status: "ok", scale_mode: mode, ...(mode === "tile" ? { tile_scale: 0.5 } : {}) } }],
    });
  }
  return {
    document: store.getDocument(),
    assets: { [hash]: bytes },
    assetEntries: { [hash]: { sha256: hash, mime_type: "image/png", byte_size: bytes.byteLength, dimensions: { width, height }, license: "CC0-1.0", source: "Drawn by scripts/v5-f01/make-baseline.ts" } },
  };
}

function layout(): Built {
  const store = blank("layout");
  apply(
    store,
    frame({ layout: { kind: "column", gap: 8, padding: pad(12), align: "start" } }, 480, 360),
    create(node("row", "frame", "frame", [0, 0, 456, 56], { paint: SOFT, layout: { kind: "row", gap: 8, padding: pad(8), align: "center", distribute: "between" } })),
    create(node("one", "rect", "row", [0, 0, 60, 40])),
    create(node("two", "rect", "row", [0, 0, 60, 40])),
    create(node("grid", "frame", "frame", [0, 0, 456, 120], { paint: SOFT, layout: { kind: "grid", columns: 3, gap: 8, row_gap: 8, padding: pad(8), align: "start" } })),
    create(node("wide", "rect", "grid", [0, 0, 100, 40])),
    create(node("cell", "rect", "grid", [0, 0, 100, 40])),
    create(node("cell-2", "rect", "grid", [0, 0, 100, 40])),
    create(node("wrap", "frame", "frame", [0, 0, 456, 120], { paint: SOFT, layout: { kind: "wrap", gap: 8, row_gap: 8, padding: pad(8), align: "start", distribute: "end" } })),
    ...[1, 2, 3].map((n) => create(node(`chip-${n}`, "rect", "wrap", [0, 0, 120, 32]))),
    create(node("badge", "ellipse", "wrap", [420, 4, 24, 24], { paint: INK })),
  );
  apply(
    store,
    { kind: "SetGridSpan", id: parseId("wide"), grid_span: { columns: 2 } },
    { kind: "SetPlacement", id: parseId("badge"), placement: { x: { kind: "end", offset: 8 }, y: { kind: "start", offset: 8 } } as never },
    { kind: "DefineBreakpoint", breakpoint: { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 } },
    { kind: "SetWidthOverride", id: parseId("row"), range_ids: [parseId("phone")], set: { layout: { kind: "column", gap: 4, padding: pad(4), align: "start" }, size: { height: 96 } } },
    { kind: "SetWidthOverride", id: parseId("chip-3"), range_ids: [parseId("phone")], set: { visible: false } },
    { kind: "CreateSection", page_id: parseId("page-1"), id: parseId("section"), name: "Screens", frame_ids: [parseId("frame")] },
    { kind: "CreateExportArea", page_id: parseId("page-1"), id: parseId("area"), name: "Header", rect: { x: 0, y: 0, width: 480, height: 96 } },
    { kind: "UpdateNode", id: parseId("frame"), patch: { layout_grids: [{ id: parseId("columns"), kind: "columns", count: 4, margin: 12, gutter: 8, visible: true }], baseline_grid: { offset: 0, step: 8, visible: true } } },
  );
  return { document: store.getDocument() };
}

function prototype(): Built {
  const store = blank("prototype");
  const screen = (id: string, x: number): Operation => create(node(id, "frame", null, [x, 0, 200, 320], { paint: WHITE }));
  apply(store, { kind: "CreateComponent", component: buttonTemplate() }, screen("home", 0), screen("detail", 240), screen("menu", 480));
  apply(
    store,
    create(node("to-detail", "rect", "home", [16, 16, 168, 40])),
    create(node("open-menu", "rect", "home", [16, 72, 168, 40])),
    create(node("close-menu", "rect", "menu", [16, 16, 168, 40])),
    { kind: "CreateInstance", id: parseId("toggle"), component_id: parseId("comp-btn"), parent_id: parseId("home"), page_id: parseId("page-1"), geometry: { x: 16, y: 128, width: 160, height: 40, rotation: 0 } },
    create(text("title", "detail", [16, 16, 168, 24], "Detail")),
  );
  const link = (id: string, source: string, target: string, extra: Record<string, unknown> = {}): Operation =>
    ({ kind: "CreatePrototypeLink", page_id: parseId("page-1"), id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target), ...extra }) as Operation;
  apply(
    store,
    { kind: "SetPrototypeStartFrame", page_id: parseId("page-1"), frame_id: parseId("home") },
    link("l1", "to-detail", "detail", { transition: { kind: "dissolve", duration_ms: 300, easing: "ease_in_out" } }),
    link("l2", "open-menu", "menu", { action: "open_overlay", overlay: { modal: true, position: "bottom", close_on_outside_click: true } }),
    link("l3", "close-menu", "menu", { action: "close_overlay" }),
    link("l4", "toggle", "home", { action: "set_variant", variant_change: { instance_node_id: parseId("toggle"), values: { tone: "secondary" } } }),
    link("l5", "detail", "home", { trigger: "after_delay", delay_ms: 2000 }),
  );
  return { document: store.getDocument() };
}

function briefAndReviews(): Built {
  const store = blank("brief");
  apply(store, frame({ name: "Home" }, 360, 200), create(text("heading", "frame", [16, 16, 328, 24], "A screen with a plan")));
  apply(store, { kind: "SetQualityReview", rule: "contrast", node_id: parseId("heading"), fingerprint: "fixture-fingerprint", actor: "fixture", at: WHEN });
  const made = exampleBrief("example-first", "brief", store.getDocument(), "en")!;
  const excepted = addStateException(made, { stateId: made.screens[0]!.states[0]!.id, reason: "No evidence is needed for a fixture", author: "fixture" });
  return { document: store.getDocument(), brief: { ...excepted, updatedAt: WHEN } };
}

const GENERATED: Array<[string, () => Built]> = [
  ["text", textAndWeights],
  ["tokens", tokens],
  ["components", components],
  ["surfaces", surfaces],
  ["images", images],
  ["layout", layout],
  ["prototype", prototype],
  ["brief", briefAndReviews],
];

/** The pictures of every screen of `file`, the ones `layouthero check` draws with the engine. */
async function draw(name: string, file: string): Promise<string[]> {
  const out = mkdtempSync(join(tmpdir(), "lh-v4-baseline-"));
  const result = join(out, "result");
  const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
  try {
    const { document, assets = {} } = await readValidDesign(join(ROOT, file));
    runDesignCheck({ document, assets, engine }, ["--baseline", join(out, "none"), "--out", result], () => {});
  } catch (error) {
    // Two old core fixtures hold no frame at all: there is nothing to draw, and set.json says so with [].
    if ((error as Error).message !== "the design has no visible frame to draw") throw error;
    return [];
  } finally {
    engine.dispose();
  }
  const report = JSON.parse(readFileSync(join(result, "report.json"), "utf8")) as { images_not_drawn: Array<{ layer: string; reason: string }> };
  for (const gap of report.images_not_drawn) console.log(`${name}: image not drawn: ${gap.layer}: ${gap.reason}`);
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else if (entry.name.endsWith(".png")) found.push(join(dir, entry.name));
    }
  };
  walk(result);
  const pictures = found.sort().map((source, index) => {
    const picture = found.length === 1 ? `${name}.png` : `${name}-${index + 1}.png`;
    copyFileSync(source, join(OUT, picture));
    return picture;
  });
  rmSync(out, { recursive: true, force: true });
  return pictures;
}

async function run(): Promise<void> {
  if (existsSync(OUT)) throw new Error(`${OUT} exists; the baseline is written once`);
  mkdirSync(OUT, { recursive: true });
  const set: Array<Record<string, unknown>> = [];
  const add = async (name: string, file: string, origin: string, document: Document): Promise<void> => {
    const valid = validateStrict(document);
    if (!valid.ok) throw new Error(`${name}: ${valid.error.message}`);
    // The form in which the editor stores a project; the Rust engine reads it too.
    writeFileSync(join(OUT, `${name}.json`), toJson(valid.value));
    set.push({ name, file, origin, stored: `${name}.json`, pictures: await draw(name, file), features: computeRequiredFeatures(valid.value) });
  };
  for (const [name, build] of GENERATED) {
    const built = build();
    const packed = await packArchive({ document: built.document, assets: built.assets ?? {}, manifest: { assets: built.assetEntries ?? {} }, ...(built.brief ? { brief: built.brief } : {}) });
    if (!packed.ok || !packed.bytes) throw new Error(`${name}: ${packed.errors.join("; ")}`);
    const file = `packages/core/src/__fixtures__/v4-baseline/${name}.lhproj`;
    writeFileSync(join(ROOT, file), packed.bytes);
    await add(name, file, "scripts/v5-f01/make-baseline.ts", built.document);
  }
  for (const reused of REUSED) {
    const bytes = new Uint8Array(readFileSync(join(ROOT, reused.file)));
    let document: Document;
    if (reused.file.endsWith(".json")) document = JSON.parse(new TextDecoder().decode(bytes)) as Document;
    else {
      const unpacked = await unpackArchiveBytes(bytes);
      if (!unpacked.archive) throw new Error(`${reused.file}: ${unpacked.errors.join("; ")}`);
      document = unpacked.archive.document as Document;
    }
    await add(reused.name, reused.file, reused.origin, document);
  }
  writeFileSync(join(OUT, "set.json"), `${JSON.stringify({ made_with: "96403091", files: set }, null, 2)}\n`);
  const sha = (path: string): string => createHash("sha256").update(readFileSync(join(ROOT, path))).digest("hex");
  const listed = [
    ...set.flatMap((entry) => [entry.file as string, ...[entry.stored as string, ...(entry.pictures as string[])].map((name) => `packages/core/src/__fixtures__/v4-baseline/${name}`)]),
    "packages/core/src/__fixtures__/v4-baseline/set.json",
  ];
  writeFileSync(join(OUT, "SHA256SUMS"), [...new Set(listed)].sort().map((path) => `${sha(path)}  ${path}\n`).join(""));
  console.log(`wrote ${set.length} project files to ${OUT}`);
}

await run();
