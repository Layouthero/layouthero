// UX03: project library metadata (star, folder, last opened) and the IndexedDB v8 migration.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unpackArchiveBytes } from "@layouthero/core";
import {
  createBlankDocument,
  createCheckpointRepository,
  validateAndSerializeDocument,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import {
  LEGACY_LAST_CONTEXT_KEY,
  checkFolderName,
  initialMetaRecord,
  readLegacyLastOpened,
  resolveProjectMeta,
} from "./libraryMeta.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";
import { LAST_CONTEXT_STORAGE_KEY } from "../lastContext.ts";
import { buildExportBundle } from "../export/exportBundle.ts";

const DB_NAME = "layouthero-ux03-library";
const IDS = ["proj-a", "proj-b", "proj-c"] as const;
const UPDATED = {
  "proj-a": "2026-12-01T10:00:00.000Z",
  "proj-b": "2026-12-02T10:00:00.000Z",
  "proj-c": "2026-12-03T10:00:00.000Z",
} as const;

function createRepo(env: MockIndexedDbEnvironment, tabId = "tab-ux03"): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: DB_NAME,
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 20, 12, 0, tick++)),
  });
}

/** A database exactly as version 7 left it: the v7 stores, three projects, no library stores. */
async function seedVersion7(env: MockIndexedDbEnvironment): Promise<void> {
  const request = env.factory.open(DB_NAME, 7);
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
      database.createObjectStore("briefs", { keyPath: "projectId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["projects"], "readwrite");
    for (const id of IDS) {
      const blank = createBlankDocument({ title: `Projekt ${id}`, projectId: id, documentId: `doc-${id}` }, new Date(Date.UTC(2026, 11, 1)));
      if (!blank.ok) throw new Error(blank.error.message);
      const serialized = validateAndSerializeDocument(blank.value, id);
      if (!serialized.ok) throw new Error(serialized.error.message);
      tx.objectStore("projects").put({
        schemaVersion: 1,
        projectId: id,
        documentId: `doc-${id}`,
        title: `Projekt ${id}`,
        formatVersion: blank.value.manifest.format_version,
        storageRevision: 3,
        documentRevision: blank.value.manifest.revision,
        documentJson: serialized.value.json,
        writerTabId: "tab-v7",
        createdAt: "2026-12-01T09:00:00.000Z",
        updatedAt: UPDATED[id],
      });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("seed failed"));
    tx.onabort = () => reject(tx.error ?? new Error("seed aborted"));
  });
  db.close();
}

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("IndexedDB v8 migration: project library metadata", () => {
  it("gives every v7 project starred=false, folderId=null and lastOpenedAt from old data, else updatedAt", async () => {
    const env = new MockIndexedDbEnvironment();
    await seedVersion7(env);
    // The only "last visited" data v7 had: the per-device last context (ms epoch).
    const visited = Date.UTC(2026, 11, 10, 8, 30, 0);
    localStorage.setItem(
      LAST_CONTEXT_STORAGE_KEY,
      JSON.stringify({ "proj-a": { stage: "design", updatedAt: visited }, "proj-zzz": { stage: "plan", updatedAt: visited } }),
    );
    const before = Object.fromEntries(IDS.map((id) => [id, env.readRawRecord(DB_NAME, "projects", id)]));

    const repo = createRepo(env);
    const listed = await repo.listProjects();
    expect(listed.ok && listed.value.map((summary) => summary.projectId).sort()).toEqual([...IDS]);

    expect(env.readRawRecord(DB_NAME, "projectMeta", "proj-a")).toEqual({
      schemaVersion: 1,
      projectId: "proj-a",
      starred: false,
      folderId: null,
      lastOpenedAt: new Date(visited).toISOString(),
    });
    for (const id of ["proj-b", "proj-c"] as const) {
      expect(env.readRawRecord(DB_NAME, "projectMeta", id)).toEqual({
        schemaVersion: 1,
        projectId: id,
        starred: false,
        folderId: null,
        lastOpenedAt: UPDATED[id],
      });
    }
    expect(env.readRawStoreKeys(DB_NAME, "projectMeta").sort()).toEqual([...IDS]);
    expect(env.readRawStoreKeys(DB_NAME, "folders")).toEqual([]);
    // The project records, and so documents and `.lhproj` content, are untouched by the migration.
    for (const id of IDS) expect(env.readRawRecord(DB_NAME, "projects", id)).toEqual(before[id]);
    await repo.close();
  });

  it("is idempotent: reopening and re-running it never resets a star, a folder or a time", async () => {
    const env = new MockIndexedDbEnvironment();
    await seedVersion7(env);
    const first = createRepo(env, "tab-1");
    expect((await first.listLibrary()).ok).toBe(true);
    const folder = await first.createFolder("Klienci");
    if (!folder.ok) throw new Error(folder.error.message);
    expect((await first.setProjectStarred("proj-b", true)).ok).toBe(true);
    expect((await first.setProjectFolder("proj-c", folder.value.id)).ok).toBe(true);
    const snapshot = await first.listLibrary();
    await first.close();

    // Reopen at the same version, and run the backfill again by hand: both must change nothing.
    const second = createRepo(env, "tab-2");
    expect(await second.listLibrary()).toEqual(snapshot);
    const dbRes = await (second as unknown as { openDatabase(): Promise<{ ok: true; value: IDBDatabase }> }).openDatabase();
    const backfill = (second as unknown as { backfillProjectMeta(db: IDBDatabase): Promise<void> }).backfillProjectMeta.bind(second);
    await backfill(dbRes.value);
    await backfill(dbRes.value);
    expect(await second.listLibrary()).toEqual(snapshot);
    await second.close();
  });

  it("falls back to updatedAt when the old data is missing or unreadable", () => {
    expect(readLegacyLastOpened(null).size).toBe(0);
    const broken = { getItem: () => "{not json" };
    expect(readLegacyLastOpened(broken).size).toBe(0);
    const bad = { getItem: () => JSON.stringify({ x: { updatedAt: "yesterday" }, y: { updatedAt: -5 }, z: 7 }) };
    expect(readLegacyLastOpened(bad).size).toBe(0);
    expect(initialMetaRecord({ projectId: "p", updatedAt: "2026-12-05T00:00:00.000Z" }, new Map())).toMatchObject({
      starred: false,
      folderId: null,
      lastOpenedAt: "2026-12-05T00:00:00.000Z",
    });
  });

  it("reads the same localStorage key the app writes", () => {
    expect(LEGACY_LAST_CONTEXT_KEY).toBe(LAST_CONTEXT_STORAGE_KEY);
  });

  it("a database that was never version 7 starts with the stores and no rows", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const library = await repo.listLibrary();
    expect(library).toEqual({ ok: true, value: { meta: {}, folders: [] } });
    await repo.close();
  });
});

