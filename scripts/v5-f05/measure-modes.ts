// V5-F05 (0.3.2): how long a mode switch takes on a frame with 2,000 bound layers: the command, then the picture.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/measure-modes.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/measure-modes.js "$PWD"
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DocumentStore, FORMAT_VERSION, parseId, type Node, type Operation } from "../../packages/core/src/index";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2]!;
const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const layer = (id: string, kind: Node["kind"], x: number, y: number, width: number, height: number, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(226, 228, 234) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const COUNT = 2000;
const store = new DocumentStore({
  document: {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "Measure",
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [], components: [],
  },
});
function apply(...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}
apply(
  { kind: "CreateTokenCollection", collection: { id: parseId("brand"), name: "Brand", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }], default_mode: "a" } },
  { kind: "CreateToken", token: { id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: rgb(74, 91, 214), alias: null, collection: parseId("brand"), mode_values: { b: { value: rgb(30, 140, 90) } } } },
  { kind: "CreateNode", node: layer("board", "frame", 0, 0, 1200, 800), page_id: parseId("page-1") },
  ...Array.from({ length: COUNT }, (_, index): Operation => ({
    kind: "CreateNode",
    node: layer(`r${index}`, "rect", (index % 50) * 24, Math.floor(index / 50) * 20, 20, 16, { parent_id: parseId("board") }),
    page_id: parseId("page-1"),
  })),
);
apply(...Array.from({ length: COUNT }, (_, index): Operation => ({ kind: "BindToken", node_id: parseId(`r${index}`), property: "fill", token_id: parseId("ink") })));

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const switches: number[] = [];
const draws: number[] = [];
const colours = new Set<string>();
for (let round = 0; round < 11; round++) {
  const modes = round % 2 === 0 ? { brand: "b" } : null;
  let start = performance.now();
  apply({ kind: "UpdateNode", id: parseId("board"), patch: { modes } });
  switches.push(performance.now() - start);
  start = performance.now();
  const scene = engine.projectShapes(store.getDocument(), 1200, 800);
  draws.push(performance.now() - start);
  const at = (8 * 1200 + 10) * 4;
  colours.add([scene.rgba[at], scene.rgba[at + 1], scene.rgba[at + 2]].join(","));
}
engine.dispose();
console.log(`${COUNT} layers bound to one variable, 11 switches, medians: command ${median(switches).toFixed(1)} ms, picture 1200x800 ${median(draws).toFixed(1)} ms; colours seen at the first layer: ${[...colours].join(" and ")}`);
