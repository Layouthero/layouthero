import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  sha256Hex,
  toJson,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import { describe, expect, it, vi } from "vitest";
import { installFlushOnHide } from "./flushOnHide.ts";
import {
  DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  DEFAULT_AUTOSAVE_MAX_WAIT_MS,
  IndexedDbCheckpointRepository,
  ProjectStorageSession,
  buildRecoveryBundle,
  buildStoredHistoryRecord,
  compactHistoryPayload,
  compareConflictDocuments,
  createBlankDocument,
  createCheckpointRepository,
  createProjectSession,
  parseRecoveryBundle,
  replayJournalRecord,
  utf8ByteLength,
  type NamedPointSnapshot,
  type StoredHistoryRecord,
  type StoredJournalRecord,
} from "./index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "./__tests__/mockIndexedDb.ts";

function makeRectNode(id: string, name = `Rect ${id}`): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 45, g: 120, b: 240, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeValidDoc(opts: {
  projectId?: string;
  documentId?: string;
  pageId?: string;
  title?: string;
  revision?: number;
  nodes?: Node[];
} = {}): Document {
  const projectId = opts.projectId ?? "proj-1";
  const documentId = opts.documentId ?? "doc-1";
  const pageId = opts.pageId ?? "page-1";
  const nodes = opts.nodes ?? [makeRectNode("node-root")];

  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(documentId),
      project_id: parseId(projectId),
      title: opts.title ?? "Test Project",
      created_at: "2026-12-17T10:00:00.000Z",
      updated_at: "2026-12-17T10:00:00.000Z",
      pages: [
        {
          id: parseId(pageId),
          name: "Overview",
          nodes,
          ordered_root_ids: nodes.map((n) => n.id),
        },
      ],
      active_branch: null,
      revision: opts.revision ?? 1,
    },
    tokens: [],
    components: [],
  };
}

function createHarness() {
  const idbEnv = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++));

  const createRepo = (
    tabId: string,
    extra: {
      onBeforeCommit?: (ctx: {
        projectId: string;
        nextRevision: number;
        byteLength: number;
        transaction: IDBTransaction;
      }) => void;
      maxHistoryEntries?: number;
      maxHistoryBytes?: number;
      maxJournalEntries?: number;
      maxNamedPoints?: number;
    } = {}
  ) =>
    createCheckpointRepository({
      dbName: "layouthero-test-db",
      tabId,
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
      onBeforeCommit: extra.onBeforeCommit,
      maxHistoryEntries: extra.maxHistoryEntries,
      maxHistoryBytes: extra.maxHistoryBytes,
      maxJournalEntries: extra.maxJournalEntries,
      maxNamedPoints: extra.maxNamedPoints,
    });

  return { idbEnv, createRepo };
}

