// V5-F14: writes the project file of `export.settings.1`, the set beside v4-baseline: rows on layers, on an export
// area and on a component, and two presets. The document starts blank and changes only through validated command
// batches. It has no picture of its own: rows change no pixel of the page.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f14/make-export-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-export-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DocumentStore, FORMAT_VERSION, computeRequiredFeatures, packArchive, parseId, toJson, type Node, type Operation } from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-export";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
function node(id: string, name: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-export"), project_id: parseId("proj-export"), title: "Export",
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
  create(node("frame", "Screen", "frame", null, [0, 0, 360, 240], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })),
  create(node("close", "icons/Close", "rect", "frame", [16, 16, 24, 24])),
  create(node("card", "Card", "rect", "frame", [56, 16, 120, 80])),
  {
    kind: "CreateComponent",
    component: { id: parseId("badge"), name: "Badge", root_node_id: parseId("badge-root"), nodes: [node("badge-root", "Badge", "rect", null, [0, 0, 40, 20])], overrides_whitelist: ["name"] },
  },
  { kind: "CreateInstance", id: parseId("badge-use"), component_id: parseId("badge"), page_id: parseId("page-1") },
  { kind: "CreateExportArea", page_id: parseId("page-1"), id: parseId("header"), name: "Header", rect: { x: 0, y: 0, width: 360, height: 112 } },
);
apply(
  { kind: "UpdateNode", id: parseId("close"), patch: { export_settings: [{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }] } },
  {
    kind: "UpdateNode",
    id: parseId("card"),
    patch: {
      export_settings: [
        { format: "webp", size: { by: "width", value: 640 }, quality: 80, lossless: true, outside: false, frame_fill: false, prefix: "web-" },
        { format: "jpg", size: { by: "height", value: 160 }, background: { r: 24, g: 27, b: 42 }, resampling: "sharp" },
        { format: "avif", resampling: "pixels", suffix: "_px" },
      ],
    },
  },
  { kind: "UpdateNode", id: parseId("badge-root"), patch: { export_settings: [{ suffix: "-badge" }] } },
  { kind: "UpdateExportArea", page_id: parseId("page-1"), id: parseId("header"), patch: { export_settings: [{ format: "jpg" }] } },
  {
    kind: "SetExportPresets",
    presets: [
      { id: parseId("web"), name: "Web", rows: [{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }] },
      { id: parseId("print"), name: "Druk zażółć", rows: [{ size: { by: "scale", value: 4 } }] },
    ],
  },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "export.lhproj": packed.bytes, "export.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "export", file: `${SET}/export.lhproj`, origin: "scripts/v5-f14/make-export-set.ts", stored: "export.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
