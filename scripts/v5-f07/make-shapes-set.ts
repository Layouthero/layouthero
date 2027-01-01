// V5-F07: writes the project file of `shapes.1`, the set beside v4-baseline. The document starts blank and
// changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f07/make-shapes-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-shapes-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  STROKE_HEADS,
  computeRequiredFeatures,
  defaultOverrideKeys,
  lineLayer,
  packArchive,
  parseId,
  shapeLayer,
  toJson,
  type LayerShape,
  type Node,
  type Operation,
  type Paint,
  type StrokeLayer,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-shapes";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { r: 24, g: 27, b: 42, a: 255 };
const RED: Paint = { kind: "solid", r: 191, g: 38, b: 38, a: 255 };
const BLUE: Paint = { kind: "solid", r: 36, g: 82, b: 209, a: 255 };
const WHITE: Paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };

function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: WHITE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const shape = (id: string, value: LayerShape, x: number, y: number, width: number, height: number, paint: Paint = BLUE, parent = "frame"): Node =>
  shapeLayer({ shape: value, id: parseId(id), name: id, parent_id: parseId(parent), geometry: { x, y, width, height, rotation: 0 }, paint });
const outline = (thickness: number, alpha = 255): StrokeLayer => ({
  id: "stroke-1", visible: true, thickness, align: "center", cap: "butt", join: "miter", dash: [], color: { ...INK, a: alpha },
});
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-shapes"), project_id: parseId("proj-shapes"), title: "Shapes",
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

const badge = [
  node("badge", "frame", null, [0, 0, 64, 64], { children: [parseId("badge-star")], paint: { kind: "solid", r: 236, g: 238, b: 245, a: 255 } }),
  shape("badge-star", { kind: "star", points: 8, ratio: 0.7 }, 8, 8, 48, 48, RED, "badge"),
];

apply(
  create(node("frame", "frame", null, [0, 0, 400, 320])),
  create(shape("triangle", { kind: "polygon", sides: 3 }, 16, 16, 64, 64)),
  create(shape("hexagon", { kind: "polygon", sides: 6, radius: 8 }, 96, 16, 64, 64)),
  create(shape("star", { kind: "star", points: 5, ratio: 0.382 }, 176, 16, 64, 64, RED)),
  create(shape("soft-star", { kind: "star", points: 7, ratio: 0.55, radius: 5 }, 256, 16, 96, 64, RED)),
  create({ ...shape("lined", { kind: "polygon", sides: 5 }, 16, 96, 64, 64), surface: { strokes: [outline(6, 128)] } }),
  create(shape("pie", { kind: "arc", start: -90, sweep: 250, inner: 0 }, 96, 96, 64, 64)),
  create(shape("ring", { kind: "arc", start: 0, sweep: 360, inner: 0.6 }, 176, 96, 64, 64, RED)),
  create(shape("gauge", { kind: "arc", start: 150, sweep: 240, inner: 0.7 }, 256, 96, 96, 64)),
  create(lineLayer({ id: parseId("plain-line"), name: "plain-line", parent_id: parseId("frame"), from: { x: 16, y: 184 }, to: { x: 112, y: 184 }, color: INK, thickness: 4 })),
  ...STROKE_HEADS.map((head, i) =>
    create(lineLayer({ id: parseId(`head-${head}`), name: `head-${head}`, parent_id: parseId("frame"), from: { x: 16, y: 204 + i * 20 }, to: { x: 112, y: 204 + i * 20 }, color: INK, thickness: 4, end_head: head }))),
  create(lineLayer({ id: parseId("both-ends"), name: "both-ends", parent_id: parseId("frame"), from: { x: 140, y: 200 }, to: { x: 230, y: 290 }, color: { ...INK, a: 128 }, thickness: 6, start_head: "circle", end_head: "arrow" })),
  { kind: "CreateComponent", component: { id: parseId("badge-component"), name: "Badge", root_node_id: parseId("badge"), nodes: badge, overrides_whitelist: defaultOverrideKeys(badge, "badge") } },
  { kind: "CreateInstance", id: parseId("placed"), component_id: parseId("badge-component"), parent_id: parseId("frame"), geometry: { x: 256, y: 190, width: 64, height: 64, rotation: 0 } },
);
apply({ kind: "UpdateNode", id: parseId("gauge"), patch: { geometry: { x: 256, y: 96, width: 96, height: 64, rotation: 15 } } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 400, 320);
if (scene.diagnostics.length > 0) throw new Error(scene.diagnostics.map((item) => item.message).join("; "));
const picture = encodePng({ width: 400, height: 320, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "shapes.lhproj": packed.bytes, "shapes.json": toJson(document), "shapes.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "shapes", file: `${SET}/shapes.lhproj`, origin: "scripts/v5-f07/make-shapes-set.ts", stored: "shapes.json", pictures: ["shapes.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
