// V5-F03: writes the project file of `text.lists.1`, the set beside v4-baseline. The document starts blank and
// changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f03/make-lists-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-lists-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-lists";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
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
      format_version: FORMAT_VERSION, document_id: parseId("doc-lists"), project_id: parseId("proj-lists"), title: "Lists",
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

const bullet = (paragraph: number, level?: number) => ({ paragraph, kind: "bullet", ...(level ? { level } : {}) });
const number = (paragraph: number, over: Record<string, unknown> = {}) => ({ paragraph, kind: "number", ...over });

apply(
  create(node("frame", "frame", null, [0, 0, 360, 360], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })),
  create(text("levels", [16, 12, 160, 194], "Fruit\nApples\nBramley, for the oven\n\nPears\nA line that is no item", {
    list_items: [bullet(0), bullet(1, 1), bullet(2, 2), bullet(3, 2), bullet(4)], list_spacing: 4, paragraph_spacing: 10,
  })),
  create(text("numbers", [192, 16, 152, 130], "Wash\nPeel\nwith a knife\nSlice\n", {
    list_items: [
      number(0, { start: 9, prefix: "(", suffix: ")" }),
      number(1, { start: 9, prefix: "(", suffix: ")" }),
      { paragraph: 2, kind: "bullet", level: 1, bullet: "\u2192" },
      number(3, { start: 9, prefix: "(", suffix: ")" }),
      number(4, { start: 9, prefix: "(", suffix: ")" }),
    ],
  })),
  create(text("hanging", [40, 208, 136, 72], "Hung outside\nthe box", { list_items: [bullet(0), bullet(1)], hanging_bullets: true })),
  create(text("arabic", [192, 160, 152, 72], "\u0628\u064a\u062a \u0643\u0628\u064a\u0631\n\u0646\u0647\u0631 \u0637\u0648\u064a\u0644", { list_items: [number(0), number(1)] })),
  create(text("formatted", [192, 248, 152, 72], "Made by\nFormatList")),
);
apply({ kind: "FormatList", id: parseId("formatted"), from: 0, to: 2, list: { kind: "number", suffix: "" } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 360);
const wrong = scene.diagnostics.filter((item) => ["FONT_ITALIC_MISSING", "FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 360, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "lists.lhproj": packed.bytes, "lists.json": toJson(document), "lists.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "lists", file: `${SET}/lists.lhproj`, origin: "scripts/v5-f03/make-lists-set.ts", stored: "lists.json", pictures: ["lists.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => item.code).join(" "));
