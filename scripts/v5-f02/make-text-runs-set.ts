// V5-F02: writes the project file of `text.runs.1`, the set beside v4-baseline. The document starts blank and
// changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f02/make-text-runs-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-text-runs-set.js "$PWD"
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
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-text-runs";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-24T00:00:00.000Z";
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
const text = (id: string, box: [number, number, number, number], characters: string): Node =>
  node(id, "text", "frame", box, { text: { characters, font_size: 20, font_id: PINNED_FONT_ID } });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-text-runs"), project_id: parseId("proj-text-runs"), title: "Styles inside a sentence",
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
const format = (id: string, start: number, end: number, value: Record<string, unknown>): Operation =>
  ({ kind: "FormatText", id: parseId(id), start, end, format: value });

apply(
  create(node("frame", "frame", null, [0, 0, 360, 200], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })),
  create(text("latin", [16, 16, 328, 64], "Bold, big, red, struck and a link to the docs.")),
  create(text("polish", [16, 96, 328, 32], "Zażółć gęślą jaźń")),
  create(text("arabic", [16, 144, 328, 40], "\u0628\u064a\u062a \u0643\u0628\u064a\u0631 \u062c\u062f\u064a\u062f")),
);
apply(
  format("latin", 0, 4, { font_weight: 700 }),
  format("latin", 6, 9, { font_size: 28 }),
  format("latin", 11, 14, { color: { r: 190, g: 30, b: 45, a: 255 } }),
  format("latin", 16, 22, { strikethrough: true }),
  format("latin", 29, 33, { underline: true, link: "https://example.com/docs" }),
  format("polish", 7, 12, { font_weight: 600, underline: true }),
  // A change of colour inside a joined word keeps it joined.
  format("arabic", 5, 7, { color: { r: 190, g: 30, b: 45, a: 255 } }),
  format("arabic", 9, 12, { font_weight: 400, font_family: "amiri-regular-1.001", font_size: 28 }),
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 200);
const wrong = scene.diagnostics.filter((item) => ["FONT_ITALIC_MISSING", "FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 200, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "text-runs.lhproj": packed.bytes, "text-runs.json": toJson(document), "text-runs.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "text-runs", file: `${SET}/text-runs.lhproj`, origin: "scripts/v5-f02/make-text-runs-set.ts", stored: "text-runs.json", pictures: ["text-runs.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => item.code).join(" "));
