// K07 stage 4: markDirty(..., { shared: true }) keeps immutable snapshots by reference (no structured
// clone per commit), the default still copies, and a save still writes what was marked.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { createCheckpointRepository, createProjectSession, type ProjectSessionState } from "./index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";

function rect(id: string): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
}

function doc(): Document {
  const nodes = [rect("a"), rect("b")];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-s"), project_id: parseId("proj-s"), title: "S",
      created_at: "2026-12-17T10:00:00.000Z", updated_at: "2026-12-17T10:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "P", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}

async function setup() {
  const env = new MockIndexedDbEnvironment();
  const repo = createCheckpointRepository({
    dbName: "shared-test-db", tabId: "tab-shared", indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
  });
  const created = await repo.createProject({ projectId: "proj-s", documentId: "doc-s", title: "S" });
  if (!created.ok) throw new Error("create failed");
  const store = new DocumentStore({ document: doc() });
  const seen: ProjectSessionState[] = [];
  const session = createProjectSession({
    repository: repo, projectId: "proj-s", initialProject: created.value, autosaveDebounceMs: null, autosaveMaxWaitMs: null,
    onStateChange: (s) => seen.push(s),
  });
  const edit = (x: number) => {
    const r = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("a"), patch: { geometry: { x, y: 0, width: 10, height: 10, rotation: 0 } } }],
    });
    expect(r.ok).toBe(true);
  };
  return { repo, store, session, seen, edit };
}

describe("ProjectStorageSession.markDirty shared snapshots", () => {
  it("shared: the state, the listeners and the history are the store's own objects; save writes the edit", async () => {
    const { repo, store, session, seen, edit } = await setup();
    edit(5);
    const snapshot = store.getSnapshot() as Document;
    const history = store.getHistorySnapshot();
    session.markDirty(snapshot, history, [], null, { shared: true });
    expect(seen.at(-1)!.document).toBe(snapshot);
    expect(session.getState()!.document).toBe(snapshot);
    const saved = await session.save();
    expect(saved.ok).toBe(true);
    const stored = await repo.open("proj-s");
    expect(stored.ok && stored.value.document.manifest.pages[0]!.nodes[0]!.geometry.x).toBe(5);
    expect(stored.ok && stored.value.history?.past.length).toBe(1);
    session.dispose();
  });

  it("default: the document is copied, a write to what a listener got does not reach the session", async () => {
    const { session, seen, store, edit } = await setup();
    edit(7);
    const snapshot = store.getSnapshot() as Document;
    session.markDirty(snapshot, store.exportHistory());
    const got = seen.at(-1)!.document;
    expect(got).not.toBe(snapshot);
    expect(got).toEqual(snapshot);
    got.manifest.title = "scribbled";
    expect(session.getState()!.document.manifest.title).toBe("S");
    expect(snapshot.manifest.title).toBe("S");
    session.dispose();
  });

  it("getHistorySnapshot equals exportHistory and shares the documents instead of copying them", async () => {
    const { store, edit } = await setup();
    edit(1);
    edit(2);
    edit(3);
    const shared = store.getHistorySnapshot();
    expect(shared).toEqual(store.exportHistory());
    expect(shared.past).toHaveLength(3);
    // the arrays are the caller's, the documents are the store's
    shared.past.pop();
    expect(store.getHistorySnapshot().past).toHaveLength(3);
    expect(store.getHistorySnapshot().past[0]!.document).toBe(shared.past[0]!.document);
    expect(store.exportHistory().past[0]!.document).not.toBe(shared.past[0]!.document);
    // undo moves an entry to `future`; an earlier snapshot is not changed by it
    const before = store.getHistorySnapshot();
    expect(store.undo().ok).toBe(true);
    expect(before.past).toHaveLength(3);
    expect(store.getHistorySnapshot().future).toHaveLength(1);
  });
});
