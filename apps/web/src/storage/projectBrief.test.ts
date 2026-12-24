// D21: the project brief is stored in the project (IndexedDB v7) and travels with it.
import { describe, expect, it } from "vitest";
import {
  BRIEF_SCHEMA,
  addRequirement,
  createEmptyBrief,
  packArchive,
  type BriefDocument,
} from "@layouthero/core";
import {
  createCheckpointRepository,
  createProjectSession,
  createBlankDocument,
  loadProjectBrief,
  validateAndSerializeDocument,
  legacyBriefStorageKey,
  type BriefStorage,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import { createTemporaryRepository } from "./temporaryRepository.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";

const DB_NAME = "layouthero-d21-brief";

function createRepo(env: MockIndexedDbEnvironment, tabId = "tab-d21"): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: DB_NAME,
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 20, 12, 0, tick++)),
  });
}

function sampleBrief(title = "Projekt"): BriefDocument {
  return addRequirement(createEmptyBrief(title), {
    title: "Brief w projekcie",
    priority: "must",
    acceptance: "Po ponownym otwarciu brief jest taki sam",
  });
}

async function createProject(repo: IndexedDbCheckpointRepository, projectId: string, title = "Projekt") {
  const created = await repo.createProject({ projectId, documentId: `doc-${projectId}`, title });
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

function memoryStorage(initial: Record<string, string> = {}): Storage & { dump(): Record<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem: (key: string, value: string) => void data.set(key, value),
    dump: () => Object.fromEntries(data),
  };
}

function sessionFor(repo: IndexedDbCheckpointRepository, project: Awaited<ReturnType<typeof createProject>>) {
  return createProjectSession({
    repository: repo,
    projectId: project.projectId,
    initialProject: project,
    autosaveDebounceMs: 0,
  });
}

describe("project brief storage (D21)", () => {
  it("saves and loads a brief per project, with a revision guard", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    await createProject(repo, "proj-a");
    await createProject(repo, "proj-b");

    const none = await repo.getProjectBrief("proj-a");
    expect(none).toEqual({ ok: true, value: null });

    const brief = sampleBrief();
    const first = await repo.putProjectBrief({ projectId: "proj-a", brief, expectedRevision: null });
    expect(first.ok && first.value.revision).toBe(1);

    const loaded = await repo.getProjectBrief("proj-a");
    expect(loaded.ok && loaded.value?.brief).toEqual(brief);
    expect((await repo.getProjectBrief("proj-b")).ok).toBe(true);
    expect(await repo.getProjectBrief("proj-b")).toEqual({ ok: true, value: null });

    const stale = await repo.putProjectBrief({ projectId: "proj-a", brief, expectedRevision: null });
    expect(!stale.ok && stale.error.code).toBe("REVISION_CONFLICT");
    const second = await repo.putProjectBrief({ projectId: "proj-a", brief, expectedRevision: 1 });
    expect(second.ok && second.value.revision).toBe(2);

    const missing = await repo.putProjectBrief({ projectId: "proj-missing", brief });
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    const invalid = await repo.putProjectBrief({ projectId: "proj-a", brief: { title: "no schema" } });
    expect(!invalid.ok && invalid.error.code).toBe("VALIDATION");
    await repo.close();
  });

  it("survives a reload: a new repository on the same database sees the brief", async () => {
    const env = new MockIndexedDbEnvironment();
    const first = createRepo(env, "tab-1");
    await createProject(first, "proj-reload");
    const brief = sampleBrief();
    expect((await first.putProjectBrief({ projectId: "proj-reload", brief })).ok).toBe(true);
    await first.close();

    const second = createRepo(env, "tab-2");
    const loaded = await second.getProjectBrief("proj-reload");
    expect(loaded.ok && loaded.value?.brief).toEqual(brief);
    await second.close();
  });

  it("upgrades a version 6 database: existing projects stay readable and briefs work", async () => {
    const env = new MockIndexedDbEnvironment();
    const blank = createBlankDocument({ title: "Stary projekt", projectId: "proj-v6", documentId: "doc-v6" }, new Date(Date.UTC(2026, 11, 1)));
    if (!blank.ok) throw new Error(blank.error.message);
    const serialized = validateAndSerializeDocument(blank.value, "proj-v6");
    if (!serialized.ok) throw new Error(serialized.error.message);

    const request = env.factory.open(DB_NAME, 6);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = () => {
        const database = request.result;
        const projects = database.createObjectStore("projects", { keyPath: "projectId" });
        projects.createIndex("updatedAt", "updatedAt", { unique: false });
        const checkpoints = database.createObjectStore("checkpoints", { keyPath: "checkpointKey" });
        checkpoints.createIndex("projectId", "projectId", { unique: false });
        const assets = database.createObjectStore("assets", { keyPath: "assetKey" });
        assets.createIndex("projectId", "projectId", { unique: false });
        database.createObjectStore("history", { keyPath: "historyKey" });
        database.createObjectStore("journal", { keyPath: "journalKey" });
        database.createObjectStore("trash", { keyPath: "projectId" });
        database.createObjectStore("assetBlobs", { keyPath: "sha256" });
        database.createObjectStore("assetRefs", { keyPath: "sha256" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("open failed"));
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["projects", "checkpoints"], "readwrite");
      tx.objectStore("projects").put({
        schemaVersion: 1,
        projectId: "proj-v6",
        documentId: "doc-v6",
        title: "Stary projekt",
        formatVersion: blank.value.manifest.format_version,
        storageRevision: 1,
        documentRevision: blank.value.manifest.revision,
        documentJson: serialized.value.json,
        writerTabId: "tab-v6",
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("seed failed"));
      tx.onabort = () => reject(tx.error ?? new Error("seed aborted"));
    });
    db.close();

    const repo = createRepo(env, "tab-v7");
    const listed = await repo.listProjects();
    expect(listed.ok && listed.value.map((p) => p.projectId)).toEqual(["proj-v6"]);
    const opened = await repo.open("proj-v6");
    expect(opened.ok && opened.value.title).toBe("Stary projekt");
    expect(await repo.getProjectBrief("proj-v6")).toEqual({ ok: true, value: null });
    const brief = sampleBrief("Stary projekt");
    expect((await repo.putProjectBrief({ projectId: "proj-v6", brief })).ok).toBe(true);
    const again = await repo.open("proj-v6");
    expect(again.ok && again.value.document.manifest.title).toBe("Stary projekt");
    const loaded = await repo.getProjectBrief("proj-v6");
    expect(loaded.ok && loaded.value?.brief).toEqual(brief);
    await repo.close();
  });
});

