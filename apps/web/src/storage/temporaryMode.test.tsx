import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import {
  classifyIndexedDbError,
  describeStorageDetail,
  probeStorageCapabilities,
  STORAGE_DENIED_MESSAGE,
  STORAGE_DURABILITY_WARNING,
  STORAGE_RESTRICTED_WARNING,
  STORAGE_TEMP_MODE_NOTICE,
  type StorageCapabilityReport,
} from "./compatibility.ts";
import {
  StorageCapabilityStore,
  editingGate,
  type StorageCapabilityState,
} from "./storageCapabilityStore.ts";
import { pl } from "../i18n/index.ts";
import { StorageCompatibilityBanner, StorageEditingGate } from "../components/StorageCompatibilityBanner.tsx";
import {
  isTemporaryModeEnabled,
  setTemporaryModeEnabled,
  TEMPORARY_MODE_STORAGE_KEY,
} from "./temporaryMode.ts";
import {
  createTemporaryRepository,
  resetTemporaryRepositoryForTests,
} from "./temporaryRepository.ts";
import { createBlankDocument } from "./serialization.ts";
import {
  createCheckpointRepository,
  IndexedDbCheckpointRepository,
} from "./indexedDbRepository.ts";
import { setTemporaryModeEnabled as setTemp } from "./temporaryMode.ts";

function fakeIdbFactory(delayMs = 0): IDBFactory {
  return {
    open() {
      const request: Record<string, unknown> = {};
      const db = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => ({}),
        transaction: () => {
          const tx: Record<string, unknown> = {
            objectStore: () => ({ put: () => undefined }),
            error: null,
          };
          queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
          return tx;
        },
        close: () => undefined,
      };
      request.result = db;
      const answer = () => {
        (request.onupgradeneeded as (() => void) | undefined)?.();
        (request.onsuccess as (() => void) | undefined)?.();
      };
      if (delayMs > 0) setTimeout(answer, delayMs);
      else queueMicrotask(answer);
      return request;
    },
    deleteDatabase: () => ({}),
  } as unknown as IDBFactory;
}

