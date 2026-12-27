// V5-F05 (0.3.2): writes the project file of `tokens.modes.2`, `tokens.bindings.4` and `styles.saved.1`, a set
// beside v4-baseline. The document starts blank and changes only through validated command batches. The picture is
// the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/make-modes-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-modes-set.js "$PWD"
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
  type Component,
  type Node,
  type Operation,
  type Token,
  type TokenKind,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-modes";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-26T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const GRAY = { kind: "solid", ...rgb(226, 228, 234) } as const;
const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: GRAY, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const token = (id: string, name: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...extra });

const chip: Component = {
  id: parseId("chip"), name: "Chip", group: "Actions", root_node_id: parseId("chip-root"),
  nodes: [layer("chip-root", "frame", 0, 0, 64, 24, { paint: { kind: "solid", ...rgb(24, 27, 42) } })],
  overrides_whitelist: ["paint"],
  variant_axes: [{ name: "size", values: ["large", "small"], default_value: "large" }],
  variants: [
    { combination: { size: "large" }, properties: {} },
    { combination: { size: "small" }, properties: { paint: { kind: "solid", ...rgb(214, 120, 40) } } },
  ],
};

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-modes"), project_id: parseId("proj-modes"), title: "Modes",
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

const brand = parseId("brand");
const density = parseId("density");
apply(
  { kind: "CreateTokenCollection", collection: { id: brand, name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }], default_mode: "north" } },
  { kind: "CreateTokenCollection", collection: { id: density, name: "Density", modes: [{ id: "roomy", name: "Roomy" }, { id: "compact", name: "Compact" }], default_mode: "roomy" } },
  ...[
    token("ink", "brand.ink", "color", rgb(74, 91, 214), { collection: brand, modes: { dark: rgb(140, 155, 255) }, mode_values: { south: { value: rgb(30, 140, 90) } } }),
    token("tall", "card.height", "number", 72, { collection: density, mode_values: { compact: { value: 48 } } }),
    token("size", "chip.size", "text", "large", { collection: density, mode_values: { compact: { value: "small" } } }),
  ].map((item): Operation => ({ kind: "CreateToken", token: item })),
  {
    kind: "CreateStyle",
    style: {
      id: parseId("panel"), name: "Panel", kind: "appearance",
      fills: [{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(74, 91, 214), color_token: "ink" } }],
      strokes: [{ id: "edge", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: rgb(24, 27, 42) }],
    },
  },
  { kind: "CreateStyle", style: { id: parseId("lift"), name: "Lift", kind: "effects", shadows: [{ id: "drop", kind: "outer", visible: true, offset_x: 0, offset_y: 6, blur: 12, spread: 0, color: { r: 24, g: 27, b: 42, a: 115 } }] } },
  { kind: "CreateComponent", component: chip },
);

// Two frames with the same content; the second is seen in other modes.
for (const [side, x] of [["left", 8], ["right", 156]] as const) {
  apply(
    { kind: "CreateNode", node: layer(side, "frame", x, 8, 136, 144, { paint: { kind: "solid", ...rgb(255, 255, 255) } }), page_id: parseId("page-1") },
    { kind: "CreateNode", node: layer(`${side}-card`, "rect", 8, 8, 120, 72, { parent_id: parseId(side), style: "panel", effect_style: "lift" }) },
    { kind: "CreateInstance", id: parseId(`${side}-chip`), component_id: parseId("chip"), parent_id: parseId(side), page_id: parseId("page-1") },
    { kind: "UpdateNode", id: parseId(`${side}-chip`), patch: { geometry: { x: 8, y: 104, width: 64, height: 24, rotation: 0 }, variant_tokens: { size: "size" } } },
    { kind: "BindToken", node_id: parseId(`${side}-card`), property: "height", token_id: parseId("tall") },
  );
}
apply(
  { kind: "UpdateNode", id: parseId("right"), patch: { modes: { brand: "south", density: "compact" } } },
  { kind: "SetPageModes", id: parseId("page-1"), modes: { brand: "north" } },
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
const files: Record<string, string | Uint8Array> = { "modes.lhproj": packed.bytes, "modes.json": toJson(document), "modes.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "modes", file: `${SET}/modes.lhproj`, origin: "scripts/v5-f05/make-modes-set.ts", stored: "modes.json", pictures: ["modes.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