describe("localStorage → project migration (D21)", () => {
  async function setup() {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-mig", "Migracja");
    const session = sessionFor(repo, project);
    return { env, repo, session };
  }

  it("moves a legacy brief into the project and removes the key only after the write", async () => {
    const { repo, session } = await setup();
    const legacy = sampleBrief("Migracja");
    const storage = memoryStorage({ [legacyBriefStorageKey("proj-mig")]: JSON.stringify(legacy), other: "keep" });

    const loaded = await loadProjectBrief(session, "proj-mig", "Migracja", storage);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.brief).toEqual(legacy);
    expect(loaded.value.notice).toBeNull();
    expect(storage.dump()).toEqual({ other: "keep" });
    const stored = await repo.getProjectBrief("proj-mig");
    expect(stored.ok && stored.value?.brief).toEqual(legacy);
    await repo.close();
  });

  it("two loads at once (remount, second tab) end with one stored brief and no false failure", async () => {
    const { repo, session } = await setup();
    const legacy = sampleBrief("Migracja");
    const key = legacyBriefStorageKey("proj-mig");
    const storage = memoryStorage({ [key]: JSON.stringify(legacy) });
    const [first, second] = await Promise.all([
      loadProjectBrief(session, "proj-mig", "Migracja", storage),
      loadProjectBrief(session, "proj-mig", "Migracja", storage),
    ]);
    for (const loaded of [first, second]) {
      expect(loaded.ok && loaded.value.brief).toEqual(legacy);
      expect(loaded.ok && loaded.value.notice).toBeNull();
      expect(loaded.ok && loaded.value.revision).toBe(1);
    }
    expect(storage.getItem(key)).toBeNull();
    const stored = await repo.getProjectBrief("proj-mig");
    expect(stored.ok && stored.value?.revision).toBe(1);
    await repo.close();
  });

  it("keeps the key when the write fails and reports it", async () => {
    const { repo, session } = await setup();
    const legacy = sampleBrief("Migracja");
    const key = legacyBriefStorageKey("proj-mig");
    const storage = memoryStorage({ [key]: JSON.stringify(legacy) });
    const failing: BriefStorage = {
      loadBrief: () => session.loadBrief(),
      saveBrief: async () => ({
        ok: false,
        error: Object.assign(new Error("disk full"), { code: "QUOTA_EXCEEDED" }) as never,
      }),
    };
    const loaded = await loadProjectBrief(failing, "proj-mig", "Migracja", storage);
    expect(loaded.ok && loaded.value.notice?.kind).toBe("legacy-move-failed");
    expect(loaded.ok && loaded.value.brief).toEqual(legacy);
    expect(storage.getItem(key)).not.toBeNull();
    expect(await repo.getProjectBrief("proj-mig")).toEqual({ ok: true, value: null });
    await repo.close();
  });

  it("keeps the key and shows a notice for invalid JSON, starting from an empty brief", async () => {
    const { repo, session } = await setup();
    const key = legacyBriefStorageKey("proj-mig");
    const storage = memoryStorage({ [key]: "{not json" });
    const loaded = await loadProjectBrief(session, "proj-mig", "Migracja", storage);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.notice).toEqual({ kind: "legacy-invalid" });
    expect(loaded.value.brief.requirements).toEqual([]);
    expect(storage.getItem(key)).toBe("{not json");
    expect(await repo.getProjectBrief("proj-mig")).toEqual({ ok: true, value: null });

    const notABrief = memoryStorage({ [key]: JSON.stringify({ schema: "x" }) });
    const second = await loadProjectBrief(session, "proj-mig", "Migracja", notABrief);
    expect(second.ok && second.value.notice).toEqual({ kind: "legacy-invalid" });
    expect(notABrief.getItem(key)).not.toBeNull();
    await repo.close();
  });

  it("prefers the stored brief over a leftover key and never rewrites it", async () => {
    const { repo, session } = await setup();
    const stored = sampleBrief("Migracja");
    await repo.putProjectBrief({ projectId: "proj-mig", brief: stored });
    const key = legacyBriefStorageKey("proj-mig");
    const storage = memoryStorage({ [key]: JSON.stringify(createEmptyBrief("Stary")) });
    const loaded = await loadProjectBrief(session, "proj-mig", "Migracja", storage);
    expect(loaded.ok && loaded.value.brief).toEqual(stored);
    expect(loaded.ok && loaded.value.revision).toBe(1);
    expect(storage.getItem(key)).not.toBeNull();
    await repo.close();
  });

  it("starts empty when there is nothing to load", async () => {
    const { repo, session } = await setup();
    const loaded = await loadProjectBrief(session, "proj-mig", "Migracja", memoryStorage());
    expect(loaded.ok && loaded.value.brief.requirements).toEqual([]);
    expect(loaded.ok && loaded.value.revision).toBeNull();
    await repo.close();
  });

  it("reports a stored brief of an unknown schema as read-only instead of replacing it", async () => {
    const { repo, session } = await setup();
    const future = { schema: "layouthero-brief-v9", sections: ["x"] };
    expect((await repo.putProjectBrief({ projectId: "proj-mig", brief: future })).ok).toBe(true);
    const loaded = await loadProjectBrief(session, "proj-mig", "Migracja", memoryStorage());
    expect(loaded.ok && loaded.value.readOnly).toBe(true);
    expect(loaded.ok && loaded.value.notice).toEqual({ kind: "unsupported-schema", schema: "layouthero-brief-v9" });
    const stored = await repo.getProjectBrief("proj-mig");
    expect(stored.ok && stored.value?.brief).toEqual(future);
    await repo.close();
  });
});

