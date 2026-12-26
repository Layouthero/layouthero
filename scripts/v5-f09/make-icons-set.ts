// V5-F09: writes the project file of `icons.1`, the set beside v4-baseline. The document starts blank and
// changes only through validated command batches, with the drawings of the sets this repository ships. The
// picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f09/make-icons-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-icons-set.js "$PWD"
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
  iconDrawingOf,
  iconLayer,
  lucideSet,
  packArchive,
  parseId,
  phosphorSet,
  toJson,
  type IconDrawing,
  type Node,
  type Operation,
  type Rgba,
} from "../../packages/core/src/index";
import { encodePng } from "../../packages/cli/src/png";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-icons";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const data = (name: string): unknown => JSON.parse(readFileSync(join(ROOT, "packages/core/data/icons", `${name}.json`), "utf8"));
const lucide = lucideSet(data("lucide"));
const phosphor = phosphorSet(data("phosphor"), Object.fromEntries(["thin", "light", "regular", "bold", "fill"].map((weight) => [weight, data(`phosphor-${weight}`)])));
function drawing(set: typeof lucide, name: string, weight?: string): IconDrawing {
  const made = iconDrawingOf(set, name, weight);
  if (typeof made === "string") throw new Error(made);
  return made;
}

const INK: Rgba = { r: 24, g: 27, b: 42, a: 255 };
const RED: Rgba = { r: 191, g: 38, b: 38, a: 255 };
const BLUE: Rgba = { r: 36, g: 82, b: 209, a: 255 };
const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;

function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: WHITE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const icon = (id: string, made: IconDrawing, x: number, y: number, size: number, color: Rgba = INK, parent = "frame"): Node => ({
  ...iconLayer({ drawing: made, x, y, size, color, id: parseId(id), parent_id: parseId(parent) }),
});
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-icons"), project_id: parseId("proj-icons"), title: "Icons",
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

const chip = [node("chip", "frame", null, [0, 0, 120, 48], { children: [parseId("chip-icon")], paint: { kind: "solid", r: 236, g: 238, b: 245, a: 255 } }),
  icon("chip-icon", drawing(lucide, "bell"), 12, 12, 24, INK, "chip")];

apply(
  create(node("frame", "frame", null, [0, 0, 360, 280])),
  create(icon("small", drawing(lucide, "house"), 16, 16, 24)),
  create(icon("large", drawing(lucide, "house"), 56, 16, 96)),
  create(icon("kept", drawing(lucide, "house"), 168, 16, 96)),
  create(icon("swapped", drawing(lucide, "heart"), 280, 16, 48, RED)),
  create(icon("thin", drawing(phosphor, "gear", "thin"), 16, 128, 48)),
  create(icon("regular", drawing(phosphor, "gear", "regular"), 72, 128, 48)),
  create(icon("bold", drawing(phosphor, "gear", "bold"), 128, 128, 48)),
  create(icon("filled", drawing(phosphor, "gear", "fill"), 184, 128, 48, BLUE)),
  create(icon("holes", drawing(phosphor, "bell", "bold"), 240, 128, 48)),
  create(icon("turned", drawing(lucide, "arrow-right"), 296, 128, 48)),
  create(icon("redrawn", drawing(lucide, "square"), 296, 208, 48)),
  { kind: "CreateComponent", component: { id: parseId("chip-component"), name: "Chip", root_node_id: parseId("chip"), nodes: chip, overrides_whitelist: defaultOverrideKeys(chip, "chip") } },
  { kind: "CreateInstance", id: parseId("as-made"), component_id: parseId("chip-component"), parent_id: parseId("frame"), geometry: { x: 16, y: 208, width: 120, height: 48, rotation: 0 } },
  { kind: "CreateInstance", id: parseId("changed"), component_id: parseId("chip-component"), parent_id: parseId("frame"), geometry: { x: 152, y: 208, width: 120, height: 48, rotation: 0 } },
);
apply({ kind: "UpdateNode", id: parseId("turned"), patch: { geometry: { x: 296, y: 128, width: 48, height: 48, rotation: -45 } } });
// A change of the curves that is not a swap: the record stays and says the paths are no longer the set's.
const redrawn = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "redrawn")!.surface!;
apply({ kind: "UpdateNode", id: parseId("redrawn"), patch: { surface: { ...redrawn, curves: redrawn.curves!.slice(0, -1) } } });
apply(
  { kind: "SetIconStyle", id: parseId("kept"), style: { line_fixed: true } },
  { kind: "SetIconStyle", id: parseId("kept"), style: { line_width: 2, label: "Home" } },
  { kind: "SwapIcon", id: parseId("swapped"), drawing: drawing(phosphor, "star", "fill") },
  { kind: "SetOverride", instance_id: parseId("changed"), key: "chip-icon.icon", value: drawing(phosphor, "star", "regular") },
  { kind: "SetOverride", instance_id: parseId("changed"), key: "chip-icon.paint", value: { kind: "solid", ...RED } },
);

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 280);
if (scene.diagnostics.length > 0) throw new Error(scene.diagnostics.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 280, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "icons.lhproj": packed.bytes, "icons.json": toJson(document), "icons.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "icons", file: `${SET}/icons.lhproj`, origin: "scripts/v5-f09/make-icons-set.ts", stored: "icons.json", pictures: ["icons.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "));
