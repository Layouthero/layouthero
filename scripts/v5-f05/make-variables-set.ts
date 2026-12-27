// V5-F05: writes the project file of `tokens.types.1` and `tokens.bindings.2`, the set beside v4-baseline. The
// document starts blank and changes only through validated command batches. The picture is the one the Rust
// engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/make-variables-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-variables-set.js "$PWD"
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
  type Token,
  type TokenKind,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-variables";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const BLUE = { kind: "solid", r: 74, g: 91, b: 214, a: 255 } as const;
function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const bind = (map: Record<string, string>): Node["token_bindings"] =>
  Object.fromEntries(Object.entries(map).map(([key, id]) => [key, parseId(id)])) as Node["token_bindings"];
const text = (characters: string) => ({ characters, font_size: 16, font_id: PINNED_FONT_ID });
const token = (id: string, name: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...extra });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-variables"), project_id: parseId("proj-variables"), title: "Variables",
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
  ...[
    token("card-width", "card.width", "number", 280, { modes: { light: 280, dark: 320 } }),
    token("card-gap", "card.gap", "number", 12),
    token("title-size", "card.title-size", "number", 24),
    token("title-text", "card.title", "text", "Autumn collection"),
    token("title-weight", "card.title-weight", "number", 700),
    token("button-height", "button.height", "number", 44),
    token("button-label", "button.label", "text", "See the collection"),
    token("show-note", "card.show-note", "boolean", false),
    token("show-badge", "card.show-badge", "boolean", true),
  ].map((item): Operation => ({ kind: "CreateToken", token: item })),
  create(node("card", "frame", null, [0, 0, 100, 240], {
    paint: WHITE,
    layout: { kind: "column", gap: 0, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    token_bindings: bind({ width: "card-width", gap: "card-gap" }),
  })),
  create(node("title", "text", "card", [0, 0, 240, 32], { text: text("Title"), token_bindings: bind({ characters: "title-text", font_size: "title-size", font_weight: "title-weight" }) })),
  create(node("note", "text", "card", [0, 0, 240, 24], { text: text("A note that is hidden"), token_bindings: bind({ visible: "show-note" }) })),
);
const badge: Component = {
  id: parseId("badge"), name: "Badge", root_node_id: parseId("badge-root"),
  nodes: [
    node("badge-root", "frame", null, [0, 0, 120, 28], { paint: BLUE, children: [parseId("badge-label")] }),
    node("badge-label", "text", "badge-root", [8, 4, 104, 20], { paint: WHITE, text: text("New"), token_bindings: bind({ characters: "button-label" }) }),
  ],
  overrides_whitelist: ["badge-label.token_bindings.characters"],
};
apply({ kind: "CreateComponent", component: badge });
apply(
  create(node("button", "rect", "card", [0, 0, 180, 20], { paint: BLUE, token_bindings: bind({ height: "button-height" }) })),
  create(node("use", "instance", "card", [0, 0, 180, 28], {
    paint: { kind: "none" }, component_ref: parseId("badge"), token_bindings: bind({ visible: "show-badge" }),
    overrides: { "badge-label.token_bindings.characters": { token_id: "title-text" } },
  })),
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 260);
const wrong = scene.diagnostics.filter((item) => ["FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 260, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "variables.lhproj": packed.bytes, "variables.json": toJson(document), "variables.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "variables", file: `${SET}/variables.lhproj`, origin: "scripts/v5-f05/make-variables-set.ts", stored: "variables.json", pictures: ["variables.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