describe("RS17 storage compatibility probe", () => {
  it("classifies IndexedDB access errors", () => {
    expect(classifyIndexedDbError(new DOMException("denied", "SecurityError"))).toBe("denied");
    expect(classifyIndexedDbError(new DOMException("quota", "QuotaExceededError"))).toBe("restricted");
    expect(classifyIndexedDbError(new Error("unknown failure"))).toBe("unavailable");
  });

  it("reports unavailable IndexedDB and offers a conscious temporary mode", async () => {
    const report = await probeStorageCapabilities({
      indexedDB: null,
      persisted: async () => false,
      now: () => "2026-12-19T00:00:00.000Z",
    });
    expect(report.indexedDb).toBe("unavailable");
    expect(report.temporaryModeAvailable).toBe(true);
    expect(report.warning).toBe(STORAGE_DENIED_MESSAGE);
    expect(report.checkedAt).toBe("2026-12-19T00:00:00.000Z");
  });

  it("reports denied IndexedDB when open throws a SecurityError", async () => {
    const deniedFactory = {
      open() {
        throw new DOMException("denied for RS17", "SecurityError");
      },
    } as unknown as IDBFactory;
    const report = await probeStorageCapabilities({ indexedDB: deniedFactory, persisted: async () => true });
    expect(report.indexedDb).toBe("denied");
    expect(report.temporaryModeAvailable).toBe(true);
    expect(report.warning).toBe(STORAGE_DENIED_MESSAGE);
    expect(describeStorageDetail(report, "pl")).toMatch(/Zapis w przeglądarce: zablokowany/);
  });

  it("reports restricted writes when the probe write raises QuotaExceededError", async () => {
    const quotaFactory = {
      open() {
        throw new DOMException("quota full", "QuotaExceededError");
      },
    } as unknown as IDBFactory;
    const report = await probeStorageCapabilities({ indexedDB: quotaFactory, persisted: async () => true });
    expect(report.indexedDb).toBe("restricted");
    expect(report.warning).toBe(STORAGE_RESTRICTED_WARNING);
  });

  it("warns about lack of durability when IndexedDB works but persistent storage is not confirmed", async () => {
    const report = await probeStorageCapabilities({
      indexedDB: fakeIdbFactory(),
      persisted: async () => false,
    });
    expect(report.indexedDb).toBe("available");
    expect(report.persisted).toBe(false);
    expect(report.durable).toBe(false);
    expect(report.temporaryModeAvailable).toBe(false);
    expect(report.warning).toBe(STORAGE_DURABILITY_WARNING);
  });

  it("corrects the early verdict when a slow probe finally succeeds (busy machine, not a denial)", async () => {
    const late: StorageCapabilityReport[] = [];
    const report = await probeStorageCapabilities(
      { indexedDB: fakeIdbFactory(60), persisted: async () => true, timeoutMs: 10 },
      (next) => late.push(next),
    );
    expect(report.indexedDb).toBe("unavailable");
    await vi.waitFor(() => expect(late).toHaveLength(1));
    expect(late[0]!.indexedDb).toBe("available");
    expect(late[0]!.temporaryModeAvailable).toBe(false);
    expect(late[0]!.warning).toBeNull();

    const store = new StorageCapabilityStore({
      probe: () =>
        probeStorageCapabilities({ indexedDB: fakeIdbFactory(60), persisted: async () => true, timeoutMs: 10 }, (next) =>
          store.applyLateReport(next),
        ),
      isTemporaryMode: () => false,
      setTemporaryMode: () => undefined,
    });
    await store.start();
    expect(editingGate(store.getState())).toBe("blocked");
    await vi.waitFor(() => expect(editingGate(store.getState())).toBe("ready"));
  });

  it("does not warn when IndexedDB works and the browser confirms persistent storage", async () => {
    const report = await probeStorageCapabilities({
      indexedDB: fakeIdbFactory(),
      persisted: async () => true,
    });
    expect(report.indexedDb).toBe("available");
    expect(report.durable).toBe(true);
    expect(report.warning).toBeNull();
  });
});

describe("RS17 storage compatibility banner", () => {
  function state(partial: Partial<StorageCapabilityState>): StorageCapabilityState {
    return { started: true, report: null, temporaryMode: false, ...partial };
  }

  it("offers an explicit temporary-mode button when IndexedDB is denied", async () => {
    const setTempSpy = vi.fn();
    const store = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: null, persisted: async () => false }),
      isTemporaryMode: () => false,
      setTemporaryMode: setTempSpy,
    });
    await store.start();
    const reload = vi.fn();
    render(<StorageCompatibilityBanner store={store} reload={reload} />);
    const alert = screen.getByTestId("storage-unavailable");
    expect(alert).toHaveTextContent(pl[STORAGE_DENIED_MESSAGE]);
    fireEvent.click(screen.getByRole("button", { name: "Włącz tryb tymczasowy" }));
    expect(setTempSpy).toHaveBeenCalledWith(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("explains temporary mode in the UI after the user enables it", async () => {
    const store = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: null }),
      isTemporaryMode: () => true,
      setTemporaryMode: vi.fn(),
    });
    await act(async () => {
      await store.start();
    });
    store.refreshTemporaryMode();
    const reload = vi.fn();
    render(<StorageCompatibilityBanner store={store} reload={reload} />);
    expect(screen.getByTestId("temporary-mode-notice")).toHaveTextContent(pl[STORAGE_TEMP_MODE_NOTICE]);
    fireEvent.click(screen.getByRole("button", { name: "Wyłącz tryb tymczasowy" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("warns before editing when storage is restricted or not durable", async () => {
    const restrictedStore = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: null }),
    });
    await restrictedStore.start();
    // A denied store is tested above; construct a store with a restricted report via probe.
    const quotaFactory = {
      open() {
        throw new DOMException("quota full", "QuotaExceededError");
      },
    } as unknown as IDBFactory;
    const restricted = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: quotaFactory, persisted: async () => true }),
    });
    await restricted.start();
    const first = render(<StorageCompatibilityBanner store={restricted} />);
    expect(screen.getByTestId("storage-warning")).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("storage-warning")).toHaveTextContent(pl[STORAGE_RESTRICTED_WARNING]);
    first.unmount();

    const notDurable = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: fakeIdbFactory(), persisted: async () => false }),
    });
    await notDurable.start();
    render(<StorageCompatibilityBanner store={notDurable} />);
    expect(screen.getByTestId("storage-warning")).toHaveTextContent(pl[STORAGE_DURABILITY_WARNING]);
  });
});

