// 0.5.1 (release 2 "Space"): writes the project file of `layout.space.1`, a set beside v4-baseline.
// The document starts blank and changes only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-layout-space-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-layout-space-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  parseId,
  setLayoutBatch,
  toJson,
  type Node,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v5-layout-space";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-27T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);
mkdirSync(OUT, { recursive: true });

const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const store = new DocumentStore({
  document: {
    manifest: {
      document_id: parseId("doc-space"),
      project_id: parseId("proj-space"),
      title: "Space",
      format_version: FORMAT_VERSION,
      created_at: WHEN,
      updated_at: WHEN,
      active_branch: null,
      required_features: [],
      revision: 0,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
    },
    components: [],
    tokens: [],
  },
});

// A row spreading its children with `around` and a negative gap, and a wrap whose lines sit
// `center` along its height: both are `layout.space.1`.
const row = store.applyBatch({
  expected_revision: store.getRevision(),
  idempotency_key: "space-row",
  operations: [{ kind: "CreateNode", node: layer("row", "frame", 0, 0, 300, 60) }],
});
if (!row.ok) throw new Error("row: " + row.error);
const rowLayout = store.applyBatch(setLayoutBatch(store.getDocument(), parseId("row"), {
  kind: "row", gap: -8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start", distribute: "around",
}));
if (!rowLayout.ok) throw new Error("row layout: " + rowLayout.error);
const wrap = store.applyBatch({
  expected_revision: store.getRevision(),
  idempotency_key: "space-wrap",
  operations: [{ kind: "CreateNode", node: layer("wrap", "frame", 0, 100, 200, 120) }],
});
if (!wrap.ok) throw new Error("wrap: " + wrap.error);
const wrapLayout = store.applyBatch(setLayoutBatch(store.getDocument(), parseId("wrap"), {
  kind: "wrap", gap: 10, row_gap: 6, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start", align_content: "center",
}));
if (!wrapLayout.ok) throw new Error("wrap layout: " + wrapLayout.error);

const document = store.getDocument();
const features = computeRequiredFeatures(document);
const stored = toJson(document);
writeFileSync(join(OUT, "space.json"), stored);
writeFileSync(join(OUT, "set.json"), JSON.stringify({
  files: [{
    name: "space",
    file: `${SET}/space.json`,
    origin: "scripts/v5-f10/make-layout-space-set.ts",
    stored: "space.json",
    pictures: [],
    features,
  }],
}, null, 2) + "\n");
writeFileSync(join(OUT, "SHA256SUMS"), `${sha(new TextEncoder().encode(stored))}  ${SET}/space.json\n`);
console.log("wrote", SET, features.join(", "));
