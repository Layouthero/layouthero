// V5-W03: writes the project file of `export.reading.1`, the set beside v4-baseline. The document starts blank
// and changes only through validated command batches: descriptions on a picture, a shape that says nothing, a
// landmark, a component and one of its instances, a chosen tab, and the language of the project and of the page.
// The picture is the one the Rust engine draws: the page is Romanian, so its letters have the comma below.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w03/make-reading-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-reading-set.js "$PWD"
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
  type AccessibilitySettings,
  type ElementSettings,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-reading";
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
const said = (accessibility: AccessibilitySettings): Partial<Node> => ({ accessibility });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-reading"), project_id: parseId("proj-reading"), title: "Reading",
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
  box("card", null, [0, 0, 160, 80], { tag: "article" }, { paint: PALE, children: [parseId("card-art")], ...said({ label: "Offer" }) }),
  node("card-art", "rect", "card", [12, 12, 56, 56], { paint: INK, ...said({ alt: "A blue square" }) }),
];

apply(
  create(box("page", null, [0, 0, 360, 320])),
  create(box("menu", "page", [0, 0, 360, 48], { tag: "nav" }, { paint: PALE, ...said({ label: "Main menu" }) })),
  create(words("first", "menu", [16, 12, 72, 24], "Acasă", 14, { tag: "button", role: "tab" })),
  create(node("logo", "ellipse", "page", [16, 64, 48, 48], { paint: INK, ...said({ alt: "A round mark" }) })),
  create(node("line", "rect", "page", [80, 86, 264, 4], { paint: PALE, ...said({ decorative: true }) })),
  create(words("letters", "page", [16, 128, 328, 32], "\u015ei \u0163ar\u0103, \u015fi \u0163\u00e2n\u0103r", 24)),
  { kind: "CreateComponent", component: { id: parseId("card-component"), name: "Card", root_node_id: parseId("card"), nodes: card, overrides_whitelist: defaultOverrideKeys(card, "card") } },
  { kind: "CreateInstance", id: parseId("as-made"), component_id: parseId("card-component"), parent_id: parseId("page"), geometry: { x: 16, y: 176, width: 160, height: 80, rotation: 0 } },
  { kind: "CreateInstance", id: parseId("changed"), component_id: parseId("card-component"), parent_id: parseId("page"), geometry: { x: 184, y: 176, width: 160, height: 80, rotation: 0 } },
);
apply(
  { kind: "UpdateNode", id: parseId("first"), patch: { accessibility: { selected: true } } },
  { kind: "UpdateNode", id: parseId("changed"), patch: { accessibility: { label: "Second offer" } } },
  { kind: "SetLanguage", language: "pl" },
  { kind: "SetLanguage", page_id: parseId("page-1"), language: "ro" },
);
const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 320);
if (scene.diagnostics.length > 0) throw new Error(scene.diagnostics.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 320, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "reading.lhproj": packed.bytes, "reading.json": toJson(document), "reading.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "reading", file: `${SET}/reading.lhproj`, origin: "scripts/v5-w03/make-reading-set.ts", stored: "reading.json", pictures: ["reading.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
