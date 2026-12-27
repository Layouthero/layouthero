// V5-F10 (0.3.5): what slots cost when they are full, in the core and in the engine: 100 instances of a card with
// 20 layers each in two slots. Times one more insert, a change of the order, a change of a limit, the check of the
// whole document and the drawing of the page, and the same document with the layers inside plain frames.
//
// Run from the repository root, after building the WASM engine:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/measure-slots.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/measure-slots.js "$PWD"
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseDocumentJson,
  parseId,
  toJson,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "../../packages/core/src/index";
import { openRustRenderer } from "../../packages/renderer/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const INSTANCES = 100;
const ITEMS = 20;
const RUNS = 9;

const node = (id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 74, g: 91, b: 214, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});
const wrap: Node["layout"] = { kind: "row", gap: 4, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" };

const card: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [],
  nodes: [
    node("root", "frame", null, [0, 0, 260, 60], { children: [parseId("top"), parseId("bottom")] }),
    node("top", "frame", "root", [4, 4, 252, 24], { layout: wrap }),
    node("bottom", "frame", "root", [4, 32, 252, 24], { layout: wrap }),
  ],
  slots: [
    { id: "top", name: "Top", node_id: parseId("top"), allowed_kinds: ["rect"], max: 200 },
    { id: "bottom", name: "Bottom", node_id: parseId("bottom"), allowed_kinds: ["rect"], max: 200 },
  ],
};

function document(slots: boolean): Document {
  const nodes: Node[] = [];
  const roots: Node["id"][] = [];
  for (let at = 0; at < INSTANCES; at += 1) {
    const id = `i${at}`;
    const items = Array.from({ length: ITEMS }, (_, item) =>
      node(`${id}-${item}`, "rect", id, [item * 12, 0, 8, 16], slots && item >= ITEMS / 2 ? { slot: "bottom" } : {}));
    const box: [number, number, number, number] = [(at % 4) * 270, Math.floor(at / 4) * 70, 260, 60];
    const holder = slots ? node(id, "instance", null, box, { component_ref: parseId("card"), paint: { kind: "none" } }) : node(id, "frame", null, box);
    holder.children = items.map((item) => item.id);
    nodes.push(holder, ...items);
    roots.push(holder.id);
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "Measure",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("page"), name: "Page", nodes, ordered_root_ids: roots }], active_branch: null, revision: 1,
    },
    tokens: [], components: slots ? [card] : [],
  };
}

function median(run: (round: number) => void): number {
  const times = Array.from({ length: RUNS }, (_, round) => {
    const start = performance.now();
    run(round);
    return performance.now() - start;
  });
  return Math.round(times.sort((a, b) => a - b)[Math.floor(RUNS / 2)]! * 10) / 10;
}

function change(store: DocumentStore, operation: Operation): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
  if (!result.ok) throw new Error(result.error.message);
}

const engine = await openRustRenderer(new Uint8Array(readFileSync(join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
const report: Record<string, unknown> = { instances: INSTANCES, itemsPerInstance: ITEMS };
for (const slots of [true, false]) {
  const store = new DocumentStore({ document: document(slots) });
  const stored = store.getDocument() as Document;
  const text = toJson(stored);
  const times: Record<string, number> = {
    insert: median((round) => change(store, {
      kind: "CreateNode", node: node(`new-${round}`, "rect", "i0", [0, 0, 8, 16]), page_id: parseId("page"),
    })),
    reorder: median((round) => change(store, { kind: "MoveNode", id: parseId("i1-0"), parent_id: parseId("i1"), index: (round % 2) * 5 })),
    read: median(() => { if (!parseDocumentJson(text).ok) throw new Error("not read"); }),
    draw: median(() => { engine.projectShapes(stored, 1100, 1800); }),
  };
  if (slots) {
    times.narrowerLimit = median((round) => change(store, {
      kind: "UpdateComponent", id: parseId("card"), patch: { slots: [{ ...card.slots![0]!, max: 5 + (round % 2) }, card.slots![1]!] },
    }));
  }
  report[slots ? "inSlots" : "inPlainFrames"] = { documentBytes: text.length, ms: times };
}
engine.dispose();
console.log(JSON.stringify(report));
