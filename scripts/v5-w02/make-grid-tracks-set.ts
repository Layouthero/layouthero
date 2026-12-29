// V5-W02: writes the project file of `layout.grid-tracks.1`, the set beside v4-baseline: a grid with every kind of
// track, a spanning layer and a row that holds nothing, other sizes in a narrow width range, and a component whose
// root is such a grid, with an instance. The document starts blank and changes only through validated command
// batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-w02/make-grid-tracks-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-grid-tracks-set.js "$PWD"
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
  type LayoutGrid,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-grid-tracks";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const BLUE = { kind: "solid", r: 20, g: 80, b: 160, a: 255 } as const;
const PALE = { kind: "solid", r: 222, g: 232, b: 246, a: 255 } as const;
const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: BLUE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });
const grid = (columns: number, over: Partial<LayoutGrid> = {}): LayoutGrid => ({
  kind: "grid", columns, gap: 8, row_gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start", ...over,
});

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-grid-tracks"), project_id: parseId("proj-grid-tracks"), title: "Grid tracks",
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
  create(node("frame", "frame", null, [0, 0, 360, 240], { paint: WHITE })),
  create(node("wide", "rect", "frame", [0, 0, 40, 24], { size_mode: ["fill", "fill"], paint: PALE })),
  create(node("label", "text", "frame", [0, 0, 80, 20], {
    size_mode: ["hug", "hug"], paint: INK, text: { characters: "Auto", font_size: 14, line_height: 18, font_id: "inter-regular-4.0" },
  })),
  create(node("block", "rect", "frame", [0, 0, 56, 32])),
  create(node("across", "rect", "frame", [0, 0, 40, 28], { size_mode: ["fill", "fixed"] })),
);
apply(
  { kind: "SetLayout", id: parseId("frame"), layout: grid(4, {
    column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 2 }, { kind: "auto" }, { kind: "hug" }],
    row_tracks: [{ kind: "px", value: 48 }, { kind: "hug" }, { kind: "px", value: 24 }],
  }) },
  { kind: "SetGridSpan", id: parseId("across"), grid_span: { columns: 3 } },
);
apply(
  { kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 300 } },
  { kind: "SetWidthOverride", id: parseId("frame"), range_ids: [parseId("narrow")], set: { layout: grid(2, { column_tracks: [{ kind: "auto" }, { kind: "fr" }] }) } },
);
apply({
  kind: "CreateComponent",
  component: {
    id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), overrides_whitelist: [],
    nodes: [
      { ...node("card-root", "frame", null, [0, 0, 200, 56], { paint: PALE, layout: grid(2, { column_tracks: [{ kind: "px", value: 40 }, { kind: "fr" }] }) }), children: [parseId("dot"), parseId("bar")] },
      node("dot", "rect", "card-root", [0, 0, 40, 40]),
      node("bar", "rect", "card-root", [0, 0, 40, 16], { size_mode: ["fill", "fixed"] }),
    ],
  },
});
apply({ kind: "CreateInstance", id: parseId("instance"), component_id: parseId("card"), page_id: parseId("page-1") });
apply({ kind: "UpdateNode", id: parseId("instance"), patch: { geometry: { x: 0, y: 252, width: 200, height: 56, rotation: 0 } } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 320);
const wrong = scene.diagnostics.filter((item) => ["FONT_ITALIC_MISSING", "FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 320, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "grid-tracks.lhproj": packed.bytes, "grid-tracks.json": toJson(document), "grid-tracks.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "grid-tracks", file: `${SET}/grid-tracks.lhproj`, origin: "scripts/v5-w02/make-grid-tracks-set.ts", stored: "grid-tracks.json", pictures: ["grid-tracks.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => item.code).join(" "));