describe("library operations", () => {
  async function setup() {
    const env = new MockIndexedDbEnvironment();
    await seedVersion7(env);
    return { env, repo: createRepo(env) };
  }

  it("stars, folders and last opened persist across a reopen", async () => {
    const { env, repo } = await setup();
    const folder = await repo.createFolder("  Klienci  ");
    if (!folder.ok) throw new Error(folder.error.message);
    expect(folder.value.name).toBe("Klienci");
    expect(await repo.setProjectStarred("proj-a", true)).toMatchObject({ ok: true, value: { starred: true } });
    expect(await repo.setProjectFolder("proj-a", folder.value.id)).toMatchObject({ ok: true, value: { folderId: folder.value.id } });
    const opened = await repo.markProjectOpened("proj-b", new Date(Date.UTC(2026, 11, 25)));
    expect(opened).toMatchObject({ ok: true, value: { lastOpenedAt: "2026-12-25T00:00:00.000Z" } });
    await repo.close();

    const again = createRepo(env, "tab-again");
    const library = await again.listLibrary();
    if (!library.ok) throw new Error(library.error.message);
    expect(library.value.folders.map((item) => item.name)).toEqual(["Klienci"]);
    expect(library.value.meta["proj-a"]).toMatchObject({ starred: true, folderId: folder.value.id });
    expect(library.value.meta["proj-b"]?.lastOpenedAt).toBe("2026-12-25T00:00:00.000Z");
    // Setting library data never touches the project record (revision, updatedAt).
    const project = await again.open("proj-a");
    expect(project.ok && project.value.revision).toBe(3);
    expect(project.ok && project.value.updatedAt).toBe(UPDATED["proj-a"]);
    await again.close();
  });

  it("deleting a folder returns its projects to no folder and deletes none", async () => {
    const { repo } = await setup();
    const keep = await repo.createFolder("Zostaje");
    const gone = await repo.createFolder("Do usunięcia");
    if (!keep.ok || !gone.ok) throw new Error("folder");
    await repo.setProjectFolder("proj-a", gone.value.id);
    await repo.setProjectFolder("proj-b", gone.value.id);
    await repo.setProjectFolder("proj-c", keep.value.id);
    await repo.setProjectStarred("proj-a", true);

    const deleted = await repo.deleteFolder(gone.value.id);
    expect(deleted).toEqual({ ok: true, value: { folderId: gone.value.id, movedProjects: 2 } });
    const library = await repo.listLibrary();
    if (!library.ok) throw new Error("library");
    expect(library.value.folders.map((item) => item.name)).toEqual(["Zostaje"]);
    expect(library.value.meta["proj-a"]).toMatchObject({ folderId: null, starred: true });
    expect(library.value.meta["proj-b"]?.folderId).toBeNull();
    expect(library.value.meta["proj-c"]?.folderId).toBe(keep.value.id);
    const projects = await repo.listProjects();
    expect(projects.ok && projects.value.length).toBe(3);
    expect((await repo.deleteFolder(gone.value.id)).ok).toBe(false);
  });

  it("validates folder names and targets", async () => {
    const { repo } = await setup();
    const a = await repo.createFolder("Klienci");
    if (!a.ok) throw new Error("folder");
    for (const name of ["", "   ", "x".repeat(65), "klienci", " KLIENCI "]) {
      const refused = await repo.createFolder(name);
      expect(refused.ok, name).toBe(false);
      expect(!refused.ok && refused.error.code).toBe("VALIDATION");
    }
    const b = await repo.createFolder("Wewnętrzne");
    if (!b.ok) throw new Error("folder");
    expect((await repo.renameFolder(b.value.id, "Klienci")).ok).toBe(false);
    expect(await repo.renameFolder(b.value.id, "Wewnętrzne 2")).toMatchObject({ ok: true, value: { name: "Wewnętrzne 2" } });
    expect(await repo.renameFolder(a.value.id, "klienci")).toMatchObject({ ok: true, value: { name: "klienci" } });
    expect(await repo.setProjectFolder("proj-a", "no-such-folder")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await repo.setProjectStarred("no-such-project", true)).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(a.value.order).toBe(0);
    expect(b.value.order).toBe(1);
  });

  it("a trashed project keeps its star and folder on restore, and a permanent delete removes the row", async () => {
    const { env, repo } = await setup();
    const folder = await repo.createFolder("Klienci");
    if (!folder.ok) throw new Error("folder");
    await repo.setProjectStarred("proj-a", true);
    await repo.setProjectFolder("proj-a", folder.value.id);
    const summary = await repo.listProjects();
    const revision = summary.ok ? summary.value.find((item) => item.projectId === "proj-a")!.revision : 0;
    expect((await repo.moveProjectToTrash({ projectId: "proj-a", expectedRevision: revision })).ok).toBe(true);
    expect(env.readRawRecord(DB_NAME, "projectMeta", "proj-a")).toMatchObject({ starred: true, folderId: folder.value.id });

    const trash = await repo.listTrash();
    if (!trash.ok) throw new Error("trash");
    const restored = await repo.restoreProjectFromTrash({ projectId: "proj-a", expectedTrashRevision: trash.value[0]!.trashRevision });
    expect(restored.ok).toBe(true);
    const library = await repo.listLibrary();
    expect(library.ok && library.value.meta["proj-a"]).toMatchObject({ starred: true, folderId: folder.value.id });

    const again = await repo.listProjects();
    const revision2 = again.ok ? again.value.find((item) => item.projectId === "proj-a")!.revision : 0;
    await repo.moveProjectToTrash({ projectId: "proj-a", expectedRevision: revision2 });
    const trash2 = await repo.listTrash();
    if (!trash2.ok) throw new Error("trash");
    expect((await repo.deleteTrashedProject({ projectId: "proj-a", expectedTrashRevision: trash2.value[0]!.trashRevision })).ok).toBe(true);
    expect(env.readRawRecord(DB_NAME, "projectMeta", "proj-a")).toBeUndefined();
  });
});

