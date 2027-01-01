// V5-F07: writes the project file of `paint.path-box.1`, the set beside v4-baseline. The document starts blank and
// changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f07/make-path-box-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-path-box-set.js "$PWD"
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
  defaultOverrideKeys,
  lineLayer,
  packArchive,
  parseId,
  toJson,
  type CubicCurve,
  type Node,
  type Operation,
  type Paint,
  type StrokeLayer,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-path-box";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { r: 24, g: 27, b: 42, a: 255 };
const RED: Paint = { kind: "solid", r: 191, g: 38, b: 38, a: 255 };
const BLUE: Paint = { kind: "solid", r: 36, g: 82, b: 209, a: 255 };
const WHITE: Paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
const NONE: Paint = { kind: "none" };

function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: WHITE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

const curve = (id: string, ...v: number[]): CubicCurve => ({ id, p0: { x: v[0]!, y: v[1]! }, c1: { x: v[2]!, y: v[3]! }, c2: { x: v[4]!, y: v[5]! }, p1: { x: v[6]!, y: v[7]! } });
const stroke = (thickness: number, over: Partial<StrokeLayer> = {}): StrokeLayer => ({
  id: "stroke-1", visible: true, thickness, align: "center", cap: "round", join: "round", dash: [], color: INK, ...over,
});
/** A wave written for a box of 100 x 40. */
const wave: CubicCurve[] = [curve("a", 0, 20, 15, 0, 35, 0, 50, 20), curve("b", 50, 20, 65, 40, 85, 40, 100, 20)];
/** A drop written for a box of 80 x 80. */
const drop: CubicCurve[] = [curve("a", 40, 0, 60, 30, 80, 45, 80, 52), curve("b", 80, 52, 80, 90, 0, 90, 0, 52), curve("c", 0, 52, 0, 45, 20, 30, 40, 0)];
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-paths"), project_id: parseId("proj-paths"), title: "Paths",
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
  node("badge", "frame", null, [0, 0, 64, 64], { children: [parseId("badge-drop")], paint: { kind: "solid", r: 236, g: 238, b: 245, a: 255 } }),
  node("badge-drop", "rect", "badge", [8, 8, 48, 48], { paint: RED, surface: { curves: drop, path_box: { width: 80, height: 80 } } }),
];

apply(
  create(node("frame", "frame", null, [0, 0, 400, 320])),
  // Wider and taller than written, the line as wide as it is and the head its own size.
  create(node("wave", "rect", "frame", [16, 16, 240, 96], { paint: NONE, surface: { curves: wave, path_open: true, strokes: [stroke(6, { end_head: "arrow" })], path_box: { width: 100, height: 40 } } })),
  create(node("drop", "rect", "frame", [272, 16, 112, 64], { paint: BLUE, surface: { curves: drop, path_box: { width: 80, height: 80 }, strokes: [stroke(4)] } })),
  create(node("web", "rect", "frame", [16, 128, 64, 96], {
    paint: NONE,
    surface: {
      network: {
        vertices: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 100, y: 30 }, { id: "c", x: 40, y: 100 }],
        edges: [{ id: "ab", a: "a", b: "b" }, { id: "bc", a: "b", b: "c" }, { id: "ca", a: "c", b: "a" }],
        regions: [],
      },
      strokes: [stroke(3)],
      path_box: { width: 100, height: 100 },
    },
  })),
  // A level line: the box it was written for has no height, so there is nothing to stretch that way.
  create(node("level", "rect", "frame", [96, 128, 160, 8], { paint: NONE, surface: { curves: [curve("a", 0, 0, 33, 0, 67, 0, 100, 0)], path_open: true, strokes: [stroke(4)], path_box: { width: 100, height: 0 } } })),
  create(lineLayer({ id: parseId("arrow"), name: "arrow", parent_id: parseId("frame"), from: { x: 110, y: 150 }, to: { x: 250, y: 220 }, color: INK, thickness: 4, end_head: "triangle" })),
  // A path made before `path_box`: the resize below writes the size it had.
  create(node("old", "rect", "frame", [272, 100, 40, 40], { paint: RED, surface: { curves: [curve("a", 0, 0, 40, 0, 40, 0, 40, 40), curve("b", 40, 40, 0, 40, 0, 40, 0, 0)] } })),
  { kind: "CreateComponent", component: { id: parseId("badge-component"), name: "Badge", root_node_id: parseId("badge"), nodes: badge, overrides_whitelist: defaultOverrideKeys(badge, "badge") } },
  { kind: "CreateInstance", id: parseId("placed"), component_id: parseId("badge-component"), parent_id: parseId("frame"), geometry: { x: 272, y: 190, width: 64, height: 64, rotation: 0 } },
);
apply({ kind: "UpdateNode", id: parseId("old"), patch: { geometry: { x: 272, y: 100, width: 112, height: 72, rotation: 0 } } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 400, 320);
if (scene.diagnostics.length > 0) throw new Error(scene.diagnostics.map((item) => item.message).join("; "));
const picture = encodePng({ width: 400, height: 320, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "paths.lhproj": packed.bytes, "paths.json": toJson(document), "paths.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "paths", file: `${SET}/paths.lhproj`, origin: "scripts/v5-f07/make-path-box-set.ts", stored: "paths.json", pictures: ["paths.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
