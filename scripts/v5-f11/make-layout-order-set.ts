// 0.5.1 (release 3 "Order"): writes the project file of `layout.order.1`, a set beside v5-layout-space.
// The document starts blank and changes only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f11/make-layout-order-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-layout-order-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v5-layout-order";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-28T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "order.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);
mkdirSync(OUT, { recursive: true });

const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const store = new DocumentStore({
  document: {
    manifest: {
      document_id: parseId("doc-order"),
      project_id: parseId("proj-order"),
      title: "Order",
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

// A row with `reverse` and `first_on_top`, and a grid with `first_on_top` and a child carrying
// `stack_order`: all `layout.order.1`.
const row = store.applyBatch({
  expected_revision: store.getRevision(),
  idempotency_key: "order-row",
  operations: [{ kind: "CreateNode", node: layer("row", "frame", 0, 0, 300, 60) }],
});
if (!row.ok) throw new Error("row: " + row.error);
const rowLayout = store.applyBatch(setLayoutBatch(store.getDocument(), parseId("row"), {
  kind: "row", gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start", reverse: true, stacking: "first_on_top",
}));
if (!rowLayout.ok) throw new Error("row layout: " + rowLayout.error);
const grid = store.applyBatch({
  expected_revision: store.getRevision(),
  idempotency_key: "order-grid",
  operations: [{ kind: "CreateNode", node: layer("grid", "frame", 0, 100, 200, 120) }],
});
if (!grid.ok) throw new Error("grid: " + grid.error);
const gridLayout = store.applyBatch(setLayoutBatch(store.getDocument(), parseId("grid"), {
  kind: "grid", columns: 2, gap: 8, row_gap: 6, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start", stacking: "first_on_top",
}));
if (!gridLayout.ok) throw new Error("grid layout: " + gridLayout.error);
const child = store.applyBatch({
  expected_revision: store.getRevision(),
  idempotency_key: "order-child",
  operations: [{ kind: "CreateNode", node: layer("child", "rect", 4, 4, 40, 20, { stack_order: -3 }) }],
});
if (!child.ok) throw new Error("child: " + child.error);

const document = store.getDocument();
const features = computeRequiredFeatures(document);
const stored = toJson(document);
writeFileSync(join(OUT, "order.json"), stored);
writeFileSync(join(OUT, "set.json"), JSON.stringify({
  files: [{
    name: "order",
    file: `${SET}/order.json`,
    origin: "scripts/v5-f11/make-layout-order-set.ts",
    stored: "order.json",
    pictures: [],
    features,
  }],
}, null, 2) + "\n");
writeFileSync(join(OUT, "SHA256SUMS"), `${sha(new TextEncoder().encode(stored))}  ${SET}/order.json\n`);
console.log("wrote", SET, features.join(", "));