describe("brief follows the project (D21)", () => {
  it("duplicates the brief with the project, independently", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const source = await createProject(repo, "proj-src");
    const brief = sampleBrief();
    await repo.putProjectBrief({ projectId: "proj-src", brief });

    const dup = await repo.duplicateProject({ projectId: "proj-src", expectedRevision: source.revision });
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    const copyId = dup.value.project.projectId;
    const copied = await repo.getProjectBrief(copyId);
    expect(copied.ok && copied.value?.brief).toEqual(brief);

    await repo.putProjectBrief({ projectId: copyId, brief: sampleBrief("Zmieniony") });
    const sourceAfter = await repo.getProjectBrief("proj-src");
    expect(sourceAfter.ok && sourceAfter.value?.brief).toEqual(brief);
    await repo.close();
  });

  it("carries the brief into a save-as-copy of the local document", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const source = await createProject(repo, "proj-stale");
    const brief = sampleBrief();
    await repo.putProjectBrief({ projectId: "proj-stale", brief });
    const session = sessionFor(repo, source);
    const copy = await session.saveLocalAsCopy("kopia lokalna");
    expect(copy.ok).toBe(true);
    if (!copy.ok) return;
    const copied = await repo.getProjectBrief(copy.value.project.projectId);
    expect(copied.ok && copied.value?.brief).toEqual(brief);
    await repo.close();
  });

  it("removes the brief with a permanently deleted project", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-del");
    await repo.putProjectBrief({ projectId: "proj-del", brief: sampleBrief() });
    const deleted = await repo.deleteProject({ projectId: "proj-del", expectedRevision: project.revision });
    expect(deleted.ok).toBe(true);
    expect(await repo.getProjectBrief("proj-del")).toEqual({ ok: true, value: null });
    await repo.close();
  });

  it("moves the brief to trash, brings it back on restore and drops it on permanent delete", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-trash");
    const brief = sampleBrief();
    await repo.putProjectBrief({ projectId: "proj-trash", brief });

    const trashed = await repo.moveProjectToTrash({ projectId: "proj-trash", expectedRevision: project.revision });
    expect(trashed.ok).toBe(true);
    expect(await repo.getProjectBrief("proj-trash")).toEqual({ ok: true, value: null });

    const restored = await repo.restoreProjectFromTrash({ projectId: "proj-trash" });
    expect(restored.ok).toBe(true);
    const back = await repo.getProjectBrief("proj-trash");
    expect(back.ok && back.value?.brief).toEqual(brief);

    const again = await repo.moveProjectToTrash({ projectId: "proj-trash" });
    expect(again.ok).toBe(true);
    const purged = await repo.deleteTrashedProject({ projectId: "proj-trash" });
    expect(purged.ok).toBe(true);
    expect(await repo.getProjectBrief("proj-trash")).toEqual({ ok: true, value: null });
    const trashList = await repo.listTrash();
    expect(trashList.ok && trashList.value).toEqual([]);
    await repo.close();
  });

  it("includes the brief in a recovery copy and restores it, as new project or over the existing one", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-rec");
    const brief = sampleBrief();
    await repo.putProjectBrief({ projectId: "proj-rec", brief });

    const backup = await repo.exportBackup({ projectId: "proj-rec" });
    expect(backup.ok).toBe(true);
    if (!backup.ok) return;
    expect(backup.value.bundle.brief).toEqual(brief);

    const asNew = await repo.importRecovery({
      bundleOrJson: backup.value.json,
      mode: "save_as_new",
      newProjectId: "proj-rec-copy",
      newDocumentId: "doc-rec-copy",
    });
    expect(asNew.ok).toBe(true);
    const copied = await repo.getProjectBrief("proj-rec-copy");
    expect(copied.ok && copied.value?.brief).toEqual(brief);

    await repo.putProjectBrief({ projectId: "proj-rec", brief: sampleBrief("Nowszy") });
    const restored = await repo.importRecovery({
      bundleOrJson: backup.value.json,
      mode: "restore_existing",
      expectedRevision: project.revision,
    });
    expect(restored.ok).toBe(true);
    const after = await repo.getProjectBrief("proj-rec");
    expect(after.ok && after.value?.brief).toEqual(brief);
    await repo.close();
  });

  it("restores an old recovery bundle without a brief and leaves the stored brief alone", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-rec-old");
    const backup = await repo.exportBackup({ projectId: "proj-rec-old" });
    expect(backup.ok && "brief" in backup.value.bundle).toBe(false);
    if (!backup.ok) return;
    const kept = sampleBrief();
    await repo.putProjectBrief({ projectId: "proj-rec-old", brief: kept });
    const restored = await repo.importRecovery({
      bundleOrJson: backup.value.json,
      mode: "restore_existing",
      expectedRevision: project.revision,
    });
    expect(restored.ok).toBe(true);
    const after = await repo.getProjectBrief("proj-rec-old");
    expect(after.ok && after.value?.brief).toEqual(kept);
    await repo.close();
  });
});

