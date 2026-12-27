// V5-F10 (0.3.4): writes the project file of `components.sets.1`, a set beside v4-baseline: four variants of a
// button with two axes, instances of them, and one value that waits for another variant. The document starts blank
// and changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-sets-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-sets-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-component-sets";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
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

/** One variant: its own layers and styles; only the large ones have a mark. */
function variant(prefix: string, name: string, tone: "Primary" | "Ghost", size: "Small" | "Large"): Component {
  const [width, height] = size === "Small" ? [140, 32] : [220, 48];
  const [fill, ink] = tone === "Primary" ? [BLUE, WHITE] : [PALE, INK];
  const mark = size === "Large" ? [node(`${prefix}-mark`, "Mark", "ellipse", `${prefix}-root`, [12, 16, 16, 16], { paint: ink })] : [];
  const layers = [node(`${prefix}-label`, "Label", "text", `${prefix}-root`, [36, (height - 22) / 2, width - 48, 22], { paint: ink, text: { characters: "Button", font_size: 16, font_id: PINNED_FONT_ID } }), ...mark];
  return {
    id: parseId(prefix), name, root_node_id: parseId(`${prefix}-root`), overrides_whitelist: mark.map((item) => `${item.id.value}.visible`),
    nodes: [node(`${prefix}-root`, name, "frame", null, [0, 0, width, height], { paint: fill, children: layers.map((item) => item.id) }), ...layers],
    properties: [{ id: "caption", name: "Caption", type: "text", default: "Button", targets: [`${prefix}-label.text.characters`] }],
  };
}

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-sets"), project_id: parseId("proj-sets"), title: "Variants",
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

const VARIANTS = [
  ["ps", "Button/Primary/Small", "Primary", "Small"],
  ["pl", "Button/Primary/Large", "Primary", "Large"],
  ["gs", "Button/Ghost/Small", "Ghost", "Small"],
  ["gl", "Button/Ghost/Large", "Ghost", "Large"],
] as const;
for (const [prefix, name, tone, size] of VARIANTS) apply({ kind: "CreateComponent", component: variant(prefix, name, tone, size) });
apply({
  kind: "CreateComponentSet",
  set: {
    id: parseId("buttons"),
    name: "Button",
    axes: [{ name: "Tone", values: ["Primary", "Ghost"] }, { name: "Size", values: ["Small", "Large"] }],
    members: VARIANTS.map(([prefix, , tone, size]) => ({ component_id: parseId(prefix), values: [tone, size] })),
  },
});
const place = (id: string, component: string, y: number): Operation => ({
  kind: "CreateInstance", id: parseId(id), component_id: parseId(component), page_id: parseId("page-1"),
  geometry: { x: 20, y, width: component.endsWith("s") ? 140 : 220, height: component.endsWith("s") ? 32 : 48, rotation: 0 },
});
apply(place("first", "ps", 20), place("second", "pl", 68), place("third", "gs", 132), place("fourth", "pl", 180));
apply({ kind: "SetOverride", instance_id: parseId("first"), key: "caption", value: "Buy now" });
apply({ kind: "SetOverride", instance_id: parseId("second"), key: "caption", value: "Add to basket" });
// The large button hides its mark, then becomes small: the value waits, the caption goes along.
apply({ kind: "SetOverride", instance_id: parseId("fourth"), key: "pl-mark.visible", value: false });
apply({ kind: "SetOverride", instance_id: parseId("fourth"), key: "caption", value: "Later" });
apply({ kind: "SetInstanceVariant", instance_id: parseId("fourth"), variant: { Size: "Small" } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 280, 240);
const wrong = scene.diagnostics.filter((item) => ["FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 280, height: 240, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "sets.lhproj": packed.bytes, "sets.json": toJson(document), "sets.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "sets", file: `${SET}/sets.lhproj`, origin: "scripts/v5-f10/make-sets-set.ts", stored: "sets.json", pictures: ["sets.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
