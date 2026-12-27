// 0.3.6 (V5-F10): writes the project file of `components.overrides.2`, a set beside v4-baseline.
// The document starts blank and changes only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-overrides-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-overrides-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-overrides";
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
    layer("box", "rect", 8, 8, 104, 64, {
      parent_id: parseId("card-root"),
      surface: {
        fills: [{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 74, g: 91, b: 214, a: 255 } } }],
        blur: { kind: "layer", radius: 2 },
      },
    }),
  ],
  overrides_whitelist: ["box.paint"],
};

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-overrides"), project_id: parseId("proj-overrides"), title: "Own look",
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
// An instance's own look: the whole fills list, empty meaning none, and a lock on the paint.
apply({ kind: "SetOverride", instance_id: parseId("use"), key: "box.surface.fills", value: [] });
apply({ kind: "UpdateComponent", id: parseId("card"), patch: { locked_overrides: ["box.paint"] } });

const document = store.getDocument();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "overrides.json"), toJson(document));
const set = {
  files: [
    { name: "overrides", file: `${SET}/overrides.json`, origin: "scripts/v5-f10/make-overrides-set.ts", stored: "overrides.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = ["overrides.json"].map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "));
