// V5-E02: writes the project file of `fonts.project.1`, the set beside v4-baseline. The document starts blank
// and changes only through validated command batches. The picture is the one the Rust engine draws. The fonts
// are the box fonts of scripts/fonts/make-test-fonts.mjs, made for these tests.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-e02/make-fonts-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-fonts-set.js "$PWD"
//
// Do not run it again on a later build to "refresh" the set: it proves that later builds keep what an earlier
// one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  LICENSE_NOT_STATED,
  computeRequiredFeatures,
  familyForNewFont,
  inspectFontFile,
  packArchive,
  parseId,
  projectFaceId,
  toJson,
  type AssetEntry,
  type Node,
  type Operation,
  type ProjectFont,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { keepFontFile, openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-fonts";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-24T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const assets: Record<string, Uint8Array> = {};
const assetEntries: Record<string, AssetEntry> = {};
function fontOf(file: string, license: string): ProjectFont {
  const bytes = new Uint8Array(readFileSync(join(ROOT, "packages/core/src/__fixtures__/fonts", file)));
  const read = inspectFontFile(bytes);
  if (!read.ok) throw new Error(`${file}: ${read.detail}`);
  const hash = sha(bytes);
  assets[hash] = bytes;
  assetEntries[hash] = {
    sha256: hash,
    mime_type: read.info.outlines === "cff" ? "font/otf" : "font/ttf",
    byte_size: bytes.byteLength,
    dimensions: { width: 0, height: 0 },
  };
  keepFontFile(hash, bytes);
  const family = familyForNewFont(read.info.family, file, read.info.italic);
  return { sha256: hash, family, name: file, weight: read.info.weight, license, source: { kind: "file" } };
}

const regular = fontOf("box-polish.ttf", "Made for the tests of this repository");
const bold = fontOf("box-bold.ttf", LICENSE_NOT_STATED);
const cff = fontOf("box-cff.otf", LICENSE_NOT_STATED);

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const text = (id: string, box: [number, number, number, number], characters: string, font_id: string): Node =>
  node(id, "text", "frame", box, { text: { characters, font_size: 20, font_id } });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-fonts"), project_id: parseId("proj-fonts"), title: "Project fonts",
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
  { kind: "AddProjectFont", font: regular },
  { kind: "AddProjectFont", font: bold },
  { kind: "AddProjectFont", font: cff },
  { kind: "CreateToken", token: { id: parseId("title"), name: "text.title", kind: { kind: "typography" }, alias: null, value: { font_family: bold.family, font_size: 24, line_height: 30, font_weight: 700 } } } as Operation,
  create(node("frame", "frame", null, [0, 0, 360, 160], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } })),
  create(text("own", [16, 16, 328, 28], "Zażółć gęślą jaźń", projectFaceId(regular.sha256, 400))),
  create(text("styled", [16, 56, 328, 32], "Heading from a style", projectFaceId(regular.sha256, 400))),
  create(text("cff", [16, 100, 328, 28], "OpenType CFF", projectFaceId(cff.sha256, cff.weight))),
);
apply({ kind: "BindToken", node_id: parseId("styled"), property: "typography", token_id: parseId("title") });

const document = store.getDocument();
const packed = await packArchive({ document, assets, manifest: { assets: assetEntries } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 160);
const wrong = scene.diagnostics.filter((item) => item.code.startsWith("FONT_"));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 160, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "fonts.lhproj": packed.bytes, "fonts.json": toJson(document), "fonts.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "fonts", file: `${SET}/fonts.lhproj`, origin: "scripts/v5-e02/make-fonts-set.ts", stored: "fonts.json", pictures: ["fonts.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
