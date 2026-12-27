// V5-F10 (0.3.5): writes the project file of `components.slots.2`, a set beside v4-baseline: a card with a slot for
// its heading and one for its actions, and three instances of it, filled, empty and over a limit set afterwards.
// The document starts blank and changes only through validated command batches. The picture is the one the Rust
// engine draws.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/make-slots-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-slots-set.js "$PWD"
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
const SET = "packages/core/src/__fixtures__/v41-component-slots";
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

const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-slots"), project_id: parseId("proj-slots"), title: "Slots",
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

const row = (gap: number): Node["layout"] => ({ kind: "row", gap, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" });
const text = (id: string, parent: string, characters: string, width: number): Node =>
  node(id, characters, "text", parent, [0, 0, width, 22], { text: { characters, font_size: 16, font_id: PINNED_FONT_ID } });
const button = (id: string, parent: string, fill: Node["paint"]): Node => node(id, "Button", "rect", parent, [0, 0, 64, 24], { paint: fill });

/** A card: the heading slot is a frame with an example, the action slot a row of buttons. */
const card: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), overrides_whitelist: [],
  nodes: [
    node("card-root", "Card", "frame", null, [0, 0, 240, 96], { paint: PALE, children: [parseId("card-head"), parseId("card-actions")] }),
    node("card-head", "Heading", "frame", "card-root", [8, 8, 224, 34], { paint: WHITE, children: [parseId("card-title")] }),
    { ...text("card-title", "card-head", "Untitled", 120), geometry: { x: 8, y: 6, width: 120, height: 22, rotation: 0 } },
    node("card-actions", "Actions", "frame", "card-root", [8, 48, 224, 40], { paint: WHITE, layout: row(8), children: [parseId("card-action")] }),
    button("card-action", "card-actions", BLUE),
  ],
  slots: [
    { id: "head", name: "Header", node_id: parseId("card-head"), allowed_kinds: ["text"], description: "The heading of the card.", max: 1 },
    { id: "actions", name: "Actions", node_id: parseId("card-actions"), allowed_kinds: ["rect", "instance"], min: 1, max: 3 },
  ],
};
apply({ kind: "CreateComponent", component: card });
const place = (id: string, y: number): Operation => ({
  kind: "CreateInstance", id: parseId(id), component_id: parseId("card"), page_id: parseId("page-1"),
  geometry: { x: 20, y, width: 240, height: 96, rotation: 0 },
});
apply(place("filled", 20), place("empty", 132), place("crowded", 244));
const put = (layer: Node, slot?: string): Operation => ({ kind: "CreateNode", node: slot ? { ...layer, slot } : layer, page_id: parseId("page-1") });
apply(
  put({ ...text("heading", "filled", "Running shoes", 140), geometry: { x: 8, y: 6, width: 140, height: 22, rotation: 0 } }),
  put(button("buy", "filled", INK), "actions"),
  put(button("save", "filled", BLUE), "actions"),
  put(button("one", "crowded", INK), "actions"),
  put(button("two", "crowded", BLUE), "actions"),
  put(button("three", "crowded", INK), "actions"),
);
// The limit becomes narrower than what one card holds: nothing goes, the slot is marked.
apply({ kind: "UpdateComponent", id: parseId("card"), patch: { slots: [card.slots![0]!, { ...card.slots![1]!, max: 2 }] } });

const document = store.getDocument();
const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const scene = engine.projectShapes(document, 280, 360);
const wrong = scene.diagnostics.filter((item) => ["FONT_SUBSTITUTED", "FONT_FILE_MISSING", "UNSUPPORTED_FIELD", "MISSING_GLYPH"].includes(item.code));
if (wrong.length > 0) throw new Error(wrong.map((item) => item.message).join("; "));
const picture = encodePng({ width: 280, height: 360, rgba: scene.rgba.slice() });
engine.dispose();

mkdirSync(OUT, { recursive: true });
const files: Record<string, string | Uint8Array> = { "slots.lhproj": packed.bytes, "slots.json": toJson(document), "slots.png": picture };
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content);
const set = {
  files: [
    { name: "slots", file: `${SET}/slots.lhproj`, origin: "scripts/v5-f10/make-slots-set.ts", stored: "slots.json", pictures: ["slots.png"], features: computeRequiredFeatures(document) },
  ],
};
writeFileSync(join(OUT, "set.json"), `${JSON.stringify(set, null, 2)}\n`);
const sums = Object.keys(files).sort().map((name) => `${sha(new Uint8Array(readFileSync(join(OUT, name))))}  ${SET}/${name}`);
writeFileSync(join(OUT, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"), "\n", set.files[0]!.features.join(" "), "\n", scene.diagnostics.map((item) => `${item.code} ${item.node_id}`).join(" "));
