import { getLocaleSnapshot, translate, type Locale } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/pl.ts";

export type IndexedDbState = "available" | "denied" | "unavailable" | "restricted";

export interface StorageCapabilityReport {
  checkedAt: string;
  indexedDb: IndexedDbState;
  persisted: boolean | null;
  durable: boolean | null;
  temporaryModeAvailable: boolean;
  /** Message key; translate at display time. */
  warning: MessageKey | null;
}

/** Message keys (not text): the UI translates them at display time with `t(...)`. */
export const STORAGE_DURABILITY_WARNING = "storage.durabilityWarning" satisfies MessageKey;

export const STORAGE_RESTRICTED_WARNING = "storage.restrictedWarning" satisfies MessageKey;

export const STORAGE_DENIED_MESSAGE = "storage.deniedMessage" satisfies MessageKey;

export const STORAGE_TEMP_MODE_NOTICE = "storage.tempModeNotice" satisfies MessageKey;

export const STORAGE_PROBE_PENDING = "storage.probePending" satisfies MessageKey;

export const STORAGE_EDIT_BLOCKED = "storage.editBlocked" satisfies MessageKey;

/** Technical facts line under the storage warning, in the given (default: active) locale. */
export function describeStorageDetail(
  report: Pick<StorageCapabilityReport, "indexedDb" | "persisted" | "temporaryModeAvailable">,
  locale: Locale = getLocaleSnapshot(),
): string {
  return translate(locale, "storage.detail", {
    indexedDb: translate(locale, `storage.db.${report.indexedDb}`),
    persisted: translate(
      locale,
      report.persisted === null
        ? "storage.persisted.unknown"
        : report.persisted
          ? "storage.persisted.yes"
          : "storage.persisted.no",
    ),
    temporary: translate(
      locale,
      report.temporaryModeAvailable ? "storage.temporary.available" : "storage.temporary.unavailable",
    ),
  });
}

export function classifyIndexedDbError(error: unknown): IndexedDbState {
  const name =
    error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name ?? "") : "";
  const message =
    error instanceof Error
      ? error.message
      : error && typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : String(error ?? "");
  if (/QuotaExceeded|Quota/i.test(name) || /quota|limit miejsca/i.test(message)) {
    return "restricted";
  }
  if (
    /SecurityError|NotAllowedError|InvalidStateError|denied/i.test(name) ||
    /denied|zabronion|security/i.test(message)
  ) {
    return "denied";
  }
  return "unavailable";
}

export interface StorageProbeEnvironment {
  indexedDB?: IDBFactory | null;
  persisted?: (() => Promise<boolean>) | null;
  now?: () => string;
  timeoutMs?: number;
}

function defaultEnvironment(): StorageProbeEnvironment {
  const runtime =
    typeof globalThis !== "undefined"
      ? (globalThis as unknown as {
          indexedDB?: IDBFactory;
          navigator?: { storage?: { persisted?: () => Promise<boolean> } };
        })
      : undefined;
  return {
    indexedDB: runtime?.indexedDB ?? null,
    persisted:
      runtime?.navigator?.storage && typeof runtime.navigator.storage.persisted === "function"
        ? runtime.navigator.storage.persisted.bind(runtime.navigator.storage)
        : null,
  };
}

/**
 * `onLate` receives the real outcome when the probe answers after the timeout already reported
 * "unavailable". A busy machine can take seconds to open and write a throwaway database; that
 * delay is not a denial, so the caller must be able to correct the early verdict.
 */
function probeIndexedDb(
  factory: IDBFactory,
  timeoutMs: number,
  onLate?: (state: IndexedDbState) => void,
): Promise<IndexedDbState> {
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    const finish = (state: IndexedDbState) => {
      if (settled) {
        if (timedOut) {
          timedOut = false;
          onLate?.(state);
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(state);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      finish("unavailable");
    }, timeoutMs);
    const dbName = `layouthero-storage-probe-${Math.random().toString(36).slice(2)}`;
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(dbName, 1);
    } catch (error) {
      finish(classifyIndexedDbError(error));
      return;
    }
    request.onupgradeneeded = () => {
      try {
        if (!request.result.objectStoreNames.contains("probe")) {
          request.result.createObjectStore("probe", { keyPath: "key" });
        }
      } catch (error) {
        finish(classifyIndexedDbError(error));
      }
    };
    request.onerror = () => finish(classifyIndexedDbError(request.error ?? new Error("IndexedDB open failed")));
    request.onblocked = () => finish("denied");
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("probe", "readwrite");
        tx.objectStore("probe").put({ key: "write-check", value: "ok" });
        const cleanupProbe = () => {
          try {
            db.close();
          } catch {
            // Ignore close errors during cleanup.
          }
          try {
            factory.deleteDatabase(dbName);
          } catch {
            // Probe cleanup is best-effort.
          }
        };
        tx.oncomplete = () => {
          cleanupProbe();
          finish("available");
        };
        tx.onerror = () => {
          cleanupProbe();
          finish(classifyIndexedDbError(tx.error ?? new Error("IndexedDB write failed")));
        };
        tx.onabort = () => {
          cleanupProbe();
          finish(classifyIndexedDbError(tx.error ?? new Error("IndexedDB write aborted")));
        };
      } catch (error) {
        try {
          db.close();
        } catch {
          // Ignore close errors during cleanup.
        }
        finish(classifyIndexedDbError(error));
      }
    };
  });
}

export async function probeStorageCapabilities(
  env?: StorageProbeEnvironment,
  onLateReport?: (report: StorageCapabilityReport) => void,
): Promise<StorageCapabilityReport> {
  const source = env ?? defaultEnvironment();
  const checkedAt = source.now ? source.now() : new Date().toISOString();
  let persisted: boolean | null = null;
  const lateIndexedDb: { state: IndexedDbState | null } = { state: null };
  let lateListener: (() => void) | null = null;
  let indexedDb: IndexedDbState;
  if (!source.indexedDB) {
    indexedDb = "unavailable";
  } else {
    indexedDb = await probeIndexedDb(source.indexedDB, source.timeoutMs ?? 2000, (state) => {
      lateIndexedDb.state = state;
      lateListener?.();
    });
  }
  if (source.persisted) {
    try {
      persisted = (await source.persisted()) === true;
    } catch {
      persisted = null;
    }
  }
  if (lateIndexedDb.state) {
    // The probe answered while `persisted` was being read: there is nothing early to correct.
    indexedDb = lateIndexedDb.state;
  } else if (onLateReport) {
    lateListener = () => onLateReport(buildReport(lateIndexedDb.state!, persisted, checkedAt));
  }
  return buildReport(indexedDb, persisted, checkedAt);
}

function buildReport(
  indexedDb: IndexedDbState,
  persisted: boolean | null,
  checkedAt: string,
): StorageCapabilityReport {
  const durable = persisted === null ? null : persisted;
  const temporaryModeAvailable = indexedDb === "denied" || indexedDb === "unavailable";
  let warning: MessageKey | null = null;
  if (temporaryModeAvailable) {
    warning = STORAGE_DENIED_MESSAGE;
  } else if (indexedDb === "restricted") {
    warning = STORAGE_RESTRICTED_WARNING;
  } else if (durable !== true) {
    warning = STORAGE_DURABILITY_WARNING;
  }
  return {
    checkedAt,
    indexedDb,
    persisted,
    durable,
    temporaryModeAvailable,
    warning,
  };
}