describe("IndexedDbCheckpointRepository (M1-06)", () => {
  it("creates, saves, reopens, lists, renames, and deletes projects using strict @layouthero/core contracts", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-a");

    const created = await repo.createProject({
      projectId: "proj-alpha",
      documentId: "doc-alpha",
      title: "Alpha Design",
    });
    expect(created.ok ? "ok" : `${created.error.code}: ${created.error.message}`).toBe("ok");
    if (!created.ok) return;
    expect(created.value.revision).toBe(1);
    expect(created.value.documentRevision).toBe(1);
    expect(created.value.document.manifest.pages).toHaveLength(1);

    // Apply real commands through @layouthero/core DocumentStore, then explicitly save.
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const applied = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "CreateNode",
          node: makeRectNode("hero-card", "Hero Card"),
        },
      ],
    });
    expect(applied.ok).toBe(true);

    const saved = await repo.save({
      projectId: "proj-alpha",
      expectedRevision: 1,
      document: store.getDocument(),
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.revision).toBe(2);
    expect(saved.value.documentRevision).toBe(2);

    // Simulate reload with a brand-new repository connection.
    await repo.close();
    const reloadedRepo = createRepo("tab-a-reloaded");
    const reopened = await reloadedRepo.reopen("proj-alpha");
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(2);
    expect(reopened.value.document.manifest.pages[0].nodes.map((n) => n.name)).toEqual([
      "Hero Card",
    ]);

    // List projects and rename.
    const second = await reloadedRepo.createProject({
      projectId: "proj-beta",
      documentId: "doc-beta",
      title: "Beta Design",
    });
    expect(second.ok).toBe(true);

    const listed = await reloadedRepo.listProjects();
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((p) => p.projectId)).toEqual(["proj-beta", "proj-alpha"]);

    const renamed = await reloadedRepo.renameProject({
      projectId: "proj-alpha",
      expectedRevision: 2,
      title: "Alpha Renamed",
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.value.revision).toBe(3);
    expect(renamed.value.title).toBe("Alpha Renamed");

    const deleted = await reloadedRepo.deleteProject({
      projectId: "proj-beta",
      expectedRevision: 1,
    });
    expect(deleted.ok).toBe(true);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "projects")).toEqual(["proj-alpha"]);
    expect(
      idbEnv
        .readRawStoreKeys("layouthero-test-db", "checkpoints")
        .every((k) => k.startsWith("proj-alpha:"))
    ).toBe(true);
  });

  it("rejects invalid @layouthero/core documents (cycles, dangling refs, nonfinite geometry, project mismatch)", async () => {
    const { createRepo } = createHarness();
    const repo = createRepo("tab-a");

    // 1. Dangling root ref
    const danglingDoc = makeValidDoc();
    danglingDoc.manifest.pages[0].ordered_root_ids.push(parseId("missing-node"));
    const resDangling = await repo.commit({
      projectId: "proj-1",
      expectedRevision: null,
      document: danglingDoc,
    });
    expect(resDangling.ok).toBe(false);
    if (!resDangling.ok) expect(resDangling.error.code).toBe("VALIDATION");

    // 2. Non-finite geometry
    const nonFiniteDoc = makeValidDoc();
    nonFiniteDoc.manifest.pages[0].nodes[0].geometry.width = Number.NaN;
    const resNan = await repo.commit({
      projectId: "proj-1",
      expectedRevision: null,
      document: nonFiniteDoc,
    });
    expect(resNan.ok).toBe(false);
    if (!resNan.ok) expect(resNan.error.code).toBe("VALIDATION");

    // 3. Mismatched projectId
    const mismatchDoc = makeValidDoc({ projectId: "proj-other" });
    const resMismatch = await repo.commit({
      projectId: "proj-1",
      expectedRevision: null,
      document: mismatchDoc,
    });
    expect(resMismatch.ok).toBe(false);
    if (!resMismatch.ok) expect(resMismatch.error.code).toBe("VALIDATION");

    // Nothing should have been persisted.
    const rev = await repo.readRevision("proj-1");
    expect(rev.ok).toBe(true);
    if (rev.ok) expect(rev.value).toBeNull();
  });

  it("distinguishes two-tab conflicts (TAB_CONFLICT) from same-tab stale revisions (REVISION_CONFLICT) and serializes concurrent commits", async () => {
    const { createRepo } = createHarness();
    const tabA = createRepo("tab-alpha");
    const tabB = createRepo("tab-beta");

    const notificationsForB: string[] = [];
    tabB.subscribeConflicts((event) => {
      notificationsForB.push(`${event.type}:${event.writerTabId}:${event.revision}`);
    });

    const doc1 = makeValidDoc({ projectId: "proj-shared", revision: 1 });
    const init = await tabA.commit({
      projectId: "proj-shared",
      expectedRevision: null,
      document: doc1,
    });
    expect(init).toMatchObject({ ok: true });

    // Tab B opens at revision 1.
    const loadedB = await tabB.open("proj-shared");
    expect(loadedB.ok).toBe(true);
    if (!loadedB.ok) return;
    expect(loadedB.value.revision).toBe(1);

    // Tab A commits revision 2.
    const doc2 = makeValidDoc({
      projectId: "proj-shared",
      title: "Edited by A",
      revision: 2,
    });
    const commitA = await tabA.commit({
      projectId: "proj-shared",
      expectedRevision: 1,
      document: doc2,
    });
    expect(commitA.ok).toBe(true);

    // Let microtask BroadcastChannel settle.
    await Promise.resolve();
    expect(notificationsForB).toContain("checkpoint-committed:tab-alpha:2");

    // Same-tab stale expectedRevision (tabA passes 1 instead of 2) -> REVISION_CONFLICT.
    const staleSameTab = await tabA.commit({
      projectId: "proj-shared",
      expectedRevision: 1,
      document: doc2,
    });
    expect(staleSameTab.ok).toBe(false);
    if (!staleSameTab.ok) {
      expect(staleSameTab.error.code).toBe("REVISION_CONFLICT");
    }

    // Cross-tab conflict (tabB passes 1 while tabA already wrote 2) -> TAB_CONFLICT.
    const docB = makeValidDoc({
      projectId: "proj-shared",
      title: "Edited by B",
      revision: 2,
    });
    const conflictB = await tabB.commit({
      projectId: "proj-shared",
      expectedRevision: 1,
      document: docB,
    });
    expect(conflictB.ok).toBe(false);
    if (!conflictB.ok) {
      expect(conflictB.error.code).toBe("TAB_CONFLICT");
      expect(conflictB.error.details).toMatchObject({
        expectedRevision: 1,
        currentRevision: 2,
        currentWriterTabId: "tab-alpha",
        localTabId: "tab-beta",
      });
    }

    // Simultaneous Promise.all race from two tabs at expectedRevision 2: exactly one wins, one gets TAB_CONFLICT.
    const docRaceA = makeValidDoc({
      projectId: "proj-shared",
      title: "Race A",
      revision: 3,
    });
    const docRaceB = makeValidDoc({
      projectId: "proj-shared",
      title: "Race B",
      revision: 3,
    });
    const [raceA, raceB] = await Promise.all([
      tabA.commit({ projectId: "proj-shared", expectedRevision: 2, document: docRaceA }),
      tabB.commit({ projectId: "proj-shared", expectedRevision: 2, document: docRaceB }),
    ]);

    const outcomes = [raceA, raceB];
    const successes = outcomes.filter((r) => r.ok);
    const failures = outcomes.filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    if (!failures[0].ok) {
      expect(failures[0].error.code).toBe("TAB_CONFLICT");
    }
  });

  it("survives aborted transactions without losing or corrupting the previous snapshot", async () => {
    const { createRepo } = createHarness();
    let shouldAbortNext = false;
    const repo = createRepo("tab-abort", {
      onBeforeCommit: ({ transaction }) => {
        if (shouldAbortNext) {
          shouldAbortNext = false;
          transaction.abort();
        }
      },
    });

    const doc1 = makeValidDoc({ projectId: "proj-abort", title: "Safe V1", revision: 1 });
    const first = await repo.commit({
      projectId: "proj-abort",
      expectedRevision: null,
      document: doc1,
    });
    expect(first.ok).toBe(true);

    // Trigger transaction abort after put() was queued.
    shouldAbortNext = true;
    const doc2 = makeValidDoc({ projectId: "proj-abort", title: "Aborted V2", revision: 2 });
    const failed = await repo.commit({
      projectId: "proj-abort",
      expectedRevision: 1,
      document: doc2,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.code).toBe("TRANSACTION_ABORTED");
    }

    // Reopen must still return Safe V1 at revision 1!
    const reopened = await repo.reopen("proj-abort");
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(1);
    expect(reopened.value.title).toBe("Safe V1");

    // Repository stays usable afterwards.
    const doc2Retry = makeValidDoc({
      projectId: "proj-abort",
      title: "Recovered V2",
      revision: 2,
    });
    const retried = await repo.commit({
      projectId: "proj-abort",
      expectedRevision: 1,
      document: doc2Retry,
    });
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.value.revision).toBe(2);
  });

  it("survives QuotaExceededError, never reports saved, and exports recovery without losing current or committed snapshots", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-quota");

    const created = await repo.createProject({
      projectId: "proj-quota",
      documentId: "doc-quota",
      title: "Baseline Title",
    });
    expect(created.ok ? "ok" : `${created.error.code}: ${created.error.message}`).toBe("ok");
    if (!created.ok) return;

    const session = createProjectSession({
      repository: repo,
      projectId: "proj-quota",
      initialProject: created.value,
      autosaveDebounceMs: null,
    });

    // Make an edit in memory.
    const unsavedDoc = makeValidDoc({
      projectId: "proj-quota",
      documentId: "doc-quota",
      title: "Unsaved Important Work",
      revision: 2,
      nodes: [makeRectNode("important-frame", "Important Frame")],
    });
    session.markDirty(unsavedDoc);
    expect(session.getState()?.status).toBe("dirty");

    // Inject QuotaExceededError on IndexedDB write.
    idbEnv.failNextPutWithQuota = true;
    const saveRes = await session.save();
    expect(saveRes.ok).toBe(false);
    if (!saveRes.ok) {
      expect(saveRes.error.code).toBe("QUOTA_EXCEEDED");
    }

    // Session MUST NOT report clean/saved.
    const postErrorState = session.getState();
    expect(postErrorState?.dirty).toBe(true);
    expect(postErrorState?.status).toBe("error");
    expect(postErrorState?.revision).toBe(1);
    expect(postErrorState?.lastError?.code).toBe("QUOTA_EXCEEDED");
    expect(postErrorState?.document.manifest.title).toBe("Unsaved Important Work");

    // Also test commit-time QuotaExceededError.
    idbEnv.failNextCommitWith = "QuotaExceededError";
    const secondQuota = await session.save();
    expect(secondQuota.ok).toBe(false);
    if (!secondQuota.ok) {
      expect(secondQuota.error.code).toBe("QUOTA_EXCEEDED");
    }
    expect(session.getState()?.dirty).toBe(true);

    // Export recovery bundle without losing EITHER the in-memory unsaved snapshot OR the IDB committed snapshot.
    const backupRes = await session.exportRecovery("quota-exceeded");
    expect(backupRes.ok).toBe(true);
    if (!backupRes.ok) return;

    expect(backupRes.value.bundle.activeSnapshot.source).toBe("unsaved");
    expect(backupRes.value.bundle.committedFallback?.storageRevision).toBe(1);

    const parsedBundle = parseRecoveryBundle(backupRes.value.json);
    expect(parsedBundle.ok).toBe(true);
    if (parsedBundle.ok) {
      expect(parsedBundle.value.activeDocument.manifest.title).toBe("Unsaved Important Work");
      expect(parsedBundle.value.committedFallbackDocument?.manifest.title).toBe(
        "Baseline Title"
      );
    }

    // Verify in-memory snapshot is still intact AND committed IDB snapshot is still intact!
    expect(session.getState()?.document.manifest.title).toBe("Unsaved Important Work");
    const reopened = await repo.reopen("proj-quota");
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      expect(reopened.value.revision).toBe(1);
      expect(reopened.value.title).toBe("Baseline Title");
    }

    // Import recovery as a new project cleanly.
    const imported = await repo.importRecovery({
      bundleOrJson: backupRes.value.json,
      mode: "save_as_new",
    });
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.value.title).toBe("Unsaved Important Work");
      expect(imported.value.revision).toBe(1);
      expect(imported.value.projectId).not.toBe(backupRes.value.bundle.projectId);
      expect(imported.value.documentId).not.toBe(backupRes.value.bundle.documentId);
      expect(imported.value.projectId).not.toBe(imported.value.documentId);
    }

    const importedWithIds = await repo.importRecovery({
      bundleOrJson: backupRes.value.json,
      mode: "save_as_new",
      newProjectId: "proj-quota-recovered-custom",
      newDocumentId: "doc-quota-recovered-custom",
    });
    expect(importedWithIds).toMatchObject({
      ok: true,
      value: {
        projectId: "proj-quota-recovered-custom",
        documentId: "doc-quota-recovered-custom",
      },
    });

    session.dispose();
  });

  it("keeps journal, history, named points and unsaved edits through quota failure, then retries the same edit after space is freed", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs12-quota");
    const projectId = "proj-rs12-quota";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs12-quota",
      title: "Quota Retry",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const node = makeRectNode("rs12-quota-frame", "Frame 1");
    const baseRevision = store.getRevision();
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: baseRevision, operations }).ok).toBe(true);
    const namedPoints: NamedPointSnapshot[] = [
      {
        id: "point-2",
        name: "Punkt RS12",
        revision: 2,
        document: structuredClone(store.getDocument()),
        createdAt: "2026-12-18T10:00:00.000Z",
      },
    ];
    session.markDirty(store.getDocument(), store.exportHistory(), namedPoints, {
      baseRevision,
      operations,
      idempotencyKey: "rs12-quota-edit",
      updatedAt: store.getDocument().manifest.updated_at,
    });

    const rawProjectBefore = idbEnv.readRawRecord("layouthero-test-db", "projects", projectId);
    expect(idbEnv.readRawRecord("layouthero-test-db", "journal", projectId)).toBeUndefined();
    expect(idbEnv.readRawRecord("layouthero-test-db", "history", projectId)).toBeUndefined();

    // Persistent quota condition: every write fails until the condition is lifted.
    idbEnv.maxBytes = 1;
    const failed = await session.save();
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.code).toBe("QUOTA_EXCEEDED");
    const failedState = session.getState();
    expect(failedState).toMatchObject({
      status: "error",
      dirty: true,
      revision: 1,
      documentRevision: 2,
    });
    expect(failedState?.lastError?.code).toBe("QUOTA_EXCEEDED");
    expect(failedState?.document.manifest.pages[0]!.nodes.map((item) => item.name)).toEqual([
      "Frame 1",
    ]);
    expect(session.getNamedPoints().map((point) => point.name)).toEqual(["Punkt RS12"]);
    expect(session.getNamedPoints()[0]).toMatchObject({ id: "point-2", revision: 2 });
    expect(idbEnv.readRawRecord("layouthero-test-db", "projects", projectId)).toEqual(
      rawProjectBefore,
    );
    expect(idbEnv.readRawRecord("layouthero-test-db", "journal", projectId)).toBeUndefined();
    expect(idbEnv.readRawRecord("layouthero-test-db", "history", projectId)).toBeUndefined();

    const recovery = await session.exportRecovery("quota-exceeded");
    expect(recovery.ok).toBe(true);
    if (!recovery.ok) return;
    expect(recovery.value.bundle.activeSnapshot.source).toBe("unsaved");
    expect(JSON.parse(recovery.value.bundle.activeSnapshot.documentJson).manifest.pages[0].nodes[0].name).toBe(
      "Frame 1",
    );
    expect(recovery.value.bundle.committedFallback).toMatchObject({
      storageRevision: 1,
      documentRevision: 1,
    });
    expect(session.getState()?.document.manifest.pages[0]!.nodes[0]!.name).toBe("Frame 1");

    // Lift the quota condition and retry without reissuing the edit.
    idbEnv.maxBytes = null;
    const retried = await session.save();
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.value.revision).toBe(2);
    expect(retried.value.documentRevision).toBe(2);
    expect(session.getState()).toMatchObject({
      status: "clean",
      dirty: false,
      revision: 2,
      documentRevision: 2,
      lastError: null,
    });
    expect(session.getNamedPoints().map((point) => point.name)).toEqual(["Punkt RS12"]);

    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      entries: Array<{ order: number; baseRevision: number; resultRevision: number; checksum: string }>;
    };
    expect(rawJournal.entries).toHaveLength(1);
    expect(rawJournal.entries[0]).toMatchObject({
      order: 1,
      baseRevision: 1,
      resultRevision: 2,
    });
    expect(rawJournal.entries[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    expect(replayed.value.corruptTail).toBe(false);
    expect(replayed.value.validEntries).toBe(1);

    const reopened = await repo.open(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(2);
    expect(reopened.value.documentRevision).toBe(2);
    expect(reopened.value.document.manifest.pages[0]!.nodes.map((item) => item.name)).toEqual([
      "Frame 1",
    ]);
    expect(reopened.value.history?.past).toHaveLength(1);
    expect(reopened.value.namedPoints).toMatchObject([
      { id: "point-2", name: "Punkt RS12", revision: 2 },
    ]);
    expect(
      reopened.value.namedPoints?.[0]?.document.manifest.pages[0]?.nodes.map((item) => item.name),
    ).toEqual(["Frame 1"]);
    expect(reopened.value.journal).toMatchObject({
      entryCount: 1,
      discardedEntries: 0,
      replayed: true,
    });
    expect(toJson(replayed.value.document)).toBe(toJson(reopened.value.document));
    session.dispose();
  });

  it("recovers from an earlier valid checkpoint if the primary project record is corrupted and migrates legacy v0 records", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-recover");

    const doc1 = makeValidDoc({ projectId: "proj-rec", title: "Checkpoint 1", revision: 1 });
    await repo.commit({ projectId: "proj-rec", expectedRevision: null, document: doc1 });

    const doc2 = makeValidDoc({ projectId: "proj-rec", title: "Checkpoint 2", revision: 2 });
    await repo.commit({ projectId: "proj-rec", expectedRevision: 1, document: doc2 });

    // Corrupt primary record AND latest checkpoint 2 in raw backing store.
    idbEnv.corruptRawRecord("layouthero-test-db", "projects", "proj-rec", {
      schemaVersion: 1,
      projectId: "proj-rec",
      documentId: "doc-1",
      title: "Corrupted",
      formatVersion: 1,
      storageRevision: 2,
      documentRevision: 2,
      documentJson: "{not-valid-json",
      writerTabId: "tab-recover",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:01.000Z",
    });
    idbEnv.corruptRawRecord("layouthero-test-db", "checkpoints", "proj-rec:2", {
      checkpointKey: "proj-rec:2",
      schemaVersion: 1,
      projectId: "proj-rec",
      documentId: "doc-1",
      storageRevision: 2,
      documentRevision: 2,
      documentJson: "{corrupted-cp-2",
      writerTabId: "tab-recover",
      createdAt: "2026-12-17T10:00:01.000Z",
    });

    const recovered = await repo.recover("proj-rec");
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.value.recoveredFromCheckpoint).toBe(true);
    expect(recovered.value.discardedCorruptedRevisions).toEqual([2, 2]);
    expect(recovered.value.project.revision).toBe(1);
    expect(recovered.value.project.title).toBe("Checkpoint 1");

    // Legacy v0 stored document migrates via @layouthero/core migrateWithBackup.
    const v0Payload = JSON.stringify({
      manifest: {
        format_version: 0,
        document_id: { value: "doc-legacy" },
        project_id: { value: "proj-legacy" },
        title: "Legacy V0",
        created_at: "2026-12-16T00:00:00.000Z",
        updated_at: "2026-12-16T00:00:00.000Z",
        pages: [
          {
            id: { value: "page-legacy" },
            name: "Page 1",
            nodes: [],
            ordered_root_ids: [],
          },
        ],
        revision: 1,
      },
    });
    await repo.createProject({
      projectId: "proj-legacy",
      documentId: "doc-legacy",
      title: "Placeholder",
    });
    idbEnv.corruptRawRecord("layouthero-test-db", "projects", "proj-legacy", {
      schemaVersion: 1,
      projectId: "proj-legacy",
      documentId: "doc-legacy",
      title: "Legacy V0",
      formatVersion: 0,
      storageRevision: 1,
      documentRevision: 1,
      documentJson: v0Payload,
      writerTabId: "tab-recover",
      createdAt: "2026-12-16T00:00:00.000Z",
      updatedAt: "2026-12-16T00:00:00.000Z",
    });

    const migratedOpen = await repo.open("proj-legacy");
    expect(migratedOpen.ok).toBe(true);
    if (!migratedOpen.ok) return;
    expect(migratedOpen.value.migrated).toBe(true);
    expect(migratedOpen.value.migrationBackup).toBe(v0Payload);
    expect(migratedOpen.value.document.manifest.format_version).toBe(FORMAT_VERSION);
    expect(migratedOpen.value.documentRevision).toBe(2);
  });

  it("never stores API keys/credentials and never copies unrelated projects or full app storage during recovery export", async () => {
    const { createRepo } = createHarness();
    const repo = createRepo("tab-sec");

    // Seed unrelated localStorage entry with a secret-like value and a second project.
    window.localStorage.setItem("ai_provider_key", "sk-secret-do-not-copy-1234567890");
    await repo.createProject({ projectId: "proj-one", documentId: "doc-one", title: "Project One" });
    await repo.createProject({ projectId: "proj-two", documentId: "doc-two", title: "Secret Other Project" });

    // Recovery export for proj-one must ONLY include proj-one.
    const backup = await repo.exportBackup({ projectId: "proj-one" });
    expect(backup.ok).toBe(true);
    if (backup.ok) {
      expect(backup.value.json).not.toContain("proj-two");
      expect(backup.value.json).not.toContain("Secret Other Project");
      expect(backup.value.json).not.toContain("sk-secret-do-not-copy");
      expect(backup.value.json).not.toContain("ai_provider_key");
    }

    // A forbidden key within encoded snapshot JSON must be checked after decoding.
    if (!backup.ok) throw backup.error;
    const bundle = backup.value.bundle;
    const snapshotDoc = makeValidDoc({ projectId: "proj-one", documentId: bundle.documentId });
    snapshotDoc.manifest.pages[0].nodes[0].overrides = { apiKey: "test-placeholder" };
    const documentJson = toJson(snapshotDoc);
    for (const tampered of [
      { ...bundle, activeSnapshot: { ...bundle.activeSnapshot, documentJson } },
      { ...bundle, committedFallback: { storageRevision: 1, documentRevision: 1, updatedAt: bundle.exportedAt, documentJson } },
    ]) {
      const parsed = parseRecoveryBundle(JSON.stringify(tampered));
      expect(parsed).toMatchObject({ ok: false, error: { code: "SECURITY_VIOLATION" } });
    }

    // Reject credential-like keys/strings in document or recovery payloads.
    const secretDoc = makeValidDoc({ projectId: "proj-secret" });
    secretDoc.manifest.pages[0].nodes[0].overrides = { apiKey: "sk-1234567890abcdef" };
    const commitSecret = await repo.commit({
      projectId: "proj-secret",
      expectedRevision: null,
      document: secretDoc,
    });
    expect(commitSecret.ok).toBe(false);
    if (!commitSecret.ok) {
      expect(commitSecret.error.code).toBe("SECURITY_VIOLATION");
    }

    const tokenDoc = makeValidDoc({ projectId: "proj-token", title: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" });
    const commitBearer = await repo.commit({
      projectId: "proj-token",
      expectedRevision: null,
      document: tokenDoc,
    });
    expect(commitBearer.ok).toBe(false);
    if (!commitBearer.ok) {
      expect(commitBearer.error.code).toBe("SECURITY_VIOLATION");
    }

    // Ensure buildRecoveryBundle rejects secret reason strings too, while valid design tokens remain allowed!
    const designTokenDoc = makeValidDoc({ projectId: "proj-design-tokens" });
    designTokenDoc.tokens.push({
      id: parseId("tok-primary"),
      name: "color.primary",
      kind: { kind: "color" },
      value: "#2563eb",
      alias: null,
    });
    const validTokensCommit = await repo.commit({
      projectId: "proj-design-tokens",
      expectedRevision: null,
      document: designTokenDoc,
    });
    expect(validTokensCommit).toMatchObject({ ok: true });

    const badBundle = buildRecoveryBundle({
      projectId: "proj-design-tokens",
      activeDocument: designTokenDoc,
      source: "unsaved",
      baseRevision: 1,
      reason: "ghp_abcdefghijklmnopqrstuvwxyz1234",
      committedFallback: null,
      exportedAt: "2026-12-17T12:00:00.000Z",
    });
    expect(badBundle.ok).toBe(false);
    if (!badBundle.ok) expect(badBundle.error.code).toBe("SECURITY_VIOLATION");

    window.localStorage.removeItem("ai_provider_key");
  });

  it("supports debounced autosave in ProjectStorageSession and flushes cleanly on explicit save", async () => {
    vi.useFakeTimers();
    try {
      const { createRepo } = createHarness();
      const repo = createRepo("tab-autosave");
      const created = await repo.createProject({
        projectId: "proj-auto",
        documentId: "doc-auto",
        title: "Autosave Project",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const session = createProjectSession({
        repository: repo,
        projectId: "proj-auto",
        initialProject: created.value,
        autosaveDebounceMs: 400,
      });

      const docV2 = makeValidDoc({
        projectId: "proj-auto",
        documentId: "doc-auto",
        title: "Autosaved V2",
        revision: 2,
      });
      session.markDirty(docV2);
      expect(session.getState()?.status).toBe("dirty");

      await vi.advanceTimersByTimeAsync(450);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(2);

      // Explicit save flushes before debounce timer fires.
      const docV3 = makeValidDoc({
        projectId: "proj-auto",
        documentId: "doc-auto",
        title: "Explicit Flush V3",
        revision: 3,
      });
      session.markDirty(docV3);
      const flushed = await session.save();
      expect(flushed.ok).toBe(true);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(3);

      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushes a pending debounced autosave on pagehide, hidden visibilitychange and beforeunload", async () => {
    for (const trigger of ["pagehide", "visibilitychange", "beforeunload"] as const) {
      vi.useFakeTimers();
      try {
        const { createRepo } = createHarness();
        const repo = createRepo(`tab-hide-${trigger}`);
        const projectId = `proj-hide-${trigger}`;
        const created = await repo.createProject({ projectId, documentId: "doc-hide", title: "Hide" });
        expect(created.ok).toBe(true);
        if (!created.ok) return;
        const session = createProjectSession({
          repository: repo,
          projectId,
          initialProject: created.value,
          autosaveDebounceMs: 500,
        });
        const uninstall = installFlushOnHide(() => session);

        session.markDirty(
          makeValidDoc({ projectId, documentId: "doc-hide", title: "Edited before reload", revision: 2 }),
        );
        await vi.advanceTimersByTimeAsync(100); // inside the 500 ms debounce window
        expect(session.getState()?.dirty).toBe(true);

        if (trigger === "visibilitychange") {
          Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
          document.dispatchEvent(new Event("visibilitychange"));
          expect(session.getState()?.dirty).toBe(true); // visible does not flush
          Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
          document.dispatchEvent(new Event("visibilitychange"));
        } else {
          window.dispatchEvent(new Event(trigger));
        }
        // Stay well inside the debounce window: only the flush can have saved the edit.
        for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10);
        expect(session.getState()?.dirty).toBe(false);

        // "Reload": a fresh repository over the same storage must see the edit.
        const reopened = await createRepo(`tab-reload-${trigger}`).open(projectId);
        expect(reopened.ok).toBe(true);
        if (reopened.ok) expect(reopened.value.document.manifest.title).toBe("Edited before reload");

        uninstall();
        session.dispose();
      } finally {
        Reflect.deleteProperty(document, "visibilityState");
        vi.useRealTimers();
      }
    }
  });

  it("creates valid blank documents via createBlankDocument helper for M1-07", () => {
    const blank = createBlankDocument({ title: "  New Blank Project  " });
    expect(blank.ok).toBe(true);
    if (!blank.ok) return;
    expect(blank.value.manifest.title).toBe("New Blank Project");
    expect(blank.value.manifest.format_version).toBe(FORMAT_VERSION);
    expect(blank.value.manifest.revision).toBe(1);
    expect(blank.value.manifest.pages).toHaveLength(1);
    expect(toJson(blank.value).length).toBeGreaterThan(0);

    const emptyTitle = createBlankDocument({ title: "   " });
    expect(emptyTitle.ok).toBe(false);
    if (!emptyTitle.ok) expect(emptyTitle.error.code).toBe("VALIDATION");
  });
});

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ProjectStorageSession serialization, reopen safety, and listener isolation (M1-06)", () => {
  it("serializes concurrent save() calls (3+ calls) when markDirty happens in flight and preserves latest snapshot and exact CommitResult", async () => {
    const { createRepo } = createHarness();
    const repo = createRepo("tab-session-serial");
    const created = await repo.createProject({
      projectId: "proj-serial",
      documentId: "doc-serial",
      title: "Serial V1",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const commitGates = [createDeferred<void>(), createDeferred<void>()];
    const commitEntered = [createDeferred<void>(), createDeferred<void>()];
    const commitInputs: Array<{ expectedRevision: number | null; title: string }> = [];
    const origCommit = repo.commit.bind(repo);
    vi.spyOn(repo, "commit").mockImplementation(async (input) => {
      const idx = commitInputs.length;
      commitInputs.push({
        expectedRevision: input.expectedRevision,
        title: input.document.manifest.title,
      });
      commitEntered[idx]?.resolve();
      if (commitGates[idx]) {
        await commitGates[idx].promise;
      }
      return origCommit(input);
    });

    const session = createProjectSession({
      repository: repo,
      projectId: "proj-serial",
      initialProject: created.value,
      autosaveDebounceMs: null,
    });

    const docV2 = makeValidDoc({
      projectId: "proj-serial",
      documentId: "doc-serial",
      title: "Serial V2",
      revision: 2,
    });
    const docV3 = makeValidDoc({
      projectId: "proj-serial",
      documentId: "doc-serial",
      title: "Serial V3",
      revision: 3,
    });
    const docV4 = makeValidDoc({
      projectId: "proj-serial",
      documentId: "doc-serial",
      title: "Serial V4 Latest",
      revision: 4,
    });

    session.markDirty(docV2);
    const save1 = session.save();
    await commitEntered[0].promise;

    // While save1 is in flight: edit twice and trigger 3 additional concurrent save() calls.
    session.markDirty(docV3);
    const save2 = session.save();
    session.markDirty(docV4);
    const save3 = session.save();
    const save4 = session.save();

    // No parallel transaction with expectedRevision 1 may start.
    expect(commitInputs).toEqual([{ expectedRevision: 1, title: "Serial V2" }]);

    // Finish commit #1; commit #2 should start next with expectedRevision 2 and latest snapshot V4.
    commitGates[0].resolve();
    const res1 = await save1;
    await commitEntered[1].promise;

    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.value.revision).toBe(2);
      expect(res1.value.documentRevision).toBe(2);
      expect(res1.value.byteLength).toBeGreaterThan(0);
    }
    expect(commitInputs).toEqual([
      { expectedRevision: 1, title: "Serial V2" },
      { expectedRevision: 2, title: "Serial V4 Latest" },
    ]);

    commitGates[1].resolve();
    const [res2, res3, res4] = await Promise.all([save2, save3, save4]);

    // Only 2 repository transactions in total, and every caller receives the exact CommitResult.
    expect(commitInputs).toHaveLength(2);
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;
    expect(res2.value.revision).toBe(3);
    expect(res2.value.documentRevision).toBe(4);
    expect(res2.value.byteLength).toBeGreaterThan(0);
    expect(res3).toEqual(res2);
    expect(res4).toEqual(res2);

    const finalState = session.getState();
    expect(finalState?.status).toBe("clean");
    expect(finalState?.dirty).toBe(false);
    expect(finalState?.revision).toBe(3);
    expect(finalState?.document.manifest.title).toBe("Serial V4 Latest");

    const reopened = await repo.reopen("proj-serial");
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      expect(reopened.value.revision).toBe(3);
      expect(reopened.value.title).toBe("Serial V4 Latest");
    }

    session.dispose();
  });

  it("coalesces identical in-flight saves with exact CommitResult and preserves unqueued in-flight edits as dirty", async () => {
    const { createRepo } = createHarness();
    const repo = createRepo("tab-session-coalesce");
    const created = await repo.createProject({
      projectId: "proj-coal",
      documentId: "doc-coal",
      title: "Coalesce V1",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const commitGate = createDeferred<void>();
    const commitEntered = createDeferred<void>();
    let commitCount = 0;
    const origCommit = repo.commit.bind(repo);
    vi.spyOn(repo, "commit").mockImplementation(async (input) => {
      commitCount += 1;
      if (commitCount === 1) {
        commitEntered.resolve();
        await commitGate.promise;
      }
      return origCommit(input);
    });

    const session = createProjectSession({
      repository: repo,
      projectId: "proj-coal",
      initialProject: created.value,
      autosaveDebounceMs: null,
    });

    const docV2 = makeValidDoc({
      projectId: "proj-coal",
      documentId: "doc-coal",
      title: "Coalesce V2",
      revision: 2,
    });
    const docV3 = makeValidDoc({
      projectId: "proj-coal",
      documentId: "doc-coal",
      title: "Coalesce V3 Unsaved",
      revision: 3,
    });

    session.markDirty(docV2);
    const saveA = session.save();
    const saveB = session.save();
    await commitEntered.promise;

    // New edit arrives while saveA/saveB are committing docV2, without another save() call.
    session.markDirty(docV3);
    commitGate.resolve();

    const [resA, resB] = await Promise.all([saveA, saveB]);
    expect(commitCount).toBe(1);
    expect(resA.ok).toBe(true);
    expect(resB).toEqual(resA);
    if (resA.ok) {
      expect(resA.value.byteLength).toBeGreaterThan(0);
    }

    const postSaveState = session.getState();
    expect(postSaveState?.dirty).toBe(true);
    expect(postSaveState?.status).toBe("dirty");
    expect(postSaveState?.revision).toBe(2);
    expect(postSaveState?.document.manifest.title).toBe("Coalesce V3 Unsaved");

    const saveC = await session.save();
    expect(commitCount).toBe(2);
    expect(saveC.ok).toBe(true);
    if (saveC.ok) expect(saveC.value.revision).toBe(3);
    expect(session.getState()?.status).toBe("clean");

    session.dispose();
  });

  it("serializes reopen/open behind in-flight save and distinguishes explicit reopen discard from silent data loss", async () => {
    vi.useFakeTimers();
    try {
      const { createRepo } = createHarness();
      const repo = createRepo("tab-reopen-discard");
      const created = await repo.createProject({
        projectId: "proj-reopen",
        documentId: "doc-reopen",
        title: "Committed V1",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const commitGate = createDeferred<void>();
      const commitEntered = createDeferred<void>();
      let commitCount = 0;
      const origCommit = repo.commit.bind(repo);
      vi.spyOn(repo, "commit").mockImplementation(async (input) => {
        commitCount += 1;
        if (commitCount === 1) {
          commitEntered.resolve();
          await commitGate.promise;
        }
        return origCommit(input);
      });

      const reopenSpy = vi.spyOn(repo, "reopen");
      const openSpy = vi.spyOn(repo, "open");

      const session = createProjectSession({
        repository: repo,
        projectId: "proj-reopen",
        initialProject: created.value,
        autosaveDebounceMs: 200,
      });

      const docV2 = makeValidDoc({
        projectId: "proj-reopen",
        documentId: "doc-reopen",
        title: "Committed V2",
        revision: 2,
      });
      session.markDirty(docV2);
      const saveP = session.save();
      await commitEntered.promise;

      // Reopen requested while save is in flight (with no newer dirty edits) waits for save to complete.
      const reopenAfterSaveP = session.reopen();
      expect(reopenSpy).not.toHaveBeenCalled();

      commitGate.resolve();
      const [saveRes, reopenRes] = await Promise.all([saveP, reopenAfterSaveP]);
      expect(saveRes.ok).toBe(true);
      expect(reopenRes.ok).toBe(true);
      expect(reopenSpy).toHaveBeenCalledTimes(1);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(2);

      // Dirty session refuses open/reopen without explicit discardUnsaved to avoid silent data loss.
      reopenSpy.mockClear();
      openSpy.mockClear();

      const unsaved = makeValidDoc({
        projectId: "proj-reopen",
        documentId: "doc-reopen",
        title: "Unsaved Local Work",
        revision: 3,
      });
      session.markDirty(unsaved);

      const blockedReopen = await session.reopen();
      expect(blockedReopen.ok).toBe(false);
      if (!blockedReopen.ok) expect(blockedReopen.error.code).toBe("UNSAVED_CHANGES");

      const blockedOpen = await session.open();
      expect(blockedOpen.ok).toBe(false);
      if (!blockedOpen.ok) expect(blockedOpen.error.code).toBe("UNSAVED_CHANGES");

      expect(reopenSpy).toHaveBeenCalledTimes(0);
      expect(openSpy).toHaveBeenCalledTimes(0);
      expect(session.getState()?.dirty).toBe(true);
      expect(session.getState()?.document.manifest.title).toBe("Unsaved Local Work");

      // Explicit discard reloads committed disk state and cancels pending autosave timer.
      const discardedReopen = await session.reopen({ discardUnsaved: true });
      expect(discardedReopen.ok).toBe(true);
      expect(reopenSpy).toHaveBeenCalledTimes(1);
      expect(session.getState()?.dirty).toBe(false);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.document.manifest.title).toBe("Committed V2");

      await vi.advanceTimersByTimeAsync(300);
      expect(commitCount).toBe(1);

      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves a new markDirty edit that arrives while reopen() or open() is in flight", async () => {
    const { createRepo } = createHarness();
    const repo = createRepo("tab-edit-during-reopen");
    const created = await repo.createProject({
      projectId: "proj-in-reopen",
      documentId: "doc-in-reopen",
      title: "Disk V1",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // 1. Clean session starts reopen({ discardUnsaved: true }) or reopen(), then markDirty arrives in flight.
    const reopenGate = createDeferred<void>();
    const reopenEntered = createDeferred<void>();
    const origReopen = repo.reopen.bind(repo);
    vi.spyOn(repo, "reopen").mockImplementation(async (projectId) => {
      reopenEntered.resolve();
      await reopenGate.promise;
      return origReopen(projectId);
    });

    const session = createProjectSession({
      repository: repo,
      projectId: "proj-in-reopen",
      initialProject: created.value,
      autosaveDebounceMs: null,
    });

    const preExistingDirty = makeValidDoc({
      projectId: "proj-in-reopen",
      documentId: "doc-in-reopen",
      title: "Old Pre-Reopen Edit",
      revision: 2,
    });
    session.markDirty(preExistingDirty);

    // Even with explicit discardUnsaved for pre-existing edits, an edit arriving AFTER reopen starts must be preserved.
    const reopenP = session.reopen({ discardUnsaved: true });
    await reopenEntered.promise;

    const editDuringReopen = makeValidDoc({
      projectId: "proj-in-reopen",
      documentId: "doc-in-reopen",
      title: "New Edit During Reopen",
      revision: 2,
    });
    session.markDirty(editDuringReopen);
    reopenGate.resolve();

    const reopenRes = await reopenP;
    expect(reopenRes.ok).toBe(false);
    if (!reopenRes.ok) {
      expect(reopenRes.error.code).toBe("UNSAVED_CHANGES");
    }
    expect(session.getState()?.dirty).toBe(true);
    expect(session.getState()?.status).toBe("dirty");
    expect(session.getState()?.document.manifest.title).toBe("New Edit During Reopen");

    const savedAfterReopen = await session.save();
    expect(savedAfterReopen.ok).toBe(true);
    if (savedAfterReopen.ok) {
      expect(savedAfterReopen.value.revision).toBe(2);
    }
    session.dispose();

    // 2. Uninitialized session (state === null) starts open(), then markDirty arrives while open() is in flight.
    const openGate = createDeferred<void>();
    const openEntered = createDeferred<void>();
    const origOpen = repo.open.bind(repo);
    vi.spyOn(repo, "open").mockImplementation(async (projectId) => {
      openEntered.resolve();
      await openGate.promise;
      return origOpen(projectId);
    });

    const freshSession = createProjectSession({
      repository: repo,
      projectId: "proj-in-reopen",
      autosaveDebounceMs: null,
    });

    const openP = freshSession.open();
    await openEntered.promise;

    const editDuringOpen = makeValidDoc({
      projectId: "proj-in-reopen",
      documentId: "doc-in-reopen",
      title: "Edit During Initial Open",
      revision: 3,
    });
    freshSession.markDirty(editDuringOpen);
    openGate.resolve();

    const openRes = await openP;
    expect(openRes.ok).toBe(false);
    if (!openRes.ok) {
      expect(openRes.error.code).toBe("UNSAVED_CHANGES");
    }
    expect(freshSession.getState()?.dirty).toBe(true);
    expect(freshSession.getState()?.revision).toBe(2);
    expect(freshSession.getState()?.document.manifest.title).toBe("Edit During Initial Open");

    const savedAfterOpen = await freshSession.save();
    expect(savedAfterOpen.ok).toBe(true);
    if (savedAfterOpen.ok) {
      expect(savedAfterOpen.value.revision).toBe(3);
    }
    freshSession.dispose();
  });

  it("isolates throwing state listeners during save() without hiding CommitResult, StorageError, or transaction semantics", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-throwing-listener");
    const created = await repo.createProject({
      projectId: "proj-listener",
      documentId: "doc-listener",
      title: "Listener V1",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const observedStatuses: string[] = [];
    const session = createProjectSession({
      repository: repo,
      projectId: "proj-listener",
      initialProject: created.value,
      autosaveDebounceMs: null,
      onStateChange: (state) => {
        if (state.status === "saving" || state.status === "clean" || state.status === "error") {
          throw new Error(`Boom in listener during ${state.status}`);
        }
      },
    });
    session.subscribe((state) => {
      observedStatuses.push(state.status);
    });

    const docV2 = makeValidDoc({
      projectId: "proj-listener",
      documentId: "doc-listener",
      title: "Listener V2 Saved",
      revision: 2,
    });
    session.markDirty(docV2);

    const saveRes = await session.save();
    expect(saveRes.ok).toBe(true);
    if (saveRes.ok) {
      expect(saveRes.value.revision).toBe(2);
      expect(saveRes.value.byteLength).toBeGreaterThan(0);
    }
    expect(session.getState()?.status).toBe("clean");
    expect(session.getState()?.dirty).toBe(false);
    expect(observedStatuses).toEqual(["dirty", "saving", "clean"]);

    const reopened = await repo.reopen("proj-listener");
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      expect(reopened.value.revision).toBe(2);
      expect(reopened.value.title).toBe("Listener V2 Saved");
    }

    // Throwing listener on save failure must not mask the StorageResult error either.
    const docV3 = makeValidDoc({
      projectId: "proj-listener",
      documentId: "doc-listener",
      title: "Listener V3 Quota",
      revision: 3,
    });
    session.markDirty(docV3);
    idbEnv.failNextPutWithQuota = true;

    const failRes = await session.save();
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.error.code).toBe("QUOTA_EXCEEDED");
    }
    expect(session.getState()?.status).toBe("error");
    expect(session.getState()?.dirty).toBe(true);
    expect(observedStatuses).toEqual(["dirty", "saving", "clean", "dirty", "saving", "error"]);

    session.dispose();
  });
});

describe("ProjectStorageSession autosave boundary (RS01)", () => {
  async function setupTimerSession(tabId: string) {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo(tabId);
    const projectId = "proj-rs01";
    const documentId = "doc-rs01";
    const created = await repo.createProject({
      projectId,
      documentId,
      title: "RS01 V1",
    });
    if (!created.ok) throw created.error;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
    });
    return { idbEnv, createRepo, repo, projectId, documentId, created, session };
  }

  it("uses the default 500 ms idle debounce and resets it on each edit", async () => {
    vi.useFakeTimers();
    try {
      expect(DEFAULT_AUTOSAVE_DEBOUNCE_MS).toBe(500);
      expect(DEFAULT_AUTOSAVE_MAX_WAIT_MS).toBe(5000);
      const { repo, projectId, documentId, session } = await setupTimerSession("tab-rs01-idle");
      const commits: Array<{ at: number; title: string; expectedRevision: number | null }> = [];
      const origCommit = repo.commit.bind(repo);
      vi.spyOn(repo, "commit").mockImplementation(async (input) => {
        commits.push({
          at: Date.now(),
          title: input.document.manifest.title,
          expectedRevision: input.expectedRevision,
        });
        return origCommit(input);
      });

      const start = Date.now();
      session.markDirty(
        makeValidDoc({ projectId, documentId, title: "Idle V2", revision: 2 }),
      );
      await vi.advanceTimersByTimeAsync(499);
      expect(commits).toHaveLength(0);
      expect(session.getState()?.status).toBe("dirty");

      await vi.advanceTimersByTimeAsync(1);
      expect(commits).toEqual([
        { at: start + 500, title: "Idle V2", expectedRevision: 1 },
      ]);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(2);

      // A second edit before the debounce deadline must move the attempt to 500 ms after the last edit.
      const editStart = Date.now();
      session.markDirty(
        makeValidDoc({ projectId, documentId, title: "Idle V3", revision: 3 }),
      );
      await vi.advanceTimersByTimeAsync(400);
      session.markDirty(
        makeValidDoc({ projectId, documentId, title: "Idle V4", revision: 4 }),
      );
      await vi.advanceTimersByTimeAsync(499);
      expect(commits).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(commits).toEqual([
        { at: start + 500, title: "Idle V2", expectedRevision: 1 },
        { at: editStart + 400 + 500, title: "Idle V4", expectedRevision: 2 },
      ]);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(3);

      const reopened = await repo.reopen(projectId);
      expect(reopened.ok).toBe(true);
      if (reopened.ok) {
        expect(reopened.value.revision).toBe(3);
        expect(reopened.value.title).toBe("Idle V4");
      }
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("attempts autosave at 5000 ms of continuous edits even while the 500 ms debounce keeps resetting", async () => {
    vi.useFakeTimers();
    try {
      const { repo, projectId, documentId, session } = await setupTimerSession("tab-rs01-continuous");
      const commits: Array<{ at: number; title: string; expectedRevision: number | null }> = [];
      const origCommit = repo.commit.bind(repo);
      vi.spyOn(repo, "commit").mockImplementation(async (input) => {
        commits.push({
          at: Date.now(),
          title: input.document.manifest.title,
          expectedRevision: input.expectedRevision,
        });
        return origCommit(input);
      });

      const start = Date.now();
      for (let index = 0; index <= 12; index += 1) {
        session.markDirty(
          makeValidDoc({
            projectId,
            documentId,
            title: `Continuous ${index + 1}`,
            revision: index + 2,
          }),
        );
        if (index < 12) {
          await vi.advanceTimersByTimeAsync(400);
        }
      }
      // Last edit at 4800 ms: debounce is due at 5300 ms, but max wait is due at 5000 ms.
      expect(commits).toHaveLength(0);
      expect(session.getState()?.status).toBe("dirty");
      await vi.advanceTimersByTimeAsync(199);
      expect(commits).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(commits).toEqual([
        { at: start + 5000, title: "Continuous 13", expectedRevision: 1 },
      ]);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(2);
      expect(session.getState()?.document.manifest.revision).toBe(14);

      // The reset debounce deadline must not trigger a duplicate save after the max-wait save.
      await vi.advanceTimersByTimeAsync(400);
      expect(commits).toHaveLength(1);
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps newer dirty edits when a slow in-flight commit completes, bounds queued saves, and keeps named points coherent", async () => {
    vi.useFakeTimers();
    try {
      const { repo, projectId, documentId, session } = await setupTimerSession("tab-rs01-slow");
      const gates = [createDeferred<void>(), createDeferred<void>()];
      const entered = [createDeferred<void>(), createDeferred<void>()];
      const commits: Array<{
        at: number;
        title: string;
        expectedRevision: number | null;
        namedPointNames: string[];
      }> = [];
      const origCommit = repo.commit.bind(repo);
      vi.spyOn(repo, "commit").mockImplementation(async (input) => {
        const index = commits.length;
        commits.push({
          at: Date.now(),
          title: input.document.manifest.title,
          expectedRevision: input.expectedRevision,
          namedPointNames: (input.namedPoints ?? []).map((point) => point.name),
        });
        entered[index]?.resolve();
        await gates[index]?.promise;
        return origCommit(input);
      });

      const docV2 = makeValidDoc({ projectId, documentId, title: "Slow V2", revision: 2 });
      const docV3 = makeValidDoc({ projectId, documentId, title: "Slow V3", revision: 3 });
      const docV4 = makeValidDoc({ projectId, documentId, title: "Slow V4", revision: 4 });
      const docV5 = makeValidDoc({ projectId, documentId, title: "Slow V5", revision: 5 });
      const pointB: NamedPointSnapshot = {
        id: "point-2",
        name: "B",
        revision: 2,
        document: docV2,
        createdAt: "2026-12-18T10:00:00.000Z",
      };
      const pointC: NamedPointSnapshot = {
        id: "point-3",
        name: "C",
        revision: 3,
        document: docV3,
        createdAt: "2026-12-18T10:00:01.000Z",
      };

      const start = Date.now();
      session.markDirty(docV2, null, [pointB]);
      await vi.advanceTimersByTimeAsync(500);
      await entered[0].promise;
      expect(commits).toEqual([
        { at: start + 500, title: "Slow V2", expectedRevision: 1, namedPointNames: ["B"] },
      ]);
      expect(session.getState()?.status).toBe("saving");
      expect(session.getState()?.dirty).toBe(true);

      // New edit arrives while commit #1 is still in flight.
      session.markDirty(docV3, null, [pointB, pointC]);
      expect(session.getState()?.status).toBe("dirty");
      await vi.advanceTimersByTimeAsync(500);
      // Autosave queued behind the in-flight transaction; no parallel commit starts.
      expect(commits).toHaveLength(1);

      // Additional edits while one pending save is queued coalesce instead of growing the queue.
      session.markDirty(docV4, null, [pointB, pointC]);
      await vi.advanceTimersByTimeAsync(200);
      session.markDirty(docV5, null, [pointB, pointC]);
      await vi.advanceTimersByTimeAsync(500);
      expect(commits).toHaveLength(1);

      gates[0].resolve();
      await entered[1].promise;
      expect(commits).toEqual([
        { at: start + 500, title: "Slow V2", expectedRevision: 1, namedPointNames: ["B"] },
        { at: start + 1700, title: "Slow V5", expectedRevision: 2, namedPointNames: ["B", "C"] },
      ]);
      // Stale completion of commit #1 must not label the newer local document clean.
      expect(session.getState()?.dirty).toBe(true);
      expect(session.getState()?.status).not.toBe("clean");
      expect(session.getState()?.revision).toBe(2);
      expect(session.getState()?.document.manifest.title).toBe("Slow V5");
      expect(session.getState()?.documentRevision).toBe(5);
      expect(session.getNamedPoints().map((point) => point.name)).toEqual(["B", "C"]);

      gates[1].resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(commits).toHaveLength(2);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.dirty).toBe(false);
      expect(session.getState()?.revision).toBe(3);
      expect(session.getState()?.document.manifest.title).toBe("Slow V5");
      expect(session.getState()?.documentRevision).toBe(5);
      expect(session.getNamedPoints().map((point) => point.name)).toEqual(["B", "C"]);

      const reopened = await repo.reopen(projectId);
      expect(reopened.ok).toBe(true);
      if (reopened.ok) {
        expect(reopened.value.revision).toBe(3);
        expect(reopened.value.title).toBe("Slow V5");
        expect(reopened.value.namedPoints.map((point) => point.name)).toEqual(["B", "C"]);
        expect(reopened.value.namedPoints[0]?.document.manifest.title).toBe("Slow V2");
        expect(reopened.value.namedPoints[1]?.document.manifest.title).toBe("Slow V3");
      }
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains local data after timer-triggered save error and conflict, and manual retry still saves", async () => {
    vi.useFakeTimers();
    try {
      const { idbEnv, createRepo, repo, projectId, documentId, session } =
        await setupTimerSession("tab-rs01-failure");

      const docV2 = makeValidDoc({
        projectId,
        documentId,
        title: "Timer Quota V2",
        revision: 2,
      });
      session.markDirty(docV2);
      idbEnv.failNextPutWithQuota = true;
      await vi.advanceTimersByTimeAsync(500);
      expect(session.getState()?.status).toBe("error");
      expect(session.getState()?.dirty).toBe(true);
      expect(session.getState()?.revision).toBe(1);
      expect(session.getState()?.lastError?.code).toBe("QUOTA_EXCEEDED");
      expect(session.getState()?.document.manifest.title).toBe("Timer Quota V2");

      const retry = await session.save();
      expect(retry.ok).toBe(true);
      if (retry.ok) expect(retry.value.revision).toBe(2);
      expect(session.getState()?.status).toBe("clean");
      expect(session.getState()?.revision).toBe(2);

      // Another tab commits a newer revision while this tab is clean.
      const other = createRepo("tab-rs01-other");
      const rival = await other.commit({
        projectId,
        expectedRevision: 2,
        document: makeValidDoc({
          projectId,
          documentId,
          title: "Other Tab V3",
          revision: 3,
        }),
      });
      expect(rival.ok).toBe(true);

      const localV4 = makeValidDoc({
        projectId,
        documentId,
        title: "Local After Conflict V4",
        revision: 4,
      });
      session.markDirty(localV4);
      await vi.advanceTimersByTimeAsync(500);
      await vi.advanceTimersByTimeAsync(0);
      expect(session.getState()?.status).toBe("conflict");
      expect(session.getState()?.dirty).toBe(true);
      expect(session.getState()?.revision).toBe(2);
      expect(session.getState()?.lastError?.code).toBe("TAB_CONFLICT");
      expect(session.getState()?.document.manifest.title).toBe("Local After Conflict V4");

      const backup = await session.exportRecovery("conflict");
      expect(backup.ok).toBe(true);
      if (backup.ok) {
        expect(backup.value.bundle.activeSnapshot.source).toBe("unsaved");
        expect(backup.value.bundle.activeSnapshot.documentRevision).toBe(4);
        expect(backup.value.bundle.committedFallback?.documentRevision).toBe(3);
      }

      // UX13: "Zapisz jako kopię" keeps the stale tab's edits as a separate project and
      // never overwrites the newer durable revision of the original project.
      const copy = await session.saveLocalAsCopy("kopia lokalnych zmian");
      expect(copy.ok).toBe(true);
      if (copy.ok) {
        expect(copy.value.project.projectId).not.toBe(projectId);
        expect(copy.value.project.document.manifest.title).toContain("Local After Conflict V4");
        expect(copy.value.project.document.manifest.project_id.value).toBe(copy.value.project.projectId);
      }
      expect(session.getState()?.status).toBe("conflict");
      expect(session.getState()?.dirty).toBe(true);
      const durable = await other.open(projectId);
      expect(durable.ok).toBe(true);
      if (durable.ok) {
        expect(durable.value.revision).toBe(3);
        expect(durable.value.document.manifest.title).toBe("Other Tab V3");
      }

      session.dispose();
      await other.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

const SVG_MARK = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8"><rect width="8" height="8" fill="#111111"/></svg>`;
const SVG_OTHER = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" fill="#222222"/></svg>`;
const TINY_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

function svgDraft(
  svg: string,
  extra: { sha256?: string; source?: string; license?: string; width?: number; height?: number } = {},
) {
  return {
    bytes: new TextEncoder().encode(svg),
    mimeType: "image/svg+xml" as const,
    width: extra.width ?? 8,
    height: extra.height ?? 8,
    sha256: extra.sha256,
    source: extra.source,
    license: extra.license,
  };
}

async function seedVersion1Database(
  idbEnv: MockIndexedDbEnvironment,
  dbName: string,
  record: unknown,
): Promise<void> {
  const request = idbEnv.factory.open(dbName, 1);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("projects")) {
        const projects = database.createObjectStore("projects", { keyPath: "projectId" });
        projects.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!database.objectStoreNames.contains("checkpoints")) {
        const checkpoints = database.createObjectStore("checkpoints", { keyPath: "checkpointKey" });
        checkpoints.createIndex("projectId", "projectId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("projects", "readwrite");
    tx.objectStore("projects").put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("seed failed"));
    tx.onabort = () => reject(tx.error ?? new Error("seed aborted"));
  });
  db.close();
}

async function seedVersion2Database(
  idbEnv: MockIndexedDbEnvironment,
  dbName: string,
  record: unknown,
): Promise<void> {
  const request = idbEnv.factory.open(dbName, 2);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("projects")) {
        const projects = database.createObjectStore("projects", { keyPath: "projectId" });
        projects.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!database.objectStoreNames.contains("checkpoints")) {
        const checkpoints = database.createObjectStore("checkpoints", { keyPath: "checkpointKey" });
        checkpoints.createIndex("projectId", "projectId", { unique: false });
      }
      if (!database.objectStoreNames.contains("assets")) {
        const assets = database.createObjectStore("assets", { keyPath: "assetKey" });
        assets.createIndex("projectId", "projectId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("projects", "readwrite");
    tx.objectStore("projects").put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("seed failed"));
    tx.onabort = () => reject(tx.error ?? new Error("seed aborted"));
  });
  db.close();
}

describe("IndexedDB persistent document history (RS03 / M1-10)", () => {
  it("persists undo/redo stacks with the document and hydrates undo into a new revision", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-history");
    const projectId = "proj-history";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-history",
      title: "History",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.history).toBeNull();

    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const edited = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "CreateNode", node: makeRectNode("history-node", "History Node") }],
    });
    expect(edited.ok).toBe(true);
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.revision).toBe(2);

    await repo.close();
    const reopenedRepo = createRepo("tab-history-reopened");
    const reopened = await reopenedRepo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(2);
    expect(reopened.value.history?.past).toHaveLength(1);
    expect(reopened.value.history?.past[0]?.target_revision).toBe(1);
    expect(reopened.value.history?.future).toEqual([]);

    const hydrated = new DocumentStore({
      document: reopened.value.document,
      history: reopened.value.history ?? undefined,
      defaultActor: createOwnerActor("local-owner"),
    });
    const undone = hydrated.undo();
    expect(undone.ok).toBe(true);
    const undoneSaved = await reopenedRepo.commit({
      projectId,
      expectedRevision: 2,
      document: hydrated.getDocument(),
      history: hydrated.exportHistory(),
    });
    expect(undoneSaved.ok).toBe(true);
    if (!undoneSaved.ok) return;
    expect(undoneSaved.value.revision).toBe(3);

    const afterUndo = await reopenedRepo.reopen(projectId);
    expect(afterUndo.ok).toBe(true);
    if (!afterUndo.ok) return;
    expect(afterUndo.value.document.manifest.revision).toBe(3);
    expect(afterUndo.value.document.manifest.pages[0]!.nodes).toHaveLength(0);
    expect(afterUndo.value.history?.past).toEqual([]);
    expect(afterUndo.value.history?.future).toHaveLength(1);
    expect(afterUndo.value.history?.future[0]?.target_revision).toBe(2);
    expect(afterUndo.value.history?.future[0]?.document.manifest.revision).toBe(2);

    const rawHistory = idbEnv.readRawRecord("layouthero-test-db", "history", projectId);
    expect(rawHistory).toMatchObject({
      historyKey: projectId,
      projectId,
      schemaVersion: 1,
      storageRevision: 3,
    });
  });

  it("keeps history atomic with the document on abort and clears or deletes it with the project", async () => {
    const { idbEnv, createRepo } = createHarness();
    let abortNext = false;
    const repo = createRepo("tab-history-atomic", {
      onBeforeCommit: ({ transaction }) => {
        if (abortNext) {
          abortNext = false;
          transaction.abort();
        }
      },
    });
    const projectId = "proj-history-atomic";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-history-atomic",
      title: "Atomic History",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "CreateNode", node: makeRectNode("atomic-node", "Atomic Node") }],
    });
    const firstSave = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
    });
    expect(firstSave.ok).toBe(true);
    const beforeAbort = idbEnv.readRawRecord("layouthero-test-db", "history", projectId);

    store.undo();
    abortNext = true;
    const aborted = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
    });
    expect(aborted.ok).toBe(false);
    if (!aborted.ok) expect(aborted.error.code).toBe("TRANSACTION_ABORTED");

    const afterAbort = await repo.reopen(projectId);
    expect(afterAbort.ok).toBe(true);
    if (!afterAbort.ok) return;
    expect(afterAbort.value.revision).toBe(2);
    expect(afterAbort.value.document.manifest.pages[0]!.nodes).toHaveLength(1);
    expect(afterAbort.value.history?.past).toHaveLength(1);
    expect(afterAbort.value.history?.future).toEqual([]);
    expect(idbEnv.readRawRecord("layouthero-test-db", "history", projectId)).toEqual(beforeAbort);

    const cleared = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: afterAbort.value.document,
    });
    expect(cleared.ok).toBe(true);
    const afterClear = await repo.reopen(projectId);
    expect(afterClear.ok).toBe(true);
    if (!afterClear.ok) return;
    expect(afterClear.value.history).toBeNull();
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "history")).not.toContain(projectId);

    const other = await repo.createProject({
      projectId: "proj-history-delete",
      documentId: "doc-history-delete",
      title: "Delete History",
    });
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    const otherStore = new DocumentStore({ document: other.value.document });
    otherStore.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "CreateNode", node: makeRectNode("delete-node", "Delete Node") }],
    });
    const savedOther = await repo.commit({
      projectId: "proj-history-delete",
      expectedRevision: 1,
      document: otherStore.getDocument(),
      history: otherStore.exportHistory(),
    });
    expect(savedOther.ok).toBe(true);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "history")).toContain(
      "proj-history-delete",
    );
    const deleted = await repo.deleteProject({
      projectId: "proj-history-delete",
      expectedRevision: 2,
    });
    expect(deleted.ok).toBe(true);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "history")).not.toContain(
      "proj-history-delete",
    );
  });

  it("bounds persisted history to the configured limit and rejects oversize history commits", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-history-bound", { maxHistoryEntries: 2 });
    const projectId = "proj-history-bound";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-history-bound",
      title: "Bounded History",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const root = created.value.document.manifest.pages[0]!;
    const node = makeRectNode("bound-node", "Bound Node");
    root.nodes.push(node);
    root.ordered_root_ids.push(node.id);
    const store = new DocumentStore({ document: created.value.document });
    for (const name of ["A", "B", "C", "D"]) {
      const result = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: node.id, patch: { name } }],
      });
      expect(result.ok).toBe(true);
    }
    expect(store.getRevision()).toBe(5);
    expect(store.exportHistory().past).toHaveLength(4);
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const rawHistory = idbEnv.readRawRecord("layouthero-test-db", "history", projectId) as {
      past: Array<{ targetRevision: number }>;
    };
    expect(rawHistory.past).toHaveLength(2);
    expect(rawHistory.past.map((entry) => entry.targetRevision)).toEqual([3, 4]);

    const reopened = await repo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.history?.past.map((entry) => entry.target_revision)).toEqual([3, 4]);

    const invalidHistory = store.exportHistory();
    invalidHistory.past.push({ ...invalidHistory.past[0]!, target_revision: 999 });
    const rejected = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: invalidHistory,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.code).toBe("VALIDATION");
    const afterReject = await repo.reopen(projectId);
    expect(afterReject.ok).toBe(true);
    if (afterReject.ok) expect(afterReject.value.revision).toBe(2);
  });

  it("ignores missing, mismatched, corrupt, and future-version history records without blocking open", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-history-invalid");
    const projectId = "proj-history-invalid";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-history-invalid",
      title: "Invalid History",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "CreateNode", node: makeRectNode("invalid-node", "Invalid Node") }],
    });
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
    });
    expect(saved.ok).toBe(true);
    const validHistory = idbEnv.readRawRecord(
      "layouthero-test-db",
      "history",
      projectId,
    ) as Record<string, unknown> & { past: Array<Record<string, unknown>> };

    idbEnv.deleteRawStoreRecord("layouthero-test-db", "history", projectId);
    const noHistoryRecord = await repo.open(projectId);
    expect(noHistoryRecord.ok).toBe(true);
    if (!noHistoryRecord.ok) return;
    expect(noHistoryRecord.value.revision).toBe(2);
    expect(noHistoryRecord.value.history).toBeNull();

    idbEnv.corruptRawRecord("layouthero-test-db", "history", projectId, {
      ...validHistory,
      storageRevision: 1,
    });
    const mismatch = await repo.open(projectId);
    expect(mismatch.ok).toBe(true);
    if (mismatch.ok) expect(mismatch.value.history).toBeNull();

    idbEnv.corruptRawRecord("layouthero-test-db", "history", projectId, {
      ...validHistory,
      past: [{ ...validHistory.past[0], documentJson: "{bad json" }],
    });
    const corrupt = await repo.open(projectId);
    expect(corrupt.ok).toBe(true);
    if (corrupt.ok) expect(corrupt.value.history).toBeNull();

    idbEnv.corruptRawRecord("layouthero-test-db", "history", projectId, {
      ...validHistory,
      schemaVersion: 99,
    });
    const futureVersion = await repo.open(projectId);
    expect(futureVersion.ok).toBe(true);
    if (futureVersion.ok) {
      expect(futureVersion.value.history).toBeNull();
      expect(futureVersion.value.document.manifest.pages[0]!.nodes).toHaveLength(1);
    }
  });

  it("opens an old version 2 database without a history store and keeps the document, with no history", async () => {
    const { idbEnv, createRepo } = createHarness();
    const projectId = "proj-legacy-v2";
    const legacyDoc = makeValidDoc({
      projectId,
      documentId: "doc-legacy-v2",
      title: "Legacy V2",
      revision: 2,
    });
    await seedVersion2Database(idbEnv, "layouthero-test-db", {
      schemaVersion: 1,
      projectId,
      documentId: "doc-legacy-v2",
      title: "Legacy V2",
      formatVersion: FORMAT_VERSION,
      storageRevision: 2,
      documentRevision: 2,
      documentJson: toJson(legacyDoc),
      writerTabId: "tab-legacy-v2",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    });
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "history")).toEqual([]);

    const repo = createRepo("tab-v3");
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.revision).toBe(2);
    expect(opened.value.document.manifest.title).toBe("Legacy V2");
    expect(opened.value.document.manifest.revision).toBe(2);
    expect(opened.value.document.manifest.pages[0]!.nodes).toHaveLength(1);
    expect(opened.value.history).toBeNull();
  });
});

