// A save skips work whose result it already knows: replaying journal entries this repository wrote
// itself, and serializing undo steps that the byte budget drops. Both must store exactly what the
// long way stores.
import { DocumentStore, fromJson, type Operation } from "@layouthero/core";
import { describe, expect, it } from "vitest";
import {
  compactHistoryPayload,
  createCheckpointRepository,
  serializeDocumentHistory,
  type StoredJournalRecord,
} from "./index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";

const DB = "save-shortcuts";
const PROJECT = "proj-shortcuts";
const AT = "2026-12-22T10:00:00.000Z";

function environment(limits: { maxJournalEntries?: number; maxHistoryBytes?: number }) {
  const env = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  const open = () =>
    createCheckpointRepository({
      dbName: DB, tabId: "tab", indexedDB: env.factory, broadcastChannelFactory: bus, now: () => new Date(AT), ...limits,
    });
  const read = (store: string) => env.readRawRecord(DB, store, PROJECT);
  return { env, open, read };
}

async function newStore(repo: ReturnType<typeof createCheckpointRepository>): Promise<DocumentStore> {
  const blank = fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1, document_id: "doc-shortcuts", project_id: PROJECT, title: "Zażółć", created_at: AT, updated_at: AT,
        pages: [{ id: "page-1", name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    }),
  );
  const seeded = await repo.commit({ projectId: PROJECT, expectedRevision: null, document: blank, journal: [] });
  if (!seeded.ok) throw seeded.error;
  return new DocumentStore({ document: blank });
}

const rect = (id: string): Operation =>
  ({
    kind: "CreateNode",
    node: {
      id: { value: id }, kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
      asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    },
  }) as Operation;

function edit(store: DocumentStore, index: number) {
  const baseRevision = store.getRevision();
  const operations: Operation[] =
    index % 3 === 0
      ? [rect(`node-${index}`)]
      : [{ kind: "UpdateNode", id: { value: `node-${index - (index % 3)}` }, patch: { name: `Edit ${index} "ż"` } }];
  const applied = store.applyBatch({ expected_revision: baseRevision, operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return { baseRevision, operations, idempotencyKey: null, updatedAt: store.getDocument().manifest.updated_at };
}

describe("save shortcuts", () => {
  it.each([
    ["below the journal limit", { maxJournalEntries: 50 }],
    ["trimming the journal on most saves", { maxJournalEntries: 4 }],
    ["keeping no journal entries", { maxJournalEntries: 0 }],
    ["trimming undo steps by size", { maxHistoryBytes: 9000 }],
  ])("stores the same records as a repository that replays everything: %s", async (_name, limits) => {
    const kept = environment(limits);
    const fresh = environment(limits);
    const keptRepo = kept.open();
    const store = await newStore(keptRepo);
    await newStore(fresh.open());
    let index = 0;
    for (let save = 1; save <= 9; save += 1) {
      const journal = Array.from({ length: (save % 3) + 1 }, () => edit(store, index++));
      const input = {
        projectId: PROJECT, expectedRevision: save, document: store.getDocument(), history: store.exportHistory(), journal,
      };
      // A new repository has no memory of the last save, so it replays the stored journal.
      const [a, b] = [await keptRepo.commit(input), await fresh.open().commit(input)];
      expect(a.ok && b.ok).toBe(true);
      for (const name of ["projects", "journal", "history"]) expect(kept.read(name)).toEqual(fresh.read(name));
    }
    const opened = await keptRepo.open(PROJECT);
    expect(opened.ok && opened.value.journal).toMatchObject({ discardedEntries: 0, replayed: true });
  });

  it("does not trust its memory when the stored journal changed: the journal starts again from the stored document", async () => {
    const { env, open, read } = environment({});
    const repo = open();
    const store = await newStore(repo);
    const commit = async (revision: number, index: number) => {
      const journal = [edit(store, index)];
      return repo.commit({ projectId: PROJECT, expectedRevision: revision, document: store.getDocument(), journal });
    };
    expect((await commit(1, 0)).ok).toBe(true);
    expect((await commit(2, 1)).ok).toBe(true);
    const stored = structuredClone(read("journal")) as StoredJournalRecord;
    expect(stored.entries).toHaveLength(2);
    stored.entries[1]!.checksum = "0".repeat(64);
    env.corruptRawRecord(DB, "journal", PROJECT, stored);
    expect((await commit(3, 2)).ok).toBe(true);
    const after = read("journal") as StoredJournalRecord;
    expect(after.entries).toHaveLength(1);
    expect(after.baseStorageRevision).toBe(3);
    const opened = await repo.open(PROJECT);
    expect(opened.ok && opened.value.journal).toMatchObject({ entryCount: 1, discardedEntries: 0, replayed: true });
  });

  it("encodes only undo steps that can fit, with the same result as encoding all and trimming", async () => {
    const store = await newStore(environment({}).open());
    for (let i = 0; i < 12; i += 1) edit(store, i);
    for (let i = 0; i < 5; i += 1) store.undo({ expected_revision: store.getRevision() });
    const history = store.exportHistory();
    expect(history.past.length).toBeGreaterThan(3);
    expect(history.future.length).toBeGreaterThan(3);
    let shortened = 0;
    for (let maxBytes = 0; maxBytes <= 40_000; maxBytes += 500) {
      const trim = (budget?: number) => {
        const payload = serializeDocumentHistory(history, PROJECT, 50, null, 20, budget);
        if (!payload.ok) throw payload.error;
        const kept = compactHistoryPayload({ payload: payload.value, projectId: PROJECT, storageRevision: 2, updatedAt: AT, maxBytes });
        if (!kept.ok) throw kept.error;
        return { encoded: (payload.value?.past.length ?? 0) + (payload.value?.future.length ?? 0), kept: kept.value };
      };
      const [all, bounded] = [trim(), trim(maxBytes)];
      expect(bounded.kept).toEqual(all.kept);
      if (bounded.encoded < all.encoded) shortened += 1;
    }
    expect(shortened).toBeGreaterThan(5);
  });
});
