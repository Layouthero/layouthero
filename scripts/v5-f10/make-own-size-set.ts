// 0.3.6 (V5-F10): writes the project files of `components.sizing.1`, a set beside v4-baseline. The document
// starts blank and changes only through validated command batches. It holds an instance with its own width, a
// nested one inside a component, and a pinned release of the library that carries it. The picture is the one the
// Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-own-size-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-own-size-set.js "$PWD"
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
  type Component,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-own-size";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-27T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const paint = (r: number, g: number, b: number): Node["paint"] => ({ kind: "solid", r, g, b, a: 255 });

const chip: Component = {
  id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"),
  nodes: [layer("chip-root", "frame", 0, 0, 60, 24, { paint: paint(74, 91, 214) })],
  overrides_whitelist: [],
};
const card: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
  nodes: [
    layer("card-root", "frame", 0, 0, 200, 80, { children: [parseId("card-chip")], paint: paint(232, 234, 244) }),
    // A nested instance with a width of its own.
    layer("card-chip", "instance", 12, 12, 140, 24, { parent_id: parseId("card-root"), component_ref: parseId("chip"), own_size: [true, false] }),
  ],
  overrides_whitelist: [],
};

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-own-size"), project_id: parseId("proj-own-size"), title: "Own size",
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

apply({ kind: "CreateComponent", component: chip }, { kind: "CreateComponent", component: card });
apply(
  { kind: "CreateInstance", id: parseId("own"), component_id: parseId("card"), parent_id: null, page_id: parseId("page-1") },
  { kind: "CreateInstance", id: parseId("follows"), component_id: parseId("card"), parent_id: null, page_id: parseId("page-1") },
);
apply(
  { kind: "UpdateNode", id: parseId("own"), patch: { geometry: { x: 24, y: 24, width: 260, height: 80, rotation: 0 }, own_size: [true, false] } },
  { kind: "UpdateNode", id: parseId("follows"), patch: { geometry: { x: 24, y: 120, width: 200, height: 80, rotation: 0 } } },
);
apply({ kind: "PublishLibraryRelease", version: "1.0.0" });
apply({ kind: "PinLibraryRelease", version: "1.0.0" });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 320, 220);
const wrong = scene.diagnostics.filter((item) => ["UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 320, height: 220, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "own-size.lhproj": packed.bytes, "own-size.json": toJson(document), "own-size.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "own-size", file: `${SET}/own-size.lhproj`, origin: "scripts/v5-f10/make-own-size-set.ts", stored: "own-size.json", pictures: ["own-size.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