describe("IndexedDB named points and project copy isolation (RS04 / M1-10.02)", () => {
  it("persists named point B independently of redo after A→B→undo→C and reload", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs04");
    const projectId = "proj-rs04";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs04",
      title: "RS04 Branch",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });

    const appliedB = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "CreateNode", node: makeRectNode("frame-1", "Frame 1") }],
    });
    expect(appliedB.ok).toBe(true);
    const bDocument = store.getDocument();
    expect(bDocument.manifest.revision).toBe(2);
    const namedB: NamedPointSnapshot = {
      id: "point-2",
      name: "B",
      revision: 2,
      document: structuredClone(bDocument),
      createdAt: "2026-12-18T10:00:00.000Z",
    };
    const savedB = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: bDocument,
      history: store.exportHistory(),
      namedPoints: [namedB],
    });
    expect(savedB.ok).toBe(true);

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(store.getRevision()).toBe(3);
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
    const savedUndo = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [namedB],
    });
    expect(savedUndo.ok).toBe(true);

    const appliedC = store.applyBatch({
      expected_revision: 3,
      operations: [{ kind: "CreateNode", node: makeRectNode("text-1", "Tekst 1") }],
    });
    expect(appliedC.ok).toBe(true);
    expect(store.getRevision()).toBe(4);
    expect(store.exportHistory().future).toHaveLength(0);
    const savedC = await repo.commit({
      projectId,
      expectedRevision: 3,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [namedB],
    });
    expect(savedC.ok).toBe(true);

    const raw = idbEnv.readRawRecord("layouthero-test-db", "history", projectId) as {
      schemaVersion: number;
      storageRevision: number;
      past: unknown[];
      future: unknown[];
      namedPoints: Array<{
        pointId: string;
        name: string;
        revision: number;
        documentJson: string;
        createdAt: string;
      }>;
    };
    expect(raw.schemaVersion).toBe(1);
    expect(raw.storageRevision).toBe(4);
    expect(raw.future).toEqual([]);
    expect(raw.namedPoints).toHaveLength(1);
    expect(raw.namedPoints[0]).toMatchObject({
      pointId: "point-2",
      name: "B",
      revision: 2,
      createdAt: "2026-12-18T10:00:00.000Z",
    });
    expect(raw.namedPoints[0]!.documentJson).toContain("Frame 1");
    expect(raw.namedPoints[0]!.documentJson).not.toContain("Tekst 1");

    await repo.close();
    const reloadedRepo = createRepo("tab-rs04-reload");
    const reopened = await reloadedRepo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.document.manifest.revision).toBe(4);
    expect(reopened.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Tekst 1",
    ]);
    expect(reopened.value.history?.future).toEqual([]);
    expect(reopened.value.namedPoints).toHaveLength(1);
    const persistedB = reopened.value.namedPoints[0]!;
    expect(persistedB.id).toBe("point-2");
    expect(persistedB.name).toBe("B");
    expect(persistedB.revision).toBe(2);
    expect(persistedB.createdAt).toBe("2026-12-18T10:00:00.000Z");
    expect(persistedB.document.manifest.revision).toBe(2);
    expect(persistedB.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Frame 1",
    ]);
    expect(persistedB.document.manifest.pages[0]!.nodes[0]!.id.value).toBe("frame-1");
    await reloadedRepo.close();
  });

  it("copies named point B into an isolated new project with stable node IDs, new identity and copied asset bytes", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs04-copy");
    const projectId = "proj-rs04-copy";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs04-copy",
      title: "RS04 Source",
      initialAssets: [
        svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" }),
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const frameNode = makeRectNode("frame-copy", "Frame 1");
    frameNode.asset_ref = sourceSha;
    expect(
      store.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "CreateNode", node: frameNode }],
      }).ok,
    ).toBe(true);
    const bDocument = store.getDocument();
    const pageId = bDocument.manifest.pages[0]!.id.value;
    const namedB: NamedPointSnapshot = {
      id: "point-2",
      name: "B",
      revision: 2,
      document: structuredClone(bDocument),
      createdAt: "2026-12-18T10:00:00.000Z",
    };
    expect(
      (
        await repo.commit({
          projectId,
          expectedRevision: 1,
          document: bDocument,
          history: store.exportHistory(),
          namedPoints: [namedB],
        })
      ).ok,
    ).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(
      store.applyBatch({
        expected_revision: 3,
        operations: [{ kind: "CreateNode", node: makeRectNode("text-copy", "Tekst 1") }],
      }).ok,
    ).toBe(true);
    const cDocument = store.getDocument();
    expect(cDocument.manifest.revision).toBe(4);
    expect(cDocument.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["Tekst 1"]);
    const savedC = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: cDocument,
      history: store.exportHistory(),
      namedPoints: [namedB],
    });
    expect(savedC.ok).toBe(true);
    if (!savedC.ok) return;
    expect(savedC.value.revision).toBe(3);

    const copied = await repo.copyNamedPoint({ projectId, pointId: "point-2" });
    expect(copied.ok ? "ok" : `${copied.error.code}: ${copied.error.message}`).toBe("ok");
    if (!copied.ok) return;
    const copy = copied.value.project;
    expect(copy.projectId).not.toBe(projectId);
    expect(copy.projectId).not.toBe(copy.documentId);
    expect(copy.documentId).not.toBe("doc-rs04-copy");
    expect(copy.revision).toBe(1);
    expect(copy.documentRevision).toBe(1);
    expect(copy.document.manifest.revision).toBe(1);
    expect(copy.document.manifest.project_id.value).toBe(copy.projectId);
    expect(copy.document.manifest.document_id.value).toBe(copy.documentId);
    expect(copy.title).toBe("RS04 Source — B");
    expect(copy.history).toBeNull();
    expect(copy.namedPoints).toEqual([]);
    expect(copied.value.pointName).toBe("B");
    expect(copied.value.sourceRevision).toBe(2);
    expect(copied.value.copiedAssetHashes).toEqual([sourceSha]);
    const copyPage = copy.document.manifest.pages[0]!;
    expect(copyPage.id.value).toBe(pageId);
    expect(copyPage.nodes.map((node) => node.name)).toEqual(["Frame 1"]);
    expect(copyPage.nodes[0]!.id.value).toBe("frame-copy");
    expect(copyPage.nodes[0]!.asset_ref).toBe(sourceSha);

    const copyAssets = await repo.listProjectAssets(copy.projectId);
    expect(copyAssets.ok).toBe(true);
    if (!copyAssets.ok) return;
    expect(copyAssets.value.assets).toHaveLength(1);
    expect(copyAssets.value.assets[0]!.sha256).toBe(sourceSha);
    expect(new TextDecoder().decode(copyAssets.value.assets[0]!.bytes)).toBe(SVG_MARK);
    expect(copyAssets.value.assets[0]!.license).toBe("CC0-1.0");
    expect(copyAssets.value.assets[0]!.source).toBe("LayoutHero fixture");
    expect(idbEnv.readRawRecord("layouthero-test-db", "history", copy.projectId)).toBeUndefined();

    // The source project stays on C: no replay of B, no changed assets or named points.
    const original = await repo.reopen(projectId);
    expect(original.ok).toBe(true);
    if (!original.ok) return;
    expect(original.value.revision).toBe(3);
    expect(original.value.document.manifest.revision).toBe(4);
    expect(original.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Tekst 1",
    ]);
    expect(original.value.document.manifest.pages[0]!.nodes[0]!.id.value).toBe("text-copy");
    expect(original.value.namedPoints).toHaveLength(1);
    expect(original.value.namedPoints[0]!.name).toBe("B");
    expect(original.value.namedPoints[0]!.revision).toBe(2);
    expect(original.value.namedPoints[0]!.document.manifest.pages[0]!.nodes[0]!.id.value).toBe(
      "frame-copy",
    );
    const rawOriginalProject = idbEnv.readRawRecord(
      "layouthero-test-db",
      "projects",
      projectId,
    ) as { documentJson: string; storageRevision: number; documentRevision: number };
    expect(rawOriginalProject.storageRevision).toBe(3);
    expect(rawOriginalProject.documentRevision).toBe(4);
    expect(rawOriginalProject.documentJson).toContain("Tekst 1");
    expect(rawOriginalProject.documentJson).not.toContain("Frame 1");

    await repo.close();
    const reopenedRepo = createRepo("tab-rs04-copy-reloaded");
    const persistedCopy = await reopenedRepo.reopen(copy.projectId);
    expect(persistedCopy.ok).toBe(true);
    if (!persistedCopy.ok) return;
    expect(persistedCopy.value.revision).toBe(1);
    expect(persistedCopy.value.document.manifest.pages[0]!.nodes[0]!.id.value).toBe(
      "frame-copy",
    );
    expect(persistedCopy.value.namedPoints).toEqual([]);
    await reopenedRepo.close();
  });

  it("fails named point copy before creating anything when a referenced asset is missing", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs04-missing");
    const projectId = "proj-rs04-missing";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs04-missing",
      title: "Missing Asset Source",
      initialAssets: [svgDraft(SVG_MARK)],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const frameNode = makeRectNode("missing-frame", "Frame 1");
    frameNode.asset_ref = sourceSha;
    const bDocument = makeValidDoc({
      projectId,
      documentId: "doc-rs04-missing",
      title: "Missing Asset Source",
      revision: 2,
      nodes: [frameNode],
    });
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: bDocument,
      namedPoints: [
        {
          id: "point-2",
          name: "B",
          revision: 2,
          document: structuredClone(bDocument),
          createdAt: "2026-12-18T10:00:00.000Z",
        },
      ],
    });
    expect(saved.ok).toBe(true);
    idbEnv.deleteRawStoreRecord("layouthero-test-db", "assets", `${projectId}:${sourceSha}`);
    const projectsBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "projects");
    const assetsBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "assets");

    const copied = await repo.copyNamedPoint({ projectId, pointId: "point-2" });
    expect(copied.ok).toBe(false);
    if (copied.ok) return;
    expect(copied.error.code).toBe("NOT_FOUND");
    expect(copied.error.details).toMatchObject({ missingAssetRefs: [sourceSha] });
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "projects")).toEqual(projectsBefore);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "assets")).toEqual(assetsBefore);
  });

  it("bounds named points to the configured limit and rejects invalid snapshots atomically", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs04-bound", { maxNamedPoints: 2 });
    const projectId = "proj-rs04-bound";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs04-bound",
      title: "Bound Named",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const points: NamedPointSnapshot[] = [2, 3, 4].map((revision) => ({
      id: `point-${revision}`,
      name: `P${revision}`,
      revision,
      document: makeValidDoc({
        projectId,
        documentId: "doc-rs04-bound",
        title: "Bound Named",
        revision,
        nodes: [makeRectNode(`bound-node-${revision}`, `Node ${revision}`)],
      }),
      createdAt: "2026-12-18T10:00:00.000Z",
    }));
    const targetDoc = makeValidDoc({
      projectId,
      documentId: "doc-rs04-bound",
      title: "Bound Named",
      revision: 4,
      nodes: [makeRectNode("bound-node-4", "Node 4")],
    });
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: targetDoc,
      namedPoints: points,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.revision).toBe(2);
    const reopened = await repo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.namedPoints.map((point) => point.revision)).toEqual([3, 4]);
    expect(reopened.value.namedPoints.map((point) => point.id)).toEqual(["point-3", "point-4"]);
    const rawHistory = idbEnv.readRawRecord("layouthero-test-db", "history", projectId) as {
      namedPoints: unknown[];
    };
    expect(rawHistory.namedPoints).toHaveLength(2);
    const beforeReject = idbEnv.readRawRecord("layouthero-test-db", "history", projectId);

    const mismatch = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: targetDoc,
      namedPoints: [
        {
          id: "point-9",
          name: "Bad",
          revision: 9,
          document: targetDoc,
          createdAt: "2026-12-18T10:00:00.000Z",
        },
      ],
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.error.code).toBe("VALIDATION");

    const blankName = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: targetDoc,
      namedPoints: [{ ...points[0]!, name: "   " }],
    });
    expect(blankName.ok).toBe(false);
    if (!blankName.ok) expect(blankName.error.code).toBe("VALIDATION");

    const duplicate = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: targetDoc,
      namedPoints: [points[0]!, { ...points[0]!, name: "Duplicate" }],
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error.code).toBe("VALIDATION");

    expect(idbEnv.readRawRecord("layouthero-test-db", "history", projectId)).toEqual(beforeReject);
    const afterReject = await repo.reopen(projectId);
    expect(afterReject.ok).toBe(true);
    if (!afterReject.ok) return;
    expect(afterReject.value.revision).toBe(2);
    expect(afterReject.value.namedPoints.map((point) => point.revision)).toEqual([3, 4]);
  });

  it("loads legacy history without namedPoints as empty and ignores corrupt named points safely", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs04-legacy");
    const projectId = "proj-rs04-legacy";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs04-legacy",
      title: "Legacy Named",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const document = makeValidDoc({
      projectId,
      documentId: "doc-rs04-legacy",
      title: "Legacy Named",
      revision: 2,
      nodes: [makeRectNode("legacy-frame", "Frame 1")],
    });
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document,
      namedPoints: [
        {
          id: "point-2",
          name: "Legacy B",
          revision: 2,
          document: structuredClone(document),
          createdAt: "2026-12-18T10:00:00.000Z",
        },
      ],
    });
    expect(saved.ok).toBe(true);
    const raw = idbEnv.readRawRecord("layouthero-test-db", "history", projectId) as Record<
      string,
      unknown
    > & { namedPoints: Array<Record<string, unknown>> };
    const { namedPoints: _omitted, ...legacyRecord } = raw;
    void _omitted;
    idbEnv.corruptRawRecord("layouthero-test-db", "history", projectId, legacyRecord);
    const legacy = await repo.reopen(projectId);
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.value.namedPoints).toEqual([]);
    expect(legacy.value.document.manifest.revision).toBe(2);

    idbEnv.corruptRawRecord("layouthero-test-db", "history", projectId, {
      ...raw,
      namedPoints: [{ ...raw.namedPoints[0], documentJson: "{bad json" }],
    });
    const corrupt = await repo.open(projectId);
    expect(corrupt.ok).toBe(true);
    if (!corrupt.ok) return;
    expect(corrupt.value.history).toBeNull();
    expect(corrupt.value.namedPoints).toEqual([]);
    expect(corrupt.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Frame 1",
    ]);
  });

  it("saves dirty named points before session-level copy and preserves them on later edits", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs04-session");
    const projectId = "proj-rs04-session";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs04-session",
      title: "Session Named",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const bDocument = makeValidDoc({
      projectId,
      documentId: "doc-rs04-session",
      title: "Session Named",
      revision: 2,
      nodes: [makeRectNode("session-frame", "Frame 1")],
    });
    const namedB: NamedPointSnapshot = {
      id: "point-2",
      name: "Session B",
      revision: 2,
      document: structuredClone(bDocument),
      createdAt: "2026-12-18T10:00:00.000Z",
    };
    session.markDirty(bDocument, null, [namedB]);
    expect(session.getState()?.dirty).toBe(true);
    const copied = await session.copyNamedPointToNewProject("point-2");
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.value.pointName).toBe("Session B");
    expect(copied.value.project.projectId).not.toBe(projectId);
    expect(copied.value.project.document.manifest.pages[0]!.nodes[0]!.id.value).toBe(
      "session-frame",
    );
    const sourceAfterCopy = await repo.reopen(projectId);
    expect(sourceAfterCopy.ok).toBe(true);
    if (!sourceAfterCopy.ok) return;
    expect(sourceAfterCopy.value.revision).toBe(2);
    expect(sourceAfterCopy.value.namedPoints[0]?.name).toBe("Session B");
    expect(sourceAfterCopy.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Frame 1");

    const cDocument = makeValidDoc({
      projectId,
      documentId: "doc-rs04-session",
      title: "Session Named",
      revision: 3,
      nodes: [makeRectNode("session-text", "Tekst 1")],
    });
    session.markDirty(cDocument);
    const savedC = await session.save();
    expect(savedC.ok).toBe(true);
    const sourceAfterC = await repo.reopen(projectId);
    expect(sourceAfterC.ok).toBe(true);
    if (!sourceAfterC.ok) return;
    expect(sourceAfterC.value.document.manifest.revision).toBe(3);
    expect(sourceAfterC.value.namedPoints).toHaveLength(1);
    expect(sourceAfterC.value.namedPoints[0]?.name).toBe("Session B");
    expect(sourceAfterC.value.namedPoints[0]?.document.manifest.pages[0]!.nodes[0]?.name).toBe(
      "Frame 1",
    );

    const projectsBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "projects");
    const missing = await session.copyNamedPointToNewProject("point-404");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("NOT_FOUND");
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "projects")).toEqual(projectsBefore);
    session.dispose();
  });
});

