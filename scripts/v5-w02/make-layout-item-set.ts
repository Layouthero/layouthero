// Writes the project file of `layout.item.1`, a set beside v4-baseline. The document starts
// blank and changes only through validated command batches. No picture: the set proves that
// later builds keep the bytes, and the engine boxes are checked by the shared cases.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w02/make-layout-item-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-layout-item-set.js "$PWD"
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

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v5-layout-item";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-28T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-layout-item"), project_id: parseId("proj-layout-item"), title: "Layout item",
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

const row = layer("row", "frame", 8, 8, 240, 80, {
  layout: { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
  children: [parseId("a"), parseId("b"), parseId("c")],
});
apply(
  { kind: "CreateNode", node: row, page_id: parseId("page-1") },
  { kind: "CreateNode", node: layer("a", "rect", 0, 0, 40, 20, { parent_id: parseId("row") }), page_id: parseId("page-1") },
  { kind: "CreateNode", node: layer("b", "rect", 0, 0, 40, 30, { parent_id: parseId("row") }), page_id: parseId("page-1") },
  { kind: "CreateNode", node: layer("c", "rect", 0, 0, 40, 10, { parent_id: parseId("row") }), page_id: parseId("page-1") },
  { kind: "DefineBreakpoint", breakpoint: { id: parseId("bp-narrow"), name: "Narrow", min_width: 0, max_width: 500 } },
);
apply(
  { kind: "SetLayoutItem", id: parseId("b"), set: { align_self: "end", margin: { left: 8, top: 2 } } },
  { kind: "SetLayoutItem", id: parseId("c"), set: { align_self: "center", keeps_space: true } },
  { kind: "UpdateNode", id: parseId("c"), patch: { visible: false } },
  { kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("bp-narrow")], set: { align_self: "end" } },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "layout-item.lhproj": packed.bytes, "layout-item.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "layout-item", file: `${SET}/layout-item.lhproj`, origin: "scripts/v5-w02/make-layout-item-set.ts", stored: "layout-item.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "));