describe("brief in .lhproj archives (D21)", () => {
  async function archiveOf(repo: IndexedDbCheckpointRepository, projectId: string, brief?: unknown) {
    const opened = await repo.open(projectId);
    if (!opened.ok) throw new Error(opened.error.message);
    const packed = await packArchive({
      document: opened.value.document,
      assets: {},
      manifest: { assets: {} },
      ...(brief !== undefined ? { brief } : {}),
    });
    if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
    return packed.bytes;
  }

  it("round-trips an equal brief through export and import", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    await createProject(repo, "proj-arc");
    const brief = sampleBrief();
    await repo.putProjectBrief({ projectId: "proj-arc", brief });
    const stored = await repo.getProjectBrief("proj-arc");
    const bytes = await archiveOf(repo, "proj-arc", stored.ok ? stored.value?.brief : undefined);

    const other = createRepo(new MockIndexedDbEnvironment(), "tab-fresh");
    const imported = await other.importProjectArchive({ bytes });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.briefImport).toEqual({ schema: BRIEF_SCHEMA, supported: true });
    const loaded = await other.getProjectBrief(imported.value.projectId);
    expect(loaded.ok && loaded.value?.brief).toEqual(brief);
    await repo.close();
    await other.close();
  });

  it("imports an archive written before briefs existed with an empty brief", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    await createProject(repo, "proj-old");
    const bytes = await archiveOf(repo, "proj-old");
    const imported = await repo.importProjectArchive({ bytes });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.briefImport ?? null).toBeNull();
    const session = sessionFor(repo, imported.value);
    const loaded = await loadProjectBrief(session, imported.value.projectId, imported.value.title, memoryStorage());
    expect(loaded.ok && loaded.value.brief.requirements).toEqual([]);
    expect(loaded.ok && loaded.value.notice).toBeNull();
    await repo.close();
  });

  it("keeps a brief of a newer schema: document imports, brief is preserved verbatim and reported", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    await createProject(repo, "proj-future");
    const future = { schema: "layouthero-brief-v9", sections: [{ id: "s1", body: "from the future" }] };
    const bytes = await archiveOf(repo, "proj-future", future);

    const imported = await repo.importProjectArchive({ bytes });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.briefImport).toEqual({ schema: "layouthero-brief-v9", supported: false });
    const stored = await repo.getProjectBrief(imported.value.projectId);
    expect(stored.ok && stored.value?.brief).toEqual(future);

    // Exporting again keeps it.
    const reexport = await archiveOf(repo, imported.value.projectId, stored.ok ? stored.value?.brief : undefined);
    const again = await repo.importProjectArchive({ bytes: reexport });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    const storedAgain = await repo.getProjectBrief(again.value.projectId);
    expect(storedAgain.ok && storedAgain.value?.brief).toEqual(future);
    await repo.close();
  });
});

