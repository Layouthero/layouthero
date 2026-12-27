// 0.3.6 (V5-F10): writes the project file of `components.follow.1`, a set beside v4-baseline.
// The document starts blank and changes only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-follow-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-follow-set.js "$PWD"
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
  parseId,
  toJson,
  type Component,
  type Node,
  type Operation,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-follow";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-27T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const card: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
  nodes: [
    layer("card-root", "frame", 0, 0, 120, 80, { children: [parseId("box")] }),
    layer("box", "rect", 8, 8, 104, 64, { parent_id: parseId("card-root") }),
  ],
  overrides_whitelist: ["box.paint"],
};

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-follow"), project_id: parseId("proj-follow"), title: "Change once",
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

apply({ kind: "CreateComponent", component: card });
apply({ kind: "CreateInstance", id: parseId("use"), component_id: parseId("card"), parent_id: null, page_id: parseId("page-1") });
// The author turns on updating the component by hand.
apply({ kind: "UpdateComponent", id: parseId("card"), patch: { update_by_hand: true } });

const document = store.getDocument();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "follow.json"), toJson(document));
const set = {
  files: [
    { name: "follow", file: `${SET}/follow.json`, origin: "scripts/v5-f10/make-follow-set.ts", stored: "follow.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = ["follow.json"].map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "));