describe("library metadata is app-local: exports and imports carry none of it", () => {
  it("a recovery export and a .lhproj export contain no star, folder or last-opened data", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env);
    const created = await repo.createProject({ projectId: "proj-export", documentId: "doc-export", title: "Eksport" });
    if (!created.ok) throw new Error(created.error.message);
    const folder = await repo.createFolder("Tajny folder klienta");
    if (!folder.ok) throw new Error("folder");
    await repo.setProjectStarred("proj-export", true);
    await repo.setProjectFolder("proj-export", folder.value.id);
    await repo.markProjectOpened("proj-export", new Date(Date.UTC(2031, 0, 2, 3, 4, 5)));

    const forbidden = ["starred", "folderId", "lastOpenedAt", "Tajny folder klienta", "projectMeta", "2031-01-02"];
    const backup = await repo.exportBackup({ projectId: "proj-export" });
    if (!backup.ok) throw new Error(backup.error.message);
    for (const word of forbidden) expect(backup.value.json, word).not.toContain(word);

    const opened = await repo.open("proj-export");
    if (!opened.ok) throw new Error("open");
    const bundle = await buildExportBundle(opened.value.document, {});
    if (!bundle.ok) throw new Error(String(bundle.error));
    const file = bundle.value.files.find((entry) => entry.kind === "lhproj");
    const unpacked = await unpackArchiveBytes(file!.bytes!);
    expect(unpacked.errors).toEqual([]);
    const archiveText = JSON.stringify(unpacked.archive);
    for (const word of forbidden) expect(archiveText, word).not.toContain(word);

    // Importing an archive into a library that has folders and stars yields a plain project.
    const imported = await repo.importProjectArchive({ bytes: file!.bytes! });
    if (!imported.ok) throw new Error(imported.error.message);
    const library = await repo.listLibrary();
    expect(library.ok && library.value.meta[imported.value.projectId]).toBeUndefined();
    await repo.close();
  });
});

