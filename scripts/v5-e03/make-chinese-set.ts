// V5-E03 (0.3.11): writes the project file of `text.cjk.2`, the set beside v4-baseline. The document starts
// blank and changes only through validated command batches.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-e03/make-chinese-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-chinese-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  computeRequiredFeatures,
  packArchive,
  parseId,
  toJson,
  type Node,
  type Operation,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-chinese";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-27T00:00:00.000Z";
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
const text = (id: string, box: [number, number, number, number], characters: string, extra: Record<string, unknown> = {}): Node =>
  node(id, "text", "frame", box, { text: { characters, font_size: 16, font_id: PINNED_FONT_ID, ...extra } });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-chinese"), project_id: parseId("proj-chinese"), title: "Chinese",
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
  create(node("frame", "frame", null, [0, 0, 360, 200], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })),
  create(text("simplified", [16, 16, 328, 24], "ABC 这是简体中文。“直骨海角画门”——……")),
  create(text("traditional", [16, 56, 328, 24], "這是「繁體中文」，直骨海角畫門。", { language: "zh-Hant" })),
  create(text("mixed", [16, 96, 328, 24], "鲜の味，서울和ㄓㄨˋ音")),
  create(text("bold", [16, 136, 328, 24], "汉字（！？）", { font_id: "inter-bold-4.0", language: "zh-Hans" })),
);
apply({ kind: "SetFallbackFonts", cjk: "zh-Hans" });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "chinese.lhproj": packed.bytes, "chinese.json": toJson(document) };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "chinese", file: `${SET}/chinese.lhproj`, origin: "scripts/v5-e03/make-chinese-set.ts", stored: "chinese.json", pictures: [], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
