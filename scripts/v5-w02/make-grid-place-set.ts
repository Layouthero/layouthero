// V5-W02: writes the project file of `layout.grid-place.1`, the set beside v4-baseline: a grid with a
// layer in column 3, row 2, another taking two rows, and another with its own alignment in its cell.
// The document starts blank and changes only through validated command batches. The picture is the one
// the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w02/make-grid-place-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-grid-place-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-grid-place";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const BLUE = { kind: "solid", r: 20, g: 80, b: 160, a: 255 } as const;
const PALE = { kind: "solid", r: 222, g: 232, b: 246, a: 255 } as const;
const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: BLUE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-grid-place"), project_id: parseId("proj-grid-place"), title: "Grid place",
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
  create(node("frame", "frame", null, [0, 0, 360, 240], { paint: WHITE })),
  create(node("first", "rect", "frame", [0, 0, 40, 24], { paint: PALE })),
  create(node("placed", "rect", "frame", [0, 0, 40, 24], { size_mode: ["fill", "fixed"] })),
  create(node("tall", "rect", "frame", [0, 0, 40, 24], { size_mode: ["fill", "fixed"] })),
  create(node("aligned", "rect", "frame", [0, 0, 40, 24], { size_mode: ["fill", "fill"] })),
);
apply(
  { kind: "SetLayout", id: parseId("frame"), layout: { kind: "grid", columns: 3, gap: 8, row_gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" } },
  { kind: "SetGridCell", id: parseId("placed"), grid_cell: { column: 3, row: 2 } },
  { kind: "SetGridCell", id: parseId("tall"), grid_cell: { rows: 2, align: "end" } },
  { kind: "SetGridCell", id: parseId("aligned"), grid_cell: { justify: "center", align: "center" } },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 320);
const wrong = scene.diagnostics.filter((item) => ["FONT_ITALIC_MISSING", "FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 320, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "grid-place.lhproj": packed.bytes, "grid-place.json": toJson(document), "grid-place.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "grid-place", file: `${SET}/grid-place.lhproj`, origin: "scripts/v5-w02/make-grid-place-set.ts", stored: "grid-place.json", pictures: ["grid-place.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => item.code).join(" "));
