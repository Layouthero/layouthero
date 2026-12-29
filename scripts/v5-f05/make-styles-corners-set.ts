// 0.4.10: writes the project file of `styles.corners.1`, a set beside v4-baseline. The document
// starts blank and changes only through validated command batches. The picture is the one the
// Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/make-styles-corners-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-styles-corners-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  packArchive,
  parseId,
  toJson,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-styles-corners";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(255, 255, 255) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-styles-corners"), project_id: parseId("proj-styles-corners"), title: "Styles corners",
      created_at: WHEN, updated_at: WHEN, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  },
});
function apply(...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

apply(
  { kind: "CreateToken", token: { id: parseId("round"), name: "radius.round", kind: { kind: "radius" }, value: 12, alias: null } },
  {
    kind: "CreateStyle",
    style: {
      id: parseId("panel"), name: "Panel", kind: "appearance",
      fills: [{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(74, 91, 214) } }],
      strokes: [{ id: "edge", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: rgb(24, 27, 42) }],
      corners: { radii: [10, 10, 10, 10], smooth: 0, proportion_lock: true },
    },
  },
  { kind: "CreateStyle", style: { id: parseId("lift"), name: "Lift", kind: "effects", shadows: [{ id: "drop", kind: "outer", visible: true, offset_x: 0, offset_y: 6, blur: 12, spread: 0, color: { r: 24, g: 27, b: 42, a: 115 } }] } },
);

// The corners of the style stand over the layer's radius variable; a text and an ellipse ignore them.
apply(
  { kind: "CreateNode", node: layer("panel-layer", "rect", 8, 8, 120, 72, { style: "panel", effect_style: "lift" }), page_id: parseId("page-1") },
  { kind: "BindToken", node_id: parseId("panel-layer"), property: "radius", token_id: parseId("round") },
  { kind: "CreateNode", node: layer("words", "text", 8, 96, 200, 24, { paint: { kind: "solid", ...rgb(24, 27, 42) }, style: "panel", text: { characters: "Corners", font_size: 20, font_id: "noto-sans-latin-400" } }), page_id: parseId("page-1") },
  { kind: "CreateNode", node: layer("ball", "ellipse", 220, 8, 72, 72, { style: "panel", surface: { corners: { radii: [36, 36, 36, 36], smooth: 0, proportion_lock: true } } }), page_id: parseId("page-1") },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 300, 160);
const wrong = scene.diagnostics.filter((item) => ["UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 300, height: 160, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "styles-corners.lhproj": packed.bytes, "styles-corners.json": toJson(document), "styles-corners.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "styles-corners", file: `${SET}/styles-corners.lhproj`, origin: "scripts/v5-f05/make-styles-corners-set.ts", stored: "styles-corners.json", pictures: ["styles-corners.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
