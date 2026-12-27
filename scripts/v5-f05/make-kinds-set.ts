// V5-F05 (0.3.1): writes the project file of `tokens.types.2` and `tokens.bindings.3`, a set beside v4-baseline. The document starts
// blank and changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/make-kinds-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-kinds-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-kinds";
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
      format_version: FORMAT_VERSION, document_id: parseId("doc-kinds"), project_id: parseId("proj-kinds"), title: "Kinds",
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

const label: Node = {
  ...card, id: parseId("label"), kind: "text", name: "label", parent_id: null,
  geometry: { x: 40, y: 56, width: 180, height: 32, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  text: { characters: "every letter", font_size: 18, font_id: "inter-regular-4.0" },
};
const lift = { kind: "outer", offset_x: 0, offset_y: 8, blur: 16, spread: 0, color: { r: 24, g: 27, b: 42, a: 115 } };

apply(
  ...[
    token("lift", "card.shadow", "shadow", [lift]),
    token("face", "text.face", "font_family", "Inter"),
    token("strong", "text.weight", "font_weight", 700),
    token("caps", "text.case", "text_case", "upper"),
    token("faded", "card.opacity", "number", 80),
    token("tilt", "card.tilt", "number", -4),
    token("ink", "edge.color", "color", { r: 24, g: 27, b: 42, a: 255 }),
    token("thick", "edge.width", "number", 6),
  ].map((item): Operation => ({ kind: "CreateToken", token: item })),
  { kind: "CreateNode", node: card, page_id: parseId("page-1") },
  { kind: "CreateNode", node: label, page_id: parseId("page-1") },
);
apply(
  ...(
    [
      ["card", "shadow", "lift"], ["card", "opacity", "faded"], ["card", "rotation", "tilt"],
      ["label", "font_family", "face"], ["label", "font_weight", "strong"], ["label", "text_case", "caps"],
    ] as const
  ).map(([node, property, id]): Operation => ({ kind: "BindToken", node_id: parseId(node), property, token_id: parseId(id) })),
);

// References on the items of an appearance, and factors beside a color token.
const BLACK = { r: 0, g: 0, b: 0, a: 255 };
const tag: Node = { ...card, id: parseId("tag"), kind: "rect", name: "tag", geometry: { x: 240, y: 24, width: 44, height: 96, rotation: 0 } };
apply(
  { kind: "CreateNode", node: tag, page_id: parseId("page-1") },
  {
    kind: "UpdateNode", id: parseId("tag"), patch: {
      surface: {
        fills: [{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: BLACK } }],
        strokes: [{ id: "edge", visible: true, thickness: 1, align: "inner", cap: "butt", join: "miter", dash: [], color: BLACK }],
      },
    },
  },
  { kind: "BindItemToken", node_id: parseId("tag"), list: "fills", item: "base", property: "color", token_id: parseId("ink") },
  { kind: "BindItemToken", node_id: parseId("tag"), list: "strokes", item: "edge", property: "color", token_id: parseId("ink") },
  { kind: "BindItemToken", node_id: parseId("tag"), list: "strokes", item: "edge", property: "width", token_id: parseId("thick") },
  { kind: "BindToken", node_id: parseId("card"), property: "fill", token_id: parseId("ink") },
  { kind: "UpdateNode", id: parseId("card"), patch: { fill_color_opacity: 0.5 } },
);
const surface = structuredClone(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "tag")!.surface!);
(surface.fills![0]!.paint as { color_opacity?: number }).color_opacity = 0.25;
apply({ kind: "UpdateNode", id: parseId("tag"), patch: { surface } });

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
const files: Record<string, string | Uint8Array> = { "kinds.lhproj": packed.bytes, "kinds.json": toJson(document), "kinds.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "kinds", file: `${SET}/kinds.lhproj`, origin: "scripts/v5-f05/make-kinds-set.ts", stored: "kinds.json", pictures: ["kinds.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