describe("library helpers", () => {
  it("resolves a missing row, or a row whose folder is gone, to the defaults", () => {
    const project = { projectId: "p", updatedAt: "2026-12-05T00:00:00.000Z" };
    expect(resolveProjectMeta(project, undefined, new Set())).toEqual({ starred: false, folderId: null, lastOpenedAt: project.updatedAt });
    const row = { schemaVersion: 1 as const, projectId: "p", starred: true, folderId: "f1", lastOpenedAt: "2026-12-09T00:00:00.000Z" };
    expect(resolveProjectMeta(project, row, new Set(["f1"]))).toEqual({ starred: true, folderId: "f1", lastOpenedAt: row.lastOpenedAt });
    expect(resolveProjectMeta(project, row, new Set())).toMatchObject({ starred: true, folderId: null });
  });

  it("checks folder names: trimmed, 1..64 characters, unique case-insensitively", () => {
    const folders = [{ id: "1", name: "Klienci", createdAt: "x", order: 0 }];
    expect(checkFolderName("  Nowy   folder ", folders)).toEqual({ ok: true, name: "Nowy folder" });
    expect(checkFolderName("", folders)).toEqual({ ok: false, reason: "empty" });
    expect(checkFolderName("x".repeat(65), folders)).toEqual({ ok: false, reason: "too-long" });
    expect(checkFolderName("KLIENCI", folders)).toEqual({ ok: false, reason: "taken" });
    expect(checkFolderName("KLIENCI", folders, "1")).toEqual({ ok: true, name: "KLIENCI" });
  });
});
