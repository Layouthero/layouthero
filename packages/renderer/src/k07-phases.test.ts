// K07 stage 4: per-phase cost of the commit path at 500 / 5 000 / 50 000 nodes, in the real
// DocumentStore and the real `diffDocuments`. Measurement only: skipped unless K07_PHASES=1.
// K07_FREEZE=0 measures the production configuration (snapshots are not frozen there).
//   K07_PHASES=1 pnpm --filter @layouthero/renderer exec vitest run src/k07-phases.test.ts
// Report lines go to K07_OUT (default /tmp/k07-phases.jsonl).
// Sizes: K07_PHASE_SIZES=500,5000,50000. Samples: K07_PHASE_SAMPLES=40 (commits per size).
import { appendFileSync } from "node:fs";
import { describe, it } from "vitest";
import { DocumentStore, fromJson, parseId, validateStrict, type Batch, type Document } from "@layouthero/core";
import { diffDocuments } from "./sync.ts";

const enabled = process.env.K07_PHASES === "1";
const SIZES = (process.env.K07_PHASE_SIZES ?? "500,5000,50000").split(",").map(Number);
const SAMPLES = Number(process.env.K07_PHASE_SAMPLES ?? 40);

/** The K07 benchmark document (flat grid of rectangles under one frame), at any size. */
function gridJson(nodeCount: number): string {
  const cols = 25;
  const nodes: unknown[] = [];
  const ids: string[] = [];
  const rect = (id: string, i: number) => ({
    id, kind: "rect", name: `Item ${i + 1}`, parent_id: "canvas", children: [], visible: true, locked: false,
    geometry: { x: 20 + (i % cols) * 56, y: 20 + Math.floor(i / cols) * 40, width: 48, height: 32, rotation: 0 },
    layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { solid: { r: 40 + ((i * 23) % 180), g: 70 + ((i * 41) % 160), b: 120 + ((i * 17) % 120), a: 255 } },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  });
  for (let i = 0; i < nodeCount - 1; i += 1) {
    ids.push(`rect-${i}`);
    nodes.push(rect(`rect-${i}`, i));
  }
  const root = {
    id: "canvas", kind: "frame", name: "Canvas", parent_id: null, children: ids, visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 1460, height: Math.ceil(nodeCount / cols) * 40 + 40, rotation: 0 },
    layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { solid: { r: 245, g: 246, b: 248, a: 255 } },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
  return JSON.stringify({
    manifest: {
      format_version: 1, document_id: `doc-k07-${nodeCount}`, project_id: `proj-k07-${nodeCount}`, title: "K07",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: "page-k07", name: "Benchmark", nodes: [root, ...nodes], ordered_root_ids: ["canvas"] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  });
}

const now = () => performance.now();
function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const pct = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
  return { p50: +pct(0.5).toFixed(3), p95: +pct(0.95).toFixed(3), max: +s[s.length - 1]!.toFixed(3) };
}

describe.skipIf(!enabled)("K07 commit path phases", () => {
  for (const size of SIZES) {
    it(`${size} nodes`, () => {
      const t0 = now();
      const doc = fromJson(gridJson(size));
      const tParse = now() - t0;
      const t1 = now();
      const validated = validateStrict(doc);
      const tValidateFull = now() - t1;
      if (!validated.ok) throw new Error(validated.error.message);
      const t2 = now();
      const store = new DocumentStore({ document: doc, freezeSnapshots: process.env.K07_FREEZE !== "0" });
      const tOpen = now() - t2;

      const batch = (x: number): Batch => ({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: parseId("rect-262"), patch: { geometry: { x, y: 20, width: 48, height: 32, rotation: 0 } } }],
      });
      const phases: Record<string, number[]> = {
        previewBatch: [], applyBatch: [], getSnapshot: [], diffDocuments: [], getDocument_deepClone: [], validateStrict_full: [],
      };
      let prev: Document = store.getSnapshot() as Document;
      for (let i = 0; i < SAMPLES; i += 1) {
        const x = 100 + (i % 50);
        let a = now();
        const p = store.previewBatch(batch(x));
        phases.previewBatch!.push(now() - a);
        if (!p.ok) throw new Error(p.error.message);
        a = now();
        const r = store.applyBatch(batch(x));
        phases.applyBatch!.push(now() - a);
        if (!r.ok) throw new Error(r.error.message);
        a = now();
        const next = store.getSnapshot() as Document;
        phases.getSnapshot!.push(now() - a);
        a = now();
        const d = diffDocuments(prev, next);
        phases.diffDocuments!.push(now() - a);
        if (d.structural || d.changes.length !== 1) throw new Error(`diff not a 1-node patch: ${JSON.stringify(d).slice(0, 200)}`);
        prev = next;
        if (i % 10 === 0) {
          a = now();
          store.getDocument();
          phases.getDocument_deepClone!.push(now() - a);
          a = now();
          validateStrict(next);
          phases.validateStrict_full!.push(now() - a);
        }
      }
      const report = {
        nodes: size,
        loadavg: process.env.K07_LOAD ?? undefined,
        once_ms: { fromJson: +tParse.toFixed(1), validateStrict: +tValidateFull.toFixed(1), storeOpen: +tOpen.toFixed(1) },
        per_commit_ms: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, stats(v)])),
      };
      appendFileSync(process.env.K07_OUT ?? "/tmp/k07-phases.jsonl", `${JSON.stringify(report)}\n`);
    }, 600_000);
  }
});
