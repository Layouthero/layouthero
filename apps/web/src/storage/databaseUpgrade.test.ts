/**
 * @vitest-environment jsdom
 *
 * A4: raising the database keeps every project as it was, is told once, and copies of all projects can be taken.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex, unpackArchiveBytes } from "@layouthero/core";
import { createBlankDocument, createCheckpointRepository, DEFAULT_DB_NAME, validateAndSerializeDocument, type IndexedDbCheckpointRepository } from "./index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { collectProjectCopies, downloadProjectCopies } from "../editor/allProjectsDownload.ts";
import { readZip } from "../export/zip.ts";
import { grid4Png } from "../test/pngFixture.ts";
import { dismissStorageUpgrade, storageUpgradePending } from "./upgradeNotice.ts";

const AT = "2026-12-01T10:00:00.000Z";
let env: MockIndexedDbEnvironment;
let sha = "";
beforeEach(async () => {
  window.localStorage.clear();
  env = new MockIndexedDbEnvironment();
  sha = await sha256Hex(grid4Png());
});

const createRepo = (): IndexedDbCheckpointRepository =>
  createCheckpointRepository({ tabId: "tab-a4", indexedDB: env.factory, broadcastChannelFactory: createMockBroadcastChannelBus() });

/** A database exactly as version 5 (the app on `main`) leaves it. */
async function seedVersion5(titles: readonly string[]): Promise<Array<Record<string, unknown>>> {
  const request = env.factory.open(DEFAULT_DB_NAME, 5);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("projects", { keyPath: "projectId" }).createIndex("updatedAt", "updatedAt", { unique: false });
      database.createObjectStore("checkpoints", { keyPath: "checkpointKey" }).createIndex("projectId", "projectId", { unique: false });
      database.createObjectStore("assets", { keyPath: "assetKey" }).createIndex("projectId", "projectId", { unique: false });
      database.createObjectStore("history", { keyPath: "historyKey" });
      database.createObjectStore("journal", { keyPath: "journalKey" });
      database.createObjectStore("trash", { keyPath: "projectId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const rows = titles.map((title, index) => {
    const blank = createBlankDocument({ projectId: `proj-${index}`, documentId: `doc-${index}`, title }, new Date(AT));
    if (!blank.ok) throw blank.error;
    const document = blank.value;
    const serialized = validateAndSerializeDocument(document);
    if (!serialized.ok) throw serialized.error;
    return {
      schemaVersion: 1, projectId: `proj-${index}`, documentId: document.manifest.document_id.value, title, formatVersion: 1, storageRevision: 1,
      documentRevision: document.manifest.revision, documentJson: serialized.value.json, writerTabId: "old", createdAt: AT, updatedAt: AT,
    };
  });
  if (rows.length === 0) {
    db.close();
    return rows;
  }
  const tx = db.transaction(["projects", "assets"], "readwrite");
  for (const row of rows) tx.objectStore("projects").put(row);
  const bytes = grid4Png();
  tx.objectStore("assets").put({ schemaVersion: 1, assetKey: `proj-0:${sha}`, projectId: "proj-0", sha256: sha, mimeType: "image/png", byteSize: bytes.byteLength, width: 4, height: 4, license: null, source: null, bytes, createdAt: AT, updatedAt: AT });
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return rows;
}

describe("the database of an older app", () => {
  it("keeps every project as it was, and the person is told once", async () => {
    const rows = await seedVersion5(["Sklep", "Sklep"]);
    const repo = createRepo();
    const listed = await repo.listProjects();
    expect(listed.ok && listed.value.map((entry) => entry.title)).toEqual(["Sklep", "Sklep"]);
    const db = await repo.openDatabase();
    if (!db.ok) throw db.error;
    const stored = await new Promise((resolve) => {
      const request = db.value.transaction(["projects"], "readonly").objectStore("projects").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    expect(stored).toEqual(rows);
    await vi.waitFor(() => expect(storageUpgradePending()).toBe(true));
    await repo.close();

    dismissStorageUpgrade();
    const again = createRepo();
    await again.listProjects();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(storageUpgradePending()).toBe(false);
  });

  it("says nothing in a new browser or when there was no project", async () => {
    await createRepo().listProjects();
    env = new MockIndexedDbEnvironment();
    await seedVersion5([]);
    await createRepo().listProjects();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(storageUpgradePending()).toBe(false);
  });

  it("gives one file with a copy of every project and its images", async () => {
    await seedVersion5(["Sklep", "Sklep", "Zażółć"]);
    const copies = await collectProjectCopies(createRepo());
    if (!copies.ok) throw copies.error;
    expect(copies.value.failed).toEqual([]);
    expect(copies.value.entries.map((entry) => entry.path).sort()).toEqual(["Sklep-2.lhproj", "Sklep.lhproj", "Zażółć.lhproj"]);
    const archives = await Promise.all(copies.value.entries.map((entry) => unpackArchiveBytes(entry.bytes)));
    expect(archives.every((archive) => archive.ok)).toBe(true);
    expect(archives.flatMap((archive) => Object.keys(archive.archive?.assets ?? {}))).toEqual([sha]);
  });

  it("names a project that has no copy and still saves the others", async () => {
    await seedVersion5(["Dobry", "Zepsuty"]);
    const repo = createRepo();
    const open = repo.open.bind(repo);
    vi.spyOn(repo, "open").mockImplementation((id) => (id === "proj-1" ? Promise.resolve({ ok: false, error: { code: "CORRUPTED_DATA" } }) as never : open(id)));
    const blobs: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => (blobs.push(blob), "blob:x"), revokeObjectURL: () => {} }));
    const done = await downloadProjectCopies(repo, new Date(AT));
    expect(done).toEqual({ saved: 1, failed: ["Zepsuty"] });
    expect(readZip(new Uint8Array(await blobs[0]!.arrayBuffer())).map((entry) => entry.path)).toEqual(["Dobry.lhproj"]);
  });
});

describe("the database of a newer app", () => {
  it("is refused with a clear message and stays as it is", async () => {
    const request = env.factory.open(DEFAULT_DB_NAME, 99);
    await new Promise<void>((resolve) => {
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    const listed = await createRepo().listProjects();
    expect(listed.ok ? null : listed.error.code).toBe("DB_NEWER");
    expect(storageErrorMessage({ code: "DB_NEWER" })).toMatch(/nowsza wersja LayoutHero.*Nic nie zginęło/);
    const current = env.factory.open(DEFAULT_DB_NAME);
    await new Promise<void>((resolve) => {
      current.onsuccess = () => resolve();
    });
    expect((current.result as unknown as { version: number }).version).toBe(99);
  });
});