describe("brief save errors are visible (D21)", () => {
  it("raises the session save error when a brief write fails and clears it on the next success", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-err");
    const session = sessionFor(repo, project);
    const statuses: string[] = [];
    session.subscribe((state) => statuses.push(state.status));

    env.failNextPutWithQuota = true;
    const failed = await session.saveBrief(sampleBrief(), null);
    expect(failed.ok).toBe(false);
    expect(session.getState()?.status).toBe("error");
    expect(session.getState()?.lastError?.code).toBe("QUOTA_EXCEEDED");

    const ok = await session.saveBrief(sampleBrief(), null);
    expect(ok.ok).toBe(true);
    expect(session.getState()?.status).toBe("clean");
    expect(session.getState()?.lastError).toBeNull();
    expect(statuses).toContain("error");
    await repo.close();
  });
});

describe("leaving a project waits for in-flight brief writes", () => {
  it("whenBriefWritesSettled resolves only after the started write has committed", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-settle");
    const session = sessionFor(repo, project);

    const brief = sampleBrief();
    const write = session.saveBrief(brief, null);
    expect(session.hasPendingBriefWrite()).toBe(true);
    await session.whenBriefWritesSettled();
    expect(session.hasPendingBriefWrite()).toBe(false);
    // The write is committed by the time the wait resolves, so closing now cannot abort it.
    const stored = await repo.getProjectBrief(project.projectId);
    expect(stored.ok && stored.value?.brief).toEqual(brief);
    expect((await write).ok).toBe(true);
    await repo.close();
  });

  it("resolves immediately when nothing is pending, and never rejects on a failed write", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const project = await createProject(repo, "proj-settle-fail");
    const session = sessionFor(repo, project);
    await expect(session.whenBriefWritesSettled()).resolves.toBeUndefined();
    env.failNextPutWithQuota = true;
    void session.saveBrief(sampleBrief(), null);
    await expect(session.whenBriefWritesSettled()).resolves.toBeUndefined();
    expect(session.getState()?.status).toBe("error");
    await repo.close();
  });
});

describe("a brief given with a new project", () => {
  it("is stored with it in temporary mode too, and an unusable one creates no project", async () => {
    const repo = createTemporaryRepository();
    const brief = sampleBrief();
    const made = await repo.createProject({ title: "Tymczasowy", initialBrief: brief });
    if (!made.ok) throw new Error(made.error.message);
    const stored = await repo.getProjectBrief(made.value.projectId);
    expect(stored.ok && stored.value).toMatchObject({ revision: 1, brief });
    const before = await repo.listProjects();
    expect((await repo.createProject({ title: "Zły", initialBrief: { title: "no schema" } })).ok).toBe(false);
    expect(await repo.listProjects()).toEqual(before);
  });
});
