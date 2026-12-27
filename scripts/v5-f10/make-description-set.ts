// V5-F10 (0.3.7): writes the project file of `components.description.1`, a set beside v4-baseline: two components
// with a description and words to find them by, instances of them, a release that recorded the earlier words and a
// later change. The document starts blank and changes only through validated command batches. The picture is the one
// the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-description-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-description-set.js "$PWD"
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
  type Component,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-component-words";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const BLUE = { kind: "solid", r: 74, g: 91, b: 214, a: 255 } as const;
const PALE = { kind: "solid", r: 226, g: 232, b: 240, a: 255 } as const;
function node(id: string, name: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

function component(prefix: string, name: string, text: string, fill: Node["paint"], ink: Node["paint"], words: Pick<Component, "description" | "keywords">): Component {
  const label = node(`${prefix}-label`, "Label", "text", `${prefix}-root`, [16, 9, 148, 22], { paint: ink, text: { characters: text, font_size: 16, font_id: PINNED_FONT_ID } });
  return {
    id: parseId(prefix), name, root_node_id: parseId(`${prefix}-root`), overrides_whitelist: [`${label.id.value}.text.characters`],
    nodes: [node(`${prefix}-root`, name, "frame", null, [0, 0, 180, 40], { paint: fill, children: [label.id] }), label],
    ...words,
  };
}

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-words"), project_id: parseId("proj-words"), title: "Component words",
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

apply({ kind: "CreateComponent", component: component("buy", "Buy button", "Buy now", BLUE, WHITE, { description: "The one button that starts a purchase.", keywords: ["purchase", "zakup"] }) });
apply({ kind: "CreateComponent", component: component("note", "Note", "Free delivery", PALE, INK, { keywords: ["Łącze", "hint"] }) });
const place = (id: string, component: string, y: number): Operation => ({
  kind: "CreateInstance", id: parseId(id), component_id: parseId(component), page_id: parseId("page-1"),
  geometry: { x: 20, y, width: 180, height: 40, rotation: 0 },
});
apply(place("first", "buy", 20), place("second", "note", 76));
apply({ kind: "PublishLibraryRelease", version: "v1" });
apply({ kind: "UpdateComponent", id: parseId("buy"), patch: { description: "Starts a purchase. One per screen.", keywords: ["purchase", "zakup", "cta"] } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 220, 136);
const wrong = scene.diagnostics.filter((item) => ["FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 220, height: 136, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "words.lhproj": packed.bytes, "words.json": toJson(document), "words.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "words", file: `${SET}/words.lhproj`, origin: "scripts/v5-f10/make-description-set.ts", stored: "words.json", pictures: ["words.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