describe("IndexedDB history byte budget and compaction (RS05)", () => {
  function makeImageNode(id: string, name: string, sha256: string): Node {
    return {
      id: parseId(id),
      kind: "image",
      name,
      parent_id: null,
      children: [],
      visible: true,
      locked: false,
      geometry: { x: 0, y: 0, width: 32, height: 32, rotation: 0 },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [1000, 1000],
      paint: { kind: "none" },
      asset_ref: sha256,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    };
  }

  async function seedImageProject(
    createRepo: ReturnType<typeof createHarness>["createRepo"],
    projectId: string,
    documentId: string,
  ) {
    const repo = createRepo("tab-rs05-seed");
    const sha256 = await sha256Hex(TINY_PNG);
    const created = await repo.createProject({
      projectId,
      documentId,
      title: "RS05 Image",
      initialAssets: [
        { bytes: TINY_PNG, mimeType: "image/png", width: 1, height: 1 },
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.error.message);
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const edit = store.applyBatch({
      expected_revision: 1,
      operations: [
        { kind: "CreateNode", node: makeImageNode("img-oldest", "Obraz źródłowy", sha256) },
      ],
    });
    expect(edit.ok).toBe(true);
    const point2: NamedPointSnapshot = {
      id: "point-2",
      name: "Oldest image",
      revision: 2,
      document: structuredClone(store.getDocument()),
      createdAt: "2026-12-18T10:00:01.000Z",
    };
    const saved = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [point2],
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error(saved.error.message);
    return { repo, store, sha256, point2 };
  }

  function editNodeName(store: DocumentStore, expectedRevision: number, name: string): void {
    const result = store.applyBatch({
      expected_revision: expectedRevision,
      operations: [{ kind: "UpdateNode", id: parseId("img-oldest"), patch: { name } }],
    });
    expect(result.ok).toBe(true);
  }

  it("compacts over-budget history, keeps the oldest pinned point and copies it with original image bytes", async () => {
    const { idbEnv, createRepo } = createHarness();
    const projectId = "proj-rs05-compact";
    const documentId = "doc-rs05-compact";
    const seeded = await seedImageProject(createRepo, projectId, documentId);
    const { store, sha256, point2 } = seeded;

    editNodeName(store, 2, "Edycja 3");
    editNodeName(store, 3, "Edycja 4");
    editNodeName(store, 4, "Edycja 5");
    const point5: NamedPointSnapshot = {
      id: "point-5",
      name: "Pinned 5",
      revision: 5,
      document: structuredClone(store.getDocument()),
      createdAt: "2026-12-18T10:00:02.000Z",
    };
    editNodeName(store, 5, "Edycja 6");

    const budgetRepo = createRepo("tab-rs05-budget", { maxHistoryBytes: 3200 });
    const committed = await budgetRepo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [point2, point5],
    });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.value.revision).toBe(3);
    expect(committed.value.documentRevision).toBe(6);

    const rawHistory = idbEnv.readRawRecord(
      "layouthero-test-db",
      "history",
      projectId,
    ) as StoredHistoryRecord;
    expect(utf8ByteLength(JSON.stringify(rawHistory))).toBeLessThanOrEqual(3200);
    expect(rawHistory.past.map((entry) => entry.targetRevision)).toEqual([5]);
    expect(rawHistory.future).toEqual([]);
    expect(rawHistory.namedPoints?.map((point) => point.pointId)).toEqual(["point-2", "point-5"]);
    expect(rawHistory.namedPoints?.[0]?.documentJson).toContain(sha256);

    const reopened = await budgetRepo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.document.manifest.revision).toBe(6);
    expect(reopened.value.history?.past.map((entry) => entry.target_revision)).toEqual([5]);
    expect(reopened.value.history?.future).toEqual([]);
    expect(reopened.value.namedPoints.map((point) => point.id)).toEqual(["point-2", "point-5"]);

    const copied = await budgetRepo.copyNamedPoint({
      projectId,
      pointId: "point-2",
      newProjectId: "proj-rs05-copy",
      newDocumentId: "doc-rs05-copy",
    });
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.value.pointName).toBe("Oldest image");
    expect(copied.value.copiedAssetHashes).toEqual([sha256]);
    const copiedNode = copied.value.project.document.manifest.pages[0]!.nodes[0]!;
    expect(copiedNode.name).toBe("Obraz źródłowy");
    expect(copiedNode.asset_ref).toBe(sha256);
    const copiedAssets = await budgetRepo.listProjectAssets("proj-rs05-copy");
    expect(copiedAssets.ok).toBe(true);
    if (!copiedAssets.ok) return;
    expect(copiedAssets.value.assets).toHaveLength(1);
    expect(copiedAssets.value.assets[0]?.sha256).toBe(sha256);
    expect(copiedAssets.value.assets[0]?.bytes).toEqual(TINY_PNG);
    const sourceAssets = await budgetRepo.listProjectAssets(projectId);
    expect(sourceAssets.ok).toBe(true);
    if (!sourceAssets.ok) return;
    expect(sourceAssets.value.assets[0]?.bytes).toEqual(TINY_PNG);
  });

  it("rejects over-budget protected named points explicitly and leaves durable index and assets unchanged", async () => {
    const { idbEnv, createRepo } = createHarness();
    const projectId = "proj-rs05-protect";
    const documentId = "doc-rs05-protect";
    const seeded = await seedImageProject(createRepo, projectId, documentId);
    const { store, sha256, point2 } = seeded;
    editNodeName(store, 2, "Edycja 3");
    const point3: NamedPointSnapshot = {
      id: "point-3",
      name: "Third",
      revision: 3,
      document: structuredClone(store.getDocument()),
      createdAt: "2026-12-18T10:00:02.000Z",
    };
    const historyBefore = idbEnv.readRawRecord("layouthero-test-db", "history", projectId);
    const projectBefore = idbEnv.readRawRecord("layouthero-test-db", "projects", projectId);
    const checkpointsBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "checkpoints");
    const assetKeysBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "assets");
    const assetBefore = idbEnv.readRawRecord(
      "layouthero-test-db",
      "assets",
      `${projectId}:${sha256}`,
    );

    const tightRepo = createRepo("tab-rs05-tight", { maxHistoryBytes: 1200 });
    const rejected = await tightRepo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [point2, point3],
    });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.error.code).toBe("QUOTA_EXCEEDED");
    expect(rejected.error.details).toMatchObject({
      projectId,
      reason: "HISTORY_PROTECTED_BYTES",
      maxHistoryBytes: 1200,
      protectedNamedPoints: 2,
    });

    expect(idbEnv.readRawRecord("layouthero-test-db", "history", projectId)).toEqual(historyBefore);
    expect(idbEnv.readRawRecord("layouthero-test-db", "projects", projectId)).toEqual(projectBefore);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "checkpoints")).toEqual(checkpointsBefore);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "assets")).toEqual(assetKeysBefore);
    expect(idbEnv.readRawRecord("layouthero-test-db", "assets", `${projectId}:${sha256}`)).toEqual(assetBefore);

    const reopened = await seeded.repo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(2);
    expect(reopened.value.document.manifest.revision).toBe(2);
    expect(reopened.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Obraz źródłowy");
    expect(reopened.value.namedPoints.map((point) => point.id)).toEqual(["point-2"]);
    expect(reopened.value.history?.past.map((entry) => entry.target_revision)).toEqual([1]);
    const assets = await seeded.repo.listProjectAssets(projectId);
    expect(assets.ok).toBe(true);
    if (!assets.ok) return;
    expect(assets.value.assets[0]?.bytes).toEqual(TINY_PNG);
  });

  it("rolls back interrupted compaction and keeps old durable history, checkpoints and assets", async () => {
    const { idbEnv, createRepo } = createHarness();
    const projectId = "proj-rs05-abort";
    const documentId = "doc-rs05-abort";
    const seeded = await seedImageProject(createRepo, projectId, documentId);
    const { store, sha256, point2 } = seeded;
    editNodeName(store, 2, "Edycja 3");
    editNodeName(store, 3, "Edycja 4");
    editNodeName(store, 4, "Edycja 5");
    const point5: NamedPointSnapshot = {
      id: "point-5",
      name: "Pinned 5",
      revision: 5,
      document: structuredClone(store.getDocument()),
      createdAt: "2026-12-18T10:00:02.000Z",
    };
    editNodeName(store, 5, "Edycja 6");

    const historyBefore = idbEnv.readRawRecord("layouthero-test-db", "history", projectId);
    const projectBefore = idbEnv.readRawRecord("layouthero-test-db", "projects", projectId);
    const checkpointsBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "checkpoints");
    const assetKeysBefore = idbEnv.readRawStoreKeys("layouthero-test-db", "assets");
    const assetBefore = idbEnv.readRawRecord(
      "layouthero-test-db",
      "assets",
      `${projectId}:${sha256}`,
    );

    let abortArmed = true;
    const abortRepo = createRepo("tab-rs05-abort", {
      maxHistoryBytes: 3200,
      onBeforeCommit: ({ transaction }) => {
        if (abortArmed) {
          abortArmed = false;
          transaction.abort();
        }
      },
    });
    const aborted = await abortRepo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [point2, point5],
    });
    expect(aborted.ok).toBe(false);
    if (!aborted.ok) expect(aborted.error.code).toBe("TRANSACTION_ABORTED");
    await abortRepo.close();

    expect(idbEnv.readRawRecord("layouthero-test-db", "history", projectId)).toEqual(historyBefore);
    expect(idbEnv.readRawRecord("layouthero-test-db", "projects", projectId)).toEqual(projectBefore);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "checkpoints")).toEqual(checkpointsBefore);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "assets")).toEqual(assetKeysBefore);
    expect(idbEnv.readRawRecord("layouthero-test-db", "assets", `${projectId}:${sha256}`)).toEqual(assetBefore);

    const reopened = await seeded.repo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(2);
    expect(reopened.value.document.manifest.revision).toBe(2);
    expect(reopened.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Obraz źródłowy");
    expect(reopened.value.namedPoints.map((point) => point.id)).toEqual(["point-2"]);
    expect(reopened.value.history?.past.map((entry) => entry.target_revision)).toEqual([1]);

    const retryRepo = createRepo("tab-rs05-retry", { maxHistoryBytes: 3200 });
    const retried = await retryRepo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints: [point2, point5],
    });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    const rawHistory = idbEnv.readRawRecord(
      "layouthero-test-db",
      "history",
      projectId,
    ) as StoredHistoryRecord;
    expect(utf8ByteLength(JSON.stringify(rawHistory))).toBeLessThanOrEqual(3200);
    expect(rawHistory.past.map((entry) => entry.targetRevision)).toEqual([5]);
    expect(rawHistory.namedPoints?.map((point) => point.pointId)).toEqual(["point-2", "point-5"]);
    const copied = await retryRepo.copyNamedPoint({
      projectId,
      pointId: "point-2",
      newProjectId: "proj-rs05-abort-copy",
      newDocumentId: "doc-rs05-abort-copy",
    });
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.value.copiedAssetHashes).toEqual([sha256]);
    const copiedAssets = await retryRepo.listProjectAssets("proj-rs05-abort-copy");
    expect(copiedAssets.ok).toBe(true);
    if (!copiedAssets.ok) return;
    expect(copiedAssets.value.assets[0]?.bytes).toEqual(TINY_PNG);
  });

  it("retains newest past before newest future and fails only when protected named points exceed budget", () => {
    const projectId = "proj-rs05-policy";
    const updatedAt = "2026-12-18T10:00:00.000Z";
    const entry = (targetRevision: number, padding: number) => ({
      targetRevision,
      changedIds: [],
      documentJson: JSON.stringify({ targetRevision, padding: "x".repeat(padding) }),
      idempotencyKey: null,
    });
    const namedPoints = [
      {
        pointId: "point-1",
        name: "Pinned",
        revision: 1,
        documentJson: JSON.stringify({ point: 1 }),
        createdAt: updatedAt,
      },
    ];
    const payload = {
      past: [entry(1, 20), entry(2, 20), entry(3, 20)],
      future: [entry(4, 20), entry(5, 20)],
      namedPoints,
    };
    const bytesFor = (
      past: typeof payload.past,
      future: typeof payload.future,
      points: typeof namedPoints,
    ) =>
      utf8ByteLength(
        JSON.stringify(
          buildStoredHistoryRecord(
            projectId,
            9,
            { past, future, namedPoints: points },
            updatedAt,
          ),
        ),
      );

    const onlyNewestPastBytes = bytesFor(payload.past.slice(-1), [], namedPoints);
    const trimmedFuture = compactHistoryPayload({
      payload,
      projectId,
      storageRevision: 9,
      updatedAt,
      maxBytes: onlyNewestPastBytes,
    });
    expect(trimmedFuture.ok).toBe(true);
    if (!trimmedFuture.ok || !trimmedFuture.value) return;
    expect(trimmedFuture.value.past.map((item) => item.targetRevision)).toEqual([3]);
    expect(trimmedFuture.value.future).toEqual([]);
    expect(trimmedFuture.value.namedPoints).toEqual(namedPoints);

    const newestOfBothBytes = bytesFor(payload.past.slice(-1), payload.future.slice(-1), namedPoints);
    const bothNewest = compactHistoryPayload({
      payload,
      projectId,
      storageRevision: 9,
      updatedAt,
      maxBytes: newestOfBothBytes,
    });
    expect(bothNewest.ok).toBe(true);
    if (!bothNewest.ok || !bothNewest.value) return;
    expect(bothNewest.value.past.map((item) => item.targetRevision)).toEqual([3]);
    expect(bothNewest.value.future.map((item) => item.targetRevision)).toEqual([5]);

    const protectedBytes = bytesFor([], [], namedPoints);
    const rejected = compactHistoryPayload({
      payload,
      projectId,
      storageRevision: 9,
      updatedAt,
      maxBytes: protectedBytes - 1,
    });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.error.code).toBe("QUOTA_EXCEEDED");
    expect(rejected.error.details).toMatchObject({
      projectId,
      reason: "HISTORY_PROTECTED_BYTES",
      maxHistoryBytes: protectedBytes - 1,
      protectedBytes,
      protectedNamedPoints: 1,
    });

    const unpinned = compactHistoryPayload({
      payload: { past: [entry(1, 20)], future: [], namedPoints: [] },
      projectId,
      storageRevision: 9,
      updatedAt,
      maxBytes: 0,
    });
    expect(unpinned).toEqual({ ok: true, value: null });
  });
});

