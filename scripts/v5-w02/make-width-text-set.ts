// Writes the project file of `layout.width-text.1`, a set beside v4-baseline. The document starts
// blank and changes only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w02/make-width-text-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-width-text-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v5-width-text";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-28T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 24, g: 24, b: 24, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-width-text"), project_id: parseId("proj-width-text"), title: "Width text",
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

const frame = layer("frame", "frame", 0, 0, 800, 200, {
  size_mode: ["fill", "hug"], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  layout: { kind: "column", gap: 12, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" },
  children: [parseId("title"), parseId("lead")],
});
const words = (id: string, characters: string, font_size: number, line_height: number) =>
  layer(id, "text", 0, 0, 400, line_height, { parent_id: parseId("frame"), size_mode: ["fill", "hug"], text: { characters, font_size, line_height, font_id: "inter-regular-4.0" } });
apply(
  { kind: "CreateNode", node: frame, page_id: parseId("page-1") },
  { kind: "CreateNode", node: words("title", "One page for every width", 48, 56), page_id: parseId("page-1") },
  { kind: "CreateNode", node: words("lead", "The sizes follow the window.", 20, 28), page_id: parseId("page-1") },
  { kind: "DefineBreakpoint", breakpoint: { id: parseId("bp-narrow"), name: "Narrow", min_width: 0, max_width: 600 } },
);
apply(
  { kind: "SetWidthOverride", id: parseId("title"), range_ids: [parseId("bp-narrow")], set: { text: { font_size: 30, line_height: 36, letter_spacing: -0.5 } } },
  { kind: "SetWidthOverride", id: parseId("lead"), range_ids: [parseId("bp-narrow")], set: { text: { font_size: 16 } } },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "width-text.lhproj": packed.bytes, "width-text.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "width-text", file: `${SET}/width-text.lhproj`, origin: "scripts/v5-w02/make-width-text-set.ts", stored: "width-text.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "));