describe("RS17 conscious temporary mode repository", () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetTemporaryRepositoryForTests();
  });

  afterEach(() => {
    setTemporaryModeEnabled(false);
    resetTemporaryRepositoryForTests();
  });

  it("uses the in-memory repository only when the temporary mode flag is explicitly set", () => {
    const normal = createCheckpointRepository();
    expect(normal).toBeInstanceOf(IndexedDbCheckpointRepository);
    setTemporaryModeEnabled(true);
    expect(sessionStorage.getItem(TEMPORARY_MODE_STORAGE_KEY)).toBe("1");
    expect(isTemporaryModeEnabled()).toBe(true);
    const temporary = createCheckpointRepository();
    expect(temporary).not.toBeInstanceOf(IndexedDbCheckpointRepository);
    setTemporaryModeEnabled(false);
    expect(isTemporaryModeEnabled()).toBe(false);
    expect(createCheckpointRepository()).toBeInstanceOf(IndexedDbCheckpointRepository);
  });

  it("creates, commits, reopens and exports recovery for a project in memory", async () => {
    setTemporaryModeEnabled(true);
    const repo = createCheckpointRepository();
    const created = await repo.createProject({ title: "RS17 Temporary" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const projectId = created.value.projectId;
    expect(created.value.revision).toBe(1);

    const opened = await repo.open(projectId);
    expect(opened.ok).toBe(true);

    const blank = createBlankDocument({ title: "RS17 Temporary" });
    expect(blank.ok).toBe(true);
    if (!blank.ok) return;
    const nextDocument = structuredClone(opened.ok ? opened.value.document : blank.value);
    nextDocument.manifest.revision = 2;
    nextDocument.manifest.updated_at = "2026-12-19T10:00:00.000Z";
    const committed = await repo.commit({
      projectId,
      expectedRevision: 1,
      document: nextDocument,
    });
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;
    expect(committed.value.revision).toBe(2);
    expect(committed.value.documentRevision).toBe(2);

    const conflict = await repo.commit({
      projectId,
      expectedRevision: 99,
      document: nextDocument,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe("REVISION_CONFLICT");

    const reopened = await repo.open(projectId);
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      expect(reopened.value.revision).toBe(2);
      expect(reopened.value.document.manifest.revision).toBe(2);
      expect(reopened.value.title).toBe("RS17 Temporary");
    }

    const listed = await repo.listProjects();
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value.map((item) => item.title)).toEqual(["RS17 Temporary"]);

    const recovery = await repo.exportBackup({ projectId, baseRevision: 2 });
    expect(recovery.ok).toBe(true);
    if (recovery.ok) {
      const parsed = JSON.parse(recovery.value.json) as {
        bundleType: string;
        activeSnapshot: { source: string; documentRevision: number };
      };
      expect(parsed.bundleType).toBe("layouthero-recovery");
      expect(parsed.activeSnapshot.source).toBe("committed");
      expect(parsed.activeSnapshot.documentRevision).toBe(2);
    }

    const trash = await repo.listTrash();
    expect(trash.ok).toBe(true);
    if (trash.ok) expect(trash.value).toEqual([]);

    const temp = createTemporaryRepository();
    const missing = await temp.open("does-not-exist");
    expect(missing.ok).toBe(false);
    await waitFor(() => expect(repo.close).toBeTypeOf("function"));
  });

  it("reports unsupported operations in temporary mode clearly instead of pretending to save to IndexedDB", async () => {
    setTemporaryModeEnabled(true);
    const repo = createCheckpointRepository();
    const duplicated = await repo.duplicateProject({ projectId: "p", expectedRevision: 1 });
    expect(duplicated.ok).toBe(false);
    if (!duplicated.ok) expect(duplicated.error.message).toMatch(/trybie tymczasowym/);
    const imported = await repo.importRecovery({ bundleOrJson: "{}" });
    expect(imported.ok).toBe(false);
    if (!imported.ok) expect(imported.error.code).toBe("INDEXEDDB_UNAVAILABLE");
  });

  it("refuses a rename that does not match the in-memory revision", async () => {
    setTemporaryModeEnabled(true);
    const repo = createCheckpointRepository();
    const created = await repo.createProject({ title: "RS17 Rename" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const stale = await repo.renameProject({
      projectId: created.value.projectId,
      expectedRevision: 99,
      title: "Inna nazwa",
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("REVISION_CONFLICT");
    const renamed = await repo.renameProject({
      projectId: created.value.projectId,
      expectedRevision: created.value.revision,
      title: "Nazwa po zmianie",
    });
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.value.title).toBe("Nazwa po zmianie");
      expect(renamed.value.revision).toBe(created.value.revision + 1);
    }
  });
});

describe("RS17 editing waits for the storage warning", () => {
  it("keeps the editor hidden until a non-durable browser has shown the warning", async () => {
    let resolveProbe: (report: StorageCapabilityReport) => void = () => undefined;
    const store = new StorageCapabilityStore({
      probe: () => new Promise((resolve) => {
        resolveProbe = resolve;
      }),
      isTemporaryMode: () => false,
      setTemporaryMode: () => undefined,
    });
    const pending = store.start();
    render(
      <>
        <StorageCompatibilityBanner store={store} reload={() => undefined} />
        <StorageEditingGate store={store}>
          <button type="button">Edytuj</button>
        </StorageEditingGate>
      </>,
    );
    expect(editingGate(store.getState())).toBe("pending");
    expect(screen.getByTestId("storage-probe-pending")).toBeInTheDocument();
    expect(screen.getByTestId("storage-edit-pending")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edytuj" })).not.toBeInTheDocument();

    const report = await probeStorageCapabilities({
      indexedDB: fakeIdbFactory(),
      persisted: async () => false,
      now: () => "2026-12-19T00:00:00.000Z",
    });
    await act(async () => {
      resolveProbe(report);
      await pending;
    });
    expect(screen.getByTestId("storage-warning")).toHaveTextContent(pl[STORAGE_DURABILITY_WARNING]);
    expect(screen.queryByTestId("storage-edit-pending")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edytuj" })).toBeInTheDocument();
  });

  it("does not open the editor after an IndexedDB refusal until temporary mode is chosen", async () => {
    const store = new StorageCapabilityStore({
      probe: async () => probeStorageCapabilities({ indexedDB: null, persisted: async () => false }),
      isTemporaryMode: () => false,
      setTemporaryMode: () => undefined,
    });
    await store.start();
    const reload = vi.fn();
    render(
      <>
        <StorageCompatibilityBanner store={store} reload={reload} />
        <StorageEditingGate store={store}>
          <button type="button">Edytuj</button>
        </StorageEditingGate>
      </>,
    );
    expect(screen.getByTestId("storage-edit-blocked")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edytuj" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("temporary-mode-notice")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Włącz tryb tymczasowy" }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("temporary-mode-notice")).toHaveTextContent(pl[STORAGE_TEMP_MODE_NOTICE]);
    expect(screen.getByRole("button", { name: "Edytuj" })).toBeInTheDocument();
    expect(screen.queryByTestId("storage-edit-blocked")).not.toBeInTheDocument();
  });
});

beforeEach(() => {
  setTemp(false);
});
