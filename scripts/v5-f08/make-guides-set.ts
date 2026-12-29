// V5-F08: writes the project file of `guides.1`, the set beside v4-baseline: guides of the page and of a frame,
// row and square grids, and the column and baseline grids that stand beside them. The document starts blank and
// changes only through validated command batches. The picture is the one the Rust engine draws: none of them is in it.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f08/make-guides-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-guides-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-guides";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-guides"), project_id: parseId("proj-guides"), title: "Guides",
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

const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const page = parseId("page-1");
apply(
  create(node("frame", "frame", null, [0, 0, 360, 360], {
    paint: WHITE,
    layout_grids: [
      { id: parseId("columns"), kind: "columns", count: 4, margin: 16, gutter: 8, visible: true },
      { id: parseId("rows"), kind: "rows", count: 3, margin: 16, gutter: 8, visible: true },
      { id: parseId("squares"), kind: "square", size: 24, visible: false },
    ],
    baseline_grid: { offset: 4, step: 8, visible: true },
  })),
  create(node("box", "rect", "frame", [40, 56, 120, 80])),
);
apply(
  { kind: "AddGuide", page_id: page, guide: { id: parseId("left"), axis: "x", position: -40 } },
  { kind: "AddGuide", page_id: page, guide: { id: parseId("top"), axis: "y", position: 180, locked: true, color: { r: 0, g: 128, b: 255, a: 255 } } },
  { kind: "AddGuide", page_id: page, node_id: parseId("frame"), guide: { id: parseId("left"), axis: "x", position: 40 } },
  { kind: "AddGuide", page_id: page, node_id: parseId("frame"), guide: { id: parseId("base"), axis: "y", position: 136.5, color: { r: 255, g: 0, b: 0, a: 255 } } },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 360);
const wrong = scene.diagnostics.filter((item) => ["FONT_ITALIC_MISSING", "FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 360, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "guides.lhproj": packed.bytes, "guides.json": toJson(document), "guides.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "guides", file: `${SET}/guides.lhproj`, origin: "scripts/v5-f08/make-guides-set.ts", stored: "guides.json", pictures: ["guides.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => item.code).join(" "));