describe("IndexedDB project assets (M2-02 / C2-04)", () => {
  it("stores sanitized SVG bytes with the project and reloads them after a new connection", async () => {
    const { createRepo } = createHarness();
    const repo = createRepo("tab-assets");
    const created = await repo.createProject({
      projectId: "proj-assets",
      documentId: "doc-assets",
      title: "Assets",
      initialAssets: [svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" })],
    });
    expect(created.ok ? "ok" : `${created.error.code}: ${created.error.message}`).toBe("ok");
    if (!created.ok) return;

    await repo.close();
    const reloaded = createRepo("tab-assets-reloaded");
    const listed = await reloaded.listProjectAssets("proj-assets");
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.rejected).toEqual([]);
    expect(listed.value.assets).toHaveLength(1);
    const asset = listed.value.assets[0]!;
    expect(asset.sha256).toBe(await sha256Hex(SVG_MARK));
    expect(new TextDecoder().decode(asset.bytes)).toBe(SVG_MARK);
    expect(asset.license).toBe("CC0-1.0");
    expect(asset.width).toBe(8);
    expect(asset.mimeType).toBe("image/svg+xml");

    const session = createProjectSession({
      repository: reloaded,
      projectId: "proj-assets",
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const removed = await session.deleteAsset(asset.sha256);
    expect(removed.ok).toBe(true);
    const afterDelete = await reloaded.listProjectAssets("proj-assets");
    expect(afterDelete.ok && afterDelete.value.assets).toEqual([]);
    session.dispose();
  });

  it("rejects invalid assets before creating the project and rolls back a quota failure", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-reject");
    const invalid = await repo.createProject({
      projectId: "proj-invalid",
      documentId: "doc-invalid",
      title: "Invalid",
      initialAssets: [
        svgDraft(SVG_MARK),
        { bytes: new TextEncoder().encode("<html></html>"), mimeType: "image/svg+xml" },
      ],
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("VALIDATION");
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "projects")).not.toContain("proj-invalid");
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "assets")).toEqual([]);

    const mismatch = await repo.createProject({
      projectId: "proj-mismatch",
      documentId: "doc-mismatch",
      title: "Mismatch",
      initialAssets: [svgDraft(SVG_MARK, { sha256: "ab".repeat(32) })],
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.error.code).toBe("VALIDATION");

    const secret = await repo.createProject({
      projectId: "proj-secret-asset",
      documentId: "doc-secret-asset",
      title: "Secret",
      initialAssets: [svgDraft(SVG_MARK, { license: "sk-1234567890abcdef" })],
    });
    expect(secret.ok).toBe(false);
    if (!secret.ok) expect(secret.error.code).toBe("SECURITY_VIOLATION");

    const path = await repo.putProjectAsset({
      projectId: "proj-assets",
      draft: svgDraft(SVG_MARK, { source: "/etc/passwd" }),
    });
    expect(path.ok).toBe(false);
    if (!path.ok) expect(path.error.code).toBe("VALIDATION");
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "projects")).toEqual([]);

    idbEnv.maxBytes = 80;
    const quota = await repo.createProject({
      projectId: "proj-asset-quota",
      documentId: "doc-asset-quota",
      title: "Quota",
      initialAssets: [svgDraft(SVG_MARK)],
    });
    expect(quota.ok).toBe(false);
    if (!quota.ok) expect(quota.error.code).toBe("QUOTA_EXCEEDED");
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "projects")).not.toContain("proj-asset-quota");
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "assets")).toEqual([]);
    idbEnv.maxBytes = null;
  });

  it("strips script from SVG, stores PNG bytes, and drops assets when the project is deleted", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-clean");
    const created = await repo.createProject({
      projectId: "proj-clean",
      documentId: "doc-clean",
      title: "Clean",
    });
    expect(created.ok).toBe(true);
    const other = await repo.createProject({
      projectId: "proj-keep",
      documentId: "doc-keep",
      title: "Keep",
      initialAssets: [svgDraft(SVG_OTHER)],
    });
    expect(other.ok).toBe(true);

    const dirty = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>alert(1)</script><rect width="4" height="4" fill="#333333"/></svg>`;
    const stored = await repo.putProjectAsset({
      projectId: "proj-clean",
      expectedRevision: 1,
      draft: { bytes: new TextEncoder().encode(dirty), mimeType: "image/svg+xml", width: 4, height: 4 },
    });
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;
    const text = new TextDecoder().decode(stored.value.bytes);
    expect(text.toLowerCase()).not.toContain("<script");
    expect(text).toContain("<rect");

    const png = await repo.putProjectAsset({
      projectId: "proj-clean",
      expectedRevision: 1,
      draft: { bytes: TINY_PNG, mimeType: "image/png" },
    });
    expect(png.ok).toBe(true);
    if (!png.ok) return;
    expect(png.value.width).toBe(1);
    expect(png.value.height).toBe(1);
    expect(png.value.sha256).toBe(await sha256Hex(TINY_PNG));

    const deleted = await repo.deleteProject({ projectId: "proj-clean", expectedRevision: 1 });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.value.deletedAssets).toBe(2);
    const gone = await repo.listProjectAssets("proj-clean");
    expect(gone.ok && gone.value.assets).toEqual([]);
    const kept = await repo.listProjectAssets("proj-keep");
    expect(kept.ok && kept.value.assets).toHaveLength(1);
    expect(
      idbEnv.readRawStoreKeys("layouthero-test-db", "assets").some((key) => key.startsWith("proj-clean:")),
    ).toBe(false);
  });

  it("rejects a stale asset write from another tab, allows the owning tab, and leaves no orphan after a racing delete", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repoA = createRepo("tab-owner");
    const repoB = createRepo("tab-other");
    const created = await repoA.createProject({
      projectId: "proj-race",
      documentId: "doc-race",
      title: "Race",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const advanced = makeValidDoc({
      projectId: "proj-race",
      documentId: "doc-race",
      title: "Race 2",
      revision: 2,
    });
    const saved = await repoB.save({
      projectId: "proj-race",
      expectedRevision: 1,
      document: advanced,
    });
    expect(saved.ok).toBe(true);

    const conflicted = await repoA.putProjectAsset({
      projectId: "proj-race",
      expectedRevision: 1,
      draft: svgDraft(SVG_MARK),
    });
    expect(conflicted.ok).toBe(false);
    if (!conflicted.ok) expect(conflicted.error.code).toBe("TAB_CONFLICT");
    const empty = await repoA.listProjectAssets("proj-race");
    expect(empty.ok && empty.value.assets).toEqual([]);

    const sameTab = await repoB.putProjectAsset({
      projectId: "proj-race",
      expectedRevision: 1,
      draft: svgDraft(SVG_MARK),
    });
    expect(sameTab.ok).toBe(true);

    const future = await repoB.putProjectAsset({
      projectId: "proj-race",
      expectedRevision: 99,
      draft: svgDraft(SVG_OTHER),
    });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.error.code).toBe("REVISION_CONFLICT");

    const [removed, written] = await Promise.all([
      repoB.deleteProject({ projectId: "proj-race", expectedRevision: 2 }),
      repoA.putProjectAsset({
        projectId: "proj-race",
        draft: svgDraft(SVG_OTHER),
      }),
    ]);
    expect(removed.ok || written.ok).toBe(true);
    const opened = await repoA.open("proj-race");
    const leftovers = idbEnv.readRawStoreKeys("layouthero-test-db", "assets").filter((key) =>
      key.startsWith("proj-race:"),
    );
    if (!opened.ok) {
      expect(leftovers).toEqual([]);
    } else {
      const listed = await repoA.listProjectAssets("proj-race");
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(leftovers).toHaveLength(listed.value.assets.length);
      }
    }
  });

  it("migrates a version 1 database without dropping the project, then rejects bytes that no longer match SHA-256", async () => {
    const { idbEnv, createRepo } = createHarness();
    const doc = makeValidDoc({
      projectId: "proj-v1",
      documentId: "doc-v1",
      title: "Version 1",
      nodes: [],
    });
    await seedVersion1Database(idbEnv, "layouthero-test-db", {
      schemaVersion: 1,
      projectId: "proj-v1",
      documentId: "doc-v1",
      title: "Version 1",
      formatVersion: FORMAT_VERSION,
      storageRevision: 1,
      documentRevision: 1,
      documentJson: toJson(doc),
      writerTabId: "tab-v1",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    });

    const repo = createRepo("tab-v2");
    const opened = await repo.open("proj-v1");
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.title).toBe("Version 1");
    const before = await repo.listProjectAssets("proj-v1");
    expect(before.ok && before.value.assets).toEqual([]);

    const added = await repo.putProjectAsset({
      projectId: "proj-v1",
      expectedRevision: 1,
      draft: svgDraft(SVG_MARK),
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    idbEnv.corruptRawRecord("layouthero-test-db", "assets", `proj-v1:${added.value.sha256}`, {
      schemaVersion: 1,
      assetKey: `proj-v1:${added.value.sha256}`,
      projectId: "proj-v1",
      sha256: added.value.sha256,
      mimeType: "image/svg+xml",
      byteSize: 4,
      width: 8,
      height: 8,
      license: null,
      source: null,
      bytes: new TextEncoder().encode("nope"),
      createdAt: added.value.createdAt,
      updatedAt: added.value.updatedAt,
    });
    const listed = await repo.listProjectAssets("proj-v1");
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.assets).toEqual([]);
    expect(listed.value.rejected[0]?.reason).toMatch(/SHA-256|size/i);
  });
});

describe("conflict comparison and stale-tab recovery (RS06)", () => {
  it("compares local-only, durable-only and changed nodes without mutating either document", () => {
    const durable = makeValidDoc({
      projectId: "proj-rs06-compare",
      title: "Durable title",
      revision: 2,
      nodes: [
        makeRectNode("node-durable", "Frame 1"),
        makeRectNode("node-shared", "Shared durable"),
      ],
    });
    const local = makeValidDoc({
      projectId: "proj-rs06-compare",
      title: "Local title",
      revision: 2,
      nodes: [
        makeRectNode("node-shared", "Shared local"),
        makeRectNode("node-local", "Tekst 1"),
      ],
    });
    const durableBefore = toJson(durable);
    const localBefore = toJson(local);

    const comparison = compareConflictDocuments({
      projectId: "proj-rs06-compare",
      localDocument: local,
      baseStorageRevision: 1,
      durableDocument: durable,
      durableStorageRevision: 2,
      durableWriterTabId: "tab-winner",
      durableUpdatedAt: "2026-12-18T10:00:00.000Z",
      checkedAt: "2026-12-18T10:00:01.000Z",
    });

    expect(comparison.local).toMatchObject({
      baseStorageRevision: 1,
      documentRevision: 2,
      title: "Local title",
      nodeCount: 2,
    });
    expect(comparison.durable).toMatchObject({
      storageRevision: 2,
      documentRevision: 2,
      title: "Durable title",
      nodeCount: 2,
      writerTabId: "tab-winner",
    });
    expect(comparison.durableOnlyNodes.map((node) => node.name)).toEqual(["Frame 1"]);
    expect(comparison.localOnlyNodes.map((node) => node.name)).toEqual(["Tekst 1"]);
    expect(comparison.changedNodes.map((node) => node.name)).toEqual(["Shared local"]);
    expect(comparison.titleChanged).toBe(true);
    expect(toJson(durable)).toBe(durableBefore);
    expect(toJson(local)).toBe(localBefore);
  });

  it("rejects a stale tab without notification, preserves the durable winner and exports the stale tab copy", async () => {
    const { idbEnv, createRepo } = createHarness();
    const projectId = "proj-rs06-two-tabs";
    const tabA = createRepo("tab-rs06-winner");
    const tabB = createCheckpointRepository({
      dbName: "layouthero-test-db",
      tabId: "tab-rs06-stale",
      indexedDB: idbEnv.factory,
      // A suspended/background tab can miss BroadcastChannel notifications.
      broadcastChannelFactory: () => null,
      now: () => new Date(Date.UTC(2026, 11, 18, 12, 0, 0)),
    });

    const created = await tabA.createProject({
      projectId,
      documentId: "doc-rs06-two-tabs",
      title: "RS06 Two Tabs",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const openedB = await tabB.open(projectId);
    expect(openedB.ok).toBe(true);
    if (!openedB.ok) return;
    expect(openedB.value.revision).toBe(1);

    // Winner tab saves the same base revision with history, a named point and a journal batch.
    const winnerOperations: Operation[] = [
      { kind: "CreateNode", node: makeRectNode("frame-rs06", "Frame 1") },
    ];
    const winnerStore = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    expect(
      winnerStore.applyBatch({ expected_revision: 1, operations: winnerOperations }).ok,
    ).toBe(true);
    const winnerDoc = winnerStore.getDocument();
    const winnerPoint: NamedPointSnapshot = {
      id: "point-2",
      name: "Winner",
      revision: 2,
      document: structuredClone(winnerDoc),
      createdAt: "2026-12-18T10:00:00.000Z",
    };
    const winnerSaved = await tabA.commit({
      projectId,
      expectedRevision: 1,
      document: winnerDoc,
      history: winnerStore.exportHistory(),
      namedPoints: [winnerPoint],
      journal: [
        {
          baseRevision: 1,
          operations: structuredClone(winnerOperations),
          idempotencyKey: "create-frame-rs06",
          updatedAt: winnerDoc.manifest.updated_at,
        },
      ],
    });
    expect(winnerSaved.ok).toBe(true);
    if (!winnerSaved.ok) return;
    expect(winnerSaved.value.revision).toBe(2);

    const durableBefore = {
      project: idbEnv.readRawRecord("layouthero-test-db", "projects", projectId),
      history: idbEnv.readRawRecord("layouthero-test-db", "history", projectId),
      journal: idbEnv.readRawRecord("layouthero-test-db", "journal", projectId),
      checkpoints: idbEnv
        .readRawStoreKeys("layouthero-test-db", "checkpoints")
        .filter((key) => key.startsWith(`${projectId}:`))
        .sort(),
    };
    expect(durableBefore.checkpoints).toEqual([`${projectId}:1`, `${projectId}:2`]);

    const sessionB = createProjectSession({
      repository: tabB,
      projectId,
      initialProject: openedB.value,
      autosaveDebounceMs: null,
    });
    const localOperations: Operation[] = [
      { kind: "CreateNode", node: makeRectNode("text-rs06", "Tekst 1") },
    ];
    const localStore = new DocumentStore({
      document: openedB.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    expect(
      localStore.applyBatch({ expected_revision: 1, operations: localOperations }).ok,
    ).toBe(true);
    const localDoc = localStore.getDocument();
    const localPoint: NamedPointSnapshot = {
      id: "point-2",
      name: "Local stale",
      revision: 2,
      document: structuredClone(localDoc),
      createdAt: "2026-12-18T10:01:00.000Z",
    };
    sessionB.markDirty(localDoc, localStore.exportHistory(), [localPoint], {
      baseRevision: 1,
      operations: localOperations,
      idempotencyKey: "create-text-rs06",
      updatedAt: localDoc.manifest.updated_at,
    });
    expect(sessionB.getState()?.revision).toBe(1);

    const failed = await sessionB.save();
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.code).toBe("TAB_CONFLICT");
      expect(failed.error.details).toMatchObject({
        expectedRevision: 1,
        currentRevision: 2,
        currentWriterTabId: "tab-rs06-winner",
        localTabId: "tab-rs06-stale",
      });
    }
    const conflictState = sessionB.getState();
    expect(conflictState?.status).toBe("conflict");
    expect(conflictState?.dirty).toBe(true);
    expect(conflictState?.revision).toBe(1);
    expect(conflictState?.lastError?.code).toBe("TAB_CONFLICT");
    expect(conflictState?.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Tekst 1",
    ]);
    expect(conflictState?.conflictComparison).toMatchObject({
      projectId,
      local: { baseStorageRevision: 1, documentRevision: 2, nodeCount: 1 },
      durable: {
        storageRevision: 2,
        documentRevision: 2,
        writerTabId: "tab-rs06-winner",
        nodeCount: 1,
      },
      titleChanged: false,
    });
    expect(
      conflictState?.conflictComparison?.durableOnlyNodes.map((node) => node.name),
    ).toEqual(["Frame 1"]);
    expect(
      conflictState?.conflictComparison?.localOnlyNodes.map((node) => node.name),
    ).toEqual(["Tekst 1"]);
    expect(conflictState?.conflictComparison?.changedNodes).toEqual([]);

    // Retrying the stale save must still fail and must not modify durable storage.
    const retried = await sessionB.save();
    expect(retried.ok).toBe(false);
    if (!retried.ok) expect(retried.error.code).toBe("TAB_CONFLICT");

    const durableAfter = {
      project: idbEnv.readRawRecord("layouthero-test-db", "projects", projectId),
      history: idbEnv.readRawRecord("layouthero-test-db", "history", projectId),
      journal: idbEnv.readRawRecord("layouthero-test-db", "journal", projectId),
      checkpoints: idbEnv
        .readRawStoreKeys("layouthero-test-db", "checkpoints")
        .filter((key) => key.startsWith(`${projectId}:`))
        .sort(),
    };
    expect(durableAfter).toEqual(durableBefore);

    const reopened = await tabA.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.revision).toBe(2);
    expect(reopened.value.documentRevision).toBe(2);
    expect(reopened.value.title).toBe("RS06 Two Tabs");
    expect(reopened.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Frame 1",
    ]);
    expect(reopened.value.history?.past).toHaveLength(1);
    expect(reopened.value.namedPoints.map((point) => point.name)).toEqual(["Winner"]);
    expect(reopened.value.journal).toMatchObject({
      baseDocumentRevision: 1,
      baseStorageRevision: 1,
      entryCount: 1,
      discardedEntries: 0,
      replayed: true,
      lastOrder: 1,
    });

    // The stale tab can still export its own unsaved copy with the durable fallback.
    const backup = await sessionB.exportRecovery("conflict");
    expect(backup.ok).toBe(true);
    if (!backup.ok) return;
    expect(backup.value.bundle.projectId).toBe(projectId);
    expect(backup.value.bundle.baseRevision).toBe(1);
    expect(backup.value.bundle.activeSnapshot.source).toBe("unsaved");
    expect(backup.value.bundle.activeSnapshot.documentRevision).toBe(2);
    expect(backup.value.bundle.activeSnapshot.documentJson).toContain("Tekst 1");
    expect(backup.value.bundle.activeSnapshot.documentJson).not.toContain("Frame 1");
    expect(backup.value.bundle.committedFallback).toMatchObject({
      storageRevision: 2,
      documentRevision: 2,
    });
    expect(backup.value.bundle.committedFallback?.documentJson).toContain("Frame 1");
    expect(backup.value.bundle.committedFallback?.documentJson).not.toContain("Tekst 1");
    const parsed = parseRecoveryBundle(backup.value.json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.activeDocument.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Tekst 1",
    ]);
    expect(
      parsed.value.committedFallbackDocument?.manifest.pages[0]!.nodes.map((node) => node.name),
    ).toEqual(["Frame 1"]);
    expect(sessionB.getState()?.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Tekst 1",
    ]);

    sessionB.dispose();
    await tabA.close();
    await tabB.close();
  });
});

describe("IndexedDB operation journal (RS02)", () => {
  it("replays 100 real session edits from the journal and matches canonical committed state", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-100");
    const projectId = "proj-rs02-100";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-100",
      title: "Journal 100",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const node = makeRectNode("journal-100-node", "Edit 1");
    for (let i = 1; i <= 100; i += 1) {
      const baseRevision = store.getRevision();
      const operations: Operation[] =
        i === 1
          ? [{ kind: "CreateNode", node }]
          : [{ kind: "UpdateNode", id: node.id, patch: { name: `Edit ${i}` } }];
      const idempotencyKey = i % 10 === 0 ? `edit-${i}` : null;
      const applied = store.applyBatch({
        expected_revision: baseRevision,
        operations,
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      });
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      session.markDirty(store.getDocument(), store.exportHistory(), null, {
        baseRevision,
        operations,
        idempotencyKey,
        updatedAt: store.getDocument().manifest.updated_at,
      });
      const saved = await session.save();
      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
    }
    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      baseDocumentRevision: number;
      baseStorageRevision: number;
      storageRevision: number;
      entries: Array<{
        order: number;
        baseRevision: number;
        resultRevision: number;
        storageRevision: number;
        idempotencyKey: string | null;
        checksum: string;
      }>;
    };
    expect(rawJournal.entries).toHaveLength(100);
    expect(rawJournal.entries.map((entry) => entry.order)).toEqual(
      Array.from({ length: 100 }, (_, index) => index + 1),
    );
    expect(rawJournal.entries[0]).toMatchObject({
      baseRevision: 1,
      resultRevision: 2,
      storageRevision: 2,
    });
    expect(rawJournal.entries[99]).toMatchObject({
      baseRevision: 100,
      resultRevision: 101,
      storageRevision: 101,
      idempotencyKey: "edit-100",
    });
    expect(rawJournal.entries.every((entry) => /^[0-9a-f]{64}$/.test(entry.checksum))).toBe(true);
    expect(rawJournal.baseDocumentRevision).toBe(1);
    expect(rawJournal.storageRevision).toBe(101);

    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    expect(replayed.value.corruptTail).toBe(false);
    expect(replayed.value.validEntries).toBe(100);
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.revision).toBe(101);
    expect(opened.value.document.manifest.revision).toBe(101);
    expect(toJson(replayed.value.document)).toBe(toJson(opened.value.document));
    expect(replayed.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Edit 100");
    expect(opened.value.journal).toMatchObject({
      baseDocumentRevision: 1,
      baseStorageRevision: 1,
      entryCount: 100,
      discardedEntries: 0,
      replayed: true,
      lastOrder: 100,
    });
    expect(opened.value.history?.past).toHaveLength(50);
    session.dispose();
  }, 20000);

  it("keeps all 100 coalesced edits in one commit and replays the batch chain canonically", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-coalesced");
    const projectId = "proj-rs02-coalesced";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-coalesced",
      title: "Journal Coalesced",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const node = makeRectNode("journal-coalesced-node", "Coalesced 1");
    for (let i = 1; i <= 100; i += 1) {
      const baseRevision = store.getRevision();
      const operations: Operation[] =
        i === 1
          ? [{ kind: "CreateNode", node }]
          : [{ kind: "UpdateNode", id: node.id, patch: { name: `Coalesced ${i}` } }];
      const applied = store.applyBatch({
        expected_revision: baseRevision,
        operations,
        idempotency_key: `coalesced-${i}`,
      });
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      session.markDirty(store.getDocument(), store.exportHistory(), null, {
        baseRevision,
        operations,
        idempotencyKey: `coalesced-${i}`,
        updatedAt: store.getDocument().manifest.updated_at,
      });
    }
    expect(session.getState()?.dirty).toBe(true);
    const saved = await session.save();
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.revision).toBe(2);
    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      entries: Array<{ order: number; baseRevision: number; resultRevision: number; storageRevision: number }>;
    };
    expect(rawJournal.entries).toHaveLength(100);
    expect(rawJournal.entries[0]).toMatchObject({
      order: 1,
      baseRevision: 1,
      resultRevision: 2,
      storageRevision: 2,
    });
    expect(rawJournal.entries[99]).toMatchObject({
      order: 100,
      baseRevision: 100,
      resultRevision: 101,
      storageRevision: 2,
    });
    expect(rawJournal.entries.every((entry) => entry.storageRevision === 2)).toBe(true);
    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(toJson(replayed.value.document)).toBe(toJson(opened.value.document));
    expect(opened.value.journal).toMatchObject({ entryCount: 100, discardedEntries: 0, replayed: true });
    session.dispose();
  }, 20000);

  it("resets the journal baseline when a non-batch undo and a new batch coalesce into one save", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-undo-coalesce");
    const projectId = "proj-rs02-undo-coalesce";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-undo-coalesce",
      title: "Journal Undo Coalesce",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({ document: created.value.document });
    const firstNode = makeRectNode("undo-coalesce-frame", "Frame 1");
    const firstOperations: Operation[] = [{ kind: "CreateNode", node: firstNode }];
    expect(
      store.applyBatch({ expected_revision: 1, operations: firstOperations }).ok,
    ).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision: 1,
      operations: firstOperations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    expect((await session.save()).ok).toBe(true);

    // Undo (non-batch) followed immediately by a batch before the save timer
    // fires: the commit must reset the baseline instead of replaying a gap.
    const undone = store.undo();
    expect(undone.ok).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null);
    const secondNode = makeRectNode("undo-coalesce-text", "Tekst 1");
    const secondOperations: Operation[] = [{ kind: "CreateNode", node: secondNode }];
    expect(
      store.applyBatch({ expected_revision: store.getRevision(), operations: secondOperations }).ok,
    ).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision: 3,
      operations: secondOperations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    const saved = await session.save();
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.revision).toBe(3);
    expect(saved.value.documentRevision).toBe(4);
    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      baseDocumentRevision: number;
      entries: unknown[];
    };
    expect(rawJournal.baseDocumentRevision).toBe(4);
    expect(rawJournal.entries).toHaveLength(0);
    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(toJson(replayed.value.document)).toBe(toJson(opened.value.document));
    expect(opened.value.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Tekst 1",
    ]);

    // The next real batch starts a fresh order from the new baseline.
    const thirdNode = makeRectNode("undo-coalesce-extra", "Frame 2");
    const thirdOperations: Operation[] = [{ kind: "CreateNode", node: thirdNode }];
    expect(
      store.applyBatch({ expected_revision: store.getRevision(), operations: thirdOperations }).ok,
    ).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision: 4,
      operations: thirdOperations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    const savedNext = await session.save();
    expect(savedNext.ok).toBe(true);
    const rawJournalNext = idbEnv.readRawRecord(
      "layouthero-test-db",
      "journal",
      projectId,
    ) as { baseDocumentRevision: number; entries: Array<{ order: number; baseRevision: number }> };
    expect(rawJournalNext.baseDocumentRevision).toBe(4);
    expect(rawJournalNext.entries).toHaveLength(1);
    expect(rawJournalNext.entries[0]).toMatchObject({ order: 1, baseRevision: 4 });
    const replayedNext = await replayJournalRecord(rawJournalNext, projectId);
    expect(replayedNext.ok).toBe(true);
    if (replayedNext.ok) {
      const openedNext = await repo.open(projectId);
      expect(openedNext.ok).toBe(true);
      if (openedNext.ok) {
        expect(toJson(replayedNext.value.document)).toBe(toJson(openedNext.value.document));
      }
    }
    session.dispose();
  });

  it("keeps journal batches added during an in-flight save for the next commit", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-inflight");
    const projectId = "proj-rs02-inflight";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-inflight",
      title: "Journal In-flight",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("journal-inflight-node", "In-flight 1");
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let enteredFirst!: () => void;
    const firstEntered = new Promise<void>((resolve) => {
      enteredFirst = resolve;
    });
    let calls = 0;
    const origCommit = repo.commit.bind(repo);
    const spy = vi.spyOn(repo, "commit").mockImplementation(async (input) => {
      calls += 1;
      if (calls === 1) {
        enteredFirst();
        await firstGate;
      }
      return origCommit(input);
    });

    const firstBase = store.getRevision();
    const firstOperations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: firstBase, operations: firstOperations }).ok).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision: firstBase,
      operations: firstOperations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    const firstSave = session.save();
    await firstEntered;

    const secondBase = store.getRevision();
    const secondOperations: Operation[] = [
      { kind: "UpdateNode", id: node.id, patch: { name: "In-flight 2" } },
    ];
    expect(store.applyBatch({ expected_revision: secondBase, operations: secondOperations }).ok).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision: secondBase,
      operations: secondOperations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    expect(session.getState()?.dirty).toBe(true);

    releaseFirst();
    const firstResult = await firstSave;
    expect(firstResult.ok).toBe(true);
    const secondResult = await session.save();
    expect(secondResult.ok).toBe(true);
    if (!secondResult.ok) return;
    spy.mockRestore();

    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      entries: Array<{ order: number; baseRevision: number; resultRevision: number; storageRevision: number }>;
    };
    expect(rawJournal.entries).toHaveLength(2);
    expect(rawJournal.entries[0]).toMatchObject({
      order: 1,
      baseRevision: 1,
      resultRevision: 2,
      storageRevision: 2,
    });
    expect(rawJournal.entries[1]).toMatchObject({
      order: 2,
      baseRevision: 2,
      resultRevision: 3,
      storageRevision: 3,
    });
    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(toJson(replayed.value.document)).toBe(toJson(opened.value.document));
    expect(opened.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("In-flight 2");
    session.dispose();
  });

  it("isolates a corrupt journal tail, keeps the valid prefix, and recovers the last consistent state", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-corrupt");
    const projectId = "proj-rs02-corrupt";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-corrupt",
      title: "Journal Corrupt",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("journal-corrupt-node", "Valid 1");
    for (let i = 1; i <= 3; i += 1) {
      const baseRevision = store.getRevision();
      const operations: Operation[] =
        i === 1
          ? [{ kind: "CreateNode", node }]
          : [{ kind: "UpdateNode", id: node.id, patch: { name: `Valid ${i}` } }];
      expect(store.applyBatch({ expected_revision: baseRevision, operations }).ok).toBe(true);
      session.markDirty(store.getDocument(), store.exportHistory(), null, {
        baseRevision,
        operations,
        idempotencyKey: null,
        updatedAt: store.getDocument().manifest.updated_at,
      });
      const saved = await session.save();
      expect(saved.ok).toBe(true);
    }
    session.dispose();

    const validJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      entries: Array<Record<string, unknown>>;
    };
    const corruptedJournal = structuredClone(validJournal);
    corruptedJournal.entries[2]!.checksum = "0".repeat(64);
    idbEnv.corruptRawRecord("layouthero-test-db", "journal", projectId, corruptedJournal);

    const openedWithTail = await repo.open(projectId);
    expect(openedWithTail.ok).toBe(true);
    if (!openedWithTail.ok) return;
    expect(openedWithTail.value.document.manifest.revision).toBe(4);
    expect(openedWithTail.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Valid 3");
    expect(openedWithTail.value.journal).toMatchObject({
      entryCount: 2,
      discardedEntries: 1,
      replayed: false,
      lastOrder: 2,
    });

    const replayedPrefix = await replayJournalRecord(corruptedJournal, projectId);
    expect(replayedPrefix.ok).toBe(true);
    if (!replayedPrefix.ok) return;
    expect(replayedPrefix.value.corruptTail).toBe(true);
    expect(replayedPrefix.value.validEntries).toBe(2);
    expect(replayedPrefix.value.discardedEntries).toBe(1);
    expect(replayedPrefix.value.document.manifest.revision).toBe(3);
    expect(replayedPrefix.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Valid 2");

    const rawProject = idbEnv.readRawRecord(
      "layouthero-test-db",
      "projects",
      projectId,
    ) as Record<string, unknown>;
    idbEnv.corruptRawRecord("layouthero-test-db", "projects", projectId, {
      ...rawProject,
      documentJson: "{bad json",
    });
    const recovered = await repo.recover(projectId);
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.value.recoveredFromJournal).toBe(true);
    expect(recovered.value.recoveredFromCheckpoint).toBe(false);
    expect(recovered.value.discardedJournalEntries).toBe(1);
    expect(recovered.value.discardedCorruptedRevisions).toContain(4);
    expect(recovered.value.project.document.manifest.revision).toBe(3);
    expect(recovered.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe("Valid 2");
    expect(recovered.value.project.revision).toBe(3);
    expect(recovered.value.project.journal).toMatchObject({
      entryCount: 2,
      discardedEntries: 1,
      replayed: false,
    });
  });

  it("recovers the full journal state when only the project record is corrupt, and falls back to checkpoints when the journal is absent", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-recover");
    const projectId = "proj-rs02-recover";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-recover",
      title: "Journal Recover",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("journal-recover-node", "Recovered 1");
    const baseRevision = store.getRevision();
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: baseRevision, operations }).ok).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision,
      operations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    expect((await session.save()).ok).toBe(true);
    session.dispose();

    const rawProject = idbEnv.readRawRecord(
      "layouthero-test-db",
      "projects",
      projectId,
    ) as Record<string, unknown>;
    idbEnv.corruptRawRecord("layouthero-test-db", "projects", projectId, {
      ...rawProject,
      documentJson: "{bad json",
    });
    const recovered = await repo.recover(projectId);
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.value.recoveredFromJournal).toBe(true);
    expect(recovered.value.discardedJournalEntries).toBe(0);
    expect(recovered.value.project.document.manifest.revision).toBe(2);
    expect(recovered.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe("Recovered 1");
    expect(recovered.value.project.journal).toMatchObject({ entryCount: 1, replayed: true });

    const directId = "proj-rs02-checkpoint-only";
    const directDoc1 = makeValidDoc({
      projectId: directId,
      documentId: "doc-rs02-checkpoint-only",
      title: "Checkpoint Only",
      revision: 1,
      nodes: [makeRectNode("checkpoint-node", "Checkpoint 1")],
    });
    const directDoc2 = makeValidDoc({
      projectId: directId,
      documentId: "doc-rs02-checkpoint-only",
      title: "Checkpoint Only",
      revision: 2,
      nodes: [makeRectNode("checkpoint-node", "Checkpoint 2")],
    });
    expect((await repo.commit({ projectId: directId, expectedRevision: null, document: directDoc1 })).ok).toBe(true);
    expect((await repo.commit({ projectId: directId, expectedRevision: 1, document: directDoc2 })).ok).toBe(true);
    expect(idbEnv.readRawRecord("layouthero-test-db", "journal", directId)).toBeUndefined();
    idbEnv.corruptRawRecord("layouthero-test-db", "projects", directId, {
      ...(idbEnv.readRawRecord("layouthero-test-db", "projects", directId) as Record<string, unknown>),
      documentJson: "{bad json",
    });
    const fallback = await repo.recover(directId);
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;
    expect(fallback.value.recoveredFromCheckpoint).toBe(true);
    expect(fallback.value.recoveredFromJournal).toBeUndefined();
    expect(fallback.value.project.document.manifest.revision).toBe(2);
    expect(fallback.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe("Checkpoint 2");
    expect(fallback.value.discardedCorruptedRevisions).toEqual([2]);
  });

  it("writes the journal atomically with the document on abort and quota failure, then validates bad batches before writing", async () => {
    const { idbEnv, createRepo } = createHarness();
    let abortNext = false;
    const repo = createRepo("tab-rs02-atomic", {
      onBeforeCommit: ({ transaction }) => {
        if (abortNext) {
          abortNext = false;
          transaction.abort();
        }
      },
    });
    const projectId = "proj-rs02-atomic";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-atomic",
      title: "Journal Atomic",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    let node: Node | undefined;

    const applyEdit = (name: string): Operation[] => {
      const baseRevision = store.getRevision();
      const operations: Operation[] = node
        ? [{ kind: "UpdateNode", id: node.id, patch: { name } }]
        : [{ kind: "CreateNode", node: makeRectNode("journal-atomic-node", name) }];
      const applied = store.applyBatch({ expected_revision: baseRevision, operations });
      expect(applied.ok).toBe(true);
      node = store.getDocument().manifest.pages[0]!.nodes[0]!;
      return operations;
    };

    const operations1 = applyEdit("Atomic 1");
    const first = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
      journal: [
        {
          baseRevision: 1,
          operations: operations1,
          idempotencyKey: null,
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(first.ok).toBe(true);
    const rawJournalBefore = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId);
    expect(rawJournalBefore).toBeDefined();

    const operations2 = applyEdit("Atomic 2");
    abortNext = true;
    const aborted = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      journal: [
        {
          baseRevision: 2,
          operations: operations2,
          idempotencyKey: null,
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(aborted.ok).toBe(false);
    if (!aborted.ok) expect(aborted.error.code).toBe("TRANSACTION_ABORTED");
    expect(idbEnv.readRawRecord("layouthero-test-db", "journal", projectId)).toEqual(rawJournalBefore);

    idbEnv.failNextCommitWith = "QuotaExceededError";
    const quota = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      journal: [
        {
          baseRevision: 2,
          operations: operations2,
          idempotencyKey: null,
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(quota.ok).toBe(false);
    if (!quota.ok) expect(quota.error.code).toBe("QUOTA_EXCEEDED");
    expect(idbEnv.readRawRecord("layouthero-test-db", "journal", projectId)).toEqual(rawJournalBefore);
    const afterFailure = await repo.open(projectId);
    expect(afterFailure.ok).toBe(true);
    if (!afterFailure.ok) return;
    expect(afterFailure.value.revision).toBe(2);
    expect(afterFailure.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Atomic 1");
    expect(afterFailure.value.journal).toMatchObject({ entryCount: 1, replayed: true });

    const badBatch = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      journal: [
        {
          baseRevision: 1,
          operations: operations2,
          idempotencyKey: null,
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(badBatch.ok).toBe(false);
    if (!badBatch.ok) expect(badBatch.error.code).toBe("VALIDATION");
    expect(idbEnv.readRawRecord("layouthero-test-db", "journal", projectId)).toEqual(rawJournalBefore);

    const retried = await repo.commit({
      projectId,
      expectedRevision: 2,
      document: store.getDocument(),
      history: store.exportHistory(),
      journal: [
        {
          baseRevision: 2,
          operations: operations2,
          idempotencyKey: null,
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.value.revision).toBe(3);
    const rawJournalAfter = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      entries: unknown[];
    };
    expect(rawJournalAfter.entries).toHaveLength(2);
  });

  it("bounds journal entries by compacting the oldest entries into a newer canonical base snapshot", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-rs02-bound", { maxJournalEntries: 3 });
    const projectId = "proj-rs02-bound";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-rs02-bound",
      title: "Journal Bound",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("journal-bound-node", "Bound 1");
    for (let i = 1; i <= 5; i += 1) {
      const baseRevision = store.getRevision();
      const operations: Operation[] =
        i === 1
          ? [{ kind: "CreateNode", node }]
          : [{ kind: "UpdateNode", id: node.id, patch: { name: `Bound ${i}` } }];
      expect(store.applyBatch({ expected_revision: baseRevision, operations }).ok).toBe(true);
      session.markDirty(store.getDocument(), store.exportHistory(), null, {
        baseRevision,
        operations,
        idempotencyKey: null,
        updatedAt: store.getDocument().manifest.updated_at,
      });
      expect((await session.save()).ok).toBe(true);
    }
    session.dispose();
    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      baseDocumentRevision: number;
      baseStorageRevision: number;
      storageRevision: number;
      baseDocumentJson: string;
      entries: Array<{ order: number; storageRevision: number }>;
    };
    expect(rawJournal.baseDocumentRevision).toBe(3);
    expect(rawJournal.baseStorageRevision).toBe(3);
    expect(rawJournal.storageRevision).toBe(6);
    expect(rawJournal.entries.map((entry) => entry.order)).toEqual([3, 4, 5]);
    expect(rawJournal.entries.map((entry) => entry.storageRevision)).toEqual([4, 5, 6]);
    const baseJson = JSON.parse(rawJournal.baseDocumentJson) as Document;
    expect(baseJson.manifest.revision).toBe(3);
    expect(baseJson.manifest.pages[0]!.nodes[0]!.name).toBe("Bound 2");
    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    expect(replayed.value.discardedEntries).toBe(0);
    expect(replayed.value.document.manifest.revision).toBe(6);
    expect(replayed.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Bound 5");
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(toJson(replayed.value.document)).toBe(toJson(opened.value.document));
    expect(opened.value.journal).toMatchObject({
      baseDocumentRevision: 3,
      baseStorageRevision: 3,
      entryCount: 3,
      discardedEntries: 0,
      replayed: true,
      lastOrder: 5,
    });
  });

  it("upgrades a version 2 database to add the journal store without history and starts a journal on the next edit", async () => {
    const { idbEnv, createRepo } = createHarness();
    const projectId = "proj-rs02-legacy-v2";
    const legacyDoc = makeValidDoc({
      projectId,
      documentId: "doc-rs02-legacy-v2",
      title: "Legacy V2 Journal",
      revision: 2,
      nodes: [makeRectNode("legacy-journal-node", "Legacy Node")],
    });
    await seedVersion2Database(idbEnv, "layouthero-test-db", {
      schemaVersion: 1,
      projectId,
      documentId: "doc-rs02-legacy-v2",
      title: "Legacy V2 Journal",
      formatVersion: FORMAT_VERSION,
      storageRevision: 2,
      documentRevision: 2,
      documentJson: toJson(legacyDoc),
      writerTabId: "tab-legacy-v2-journal",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    });
    const repo = createRepo("tab-rs02-v4");
    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.document.manifest.revision).toBe(2);
    expect(opened.value.history).toBeNull();
    expect(opened.value.journal).toBeNull();
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "history")).toEqual([]);
    expect(idbEnv.readRawStoreKeys("layouthero-test-db", "journal")).toEqual([]);

    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: opened.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({ document: opened.value.document });
    const node = opened.value.document.manifest.pages[0]!.nodes[0]!;
    const baseRevision = store.getRevision();
    const operations: Operation[] = [
      { kind: "UpdateNode", id: node.id, patch: { name: "Legacy Edit" } },
    ];
    expect(store.applyBatch({ expected_revision: baseRevision, operations }).ok).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision,
      operations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    const saved = await session.save();
    expect(saved.ok).toBe(true);
    session.dispose();
    const rawJournal = idbEnv.readRawRecord("layouthero-test-db", "journal", projectId) as {
      baseDocumentRevision: number;
      entries: unknown[];
    };
    expect(rawJournal.baseDocumentRevision).toBe(2);
    expect(rawJournal.entries).toHaveLength(1);
    const replayed = await replayJournalRecord(rawJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    const reopened = await repo.open(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(toJson(replayed.value.document)).toBe(toJson(reopened.value.document));
    expect(reopened.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Legacy Edit");
  });
});

describe("Project duplicate and restorable trash (V4 M1-07.04)", () => {
  const DB = "layouthero-test-db";

  it("duplicates a project atomically with a new identity, referenced assets only, and an unchanged original", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-duplicate");
    const projectId = "proj-duplicate-source";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-duplicate-source",
      title: "Źródło",
      initialAssets: [
        svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" }),
        svgDraft(SVG_OTHER),
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const imageNode = makeRectNode("duplicate-image-node", "Obraz źródłowy");
    imageNode.asset_ref = sourceSha;
    expect(
      store.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "CreateNode", node: imageNode }],
      }).ok,
    ).toBe(true);
    const sourceDocument = store.getDocument();
    const namedPoint: NamedPointSnapshot = {
      id: "point-duplicate",
      name: "Widok źródła",
      revision: sourceDocument.manifest.revision,
      document: structuredClone(sourceDocument),
      createdAt: "2026-12-18T10:00:00.000Z",
    };
    const committed = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: sourceDocument,
      history: store.exportHistory(),
      namedPoints: [namedPoint],
    });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.value.revision).toBe(2);

    const rawSourceBefore = idbEnv.readRawRecord(DB, "projects", projectId);
    const rawSourceAssetsBefore = idbEnv
      .readRawStoreKeys(DB, "assets")
      .filter((key) => key.startsWith(`${projectId}:`))
      .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)])
      .sort();
    const rawHistoryBefore = idbEnv.readRawRecord(DB, "history", projectId);

    const stale = await repo.duplicateProject({ projectId, expectedRevision: 1 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("REVISION_CONFLICT");
    expect(idbEnv.readRawStoreKeys(DB, "projects")).toEqual([projectId]);

    const duplicated = await repo.duplicateProject({
      projectId,
      expectedRevision: 2,
      newProjectId: "proj-duplicate-copy",
      newDocumentId: "doc-duplicate-copy",
    });
    expect(duplicated.ok ? "ok" : `${duplicated.error.code}: ${duplicated.error.message}`).toBe("ok");
    if (!duplicated.ok) return;
    const copy = duplicated.value.project;
    expect(duplicated.value.copiedAssetHashes).toEqual([sourceSha]);
    expect(copy.projectId).toBe("proj-duplicate-copy");
    expect(copy.documentId).toBe("doc-duplicate-copy");
    expect(copy.title).toBe("Źródło (kopia)");
    expect(copy.revision).toBe(1);
    expect(copy.documentRevision).toBe(1);
    expect(copy.document.manifest.project_id.value).toBe(copy.projectId);
    expect(copy.document.manifest.document_id.value).toBe(copy.documentId);
    expect(copy.document.manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Obraz źródłowy",
    ]);
    expect(copy.history).toBeNull();
    expect(copy.namedPoints).toEqual([]);
    expect(copy.journal).toBeNull();

    const copyAssets = await repo.listProjectAssets(copy.projectId);
    expect(copyAssets.ok).toBe(true);
    if (!copyAssets.ok) return;
    expect(copyAssets.value.rejected).toEqual([]);
    expect(copyAssets.value.assets).toHaveLength(1);
    expect(copyAssets.value.assets[0]!.sha256).toBe(sourceSha);
    expect(new TextDecoder().decode(copyAssets.value.assets[0]!.bytes)).toBe(SVG_MARK);
    expect(idbEnv.readRawStoreKeys(DB, "history")).toEqual([projectId]);
    expect(idbEnv.readRawStoreKeys(DB, "journal")).toEqual([]);
    expect(idbEnv.readRawStoreKeys(DB, "checkpoints")).toContain(`${copy.projectId}:1`);

    const secondCopy = await repo.duplicateProject({
      projectId,
      expectedRevision: 2,
      newProjectId: "proj-duplicate-copy-2",
      newDocumentId: "doc-duplicate-copy-2",
    });
    expect(secondCopy.ok).toBe(true);
    if (secondCopy.ok) {
      expect(secondCopy.value.project.title).toBe("Źródło (kopia) 2");
    }

    // Original record, its history, and all source asset records stayed byte-for-byte intact.
    expect(idbEnv.readRawRecord(DB, "projects", projectId)).toEqual(rawSourceBefore);
    expect(idbEnv.readRawRecord(DB, "history", projectId)).toEqual(rawHistoryBefore);
    const rawSourceAssetsAfter = idbEnv
      .readRawStoreKeys(DB, "assets")
      .filter((key) => key.startsWith(`${projectId}:`))
      .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)])
      .sort();
    expect(rawSourceAssetsAfter).toEqual(rawSourceAssetsBefore);
    const openedSource = await repo.open(projectId);
    expect(openedSource.ok).toBe(true);
    if (openedSource.ok) {
      expect(toJson(openedSource.value.document)).toBe(toJson(sourceDocument));
      expect(openedSource.value.title).toBe("Źródło");
      expect(openedSource.value.namedPoints).toHaveLength(1);
    }
  });

  it("rejects duplicate on missing referenced assets and quota failure without leaving partial data", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-duplicate-failure");
    const projectId = "proj-dup-failure";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-dup-failure",
      title: "Brak zasobu",
      initialAssets: [svgDraft(SVG_MARK)],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const imageNode = makeRectNode("missing-image-node", "Brakujący obraz");
    imageNode.asset_ref = sourceSha;
    expect(
      store.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "CreateNode", node: imageNode }],
      }).ok,
    ).toBe(true);
    expect(
      (await repo.commit({ projectId, expectedRevision: 1, document: store.getDocument() })).ok,
    ).toBe(true);

    idbEnv.deleteRawStoreRecord(DB, "assets", `${projectId}:${sourceSha}`);
    const projectKeysBefore = idbEnv.readRawStoreKeys(DB, "projects");
    const assetKeysBefore = idbEnv.readRawStoreKeys(DB, "assets");
    const checkpointKeysBefore = idbEnv.readRawStoreKeys(DB, "checkpoints").sort();
    const sourceBefore = idbEnv.readRawRecord(DB, "projects", projectId);
    const missing = await repo.duplicateProject({
      projectId,
      expectedRevision: 2,
      newProjectId: "proj-dup-missing",
      newDocumentId: "doc-dup-missing",
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe("NOT_FOUND");
      expect(missing.error.message).toMatch(/Referenced asset/);
    }
    expect(idbEnv.readRawStoreKeys(DB, "projects")).toEqual(projectKeysBefore);
    expect(idbEnv.readRawStoreKeys(DB, "assets")).toEqual(assetKeysBefore);
    expect(idbEnv.readRawStoreKeys(DB, "checkpoints").sort()).toEqual(checkpointKeysBefore);
    expect(idbEnv.readRawRecord(DB, "projects", projectId)).toEqual(sourceBefore);

    // Quota failure during a valid duplicate aborts all new rows (CAS/atomic rollback).
    const quotaHarness = createHarness();
    const quotaRepo = quotaHarness.createRepo("tab-dup-quota");
    const quotaCreated = await quotaRepo.createProject({
      projectId: "proj-quota-source",
      documentId: "doc-quota-source",
      title: "Quota source",
      initialAssets: [svgDraft(SVG_MARK)],
    });
    expect(quotaCreated.ok).toBe(true);
    if (!quotaCreated.ok) return;
    quotaHarness.idbEnv.failNextPutWithQuota = true;
    const quotaFailed = await quotaRepo.duplicateProject({
      projectId: "proj-quota-source",
      expectedRevision: 1,
      newProjectId: "proj-quota-copy",
      newDocumentId: "doc-quota-copy",
    });
    expect(quotaFailed.ok).toBe(false);
    if (!quotaFailed.ok) expect(quotaFailed.error.code).toBe("QUOTA_EXCEEDED");
    expect(quotaHarness.idbEnv.readRawStoreKeys(DB, "projects")).toEqual(["proj-quota-source"]);
    expect(quotaHarness.idbEnv.readRawStoreKeys(DB, "trash")).toEqual([]);
    expect(
      quotaHarness.idbEnv
        .readRawStoreKeys(DB, "assets")
        .every((key) => key.startsWith("proj-quota-source:")),
    ).toBe(true);
  });

  it("moves a project to restorable trash with CAS and restores the exact snapshot without data loss", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-trash");
    const projectId = "proj-trash-source";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-trash-source",
      title: "Do kosza",
      initialAssets: [svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" })],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const imageNode = makeRectNode("trash-image-node", "Obraz w koszu");
    imageNode.asset_ref = sourceSha;
    const operations: Operation[] = [{ kind: "CreateNode", node: imageNode }];
    expect(store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    session.markDirty(store.getDocument(), store.exportHistory(), null, {
      baseRevision: 1,
      operations,
      idempotencyKey: null,
      updatedAt: store.getDocument().manifest.updated_at,
    });
    const saved = await session.save();
    expect(saved.ok).toBe(true);
    session.dispose();

    const snapshot = {
      project: idbEnv.readRawRecord(DB, "projects", projectId),
      history: idbEnv.readRawRecord(DB, "history", projectId),
      journal: idbEnv.readRawRecord(DB, "journal", projectId),
      checkpoints: idbEnv
        .readRawStoreKeys(DB, "checkpoints")
        .filter((key) => key.startsWith(`${projectId}:`))
        .sort()
        .map((key) => [key, idbEnv.readRawRecord(DB, "checkpoints", key)]),
      assets: idbEnv
        .readRawStoreKeys(DB, "assets")
        .filter((key) => key.startsWith(`${projectId}:`))
        .sort()
        .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)]),
    };
    expect(snapshot.journal).toBeDefined();

    const staleTrash = await repo.moveProjectToTrash({ projectId, expectedRevision: 1 });
    expect(staleTrash.ok).toBe(false);
    if (!staleTrash.ok) expect(staleTrash.error.code).toBe("REVISION_CONFLICT");
    expect(idbEnv.readRawStoreKeys(DB, "projects")).toEqual([projectId]);
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([]);

    const moved = await repo.moveProjectToTrash({ projectId, expectedRevision: 2 });
    expect(moved.ok ? "ok" : `${moved.error.code}: ${moved.error.message}`).toBe("ok");
    if (!moved.ok) return;
    expect(moved.value).toMatchObject({ projectId, title: "Do kosza", trashRevision: 1 });
    expect(idbEnv.readRawStoreKeys(DB, "projects")).toEqual([]);
    expect(idbEnv.readRawStoreKeys(DB, "history")).toEqual([]);
    expect(idbEnv.readRawStoreKeys(DB, "journal")).toEqual([]);
    expect(idbEnv.readRawStoreKeys(DB, "checkpoints")).toEqual([]);
    expect(idbEnv.readRawStoreKeys(DB, "assets")).toEqual([]);
    expect((await repo.listProjects()).ok && (await repo.listProjects())).toMatchObject({
      ok: true,
      value: [],
    });
    const gone = await repo.open(projectId);
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.error.code).toBe("NOT_FOUND");
    const listedTrash = await repo.listTrash();
    expect(listedTrash.ok).toBe(true);
    if (listedTrash.ok) {
      expect(listedTrash.value).toEqual([
        expect.objectContaining({
          projectId,
          title: "Do kosza",
          storageRevision: 2,
          documentRevision: 2,
          trashRevision: 1,
          assetCount: 1,
        }),
      ]);
    }

    const staleRestore = await repo.restoreProjectFromTrash({
      projectId,
      expectedTrashRevision: 2,
    });
    expect(staleRestore.ok).toBe(false);
    if (!staleRestore.ok) expect(staleRestore.error.code).toBe("REVISION_CONFLICT");
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([projectId]);
    expect(idbEnv.readRawStoreKeys(DB, "projects")).toEqual([]);

    const restored = await repo.restoreProjectFromTrash({
      projectId,
      expectedTrashRevision: 1,
    });
    expect(restored.ok ? "ok" : `${restored.error.code}: ${restored.error.message}`).toBe("ok");
    if (!restored.ok) return;
    expect(restored.value.titleAdjusted).toBe(false);
    expect(restored.value.project.title).toBe("Do kosza");
    expect(restored.value.project.revision).toBe(2);
    expect(restored.value.project.documentRevision).toBe(2);
    expect(restored.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe("Obraz w koszu");
    expect(restored.value.project.history).not.toBeNull();
    expect(restored.value.project.journal?.replayed).toBe(true);
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([]);
    expect(idbEnv.readRawStoreKeys(DB, "projects")).toEqual([projectId]);
    expect(idbEnv.readRawRecord(DB, "projects", projectId)).toEqual(snapshot.project);
    expect(idbEnv.readRawRecord(DB, "history", projectId)).toEqual(snapshot.history);
    expect(idbEnv.readRawRecord(DB, "journal", projectId)).toEqual(snapshot.journal);
    expect(
      idbEnv
        .readRawStoreKeys(DB, "checkpoints")
        .filter((key) => key.startsWith(`${projectId}:`))
        .sort()
        .map((key) => [key, idbEnv.readRawRecord(DB, "checkpoints", key)]),
    ).toEqual(snapshot.checkpoints);
    expect(
      idbEnv
        .readRawStoreKeys(DB, "assets")
        .filter((key) => key.startsWith(`${projectId}:`))
        .sort()
        .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)]),
    ).toEqual(snapshot.assets);
  });

  it("restores an occupied name without overwriting the active project and refuses an occupied project id", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-trash-conflict");
    const projectId = "proj-trash-named";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-trash-named",
      title: "Zajęta nazwa",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    expect(
      store.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "CreateNode", node: makeRectNode("trash-named-node", "Treść z kosza") }],
      }).ok,
    ).toBe(true);
    expect(
      (await repo.commit({ projectId, expectedRevision: 1, document: store.getDocument() })).ok,
    ).toBe(true);
    const moved = await repo.moveProjectToTrash({ projectId, expectedRevision: 2 });
    expect(moved.ok).toBe(true);

    const active = await repo.createProject({
      projectId: "proj-active-occupier",
      documentId: "doc-active-occupier",
      title: "Zajęta nazwa",
    });
    expect(active.ok).toBe(true);
    if (!active.ok) return;
    const activeBefore = idbEnv.readRawRecord(DB, "projects", "proj-active-occupier");

    const restored = await repo.restoreProjectFromTrash({
      projectId,
      expectedTrashRevision: 1,
    });
    expect(restored.ok ? "ok" : `${restored.error.code}: ${restored.error.message}`).toBe("ok");
    if (!restored.ok) return;
    expect(restored.value.titleAdjusted).toBe(true);
    expect(restored.value.originalTitle).toBe("Zajęta nazwa");
    expect(restored.value.project.title).toBe("Zajęta nazwa (przywrócony)");
    expect(restored.value.project.projectId).toBe(projectId);
    expect(restored.value.project.revision).toBe(3);
    expect(restored.value.project.documentRevision).toBe(3);
    expect(restored.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe("Treść z kosza");
    expect(idbEnv.readRawRecord(DB, "projects", "proj-active-occupier")).toEqual(activeBefore);
    const listed = await repo.listProjects();
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((summary) => summary.title).sort()).toEqual(
        ["Zajęta nazwa", "Zajęta nazwa (przywrócony)"].sort(),
      );
    }
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([]);

    // An active project with the same id is never overwritten by restore.
    const secondId = "proj-trash-recreated";
    expect(
      (await repo.createProject({ projectId: secondId, documentId: "doc-trash-recreated", title: "Pierwotny" })).ok,
    ).toBe(true);
    expect((await repo.moveProjectToTrash({ projectId: secondId, expectedRevision: 1 })).ok).toBe(true);
    const recreated = await repo.createProject({
      projectId: secondId,
      documentId: "doc-recreated-again",
      title: "Nowy aktywny",
    });
    expect(recreated.ok).toBe(true);
    if (!recreated.ok) return;
    const activeRecreatedBefore = idbEnv.readRawRecord(DB, "projects", secondId);
    const blocked = await repo.restoreProjectFromTrash({ projectId: secondId });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe("REVISION_CONFLICT");
      expect(blocked.error.details).toMatchObject({ reason: "ACTIVE_PROJECT_ID_OCCUPIED" });
    }
    expect(idbEnv.readRawRecord(DB, "projects", secondId)).toEqual(activeRecreatedBefore);
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([secondId]);

    const permanentlyDeleted = await repo.deleteTrashedProject({
      projectId: secondId,
      expectedTrashRevision: 1,
    });
    expect(permanentlyDeleted.ok).toBe(true);
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([]);
    const activeStillThere = await repo.open(secondId);
    expect(activeStillThere.ok).toBe(true);
    if (activeStillThere.ok) expect(activeStillThere.value.title).toBe("Nowy aktywny");
  });

  it("rewrites the journal boundary coherently on occupied-name restore, then appends and replays later edits", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-trash-journal");
    const projectId = "proj-trash-journal";
    const occupierId = "proj-trash-journal-occupier";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-trash-journal",
      title: "Zajęta nazwa z dziennikiem",
      initialAssets: [svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" })],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const session = createProjectSession({
      repository: repo,
      projectId,
      initialProject: created.value,
      autosaveDebounceMs: null,
    });
    const store = new DocumentStore({
      document: created.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const node = makeRectNode("trash-journal-node", "Treść z dziennika");
    node.asset_ref = sourceSha;
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    const namedPoints: NamedPointSnapshot[] = [
      {
        id: "point-trash-journal",
        name: "Punkt z kosza",
        revision: 2,
        document: structuredClone(store.getDocument()),
        createdAt: "2026-12-18T10:00:00.000Z",
      },
    ];
    session.markDirty(store.getDocument(), store.exportHistory(), namedPoints, {
      baseRevision: 1,
      operations,
      idempotencyKey: "trash-journal-edit",
      updatedAt: store.getDocument().manifest.updated_at,
    });
    const saved = await session.save();
    expect(saved.ok ? "ok" : `${saved.error.code}: ${saved.error.message}`).toBe("ok");
    session.dispose();
    const sourceJournal = idbEnv.readRawRecord(DB, "journal", projectId) as StoredJournalRecord;
    expect(sourceJournal.entries).toHaveLength(1);
    expect(sourceJournal.storageRevision).toBe(2);

    const moved = await repo.moveProjectToTrash({ projectId, expectedRevision: 2 });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const occupier = await repo.createProject({
      projectId: occupierId,
      documentId: "doc-trash-journal-occupier",
      title: "Zajęta nazwa z dziennikiem",
    });
    expect(occupier.ok).toBe(true);
    if (!occupier.ok) return;
    const occupierBefore = idbEnv.readRawRecord(DB, "projects", occupierId);

    const restored = await repo.restoreProjectFromTrash({
      projectId,
      expectedTrashRevision: 1,
    });
    expect(restored.ok ? "ok" : `${restored.error.code}: ${restored.error.message}`).toBe("ok");
    if (!restored.ok) return;
    const restoredTitle = "Zajęta nazwa z dziennikiem (przywrócony)";
    expect(restored.value.titleAdjusted).toBe(true);
    expect(restored.value.project.title).toBe(restoredTitle);
    expect(restored.value.project.revision).toBe(3);
    expect(restored.value.project.documentRevision).toBe(3);
    expect(restored.value.project.document.manifest.title).toBe(restoredTitle);
    expect(restored.value.project.document.manifest.revision).toBe(3);
    expect(restored.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe(
      "Treść z dziennika",
    );
    expect(restored.value.project.history).not.toBeNull();
    expect(restored.value.project.namedPoints).toMatchObject([
      { id: "point-trash-journal", name: "Punkt z kosza", revision: 2 },
    ]);
    expect(restored.value.project.journal).toEqual({
      baseDocumentRevision: 3,
      baseStorageRevision: 3,
      entryCount: 0,
      discardedEntries: 0,
      replayed: true,
      lastOrder: null,
    });
    const projectAfterRestore = idbEnv.readRawRecord(DB, "projects", projectId) as {
      documentJson: string;
    };
    const journalAfterRestore = idbEnv.readRawRecord(
      DB,
      "journal",
      projectId,
    ) as StoredJournalRecord;
    expect(journalAfterRestore).toMatchObject({
      journalKey: projectId,
      projectId,
      storageRevision: 3,
      baseStorageRevision: 3,
      baseDocumentRevision: 3,
      entries: [],
    });
    expect(journalAfterRestore.baseDocumentJson).toBe(projectAfterRestore.documentJson);
    const replayedBoundary = await replayJournalRecord(journalAfterRestore, projectId);
    expect(replayedBoundary.ok).toBe(true);
    if (!replayedBoundary.ok) return;
    expect(replayedBoundary.value.corruptTail).toBe(false);
    expect(replayedBoundary.value.validEntries).toBe(0);
    expect(toJson(replayedBoundary.value.document)).toBe(projectAfterRestore.documentJson);
    expect(idbEnv.readRawRecord(DB, "projects", occupierId)).toEqual(occupierBefore);
    expect(idbEnv.readRawStoreKeys(DB, "assets")).toContain(`${projectId}:${sourceSha}`);

    const reopened = await repo.reopen(projectId);
    expect(reopened.ok ? "ok" : `${reopened.error.code}: ${reopened.error.message}`).toBe("ok");
    if (!reopened.ok) return;
    expect(reopened.value.title).toBe(restoredTitle);
    expect(reopened.value.revision).toBe(3);
    expect(reopened.value.documentRevision).toBe(3);
    expect(reopened.value.history).not.toBeNull();
    expect(reopened.value.namedPoints).toMatchObject([
      { id: "point-trash-journal", name: "Punkt z kosza", revision: 2 },
    ]);
    expect(reopened.value.journal).toEqual(restored.value.project.journal);

    const editSession = createProjectSession({
      repository: repo,
      projectId,
      initialProject: reopened.value,
      autosaveDebounceMs: null,
    });
    const editStore = new DocumentStore({
      document: reopened.value.document,
      defaultActor: createOwnerActor("local-owner"),
    });
    const nextOperations: Operation[] = [
      { kind: "UpdateNode", id: node.id, patch: { name: "Treść po przywróceniu" } },
    ];
    expect(editStore.applyBatch({ expected_revision: 3, operations: nextOperations }).ok).toBe(true);
    editSession.markDirty(
      editStore.getDocument(),
      editStore.exportHistory(),
      reopened.value.namedPoints,
      {
        baseRevision: 3,
        operations: nextOperations,
        idempotencyKey: "trash-journal-after-restore",
        updatedAt: editStore.getDocument().manifest.updated_at,
      },
    );
    const editSaved = await editSession.save();
    expect(editSaved.ok ? "ok" : `${editSaved.error.code}: ${editSaved.error.message}`).toBe(
      "ok",
    );
    editSession.dispose();
    if (!editSaved.ok) return;
    expect(editSaved.value.revision).toBe(4);
    expect(editSaved.value.documentRevision).toBe(4);

    const projectAfterEdit = idbEnv.readRawRecord(DB, "projects", projectId) as {
      documentJson: string;
    };
    const journalAfterEdit = idbEnv.readRawRecord(
      DB,
      "journal",
      projectId,
    ) as StoredJournalRecord;
    expect(journalAfterEdit.baseStorageRevision).toBe(3);
    expect(journalAfterEdit.baseDocumentRevision).toBe(3);
    expect(journalAfterEdit.baseDocumentJson).toBe(journalAfterRestore.baseDocumentJson);
    expect(journalAfterEdit.storageRevision).toBe(4);
    expect(journalAfterEdit.entries).toHaveLength(1);
    expect(journalAfterEdit.entries[0]).toMatchObject({
      order: 1,
      baseRevision: 3,
      resultRevision: 4,
      storageRevision: 4,
      idempotencyKey: "trash-journal-after-restore",
    });
    expect(journalAfterEdit.entries[0]!.checksum).toMatch(/^[0-9a-f]{64}$/);
    const replayedAfterEdit = await replayJournalRecord(journalAfterEdit, projectId);
    expect(replayedAfterEdit.ok).toBe(true);
    if (!replayedAfterEdit.ok) return;
    expect(replayedAfterEdit.value.corruptTail).toBe(false);
    expect(replayedAfterEdit.value.validEntries).toBe(1);
    expect(replayedAfterEdit.value.discardedEntries).toBe(0);
    expect(toJson(replayedAfterEdit.value.document)).toBe(projectAfterEdit.documentJson);

    const finalOpen = await repo.reopen(projectId);
    expect(finalOpen.ok).toBe(true);
    if (!finalOpen.ok) return;
    expect(finalOpen.value.document.manifest.pages[0]!.nodes[0]!.name).toBe(
      "Treść po przywróceniu",
    );
    expect(finalOpen.value.namedPoints).toMatchObject([
      { id: "point-trash-journal", name: "Punkt z kosza", revision: 2 },
    ]);
    expect(finalOpen.value.journal).toEqual({
      baseDocumentRevision: 3,
      baseStorageRevision: 3,
      entryCount: 1,
      discardedEntries: 0,
      replayed: true,
      lastOrder: 1,
    });
    expect(toJson(finalOpen.value.document)).toBe(toJson(replayedAfterEdit.value.document));
    expect(idbEnv.readRawRecord(DB, "projects", occupierId)).toEqual(occupierBefore);
    expect(idbEnv.readRawStoreKeys(DB, "assets")).toContain(`${projectId}:${sourceSha}`);
  });

  it("replaces corrupt and legacy journal tails with a coherent boundary on occupied-name restore", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-trash-tail");
    const projectId = "proj-trash-tail";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-trash-tail",
      title: "Zajęta nazwa z ogonem",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("trash-tail-node", "Treść z ogona");
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    const committed = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
      journal: [
        {
          baseRevision: 1,
          operations,
          idempotencyKey: "trash-tail-edit",
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(committed.ok).toBe(true);
    expect((await repo.moveProjectToTrash({ projectId, expectedRevision: 2 })).ok).toBe(true);
    expect(
      (
        await repo.createProject({
          projectId: "proj-trash-tail-occupier",
          documentId: "doc-trash-tail-occupier",
          title: "Zajęta nazwa z ogonem",
        })
      ).ok,
    ).toBe(true);

    const trashedWithCorruptTail = idbEnv.readRawRecord(DB, "trash", projectId) as {
      journal: StoredJournalRecord;
    };
    const corruptJournal = structuredClone(trashedWithCorruptTail.journal);
    corruptJournal.entries[0]!.checksum = "0".repeat(64);
    idbEnv.corruptRawRecord(DB, "trash", projectId, {
      ...trashedWithCorruptTail,
      journal: corruptJournal,
    });
    const restoredCorrupt = await repo.restoreProjectFromTrash({ projectId });
    expect(
      restoredCorrupt.ok
        ? "ok"
        : `${restoredCorrupt.error.code}: ${restoredCorrupt.error.message}`,
    ).toBe("ok");
    if (!restoredCorrupt.ok) return;
    expect(restoredCorrupt.value.project.title).toBe("Zajęta nazwa z ogonem (przywrócony)");
    expect(restoredCorrupt.value.project.revision).toBe(3);
    expect(restoredCorrupt.value.project.documentRevision).toBe(3);
    expect(restoredCorrupt.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe(
      "Treść z ogona",
    );
    expect(restoredCorrupt.value.project.journal).toEqual({
      baseDocumentRevision: 3,
      baseStorageRevision: 3,
      entryCount: 0,
      discardedEntries: 0,
      replayed: true,
      lastOrder: null,
    });
    const corruptBoundary = idbEnv.readRawRecord(
      DB,
      "journal",
      projectId,
    ) as StoredJournalRecord;
    expect(corruptBoundary).toMatchObject({
      storageRevision: 3,
      baseStorageRevision: 3,
      baseDocumentRevision: 3,
      entries: [],
    });
    expect((await replayJournalRecord(corruptBoundary, projectId)).ok).toBe(true);

    const legacyId = "proj-trash-legacy-tail";
    expect(
      (
        await repo.createProject({
          projectId: legacyId,
          documentId: "doc-trash-legacy-tail",
          title: "Zajęta nazwa legacy",
        })
      ).ok,
    ).toBe(true);
    expect((await repo.moveProjectToTrash({ projectId: legacyId, expectedRevision: 1 })).ok).toBe(
      true,
    );
    expect(
      (
        await repo.createProject({
          projectId: "proj-trash-legacy-occupier",
          documentId: "doc-trash-legacy-occupier",
          title: "Zajęta nazwa legacy",
        })
      ).ok,
    ).toBe(true);
    const trashedLegacy = idbEnv.readRawRecord(DB, "trash", legacyId) as {
      journal: unknown;
    };
    idbEnv.corruptRawRecord(DB, "trash", legacyId, {
      ...trashedLegacy,
      journal: { journalKey: legacyId, schemaVersion: 0, projectId: legacyId, legacy: true },
    });
    const restoredLegacy = await repo.restoreProjectFromTrash({ projectId: legacyId });
    expect(
      restoredLegacy.ok
        ? "ok"
        : `${restoredLegacy.error.code}: ${restoredLegacy.error.message}`,
    ).toBe("ok");
    if (!restoredLegacy.ok) return;
    expect(restoredLegacy.value.project.title).toBe("Zajęta nazwa legacy (przywrócony)");
    expect(restoredLegacy.value.project.revision).toBe(2);
    expect(restoredLegacy.value.project.journal).toEqual({
      baseDocumentRevision: 2,
      baseStorageRevision: 2,
      entryCount: 0,
      discardedEntries: 0,
      replayed: true,
      lastOrder: null,
    });
    const legacyBoundary = idbEnv.readRawRecord(
      DB,
      "journal",
      legacyId,
    ) as StoredJournalRecord;
    expect(legacyBoundary).toMatchObject({
      storageRevision: 2,
      baseStorageRevision: 2,
      baseDocumentRevision: 2,
      entries: [],
    });
    expect((await replayJournalRecord(legacyBoundary, legacyId)).ok).toBe(true);
  });

  it("preserves durable state and trash on aborted occupied-name restore, then succeeds on retry", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-trash-abort");
    const projectId = "proj-trash-abort";
    const occupierId = "proj-trash-abort-occupier";
    const created = await repo.createProject({
      projectId,
      documentId: "doc-trash-abort",
      title: "Zajęta nazwa awaria",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("trash-abort-node", "Treść po awarii");
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    expect(
      (
        await repo.commit({
          projectId,
          expectedRevision: 1,
          document: store.getDocument(),
          history: store.exportHistory(),
          journal: [
            {
              baseRevision: 1,
              operations,
              idempotencyKey: "trash-abort-edit",
              updatedAt: store.getDocument().manifest.updated_at,
            },
          ],
        })
      ).ok,
    ).toBe(true);
    expect((await repo.moveProjectToTrash({ projectId, expectedRevision: 2 })).ok).toBe(true);
    expect(
      (
        await repo.createProject({
          projectId: occupierId,
          documentId: "doc-trash-abort-occupier",
          title: "Zajęta nazwa awaria",
        })
      ).ok,
    ).toBe(true);

    const trashBefore = idbEnv.readRawRecord(DB, "trash", projectId);
    const occupierBefore = idbEnv.readRawRecord(DB, "projects", occupierId);
    const durableBefore = {
      projects: idbEnv.readRawStoreKeys(DB, "projects"),
      checkpoints: idbEnv.readRawStoreKeys(DB, "checkpoints"),
      history: idbEnv.readRawStoreKeys(DB, "history"),
      journal: idbEnv.readRawStoreKeys(DB, "journal"),
      assets: idbEnv.readRawStoreKeys(DB, "assets"),
      trash: idbEnv.readRawStoreKeys(DB, "trash"),
    };

    idbEnv.failNextPutWithQuota = true;
    const quotaFailed = await repo.restoreProjectFromTrash({ projectId });
    expect(quotaFailed.ok).toBe(false);
    if (!quotaFailed.ok) expect(quotaFailed.error.code).toBe("QUOTA_EXCEEDED");
    expect(idbEnv.readRawRecord(DB, "trash", projectId)).toEqual(trashBefore);
    expect(idbEnv.readRawRecord(DB, "projects", occupierId)).toEqual(occupierBefore);
    expect({
      projects: idbEnv.readRawStoreKeys(DB, "projects"),
      checkpoints: idbEnv.readRawStoreKeys(DB, "checkpoints"),
      history: idbEnv.readRawStoreKeys(DB, "history"),
      journal: idbEnv.readRawStoreKeys(DB, "journal"),
      assets: idbEnv.readRawStoreKeys(DB, "assets"),
      trash: idbEnv.readRawStoreKeys(DB, "trash"),
    }).toEqual(durableBefore);

    idbEnv.failNextCommitWith = "AbortError";
    const aborted = await repo.restoreProjectFromTrash({ projectId });
    expect(aborted.ok).toBe(false);
    if (!aborted.ok) expect(aborted.error.code).toBe("TRANSACTION_ABORTED");
    expect(idbEnv.readRawRecord(DB, "trash", projectId)).toEqual(trashBefore);
    expect(idbEnv.readRawRecord(DB, "projects", occupierId)).toEqual(occupierBefore);
    expect({
      projects: idbEnv.readRawStoreKeys(DB, "projects"),
      checkpoints: idbEnv.readRawStoreKeys(DB, "checkpoints"),
      history: idbEnv.readRawStoreKeys(DB, "history"),
      journal: idbEnv.readRawStoreKeys(DB, "journal"),
      assets: idbEnv.readRawStoreKeys(DB, "assets"),
      trash: idbEnv.readRawStoreKeys(DB, "trash"),
    }).toEqual(durableBefore);

    const retried = await repo.restoreProjectFromTrash({ projectId });
    expect(retried.ok ? "ok" : `${retried.error.code}: ${retried.error.message}`).toBe("ok");
    if (!retried.ok) return;
    expect(retried.value.project.title).toBe("Zajęta nazwa awaria (przywrócony)");
    expect(retried.value.project.revision).toBe(3);
    expect(retried.value.project.documentRevision).toBe(3);
    expect(retried.value.project.document.manifest.pages[0]!.nodes[0]!.name).toBe(
      "Treść po awarii",
    );
    expect(retried.value.project.journal).toEqual({
      baseDocumentRevision: 3,
      baseStorageRevision: 3,
      entryCount: 0,
      discardedEntries: 0,
      replayed: true,
      lastOrder: null,
    });
    expect(idbEnv.readRawStoreKeys(DB, "trash")).toEqual([]);
    expect(idbEnv.readRawRecord(DB, "projects", occupierId)).toEqual(occupierBefore);
    const retriedJournal = idbEnv.readRawRecord(DB, "journal", projectId) as StoredJournalRecord;
    expect(retriedJournal).toMatchObject({
      storageRevision: 3,
      baseStorageRevision: 3,
      baseDocumentRevision: 3,
      entries: [],
    });
    const replayed = await replayJournalRecord(retriedJournal, projectId);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    const retriedProject = idbEnv.readRawRecord(DB, "projects", projectId) as {
      documentJson: string;
    };
    expect(toJson(replayed.value.document)).toBe(retriedProject.documentJson);
  });

  it("updates project title and artwork theme with CAS, preserved assets/history/named points, and coherent journal", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-settings");
    const projectId = "proj-settings";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-settings",
      title: "Ustawienia źródła",
      initialAssets: [svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" })],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("settings-node", "Treść ustawień");
    node.asset_ref = sourceSha;
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    const namedPoints: NamedPointSnapshot[] = [
      {
        id: "point-settings",
        name: "Widok ustawień",
        revision: 2,
        document: structuredClone(store.getDocument()),
        createdAt: "2026-12-18T10:00:00.000Z",
      },
    ];
    const committed = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints,
      journal: [
        {
          baseRevision: 1,
          operations,
          idempotencyKey: "settings-seed-edit",
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.value.revision).toBe(2);
    const rawProjectBefore = idbEnv.readRawRecord(DB, "projects", projectId);
    const rawAssetsBefore = idbEnv.readRawStoreKeys(DB, "assets").sort();

    const badInputs: Parameters<typeof repo.updateProjectSettings>[0][] = [
      { projectId: "", expectedRevision: 2, title: "X" },
      { projectId, expectedRevision: 0, title: "X" },
      { projectId, expectedRevision: 2 },
      { projectId, expectedRevision: 2, title: "   " },
      { projectId, expectedRevision: 2, artworkTheme: "sepia" as never },
      { projectId, expectedRevision: 1, title: "X" },
    ];
    for (const badInput of badInputs) {
      const result = await repo.updateProjectSettings(badInput);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(
          badInput.expectedRevision === 1 ? "REVISION_CONFLICT" : "VALIDATION",
        );
      }
    }
    expect(idbEnv.readRawRecord(DB, "projects", projectId)).toEqual(rawProjectBefore);
    expect(idbEnv.readRawStoreKeys(DB, "assets").sort()).toEqual(rawAssetsBefore);

    const themeOnly = await repo.updateProjectSettings({
      projectId,
      expectedRevision: 2,
      artworkTheme: "dark",
    });
    expect(themeOnly.ok ? "ok" : `${themeOnly.error.code}: ${themeOnly.error.message}`).toBe("ok");
    if (!themeOnly.ok) return;
    expect(themeOnly.value.revision).toBe(3);
    expect(themeOnly.value.documentRevision).toBe(3);
    expect(themeOnly.value.title).toBe("Ustawienia źródła");
    expect(themeOnly.value.document.manifest.title).toBe("Ustawienia źródła");
    expect(themeOnly.value.document.manifest.artwork_theme).toBe("dark");
    expect(themeOnly.value.document.manifest.project_id.value).toBe(projectId);
    expect(themeOnly.value.document.manifest.document_id.value).toBe("doc-settings");
    expect(themeOnly.value.history).not.toBeNull();
    expect(themeOnly.value.namedPoints).toMatchObject([
      { id: "point-settings", name: "Widok ustawień", revision: 2 },
    ]);
    expect(themeOnly.value.document.manifest.pages[0]!.nodes[0]).toMatchObject({
      id: parseId("settings-node"),
      name: "Treść ustawień",
      asset_ref: sourceSha,
    });
    expect(idbEnv.readRawStoreKeys(DB, "assets").sort()).toEqual(rawAssetsBefore);

    const journalAfterTheme = idbEnv.readRawRecord(DB, "journal", projectId) as StoredJournalRecord;
    expect(journalAfterTheme).toMatchObject({
      baseStorageRevision: 1,
      baseDocumentRevision: 1,
      storageRevision: 3,
    });
    expect(journalAfterTheme.entries).toHaveLength(2);
    expect(journalAfterTheme.entries[0]).toMatchObject({
      order: 1,
      baseRevision: 1,
      resultRevision: 2,
    });
    expect(journalAfterTheme.entries[1]).toMatchObject({
      order: 2,
      baseRevision: 2,
      resultRevision: 3,
    });
    const replayedTheme = await replayJournalRecord(journalAfterTheme, projectId);
    expect(replayedTheme.ok).toBe(true);
    if (!replayedTheme.ok) return;
    expect(replayedTheme.value.corruptTail).toBe(false);
    expect(replayedTheme.value.validEntries).toBe(2);
    const projectAfterTheme = idbEnv.readRawRecord(DB, "projects", projectId) as {
      documentJson: string;
    };
    expect(toJson(replayedTheme.value.document)).toBe(projectAfterTheme.documentJson);

    const combined = await repo.updateProjectSettings({
      projectId,
      expectedRevision: 3,
      title: "  Nowa nazwa projektu  ",
      artworkTheme: "light",
    });
    expect(combined.ok ? "ok" : `${combined.error.code}: ${combined.error.message}`).toBe("ok");
    if (!combined.ok) return;
    expect(combined.value.revision).toBe(4);
    expect(combined.value.documentRevision).toBe(4);
    expect(combined.value.title).toBe("Nowa nazwa projektu");
    expect(combined.value.document.manifest.title).toBe("Nowa nazwa projektu");
    expect(combined.value.document.manifest.artwork_theme).toBe("light");
    expect(combined.value.namedPoints).toMatchObject([
      { id: "point-settings", name: "Widok ustawień", revision: 2 },
    ]);
    expect(idbEnv.readRawStoreKeys(DB, "assets").sort()).toEqual(rawAssetsBefore);

    const projectAfterCombined = idbEnv.readRawRecord(DB, "projects", projectId) as {
      documentJson: string;
    };
    const journalAfterCombined = idbEnv.readRawRecord(
      DB,
      "journal",
      projectId,
    ) as StoredJournalRecord;
    expect(journalAfterCombined).toMatchObject({
      storageRevision: 4,
      baseStorageRevision: 4,
      baseDocumentRevision: 4,
      entries: [],
    });
    expect(journalAfterCombined.baseDocumentJson).toBe(projectAfterCombined.documentJson);
    const replayedCombined = await replayJournalRecord(journalAfterCombined, projectId);
    expect(replayedCombined.ok).toBe(true);
    if (!replayedCombined.ok) return;
    expect(replayedCombined.value.corruptTail).toBe(false);
    expect(replayedCombined.value.validEntries).toBe(0);
    expect(toJson(replayedCombined.value.document)).toBe(projectAfterCombined.documentJson);

    const reopened = await repo.reopen(projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.title).toBe("Nowa nazwa projektu");
    expect(reopened.value.document.manifest.artwork_theme).toBe("light");
    expect(reopened.value.journal).toEqual({
      baseDocumentRevision: 4,
      baseStorageRevision: 4,
      entryCount: 0,
      discardedEntries: 0,
      replayed: true,
      lastOrder: null,
    });
  });

  it("duplicates project settings independently and keeps source settings and assets intact", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-settings-duplicate");
    const sourceId = "proj-settings-source";
    const copyId = "proj-settings-copy";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId: sourceId,
      documentId: "doc-settings-source",
      title: "Źródło ustawień",
      initialAssets: [svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" })],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const imageNode = makeRectNode("settings-duplicate-image", "Obraz źródła");
    imageNode.asset_ref = sourceSha;
    expect(
      store.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "CreateNode", node: imageNode }],
      }).ok,
    ).toBe(true);
    expect(
      (await repo.commit({ projectId: sourceId, expectedRevision: 1, document: store.getDocument() })).ok,
    ).toBe(true);
    const sourceSettings = await repo.updateProjectSettings({
      projectId: sourceId,
      expectedRevision: 2,
      title: "Źródło ciemne",
      artworkTheme: "dark",
    });
    expect(sourceSettings.ok).toBe(true);
    if (!sourceSettings.ok) return;
    expect(sourceSettings.value.revision).toBe(3);
    expect(sourceSettings.value.document.manifest.artwork_theme).toBe("dark");

    const rawSourceProject = idbEnv.readRawRecord(DB, "projects", sourceId);
    const rawSourceAssets = idbEnv
      .readRawStoreKeys(DB, "assets")
      .filter((key) => key.startsWith(`${sourceId}:`))
      .sort()
      .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)]);

    const duplicated = await repo.duplicateProject({
      projectId: sourceId,
      expectedRevision: 3,
      newProjectId: copyId,
      newDocumentId: "doc-settings-copy",
    });
    expect(duplicated.ok ? "ok" : `${duplicated.error.code}: ${duplicated.error.message}`).toBe("ok");
    if (!duplicated.ok) return;
    const copy = duplicated.value.project;
    expect(copy.projectId).toBe(copyId);
    expect(copy.documentId).toBe("doc-settings-copy");
    expect(copy.title).toBe("Źródło ciemne (kopia)");
    expect(copy.document.manifest.artwork_theme).toBe("dark");
    expect(copy.revision).toBe(1);
    expect(copy.documentRevision).toBe(1);
    expect(copy.history).toBeNull();
    expect(copy.journal).toBeNull();
    expect(copy.document.manifest.project_id.value).toBe(copyId);
    expect(idbEnv.readRawRecord(DB, "projects", sourceId)).toEqual(rawSourceProject);
    expect(
      idbEnv
        .readRawStoreKeys(DB, "assets")
        .filter((key) => key.startsWith(`${sourceId}:`))
        .sort()
        .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)]),
    ).toEqual(rawSourceAssets);

    const copySettings = await repo.updateProjectSettings({
      projectId: copyId,
      expectedRevision: 1,
      title: "Kopia jasna",
      artworkTheme: "light",
    });
    expect(copySettings.ok ? "ok" : `${copySettings.error.code}: ${copySettings.error.message}`).toBe("ok");
    if (!copySettings.ok) return;
    expect(copySettings.value.title).toBe("Kopia jasna");
    expect(copySettings.value.document.manifest.artwork_theme).toBe("light");
    expect(copySettings.value.document.manifest.project_id.value).toBe(copyId);
    expect(copySettings.value.document.manifest.document_id.value).toBe("doc-settings-copy");
    const copyAssets = await repo.listProjectAssets(copyId);
    expect(copyAssets.ok).toBe(true);
    if (!copyAssets.ok) return;
    expect(copyAssets.value.assets).toHaveLength(1);
    expect(copyAssets.value.assets[0]!.projectId).toBe(copyId);
    expect(copyAssets.value.assets[0]!.sha256).toBe(sourceSha);
    expect(new TextDecoder().decode(copyAssets.value.assets[0]!.bytes)).toBe(SVG_MARK);
    expect(idbEnv.readRawStoreKeys(DB, "assets")).toContain(`${copyId}:${sourceSha}`);

    const sourceAfterCopyEdit = await repo.reopen(sourceId);
    expect(sourceAfterCopyEdit.ok).toBe(true);
    if (!sourceAfterCopyEdit.ok) return;
    expect(sourceAfterCopyEdit.value.title).toBe("Źródło ciemne");
    expect(sourceAfterCopyEdit.value.document.manifest.artwork_theme).toBe("dark");
    expect(sourceAfterCopyEdit.value.revision).toBe(3);
    expect(idbEnv.readRawRecord(DB, "projects", sourceId)).toEqual(rawSourceProject);
    expect(
      idbEnv
        .readRawStoreKeys(DB, "assets")
        .filter((key) => key.startsWith(`${sourceId}:`))
        .sort()
        .map((key) => [key, idbEnv.readRawRecord(DB, "assets", key)]),
    ).toEqual(rawSourceAssets);

    const copyJournal = idbEnv.readRawRecord(DB, "journal", copyId) as StoredJournalRecord;
    expect(copyJournal).toMatchObject({
      storageRevision: 2,
      baseStorageRevision: 2,
      baseDocumentRevision: 2,
      entries: [],
    });
    const replayedCopy = await replayJournalRecord(copyJournal, copyId);
    expect(replayedCopy.ok).toBe(true);
    if (!replayedCopy.ok) return;
    expect(replayedCopy.value.corruptTail).toBe(false);
    expect(toJson(replayedCopy.value.document)).toBe(
      (idbEnv.readRawRecord(DB, "projects", copyId) as { documentJson: string }).documentJson,
    );
  });

  it("preserves restored artwork theme through trash and occupied-name restore without touching the occupier", async () => {
    const { idbEnv, createRepo } = createHarness();
    const repo = createRepo("tab-settings-restore");
    const projectId = "proj-settings-restore";
    const occupierId = "proj-settings-occupier";
    const sourceSha = await sha256Hex(SVG_MARK);
    const created = await repo.createProject({
      projectId,
      documentId: "doc-settings-restore",
      title: "Wspólna nazwa",
      initialAssets: [svgDraft(SVG_MARK, { license: "CC0-1.0", source: "LayoutHero fixture" })],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = new DocumentStore({ document: created.value.document });
    const node = makeRectNode("settings-restore-node", "Treść z ciemnym motywem");
    node.asset_ref = sourceSha;
    const operations: Operation[] = [{ kind: "CreateNode", node }];
    expect(store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    const namedPoints: NamedPointSnapshot[] = [
      {
        id: "point-settings-restore",
        name: "Widok przed koszem",
        revision: 2,
        document: structuredClone(store.getDocument()),
        createdAt: "2026-12-18T10:00:00.000Z",
      },
    ];
    const committed = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: store.getDocument(),
      history: store.exportHistory(),
      namedPoints,
      journal: [
        {
          baseRevision: 1,
          operations,
          idempotencyKey: "settings-restore-edit",
          updatedAt: store.getDocument().manifest.updated_at,
        },
      ],
    });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    const themeSettings = await repo.updateProjectSettings({
      projectId,
      expectedRevision: 2,
      artworkTheme: "dark",
    });
    expect(themeSettings.ok).toBe(true);
    if (!themeSettings.ok) return;
    expect(themeSettings.value.revision).toBe(3);
    expect(themeSettings.value.document.manifest.artwork_theme).toBe("dark");

    const moved = await repo.moveProjectToTrash({ projectId, expectedRevision: 3 });
    expect(moved.ok).toBe(true);
    const occupier = await repo.createProject({
      projectId: occupierId,
      documentId: "doc-settings-occupier",
      title: "Wspólna nazwa",
    });
    expect(occupier.ok).toBe(true);
    if (!occupier.ok) return;
    const occupierRawBefore = idbEnv.readRawRecord(DB, "projects", occupierId);
    const occupierAssetsBefore = idbEnv
      .readRawStoreKeys(DB, "assets")
      .filter((key) => key.startsWith(`${occupierId}:`));

    const restored = await repo.restoreProjectFromTrash({
      projectId,
      expectedTrashRevision: 1,
    });
    expect(restored.ok ? "ok" : `${restored.error.code}: ${restored.error.message}`).toBe("ok");
    if (!restored.ok) return;
    expect(restored.value.titleAdjusted).toBe(true);
    expect(restored.value.project.title).toBe("Wspólna nazwa (przywrócony)");
    expect(restored.value.project.revision).toBe(4);
    expect(restored.value.project.documentRevision).toBe(4);
    expect(restored.value.project.document.manifest.title).toBe("Wspólna nazwa (przywrócony)");
    expect(restored.value.project.document.manifest.artwork_theme).toBe("dark");
    expect(restored.value.project.document.manifest.pages[0]!.nodes[0]).toMatchObject({
      id: parseId("settings-restore-node"),
      name: "Treść z ciemnym motywem",
      asset_ref: sourceSha,
    });
    expect(restored.value.project.namedPoints).toMatchObject([
      { id: "point-settings-restore", name: "Widok przed koszem", revision: 2 },
    ]);
    expect(restored.value.project.history).not.toBeNull();
    expect(restored.value.project.journal).toEqual({
      baseDocumentRevision: 4,
      baseStorageRevision: 4,
      entryCount: 0,
      discardedEntries: 0,
      replayed: true,
      lastOrder: null,
    });
    const projectAfterRestore = idbEnv.readRawRecord(DB, "projects", projectId) as {
      documentJson: string;
    };
    const journalAfterRestore = idbEnv.readRawRecord(
      DB,
      "journal",
      projectId,
    ) as StoredJournalRecord;
    expect(journalAfterRestore).toMatchObject({
      storageRevision: 4,
      baseStorageRevision: 4,
      baseDocumentRevision: 4,
      entries: [],
    });
    expect(journalAfterRestore.baseDocumentJson).toBe(projectAfterRestore.documentJson);
    const replayedRestore = await replayJournalRecord(journalAfterRestore, projectId);
    expect(replayedRestore.ok).toBe(true);
    if (!replayedRestore.ok) return;
    expect(replayedRestore.value.corruptTail).toBe(false);
    expect(toJson(replayedRestore.value.document)).toBe(projectAfterRestore.documentJson);
    expect(idbEnv.readRawStoreKeys(DB, "assets")).toContain(`${projectId}:${sourceSha}`);
    expect(idbEnv.readRawRecord(DB, "projects", occupierId)).toEqual(occupierRawBefore);
    expect(
      idbEnv
        .readRawStoreKeys(DB, "assets")
        .filter((key) => key.startsWith(`${occupierId}:`)),
    ).toEqual(occupierAssetsBefore);

    const occupierAfter = await repo.reopen(occupierId);
    expect(occupierAfter.ok).toBe(true);
    if (!occupierAfter.ok) return;
    expect(occupierAfter.value.title).toBe("Wspólna nazwa");
    expect(occupierAfter.value.document.manifest.artwork_theme).toBeUndefined();
    expect(occupierAfter.value.revision).toBe(1);

    const restoredReopened = await repo.reopen(projectId);
    expect(restoredReopened.ok).toBe(true);
    if (!restoredReopened.ok) return;
    expect(restoredReopened.value.title).toBe("Wspólna nazwa (przywrócony)");
    expect(restoredReopened.value.document.manifest.artwork_theme).toBe("dark");
    const restoredAssets = await repo.listProjectAssets(projectId);
    expect(restoredAssets.ok).toBe(true);
    if (!restoredAssets.ok) return;
    expect(restoredAssets.value.assets).toHaveLength(1);
    expect(restoredAssets.value.assets[0]!.sha256).toBe(sourceSha);
  });
});

// Ensure class type export works cleanly without lint issues.
const _typeCheckRepoRef: typeof IndexedDbCheckpointRepository | undefined = undefined;
const _typeCheckSessionRef: typeof ProjectStorageSession | undefined = undefined;
void _typeCheckRepoRef;
void _typeCheckSessionRef;
