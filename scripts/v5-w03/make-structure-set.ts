// V5-W03: writes the project file of `export.elements.1`, the set beside v4-baseline. The document starts blank
// and changes only through validated command batches: a page with tags and roles on layers, on a component and
// on one of its instances. The picture is the one the Rust engine draws; tags change nothing in it.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w03/make-structure-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-structure-set.js "$PWD"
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
  defaultOverrideKeys,
  packArchive,
  parseId,
  toJson,
  type ElementSettings,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-structure";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const PALE = { kind: "solid", r: 236, g: 238, b: 245, a: 255 } as const;
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;

type Box = [number, number, number, number];

function node(id: string, kind: Node["kind"], parent: string | null, box: Box, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: WHITE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const words = (id: string, parent: string, box: Box, characters: string, size: number, element?: ElementSettings): Node =>
  node(id, "text", parent, box, { paint: INK, text: { characters, font_id: "inter-regular-4.0", font_size: size }, ...(element ? { element } : {}) });
const box = (id: string, parent: string | null, rect: Box, element?: ElementSettings, extra: Partial<Node> = {}): Node =>
  node(id, "frame", parent, rect, { ...(element ? { element } : {}), ...extra });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-structure"), project_id: parseId("proj-structure"), title: "Structure",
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

const card = [
  box("card", null, [0, 0, 160, 80], { tag: "article" }, { paint: PALE, children: [parseId("card-title")] }),
  words("card-title", "card", [12, 12, 136, 24], "A card", 18, { tag: "h3" }),
];

apply(
  create(box("page", null, [0, 0, 360, 480])),
  create(box("top", "page", [0, 0, 360, 56], { tag: "header" }, { paint: PALE })),
  create(box("menu", "top", [16, 16, 200, 24], { tag: "nav" })),
  create(box("list", "menu", [0, 0, 200, 24], { tag: "ul" })),
  create(words("first", "list", [0, 0, 80, 24], "Home", 14)),
  create(words("second", "list", [88, 0, 80, 24], "About", 14, { tag: "li" })),
  create(box("find", "top", [232, 12, 112, 32], { role: "search" })),
  create(box("content", "page", [0, 56, 360, 360], { tag: "main" })),
  create(words("heading", "content", [16, 8, 328, 40], "Structure of a page", 28, { tag: "h1" })),
  create(words("quote", "content", [16, 56, 328, 24], "Words of somebody else", 14, { tag: "blockquote" })),
  create(box("sign-up", "content", [16, 88, 328, 56], { tag: "form" }, { paint: PALE })),
  create(words("send", "sign-up", [12, 16, 96, 24], "Send", 16, { tag: "button", submit: true })),
  create(words("more", "sign-up", [128, 16, 96, 24], "Read more", 16, { tag: "a" })),
  create(box("bottom", "page", [0, 416, 360, 64], { tag: "footer" }, { paint: PALE })),
  { kind: "CreateComponent", component: { id: parseId("card-component"), name: "Card", root_node_id: parseId("card"), nodes: card, overrides_whitelist: defaultOverrideKeys(card, "card") } },
  { kind: "CreateInstance", id: parseId("as-made"), component_id: parseId("card-component"), parent_id: parseId("content"), geometry: { x: 16, y: 160, width: 160, height: 80, rotation: 0 } },
  { kind: "CreateInstance", id: parseId("changed"), component_id: parseId("card-component"), parent_id: parseId("content"), geometry: { x: 184, y: 160, width: 160, height: 80, rotation: 0 } },
);
apply({ kind: "UpdateNode", id: parseId("changed"), patch: { element: { tag: "aside", role: "status" } } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 480);
if (scene.diagnostics.length > 0) throw new Error(scene.diagnostics.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 480, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "structure.lhproj": packed.bytes, "structure.json": toJson(document), "structure.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "structure", file: `${SET}/structure.lhproj`, origin: "scripts/v5-w03/make-structure-set.ts", stored: "structure.json", pictures: ["structure.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
