// V5-F03: writes the project file of `text.paragraph.2`, the set beside v4-baseline. The document starts blank and
// changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f03/make-paragraphs-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-paragraphs-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-paragraphs";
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
      format_version: FORMAT_VERSION, document_id: parseId("doc-paragraphs"), project_id: parseId("proj-paragraphs"), title: "Paragraphs",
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
  create(node("frame", "frame", null, [0, 0, 360, 360], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })),
  create(text("spaced", [16, 16, 160, 150], "The first paragraph wraps onto lines.\n\nAfter an empty one.\u2028A forced break.", { paragraph_spacing: 8, paragraph_indent: 16 })),
  create(text("justified", [200, 16, 144, 150], "Justified lines reach both sides of the box, the last one does not.", { justify: true, align: "left" })),
  create(text("middle", [16, 184, 160, 72], "In the middle", { vertical_align: "middle" })),
  create(text("bottom", [200, 184, 144, 72], "At the bottom", { vertical_align: "bottom" })),
  create(text("trimmed", [16, 272, 160, 20], "Ząbki on the line", { trim: "cap" })),
  create(text("arabic", [16, 296, 232, 60], "\u0628\u064a\u062a \u0643\u0628\u064a\u0631 \u062c\u062f\u064a\u062f \u0639\u0646\u062f \u0627\u0644\u0646\u0647\u0631 \u0627\u0644\u0637\u0648\u064a\u0644 \u0627\u0644\u0630\u064a \u064a\u062c\u0631\u064a \u0628\u064a\u0646 \u0627\u0644\u062c\u0628\u0627\u0644 \u0627\u0644\u0639\u0627\u0644\u064a\u0629", { justify: true })),
);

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
const files: Record<string, string | Uint8Array> = { "paragraphs.lhproj": packed.bytes, "paragraphs.json": toJson(document), "paragraphs.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "paragraphs", file: `${SET}/paragraphs.lhproj`, origin: "scripts/v5-f03/make-paragraphs-set.ts", stored: "paragraphs.json", pictures: ["paragraphs.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => item.code).join(" "));
