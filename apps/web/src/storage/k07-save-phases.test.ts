// K07 stage 4: where a save of a large document spends its time, phase by phase, in node (no
// IndexedDB). Skipped unless K07_SAVE_PHASES=1; report lines go to K07_OUT.
//   K07_SAVE_PHASES=1 K07_OUT=/tmp/save.jsonl pnpm --filter web exec vitest run src/storage/k07-save-phases.test.ts
import { appendFileSync } from "node:fs";
import { describe, it } from "vitest";
import { parseId } from "@layouthero/core";
import { createCheckpointRepository, createProjectSession } from "./index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";
import { fromJson, toJson, validateStrict, DocumentStore } from "@layouthero/core";
import {
  assertNoSecretLeakage,
  deserializeAndValidateDocument,
  utf8ByteLength,
  validateAndSerializeDocument,
} from "./serialization.ts";

const enabled = process.env.K07_SAVE_PHASES === "1";
const SIZES = (process.env.K07_PHASE_SIZES ?? "500,5000,50000").split(",").map(Number);

function gridJson(nodeCount: number): string {
  const ids: string[] = [];
  const nodes: unknown[] = [];
  for (let i = 0; i < nodeCount - 1; i += 1) {
    ids.push(`node-${i}`);
    nodes.push({
      id: `node-${i}`, kind: "rect", name: `Item ${i + 1}`, parent_id: "canvas", children: [], visible: true, locked: false,
      geometry: { x: 20 + (i % 100) * 56, y: 20 + Math.floor(i / 100) * 40, width: 48, height: 32, rotation: 0 },
      layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
      paint: { solid: { r: 40 + ((i * 23) % 180), g: 70, b: 120, a: 255 } },
      asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    });
  }
  const root = {
    id: "canvas", kind: "frame", name: "Canvas", parent_id: null, children: ids, visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 6000, height: 20000, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [100000, 100000], paint: { solid: { r: 245, g: 246, b: 248, a: 255 } },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
  return JSON.stringify({
    manifest: {
      format_version: 1, document_id: `doc-save-${nodeCount}`, project_id: `proj-save-${nodeCount}`, title: "save",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: "page-1", name: "P", nodes: [root, ...nodes], ordered_root_ids: ["canvas"] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  });
}

const ms = (fn: () => unknown): number => {
  const t = performance.now();
  fn();
  return +(performance.now() - t).toFixed(1);
};

describe.skipIf(!enabled)("K07 save phases", () => {
  for (const size of SIZES) {
    it(`${size} nodes`, () => {
      const doc = fromJson(gridJson(size));
      const store = new DocumentStore({ document: doc, freezeSnapshots: false });
      const edited = store.getSnapshot() as typeof doc;
      const json = toJson(edited);
      const phases = {
        assertNoSecretLeakage: ms(() => assertNoSecretLeakage(edited, "document")),
        validateStrict: ms(() => validateStrict(edited)),
        toJson: ms(() => toJson(edited)),
        utf8ByteLength: ms(() => utf8ByteLength(json)),
        validateAndSerializeDocument_total: ms(() => validateAndSerializeDocument(edited, edited.manifest.project_id.value)),
        deserializeAndValidateDocument_of_previous: ms(() => deserializeAndValidateDocument(json, edited.manifest.project_id.value)),
        getDocument_deepClone: ms(() => store.getDocument()),
        structuredClone_of_document: ms(() => structuredClone(edited)),
      };
      // What the app does on every commit (useEditorSession.persist -> ProjectStorageSession.markDirty):
      // measured with a full undo history (DEFAULT_MAX_HISTORY_ENTRIES = 50 entries).
      for (let i = 0; i < 55; i += 1) {
        const cur = store.getSnapshot() as typeof doc;
        const r = store.applyBatch({
          expected_revision: cur.manifest.revision,
          operations: [{ kind: "UpdateNode", id: parseId("node-3"), patch: { geometry: { x: i, y: 1, width: 5, height: 5, rotation: 0 } } }],
        });
        if (!r.ok) throw new Error(r.error.message);
      }
      const now = store.getSnapshot() as typeof doc;
      let history = store.exportHistory();
      const perCommit = {
        history_entries: history.past.length,
        exportHistory: ms(() => { history = store.exportHistory(); }),
        structuredClone_history: ms(() => structuredClone(history)),
        structuredClone_document: ms(() => structuredClone(now)),
      };
      // The whole per-commit persistence step (`useEditorSession.persist`): before = exportHistory() + a
      // markDirty that copies; after = getHistorySnapshot() + markDirty({ shared: true }). One listener, as in the app.
      const repo = createCheckpointRepository({
        dbName: `k07-${size}`, tabId: "t", indexedDB: new MockIndexedDbEnvironment().factory,
        broadcastChannelFactory: createMockBroadcastChannelBus(),
      });
      const session = createProjectSession({
        repository: repo, projectId: edited.manifest.project_id.value, autosaveDebounceMs: null, autosaveMaxWaitMs: null,
        onStateChange: () => undefined,
      });
      // markDirty needs no loaded project; it only records the edit and notifies.
      const persistBefore = ms(() => session.markDirty(now, store.exportHistory(), []));
      const persistAfter = ms(() => session.markDirty(now, store.getHistorySnapshot(), [], null, { shared: true }));
      (perCommit as Record<string, unknown>).persist_before_exportHistory_plus_copying_markDirty = persistBefore;
      (perCommit as Record<string, unknown>).persist_after_shared = persistAfter;
      session.dispose();
      appendFileSync(process.env.K07_OUT ?? "/tmp/k07-save.jsonl", `${JSON.stringify({ nodes: size, bytes: json.length, ms: phases, perCommit })}\n`);
    }, 600_000);
  }
});
