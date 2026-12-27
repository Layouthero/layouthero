// V5-F05 (0.3.1): writes the project file of `tokens.library.1`, a set beside v4-baseline. The document starts
// blank and changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/make-library-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-library-set.js "$PWD"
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
  packArchive,
  parseId,
  toJson,
  type Node,
  type Operation,
  type Token,
  type TokenKind,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-library";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const BLUE = { kind: "solid", r: 74, g: 91, b: 214, a: 255 } as const;
const card: Node = {
  id: parseId("card"), kind: "frame", name: "card", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 24, y: 24, width: 200, height: 96, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: BLUE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
};
const token = (id: string, name: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...extra });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-library"), project_id: parseId("proj-library"), title: "Library",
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
  { kind: "CreateTokenCollection", collection: { id: parseId("sizes"), name: "Sizes", description: "Every width and corner" } },
  { kind: "CreateTokenCollection", collection: { id: parseId("brand"), name: "Brand" } },
  { kind: "CreateTokenCollection", collection: { id: parseId("later"), name: "Later" } },
);
apply(
  ...[
    token("card-width", "card.size.width", "number", 240, { collection: parseId("sizes"), scopes: ["size"], description: "Width of every card" }),
    token("card-corner", "card.corner", "radius", 12, { collection: parseId("sizes"), scopes: ["radius"] }),
    token("ink", "brand.ink", "color", { r: 24, g: 27, b: 42, a: 255 }, { collection: parseId("brand"), scopes: ["fill", "stroke"] }),
    token("loose", "loose.gap", "spacing", 8),
  ].map((item): Operation => ({ kind: "CreateToken", token: item })),
  { kind: "CreateNode", node: card, page_id: parseId("page-1") },
);
apply(
  { kind: "BindToken", node_id: parseId("card"), property: "width", token_id: parseId("card-width") },
  { kind: "BindToken", node_id: parseId("card"), property: "radius", token_id: parseId("card-corner") },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 300, 160);
const wrong = scene.diagnostics.filter((item) => ["UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 300, height: 160, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "library.lhproj": packed.bytes, "library.json": toJson(document), "library.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "library", file: `${SET}/library.lhproj`, origin: "scripts/v5-f05/make-library-set.ts", stored: "library.json", pictures: ["library.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
