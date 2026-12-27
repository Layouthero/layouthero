// V5-F05: what one change of a variable costs when 2,000 layers use it, beside the same change of a color
// token. One command through the validated API, then the engine lays out and paints the page again.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f05/measure-change.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/measure-change.js "$PWD"
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DocumentStore, FORMAT_VERSION, parseId, type Node, type Operation, type Token } from "../../packages/core/src/index";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const LAYERS = 2000;
const RUNS = 9;

const node = (id: string, parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});
const token = (id: string, kind: "number" | "color", value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null }) as Token;

function document(property: "width" | "fill"): DocumentStore {
  const store = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-cost"), project_id: parseId("proj-cost"), title: "Cost",
        created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
        pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  const operations: Operation[] = [
    { kind: "CreateToken", token: token("wide", "number", 16) },
    { kind: "CreateToken", token: token("ink", "color", { r: 200, g: 30, b: 60, a: 255 }) },
    { kind: "CreateNode", node: node("root", null, [0, 0, 1000, 800]), page_id: parseId("page-1") },
  ];
  for (let i = 0; i < LAYERS; i += 1) {
    const bindings = { [property]: parseId(property === "width" ? "wide" : "ink") } as Node["token_bindings"];
    operations.push({ kind: "CreateNode", node: node(`r${i}`, "root", [(i % 50) * 20, Math.floor(i / 50) * 20, 16, 16], { token_bindings: bindings }), page_id: parseId("page-1") });
  }
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
  return store;
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
for (const property of ["width", "fill"] as const) {
  const store = document(property);
  const command: number[] = [];
  const picture: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const patch = property === "width" ? { value: 10 + (run % 2) * 8 } : { value: { r: 30, g: 100 + run, b: 60, a: 255 } };
    let from = performance.now();
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateToken", id: parseId(property === "width" ? "wide" : "ink"), patch }] });
    command.push(performance.now() - from);
    if (!result.ok) throw new Error(result.error.message);
    from = performance.now();
    engine.projectShapes(store.getDocument(), 1000, 800);
    picture.push(performance.now() - from);
  }
  console.log(`${property === "width" ? "number variable on width" : "color token on fill"}: ${LAYERS} layers, median of ${RUNS}: command ${median(command).toFixed(1)} ms, layout and paint ${median(picture).toFixed(1)} ms`);
}
engine.dispose();
