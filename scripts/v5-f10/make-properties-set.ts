// V5-F10 (0.3.3): writes the project file of `components.properties.2`, a set beside v4-baseline. The document
// starts blank and changes only through validated command batches. The picture is the one the Rust engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-properties-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-properties-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-components";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-25T00:00:00.000Z";
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

if (existsSync(join(OUT, "set.json"))) throw new Error(`${SET} exists; see the note at the top of this script`);

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const BLUE = { kind: "solid", r: 74, g: 91, b: 214, a: 255 } as const;
const AMBER = { kind: "solid", r: 240, g: 176, b: 48, a: 255 } as const;
function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const text = (characters: string) => ({ characters, font_size: 16, font_id: PINNED_FONT_ID });
const use = (id: string, parent: string | null, component: string, box: [number, number, number, number], overrides: Node["overrides"] = {}): Node =>
  node(id, "instance", parent, box, { paint: { kind: "none" }, component_ref: parseId(component), overrides });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });
const component = (id: string, name: string, nodes: Node[], extra: Partial<Component> = {}): Component =>
  ({ id: parseId(id), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [], ...extra });

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-components"), project_id: parseId("proj-components"), title: "Component properties",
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

apply({ kind: "CreateComponent", component: component("dot", "Dot", [node("dot-root", "ellipse", null, [0, 0, 16, 16], { paint: WHITE })]) });
apply({ kind: "CreateComponent", component: component("star", "Star", [node("star-root", "rect", null, [0, 0, 20, 20], { paint: AMBER })]) });
apply({
  kind: "CreateComponent",
  component: component(
    "button",
    "Button",
    [
      node("button-root", "frame", null, [0, 0, 220, 44], { paint: BLUE, children: [parseId("button-mark"), parseId("button-label"), parseId("button-badge"), parseId("button-mood")] }),
      use("button-mark", "button-root", "dot", [8, 12, 16, 16]),
      node("button-label", "text", "button-root", [36, 10, 100, 24], { paint: WHITE, text: text("Label") }),
      node("button-badge", "rect", "button-root", [140, 14, 16, 16], { paint: AMBER }),
      node("button-mood", "text", "button-root", [164, 10, 48, 24], { paint: WHITE, text: text("calm") }),
    ],
    {
      properties: [
        { id: "caption", name: "Label", type: "text", default: "Label", targets: ["button-label.text.characters"] },
        { id: "badge", name: "Badge", type: "boolean", default: false, targets: ["button-badge.visible"] },
        { id: "mood", name: "Mood", type: "select", default: "calm", options: ["calm", "bold"], targets: ["button-mood.text.characters"] },
        { id: "mark", name: "Mark", type: "instance", default: "dot", targets: ["button-mark.component"], preferred: ["star"] },
      ],
      variant_axes: [{ name: "wide", values: ["no", "yes"], default_value: "no", switch_on: "yes" }],
      variants: [
        { combination: { wide: "no" }, properties: {} },
        { combination: { wide: "yes" }, properties: { "button-root.paint": INK } },
      ],
    },
  ),
});
apply({
  kind: "CreateComponent",
  component: component(
    "card",
    "Card",
    [
      node("card-root", "frame", null, [0, 0, 320, 80], { paint: WHITE, children: [parseId("card-action")] }),
      use("card-action", "card-root", "button", [10, 18, 220, 44]),
    ],
    { nested_properties: ["card-action"] },
  ),
});
apply(
  create(use("first", null, "button", [20, 20, 220, 44], { caption: "Buy now", badge: true })),
);
apply(create(use("second", null, "button", [20, 80, 220, 44], { caption: "See more", mood: "bold", mark: "star" })));
apply(create(use("third", null, "card", [20, 140, 320, 80], { "card-action/caption": "Inside a card", "card-action/badge": true })));

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 360, 300);
const wrong = scene.diagnostics.filter((item) => ["FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 360, height: 300, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "components.lhproj": packed.bytes, "components.json": toJson(document), "components.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "components", file: `${SET}/components.lhproj`, origin: "scripts/v5-f10/make-properties-set.ts", stored: "components.json", pictures: ["components.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
