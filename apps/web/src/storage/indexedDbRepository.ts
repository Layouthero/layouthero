import {
  BRIEF_SCHEMA,
  DocumentStore,
  canonicalJson,
  createId,
  isValidId,
  parseId,
  instanceValueUses,
  pictureRefs,
  sha256Hex,
  toJson,
  unpackArchiveBytes,
  validateStrict,
  type Document,
  type Operation,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import {
  assetStorageKey,
  inspectStoredAsset,
  prepareProjectAsset,
  prepareProjectAssets,
  toLoadedAsset,
} from "./assets.ts";
import {
  buildJournalEntry,
  replayJournalRecord,
} from "./journal.ts";
import {
  STORE_FOLDERS,
  STORE_PROJECT_META,
  checkFolderName,
  initialMetaRecord,
  isValidFolderRecord,
  isValidMetaRecord,
  nextFolderOrder,
  readLegacyLastOpened,
  sortFolders,
} from "./libraryMeta.ts";
import { isTemporaryModeEnabled } from "./temporaryMode.ts";
import { createTemporaryRepository } from "./temporaryRepository.ts";
import {
  assertNoSecretLeakage,
  buildRecoveryBundle,
  buildStoredHistoryRecord,
  compactHistoryPayload,
  createBlankDocument,
  deserializeAndValidateDocument,
  deserializeHistoryRecord,
  findNewerFormatDocument,
  generateTabId,
  isStorableBrief,
  parseRecoveryBundle,
  serializeDocumentHistory,
  storageErr,
  storageOk,
  utf8ByteLength,
  validateAndSerializeDocument,
} from "./serialization.ts";
import {
  ASSET_RECORD_SCHEMA_VERSION,
  SHARED_ASSET_SCHEMA_VERSION,
  DEFAULT_BROADCAST_CHANNEL,
  DEFAULT_DB_NAME,
  DEFAULT_MAX_CHECKPOINTS,
  DEFAULT_MAX_HISTORY_BYTES,
  DEFAULT_MAX_HISTORY_ENTRIES,
  DEFAULT_MAX_JOURNAL_ENTRIES,
  DEFAULT_MAX_NAMED_POINTS,
  DOCUMENT_JOURNAL_SCHEMA_VERSION,
  PROJECT_BRIEF_RECORD_SCHEMA_VERSION,
  PROJECT_TRASH_RECORD_SCHEMA_VERSION,
  STORAGE_SCHEMA_VERSION,
  StorageError,
  type AssetReferenceReviewResult,
  type AssetRevisionReference,
  type BeforeCommitHookContext,
  type BroadcastChannelFactory,
  type BroadcastChannelLike,
  type CommitCheckpointInput,
  type CommitResult,
  type ConflictListener,
  type ConflictNotification,
  type CopyDocumentAsNewProjectInput,
  type CopyDocumentAsNewProjectResult,
  type CopyNamedPointInput,
  type CopyNamedPointResult,
  type CreateProjectInput,
  type DeleteProjectAssetInput,
  type DeleteProjectInput,
  type DeleteProjectResult,
  type DeleteTrashedProjectInput,
  type DeleteTrashedProjectResult,
  type DuplicateProjectInput,
  type DuplicateProjectResult,
  type ExportBackupInput,
  type ExportBackupResult,
  type ImportArchiveProjectInput,
  type ImportRecoveryInput,
  type IndexedDbRepositoryOptions,
  type LoadedAsset,
  type LoadedJournal,
  type LoadedProject,
  type PreparedProjectAsset,
  type ProjectAssetList,
  type ProjectSummary,
  type PutProjectAssetInput,
  type RecoverResult,
  type RecoveryCommittedFallback,
  type RenameProjectInput,
  type RestoreProjectInput,
  type RestoreProjectResult,
  type RevisionInfo,
  type StorageResult,
  type SharedAssetSummary,
  type StoredAssetBlobRecord,
  type StoredAssetRecord,
  type StoredAssetReferenceRecord,
  type StoredCheckpointRecord,
  type StoredHistoryRecord,
  type StoredJournalEntry,
  type StoredJournalRecord,
  type StoredProjectRecord,
  type TrashedProjectRecord,
  type TrashedProjectContent,
  type TrashedProjectSummary,
  type MoveProjectToTrashResult,
  type UpdateProjectSettingsInput,
  type PutProjectBriefInput,
  type StoredBriefRecord,
  type DeleteFolderResult,
  type ProjectFolder,
  type ProjectLibrarySnapshot,
  type StoredProjectMetaRecord,
  type ProjectAssetDraft,
} from "./types.ts";
import { noteStorageUpgrade } from "./upgradeNotice.ts";

// Version 2 adds the per-project `assets` store. Version 3 adds the per-project
// `history` store. Version 4 adds the per-project `journal` store. Version 5
// adds the per-project `trash` store. Version 6 adds the shared `assetBlobs`
// store (one content-addressed copy per SHA-256) and `assetRefs` usage counters
// across projects, trash and retained revisions (RS11). Version 7 adds the
// per-project `briefs` store (D21: the project brief moved out of localStorage).
// Version 8 adds the `projectMeta` (star, folder, last opened) and `folders` stores for the
// project library (UX03); existing projects get their row from `backfillProjectMeta` after the
// upgrade. Older records stay readable; each upgrade only creates the missing object store.
const IDB_VERSION = 8;
const STORE_PROJECTS = "projects";
const STORE_CHECKPOINTS = "checkpoints";
const STORE_ASSETS = "assets";
const STORE_HISTORY = "history";
const STORE_JOURNAL = "journal";
const STORE_TRASH = "trash";
const STORE_ASSET_BLOBS = "assetBlobs";
const STORE_ASSET_REFS = "assetRefs";
const STORE_BRIEFS = "briefs";
const ASSET_SHA256_PATTERN = /^[0-9a-f]{64}$/;
const ASSET_REF_MARKER_PATTERN = /"asset_ref"\s*:\s*"[^"]+"|"fonts?"\s*:\s*[[{]/;
const INDEX_PROJECTS_UPDATED_AT = "updatedAt";
const INDEX_CHECKPOINTS_PROJECT_ID = "projectId";

/**
 * The `count` oldest checkpoint keys, from keys alone. Every writer builds a checkpoint key as
 * `<projectId>:<storageRevision>`, so the revision is the suffix. Returns `null` when any key does
 * not have that shape, so the caller can fall back to reading the records.
 */
export function oldestCheckpointKeys(
  keys: readonly IDBValidKey[],
  projectId: string,
  count: number,
): string[] | null {
  const prefix = `${projectId}:`;
  const parsed: { key: string; revision: number }[] = [];
  for (const key of keys) {
    if (typeof key !== "string" || !key.startsWith(prefix)) return null;
    const suffix = key.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) return null;
    parsed.push({ key, revision: Number(suffix) });
  }
  parsed.sort((a, b) => a.revision - b.revision);
  return parsed.slice(0, count).map((entry) => entry.key);
}
const INDEX_ASSETS_PROJECT_ID = "projectId";

function defaultBroadcastChannelFactory(name: string): BroadcastChannelLike | null {
  if (typeof BroadcastChannel === "undefined") {
    return null;
  }
  try {
    const channel = new BroadcastChannel(name);
    let handler: ((event: { data: unknown }) => void) | null = null;
    channel.onmessage = (ev) => {
      handler?.({ data: ev.data });
    };
    return {
      postMessage(message: unknown) {
        channel.postMessage(message);
      },
      close() {
        channel.close();
      },
      get onmessage() {
        return handler;
      },
      set onmessage(next) {
        handler = next;
      },
    };
  } catch {
    return null;
  }
}

function resolveDefaultIndexedDb(): IDBFactory | undefined {
  if (typeof globalThis !== "undefined" && "indexedDB" in globalThis) {
    return (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  }
  return undefined;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }
  const maybeDom = err as { name?: string; code?: number; message?: string };
  if (maybeDom.name === "QuotaExceededError" || maybeDom.name === "NS_ERROR_DOM_QUOTA_REACHED") {
    return true;
  }
  if (maybeDom.code === 22 || maybeDom.code === 1014) {
    return true;
  }
  return false;
}

function classifyTransactionError(err: unknown, fallbackMessage: string): StorageError {
  if (err instanceof StorageError) {
    return err;
  }
  if (isQuotaExceededError(err)) {
    return new StorageError(
      "QUOTA_EXCEEDED",
      "IndexedDB storage quota exceeded while saving checkpoint",
      undefined,
      err
    );
  }
  if (err && typeof err === "object") {
    const name = (err as { name?: string }).name;
    const message = (err as { message?: string }).message;
    if (name === "AbortError" || name === "TransactionInactiveError") {
      return new StorageError(
        "TRANSACTION_ABORTED",
        message ? `IndexedDB transaction aborted: ${message}` : "IndexedDB transaction aborted",
        { errorName: name },
        err
      );
    }
    return new StorageError(
      "IO_FAILURE",
      message ? `${fallbackMessage}: ${message}` : fallbackMessage,
      { errorName: name },
      err
    );
  }
  return new StorageError("IO_FAILURE", fallbackMessage, undefined, err);
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function isValidStoredProjectRecord(raw: unknown): raw is StoredProjectRecord {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return (
    r.schemaVersion === STORAGE_SCHEMA_VERSION &&
    typeof r.projectId === "string" &&
    typeof r.documentId === "string" &&
    typeof r.title === "string" &&
    typeof r.formatVersion === "number" &&
    typeof r.storageRevision === "number" &&
    Number.isInteger(r.storageRevision) &&
    r.storageRevision >= 1 &&
    typeof r.documentRevision === "number" &&
    typeof r.documentJson === "string" &&
    typeof r.writerTabId === "string" &&
    typeof r.createdAt === "string" &&
    typeof r.updatedAt === "string"
  );
}

function isValidTrashedProjectRecord(raw: unknown): raw is TrashedProjectRecord {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return (
    r.schemaVersion === PROJECT_TRASH_RECORD_SCHEMA_VERSION &&
    typeof r.projectId === "string" &&
    isValidId(r.projectId) &&
    typeof r.title === "string" &&
    typeof r.deletedAt === "string" &&
    typeof r.trashRevision === "number" &&
    Number.isInteger(r.trashRevision) &&
    r.trashRevision >= 1 &&
    typeof r.storageRevision === "number" &&
    Number.isInteger(r.storageRevision) &&
    r.storageRevision >= 1 &&
    typeof r.documentRevision === "number" &&
    Number.isInteger(r.documentRevision) &&
    r.documentRevision >= 1 &&
    isValidStoredProjectRecord(r.project) &&
    r.project.projectId === r.projectId &&
    r.project.title === r.title &&
    r.project.storageRevision === r.storageRevision &&
    r.project.documentRevision === r.documentRevision &&
    Array.isArray(r.checkpoints) &&
    r.checkpoints.every(
      (item) =>
        !!item &&
        typeof item === "object" &&
        (item as { projectId?: unknown }).projectId === r.projectId,
    ) &&
    Array.isArray(r.assets) &&
    (r.history === null || (typeof r.history === "object" && !Array.isArray(r.history))) &&
    (r.journal === null || (typeof r.journal === "object" && !Array.isArray(r.journal))) &&
    (r.brief === undefined ||
      r.brief === null ||
      (typeof r.brief === "object" && !Array.isArray(r.brief)))
  );
}

function isValidStoredBriefRecord(raw: unknown, projectId: string): raw is StoredBriefRecord {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return (
    r.schemaVersion === PROJECT_BRIEF_RECORD_SCHEMA_VERSION &&
    r.projectId === projectId &&
    typeof r.briefSchema === "string" &&
    isStorableBrief(r.brief) &&
    r.brief.schema === r.briefSchema &&
    typeof r.revision === "number" &&
    Number.isInteger(r.revision) &&
    r.revision >= 1 &&
    typeof r.writerTabId === "string" &&
    typeof r.createdAt === "string" &&
    typeof r.updatedAt === "string"
  );
}

/** Insert or replace the brief record of `projectId` inside an open transaction (D21). */
async function putBriefInTx(
  tx: IDBTransaction,
  projectId: string,
  brief: unknown,
  writerTabId: string,
  nowIso: string,
  expectedRevision?: number | null,
): Promise<StorageResult<StoredBriefRecord>> {
  if (!isStorableBrief(brief)) {
    return storageErr("VALIDATION", "Brief must be a JSON object with a string schema", { projectId });
  }
  const store = tx.objectStore(STORE_BRIEFS);
  const rawExisting = await requestToPromise<unknown>(store.get(projectId));
  const existing = isValidStoredBriefRecord(rawExisting, projectId) ? rawExisting : null;
  if (expectedRevision !== undefined) {
    const current = existing ? existing.revision : null;
    if (current !== expectedRevision) {
      return storageErr(
        existing && existing.writerTabId !== writerTabId ? "TAB_CONFLICT" : "REVISION_CONFLICT",
        `Brief of "${projectId}" changed: expected revision ${String(expectedRevision)}, current is ${String(current)}`,
        { projectId, expectedRevision, currentRevision: current },
      );
    }
  }
  const record: StoredBriefRecord = {
    schemaVersion: PROJECT_BRIEF_RECORD_SCHEMA_VERSION,
    projectId,
    briefSchema: brief.schema,
    brief: structuredClone(brief),
    revision: (existing?.revision ?? 0) + 1,
    writerTabId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
  await requestToPromise(store.put(record));
  return storageOk(record);
}

const MAX_PROJECT_TITLE_LENGTH = 128;

function projectTitleKey(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl");
}

function fitProjectTitle(base: string, suffix: string): string {
  const limit = Math.max(1, MAX_PROJECT_TITLE_LENGTH - suffix.length);
  return `${base.slice(0, limit).trimEnd()}${suffix}`;
}

function uniqueProjectTitle(
  preferred: string,
  occupiedTitles: Iterable<string>,
  collisionSuffix: string,
): string {
  const occupied = new Set<string>();
  for (const title of occupiedTitles) {
    occupied.add(projectTitleKey(title));
  }
  const trimmed = preferred.trim();
  if (!occupied.has(projectTitleKey(trimmed))) return trimmed;
  const first = fitProjectTitle(trimmed, collisionSuffix);
  if (!occupied.has(projectTitleKey(first))) return first;
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = fitProjectTitle(trimmed, `${collisionSuffix} ${index}`);
    if (!occupied.has(projectTitleKey(candidate))) return candidate;
  }
  return fitProjectTitle(trimmed, `${collisionSuffix} ${Date.now()}`);
}

export interface ProjectArchiveContent {
  document: Document;
  assets: ProjectAssetDraft[];
  brief: unknown;
  migrated: boolean;
  migrations: NonNullable<LoadedProject["archiveMigrations"]>;
}

/**
 * The checks of an imported `.lhproj` file, with nothing stored: what the file holds, or why it is refused. The
 * import as a new project and "Open the disk version" refuse the same files with the same words.
 */
export async function readProjectArchive(
  bytes: Uint8Array,
  migrationOptions?: ImportArchiveProjectInput["migrationOptions"],
): Promise<StorageResult<ProjectArchiveContent>> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return storageErr("VALIDATION", "Archive bytes are empty or not a byte array");
  }
  const unpacked = await unpackArchiveBytes(bytes, migrationOptions);
  if (!unpacked.ok || !unpacked.archive) {
    if (unpacked.newerFormat) {
      return storageErr(
        "UNSUPPORTED_NEWER_FORMAT",
        unpacked.newerFormat.message,
        {
          newerFormat: unpacked.newerFormat,
          preserveOriginal: true,
          updateRequired: true,
          downgrade: "forbidden",
          errors: unpacked.errors,
        },
        undefined,
      );
    }
    return storageErr(
      "VALIDATION",
      `Invalid .lhproj archive: ${unpacked.errors.join("; ")}`,
      unpacked.migrations && unpacked.migrations.length > 0
        ? { migrations: unpacked.migrations, interrupted: true }
        : undefined,
    );
  }
  const strict = validateStrict(unpacked.archive.document as Document);
  if (!strict.ok) {
    return storageErr(
      "VALIDATION",
      `Invalid document in .lhproj archive: ${strict.error.message}`,
      strict.error.details,
      strict.error,
    );
  }
  const document = strict.value;

  const initialAssets = Object.entries(unpacked.archive.assets).map(([sha256, bytes]) => {
    const entry = unpacked.archive!.manifest.assets[sha256];
    const width = entry?.dimensions?.width ?? 0;
    const height = entry?.dimensions?.height ?? 0;
    return {
      bytes: bytes.slice(),
      sha256,
      mimeType: entry?.mime_type,
      width: width > 0 ? width : null,
      height: height > 0 ? height : null,
      license: entry?.license ?? null,
      source: entry?.source ?? null,
    };
  });
  return storageOk({
    document,
    assets: initialAssets,
    brief: unpacked.archive.brief,
    migrated: unpacked.migrated ?? false,
    migrations: unpacked.migrations ?? [],
  });
}

export class IndexedDbCheckpointRepository {
  private readonly dbName: string;
  private readonly tabId: string;
  private readonly maxCheckpointsPerProject: number;
  private readonly maxHistoryEntriesPerProject: number;
  private readonly maxHistoryBytesPerProject: number;
  private readonly maxJournalEntriesPerProject: number;
  private readonly maxNamedPointsPerProject: number;
  private readonly idbFactory: IDBFactory | undefined;
  private readonly broadcastChannelName: string | null;
  private readonly broadcastChannelFactory: BroadcastChannelFactory;
  private readonly onVersionChangeCallback?: () => void;
  private readonly onBeforeCommitCallback?: (context: BeforeCommitHookContext) => void;
  private readonly onBeforeAssetReferenceReviewCommitCallback?: (context: {
    transaction: IDBTransaction;
  }) => void;
  private readonly now: () => Date;

  private dbPromise: Promise<StorageResult<IDBDatabase>> | null = null;
  private channel: BroadcastChannelLike | null = null;
  private readonly listeners = new Set<ConflictListener>();
  private closed = false;
  /**
   * The journal of the last commit and the document it leads to. The next save compares it with what
   * is stored instead of replaying every entry again. One project only: it holds the document text.
   */
  private lastWrittenJournal: { record: StoredJournalRecord; documentJson: string } | null = null;

  constructor(options: IndexedDbRepositoryOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.tabId = options.tabId ?? generateTabId();
    this.maxCheckpointsPerProject =
      options.maxCheckpointsPerProject ?? DEFAULT_MAX_CHECKPOINTS;
    const maxHistory = options.maxHistoryEntries ?? DEFAULT_MAX_HISTORY_ENTRIES;
    this.maxHistoryEntriesPerProject =
      Number.isInteger(maxHistory) && maxHistory >= 0
        ? maxHistory
        : DEFAULT_MAX_HISTORY_ENTRIES;
    const maxHistoryBytes = options.maxHistoryBytes ?? DEFAULT_MAX_HISTORY_BYTES;
    this.maxHistoryBytesPerProject =
      Number.isInteger(maxHistoryBytes) && maxHistoryBytes >= 0
        ? maxHistoryBytes
        : DEFAULT_MAX_HISTORY_BYTES;
    const maxJournal = options.maxJournalEntries ?? DEFAULT_MAX_JOURNAL_ENTRIES;
    this.maxJournalEntriesPerProject =
      Number.isInteger(maxJournal) && maxJournal >= 0
        ? maxJournal
        : DEFAULT_MAX_JOURNAL_ENTRIES;
    const maxNamed = options.maxNamedPoints ?? DEFAULT_MAX_NAMED_POINTS;
    this.maxNamedPointsPerProject =
      Number.isInteger(maxNamed) && maxNamed >= 0
        ? maxNamed
        : DEFAULT_MAX_NAMED_POINTS;
    this.idbFactory = options.indexedDB ?? resolveDefaultIndexedDb();
    this.broadcastChannelName =
      options.broadcastChannelName === undefined
        ? DEFAULT_BROADCAST_CHANNEL
        : options.broadcastChannelName;
    this.broadcastChannelFactory =
      options.broadcastChannelFactory ?? defaultBroadcastChannelFactory;
    this.onVersionChangeCallback = options.onVersionChange;
    this.onBeforeCommitCallback = options.onBeforeCommit;
    this.onBeforeAssetReferenceReviewCommitCallback =
      options.onBeforeAssetReferenceReviewCommit;
    this.now = options.now ?? (() => new Date());

    this.initBroadcastChannel();
  }

  getTabId(): string {
    return this.tabId;
  }

  private initBroadcastChannel(): void {
    if (!this.broadcastChannelName) return;
    const ch = this.broadcastChannelFactory(this.broadcastChannelName);
    if (!ch) return;
    ch.onmessage = (event) => {
      const data = event.data as Partial<ConflictNotification> | null;
      if (!data || typeof data !== "object") return;
      if (
        (data.type === "checkpoint-committed" || data.type === "project-deleted") &&
        typeof data.projectId === "string" &&
        typeof data.writerTabId === "string" &&
        data.writerTabId !== this.tabId
      ) {
        const notification: ConflictNotification = {
          type: data.type,
          projectId: data.projectId,
          revision: typeof data.revision === "number" ? data.revision : null,
          writerTabId: data.writerTabId,
          updatedAt:
            typeof data.updatedAt === "string" ? data.updatedAt : this.now().toISOString(),
        };
        for (const listener of this.listeners) {
          listener(notification);
        }
      }
    };
    this.channel = ch;
  }

  subscribeConflicts(listener: ConflictListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcastNotification(notification: ConflictNotification): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(notification);
    } catch {
      // Cross-tab BroadcastChannel is best-effort; CAS in IDB remains authoritative.
    }
  }

  async openDatabase(): Promise<StorageResult<IDBDatabase>> {
    if (this.closed) {
      this.closed = false;
      this.initBroadcastChannel();
    }
    if (this.dbPromise) {
      return this.dbPromise;
    }

    if (!this.idbFactory) {
      return storageErr(
        "INDEXEDDB_UNAVAILABLE",
        "IndexedDB is not available in this environment"
      );
    }

    const factory = this.idbFactory;
    this.dbPromise = new Promise<StorageResult<IDBDatabase>>((resolve) => {
      let settled = false;
      const settle = (res: StorageResult<IDBDatabase>) => {
        if (settled) return;
        settled = true;
        if (!res.ok) {
          this.dbPromise = null;
        }
        resolve(res);
      };

      let needsMetaBackfill = false;
      let raised = false;
      let openReq: IDBOpenDBRequest;
      try {
        openReq = factory.open(this.dbName, IDB_VERSION);
      } catch (cause) {
        settle({
          ok: false,
          error: classifyTransactionError(cause, "Failed to open IndexedDB"),
        });
        return;
      }

      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        raised = db.objectStoreNames.contains(STORE_PROJECTS);
        if (!raised) {
          const projectsStore = db.createObjectStore(STORE_PROJECTS, {
            keyPath: "projectId",
          });
          projectsStore.createIndex(INDEX_PROJECTS_UPDATED_AT, "updatedAt", {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains(STORE_CHECKPOINTS)) {
          const checkpointsStore = db.createObjectStore(STORE_CHECKPOINTS, {
            keyPath: "checkpointKey",
          });
          checkpointsStore.createIndex(INDEX_CHECKPOINTS_PROJECT_ID, "projectId", {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          const assetsStore = db.createObjectStore(STORE_ASSETS, {
            keyPath: "assetKey",
          });
          assetsStore.createIndex(INDEX_ASSETS_PROJECT_ID, "projectId", {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains(STORE_HISTORY)) {
          db.createObjectStore(STORE_HISTORY, {
            keyPath: "historyKey",
          });
        }
        if (!db.objectStoreNames.contains(STORE_JOURNAL)) {
          db.createObjectStore(STORE_JOURNAL, {
            keyPath: "journalKey",
          });
        }
        if (!db.objectStoreNames.contains(STORE_TRASH)) {
          db.createObjectStore(STORE_TRASH, {
            keyPath: "projectId",
          });
        }
        if (!db.objectStoreNames.contains(STORE_ASSET_BLOBS)) {
          db.createObjectStore(STORE_ASSET_BLOBS, {
            keyPath: "sha256",
          });
        }
        if (!db.objectStoreNames.contains(STORE_ASSET_REFS)) {
          db.createObjectStore(STORE_ASSET_REFS, {
            keyPath: "sha256",
          });
        }
        if (!db.objectStoreNames.contains(STORE_BRIEFS)) {
          db.createObjectStore(STORE_BRIEFS, {
            keyPath: "projectId",
          });
        }
        if (!db.objectStoreNames.contains(STORE_PROJECT_META)) {
          db.createObjectStore(STORE_PROJECT_META, {
            keyPath: "projectId",
          });
          needsMetaBackfill = true;
        }
        if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
          db.createObjectStore(STORE_FOLDERS, {
            keyPath: "id",
          });
        }
      };

      openReq.onblocked = () => {
        settle(
          storageErr(
            "DB_BLOCKED",
            `Opening IndexedDB "${this.dbName}" was blocked by another open tab or connection`
          )
        );
      };

      openReq.onerror = () => {
        if (openReq.error?.name === "VersionError") {
          // A newer app has raised the database. Nothing is lost and nothing is written here.
          settle(storageErr("DB_NEWER", `IndexedDB "${this.dbName}" was saved by a newer version of the app`));
          return;
        }
        settle({
          ok: false,
          error: classifyTransactionError(openReq.error, "Failed to open IndexedDB"),
        });
      };

      openReq.onsuccess = () => {
        const db = openReq.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
          this.onVersionChangeCallback?.();
        };
        db.onclose = () => {
          this.dbPromise = null;
        };
        if (raised) void this.noteUpgrade(db);
        if (!needsMetaBackfill) {
          settle(storageOk(db));
          return;
        }
        // v8 upgrade: give every existing project its library row before the first read.
        // A failure is not fatal: readers fall back to the defaults for a missing row.
        void this.backfillProjectMeta(db).then(
          () => settle(storageOk(db)),
          () => settle(storageOk(db)),
        );
      };
    });

    return this.dbPromise;
  }

  /** Older apps cannot open the raised database: remember to say so, if there is a project it matters to. */
  private async noteUpgrade(db: IDBDatabase): Promise<void> {
    if (this.dbName !== DEFAULT_DB_NAME) return;
    try {
      const store = db.transaction([STORE_PROJECTS], "readonly").objectStore(STORE_PROJECTS);
      if ((await requestToPromise<IDBValidKey[]>(store.index(INDEX_PROJECTS_UPDATED_AT).getAllKeys())).length > 0) noteStorageUpgrade();
    } catch {
      // The notice is only advice; opening the projects does not depend on it.
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    const pending = this.dbPromise;
    this.dbPromise = null;
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore close errors
      }
      this.channel = null;
    }
    if (pending) {
      const res = await pending;
      if (res.ok) {
        try {
          res.value.close();
        } catch {
          // ignore close errors
        }
      }
    }
  }

  private async withTransaction<T>(
    storeNames: string[],
    mode: IDBTransactionMode,
    executor: (tx: IDBTransaction) => Promise<StorageResult<T>>
  ): Promise<StorageResult<T>> {
    const dbRes = await this.openDatabase();
    if (!dbRes.ok) {
      return dbRes;
    }
    const db = dbRes.value;

    return new Promise<StorageResult<T>>((resolve) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(storeNames, mode);
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : String(cause);
        if (msg.includes("closing") || (cause as { name?: string })?.name === "InvalidStateError") {
          this.dbPromise = null;
        }
        resolve({
          ok: false,
          error: classifyTransactionError(cause, "Failed to start IndexedDB transaction"),
        });
        return;
      }

      let settled = false;
      let capturedError: StorageError | unknown = null;
      let executorResult: StorageResult<T> | null = null;
      let executorThrew: unknown = null;
      let hasExecutorThrew = false;
      let txCompleted = false;

      const finish = (result: StorageResult<T>) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const executorPromise = executor(tx)
        .then((res) => {
          executorResult = res;
          if (!res.ok) {
            capturedError = res.error;
            try {
              tx.abort();
            } catch {
              finish(res);
            }
            return;
          }
          if (txCompleted) {
            finish(res);
          }
        })
        .catch((err) => {
          capturedError = err;
          executorThrew = err;
          hasExecutorThrew = true;
          try {
            tx.abort();
          } catch {
            finish({
              ok: false,
              error: classifyTransactionError(err, "IndexedDB transaction failed"),
            });
            return;
          }
          if (txCompleted) {
            finish({
              ok: false,
              error: classifyTransactionError(err, "IndexedDB transaction failed"),
            });
          }
        });

      tx.oncomplete = () => {
        txCompleted = true;
        if (executorResult) {
          finish(executorResult);
          return;
        }
        void executorPromise.then(() => {
          if (settled) return;
          if (executorResult) {
            finish(executorResult);
          } else if (hasExecutorThrew) {
            finish({
              ok: false,
              error: classifyTransactionError(executorThrew, "IndexedDB transaction failed"),
            });
          } else {
            finish(
              storageErr(
                "IO_FAILURE",
                "IndexedDB transaction completed without producing a result"
              )
            );
          }
        });
      };

      tx.onerror = () => {
        if (!capturedError) {
          capturedError = tx.error;
        }
      };

      tx.onabort = () => {
        if (executorResult && !executorResult.ok) {
          finish(executorResult);
          return;
        }
        const reason = capturedError ?? tx.error;
        if (reason instanceof StorageError) {
          finish({ ok: false, error: reason });
          return;
        }
        if (reason) {
          finish({
            ok: false,
            error: classifyTransactionError(reason, "IndexedDB transaction aborted"),
          });
          return;
        }
        finish(
          storageErr(
            "TRANSACTION_ABORTED",
            "IndexedDB transaction was aborted before completion"
          )
        );
      };
    });
  }

  async createProject(input: CreateProjectInput): Promise<StorageResult<LoadedProject>> {
    const blankRes = createBlankDocument(input, this.now());
    if (!blankRes.ok) {
      return blankRes;
    }
    const doc = blankRes.value;
    const projectId = doc.manifest.project_id.value;
    let preparedAssets: PreparedProjectAsset[] | undefined;
    if (input.initialAssets && input.initialAssets.length > 0) {
      const prepared = await prepareProjectAssets(projectId, input.initialAssets);
      if (!prepared.ok) {
        return prepared;
      }
      preparedAssets = prepared.value;
    }

    const commitRes = await this.commit(
      {
        projectId,
        expectedRevision: null,
        document: doc,
      },
      preparedAssets,
      input.initialBrief,
    );
    if (!commitRes.ok) {
      return commitRes;
    }

    return storageOk({
      projectId,
      documentId: doc.manifest.document_id.value,
      title: doc.manifest.title,
      document: doc,
      revision: commitRes.value.revision,
      documentRevision: doc.manifest.revision,
      writerTabId: commitRes.value.writerTabId,
      createdAt: doc.manifest.created_at,
      updatedAt: commitRes.value.updatedAt,
      migrated: false,
      migrationBackup: null,
      history: null,
      namedPoints: [],
    });
  }

  async importProjectArchive(input: ImportArchiveProjectInput): Promise<StorageResult<LoadedProject>> {
    const read = await readProjectArchive(input.bytes, input.migrationOptions);
    if (!read.ok) return read;
    const { document: doc, assets: initialAssets, brief: archiveBrief, migrated, migrations } = read.value;
    const title = input.newTitle?.trim() || doc.manifest.title.trim();
    if (title.length === 0) {
      return storageErr("VALIDATION", "Imported project title cannot be empty");
    }
    const newProjectId = input.newProjectId ?? createId().value;
    const newDocumentId = input.newDocumentId ?? createId().value;
    if (newProjectId === newDocumentId) {
      return storageErr("VALIDATION", "newProjectId and newDocumentId must be distinct");
    }
    // Validation, asset preparation and the project entry happen in one createProject call.
    // prepareProjectAssets rejects a bad asset before the transaction starts; the commit
    // transaction stores the project, checkpoint, history, journal and assets atomically.
    const created = await this.createProject({
      title,
      projectId: newProjectId,
      documentId: newDocumentId,
      initialDocument: doc,
      ...(initialAssets.length > 0 ? { initialAssets } : {}),
      ...(archiveBrief !== undefined ? { initialBrief: archiveBrief } : {}),
    });
    if (!created.ok) return created;
    return storageOk({
      ...created.value,
      migrated,
      archiveMigrations: migrations,
      briefImport: isStorableBrief(archiveBrief)
        ? { schema: archiveBrief.schema, supported: archiveBrief.schema === BRIEF_SCHEMA }
        : null,
    });
  }

  async open(projectId: string): Promise<StorageResult<LoadedProject>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }

    const txRes = await this.withTransaction<{
      project: StoredProjectRecord;
      history: unknown;
      journal: unknown;
    } | undefined>(
      [STORE_PROJECTS, STORE_HISTORY, STORE_JOURNAL],
      "readonly",
      async (tx) => {
        const store = tx.objectStore(STORE_PROJECTS);
        const record = await requestToPromise<unknown>(store.get(projectId));
        if (record === undefined) {
          return storageOk(undefined);
        }
        if (!isValidStoredProjectRecord(record)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Stored project record for "${projectId}" has invalid metadata`
          );
        }
        const history = await requestToPromise<unknown>(
          tx.objectStore(STORE_HISTORY).get(projectId)
        );
        const journal = await requestToPromise<unknown>(
          tx.objectStore(STORE_JOURNAL).get(projectId)
        );
        return storageOk({ project: record, history, journal });
      }
    );

    if (!txRes.ok) {
      return txRes;
    }
    if (!txRes.value) {
      return storageErr("NOT_FOUND", `Project "${projectId}" was not found`, { projectId });
    }

    return this.recordToLoadedProject(
      txRes.value.project,
      txRes.value.history,
      txRes.value.journal,
    );
  }

  async reopen(projectId: string): Promise<StorageResult<LoadedProject>> {
    // Force a fresh IndexedDB read and re-validation from disk.
    await this.closeDatabaseConnectionOnly();
    return this.open(projectId);
  }

  private async closeDatabaseConnectionOnly(): Promise<void> {
    const pending = this.dbPromise;
    this.dbPromise = null;
    if (pending) {
      const res = await pending;
      if (res.ok) {
        try {
          res.value.close();
        } catch {
          // ignore
        }
      }
    }
  }

  private async recordToLoadedProject(
    record: StoredProjectRecord,
    rawHistory: unknown = undefined,
    rawJournal: unknown = undefined,
  ): Promise<StorageResult<LoadedProject>> {
    const decoded = deserializeAndValidateDocument(record.documentJson, record.projectId);
    if (!decoded.ok) {
      return decoded;
    }
    const newer = findNewerFormatDocument(storedSnapshotJsons(rawHistory, rawJournal));
    if (newer) return { ok: false, error: newer };
    const historyRecord = deserializeHistoryRecord(
      rawHistory,
      record.projectId,
      record.storageRevision,
      this.maxHistoryEntriesPerProject,
      this.maxNamedPointsPerProject,
    );
    let journal: LoadedJournal | null = null;
    if (rawJournal !== undefined) {
      const replayed = await replayJournalRecord(rawJournal, record.projectId);
      if (replayed.ok) {
        const matches =
          replayed.value.discardedEntries === 0 &&
          replayed.value.record.storageRevision === record.storageRevision &&
          toJson(replayed.value.document) === record.documentJson;
        journal = {
          baseDocumentRevision: replayed.value.record.baseDocumentRevision,
          baseStorageRevision: replayed.value.record.baseStorageRevision,
          entryCount: replayed.value.validEntries,
          discardedEntries: replayed.value.discardedEntries,
          replayed: matches,
          lastOrder:
            replayed.value.validEntries > 0
              ? replayed.value.record.entries[replayed.value.validEntries - 1]!.order
              : null,
        };
      }
    }
    return storageOk({
      projectId: record.projectId,
      documentId: decoded.value.document.manifest.document_id.value,
      title: decoded.value.document.manifest.title,
      document: decoded.value.document,
      revision: record.storageRevision,
      documentRevision: decoded.value.document.manifest.revision,
      writerTabId: record.writerTabId,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      migrated: decoded.value.migrated,
      migrationBackup: decoded.value.backup,
      history: historyRecord?.history ?? null,
      namedPoints: historyRecord?.namedPoints ?? [],
      journal,
    });
  }

  async readRevision(projectId: string): Promise<StorageResult<RevisionInfo | null>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }

    return this.withTransaction<RevisionInfo | null>(
      [STORE_PROJECTS],
      "readonly",
      async (tx) => {
        const store = tx.objectStore(STORE_PROJECTS);
        const record = await requestToPromise<unknown>(store.get(projectId));
        if (record === undefined) {
          return storageOk(null);
        }
        if (!isValidStoredProjectRecord(record)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Stored project record for "${projectId}" has invalid metadata`
          );
        }
        return storageOk({
          projectId: record.projectId,
          documentId: record.documentId,
          revision: record.storageRevision,
          documentRevision: record.documentRevision,
          writerTabId: record.writerTabId,
          updatedAt: record.updatedAt,
        });
      }
    );
  }

  async save(input: CommitCheckpointInput): Promise<StorageResult<CommitResult>> {
    return this.commit(input);
  }

  private async prepareJournalPlan(
    input: CommitCheckpointInput,
    document: Document,
    documentJson: string,
    nowIso: string,
  ): Promise<StorageResult<JournalPlan>> {
    const journalInput = input.journal;
    if (journalInput === undefined) {
      return storageOk({ mode: "delete" });
    }
    if (!Array.isArray(journalInput)) {
      return storageErr("VALIDATION", "journal must be an array of editor batches");
    }

    const preflight = await this.withTransaction<{ project: unknown; journal: unknown }>(
      [STORE_PROJECTS, STORE_JOURNAL],
      "readonly",
      async (tx) => {
        const project = await requestToPromise<unknown>(
          tx.objectStore(STORE_PROJECTS).get(input.projectId),
        );
        const journal = await requestToPromise<unknown>(
          tx.objectStore(STORE_JOURNAL).get(input.projectId),
        );
        return storageOk({ project, journal });
      },
    );
    if (!preflight.ok) return preflight;

    const rawProject = preflight.value.project;
    const rawJournal = preflight.value.journal;
    if (rawProject !== undefined && !isValidStoredProjectRecord(rawProject)) {
      return storageErr(
        "CORRUPTED_DATA",
        `Existing project record for "${input.projectId}" is corrupted`,
      );
    }
    const existingProject = rawProject as StoredProjectRecord | undefined;
    if (existingProject) {
      const conflict = existingProjectConflictError(existingProject, input.expectedRevision, this.tabId);
      if (conflict) return { ok: false, error: conflict };
    } else if (input.expectedRevision !== null && input.expectedRevision !== 0) {
      return storageErr(
        "NOT_FOUND",
        `Cannot commit expectedRevision ${input.expectedRevision}: project "${input.projectId}" does not exist or was deleted`,
        { projectId: input.projectId, expectedRevision: input.expectedRevision },
      );
    }

    const nextStorageRevision = existingProject ? existingProject.storageRevision + 1 : 1;
    let existingDocument: Document | null = null;
    // Without batches the stored document only matters when it equals the new one: otherwise the
    // journal starts again from the new document, and parsing the old one would be wasted.
    if (existingProject && (journalInput.length > 0 || existingProject.documentJson === documentJson)) {
      const decoded = deserializeAndValidateDocument(existingProject.documentJson, input.projectId);
      if (decoded.ok) existingDocument = decoded.value.document;
    }

    const resetPlan = (): StorageResult<JournalPlan> =>
      storageOk({
        mode: "put",
        record: {
          journalKey: input.projectId,
          schemaVersion: DOCUMENT_JOURNAL_SCHEMA_VERSION,
          projectId: input.projectId,
          storageRevision: nextStorageRevision,
          baseStorageRevision: nextStorageRevision,
          baseDocumentRevision: document.manifest.revision,
          baseDocumentJson: documentJson,
          entries: [],
          updatedAt: nowIso,
        },
      });

    if (journalInput.length === 0) {
      if (existingProject && existingDocument && existingProject.documentJson === documentJson) {
        if (rawJournal === undefined) {
          return storageOk({ mode: "delete" });
        }
        const replayed = await replayJournalRecord(rawJournal, input.projectId);
        if (
          replayed.ok &&
          replayed.value.discardedEntries === 0 &&
          replayed.value.record.storageRevision === existingProject.storageRevision &&
          toJson(replayed.value.document) === documentJson
        ) {
          return storageOk({
            mode: "put",
            record: {
              ...replayed.value.record,
              storageRevision: nextStorageRevision,
              updatedAt: nowIso,
            },
          });
        }
        return resetPlan();
      }
      return resetPlan();
    }

    if (!existingProject || !existingDocument) {
      return storageErr(
        "VALIDATION",
        "Journal batches require an existing valid project document",
      );
    }

    let baseDocumentJson = existingProject.documentJson;
    let baseDocumentRevision = existingDocument.manifest.revision;
    let baseStorageRevision = existingProject.storageRevision;
    let existingEntries: StoredJournalEntry[] = [];
    // Null when the entries were not replayed; the one state trimming may need is then rebuilt below.
    let existingStates: Document[] | null = [];
    let currentDocument = existingDocument;
    let lastOrder = 0;
    let lastStorageRevision = existingProject.storageRevision;

    const written = this.lastWrittenJournal;
    if (
      written !== null &&
      written.record.storageRevision === existingProject.storageRevision &&
      written.documentJson === existingProject.documentJson &&
      isSameJournalRecord(rawJournal, written.record)
    ) {
      // This repository checked these entries when it wrote them and nothing in the store has changed
      // since, so replaying them again (a whole-document pass per entry) would give the stored document.
      baseDocumentJson = written.record.baseDocumentJson;
      baseDocumentRevision = written.record.baseDocumentRevision;
      baseStorageRevision = written.record.baseStorageRevision;
      existingEntries = written.record.entries;
      existingStates = null;
      lastOrder = existingEntries.at(-1)?.order ?? 0;
      lastStorageRevision = existingEntries.at(-1)?.storageRevision ?? baseStorageRevision;
    } else if (rawJournal !== undefined) {
      const replayed = await replayJournalRecord(rawJournal, input.projectId);
      if (
        replayed.ok &&
        replayed.value.discardedEntries === 0 &&
        replayed.value.record.storageRevision === existingProject.storageRevision &&
        toJson(replayed.value.document) === existingProject.documentJson
      ) {
        baseDocumentJson = replayed.value.record.baseDocumentJson;
        baseDocumentRevision = replayed.value.record.baseDocumentRevision;
        baseStorageRevision = replayed.value.record.baseStorageRevision;
        existingEntries = replayed.value.record.entries;
        existingStates = replayed.value.states;
        currentDocument = replayed.value.document;
        lastOrder = existingEntries.at(-1)?.order ?? 0;
        lastStorageRevision = existingEntries.at(-1)?.storageRevision ?? baseStorageRevision;
      }
    }

    const newEntries: StoredJournalEntry[] = [];
    const newStates: Document[] = [];
    for (const batch of journalInput) {
      if (!batch || typeof batch !== "object") {
        return storageErr("VALIDATION", "Invalid journal batch");
      }
      if (batch.baseRevision !== currentDocument.manifest.revision) {
        return storageErr(
          "VALIDATION",
          `Journal batch base revision ${batch.baseRevision} does not match current revision ${currentDocument.manifest.revision}`,
        );
      }
      if (nextStorageRevision < lastStorageRevision) {
        return storageErr("VALIDATION", "Journal storage revision moved backwards");
      }
      const order = lastOrder + 1;
      const built = await buildJournalEntry({
        projectId: input.projectId,
        order,
        baseRevision: batch.baseRevision,
        storageRevision: nextStorageRevision,
        batch,
      });
      if (!built.ok) return built;

      const store = new DocumentStore({ document: currentDocument });
      const applied = store.applyBatch({
        expected_revision: batch.baseRevision,
        operations: batch.operations,
        ...(batch.idempotencyKey ? { idempotency_key: batch.idempotencyKey } : {}),
      });
      if (!applied.ok) {
        return storageErr(
          "VALIDATION",
          `Journal batch ${order} cannot replay: ${applied.error.message}`,
          applied.error.details,
          applied.error,
        );
      }
      if (applied.value.revision !== built.value.resultRevision) {
        return storageErr(
          "VALIDATION",
          `Journal batch ${order} produced revision ${applied.value.revision}`,
        );
      }
      const nextDocument = store.cloneDocument();
      nextDocument.manifest.updated_at = batch.updatedAt;
      const validated = validateStrict(nextDocument);
      if (!validated.ok) {
        return storageErr(
          "VALIDATION",
          `Journal batch ${order} produced an invalid document: ${validated.error.message}`,
          validated.error.details,
          validated.error,
        );
      }
      currentDocument = validated.value;
      newEntries.push(built.value);
      newStates.push(currentDocument);
      lastOrder = order;
      lastStorageRevision = nextStorageRevision;
    }

    if (toJson(currentDocument) !== documentJson) {
      return storageErr("VALIDATION", "Journal batches do not reproduce the committed document");
    }

    const combinedEntries = [...existingEntries, ...newEntries];
    let finalBaseDocumentJson = baseDocumentJson;
    let finalBaseDocumentRevision = baseDocumentRevision;
    let finalBaseStorageRevision = baseStorageRevision;
    let finalEntries = combinedEntries;

    if (combinedEntries.length > this.maxJournalEntriesPerProject) {
      const excess = combinedEntries.length - this.maxJournalEntriesPerProject;
      if (this.maxJournalEntriesPerProject === 0) {
        finalBaseDocumentJson = documentJson;
        finalBaseDocumentRevision = currentDocument.manifest.revision;
        finalBaseStorageRevision = nextStorageRevision;
        finalEntries = [];
      } else {
        let finalBaseDocument: Document;
        if (excess > existingEntries.length) {
          finalBaseDocument = newStates[excess - existingEntries.length - 1]!;
        } else if (existingStates) {
          finalBaseDocument = existingStates[excess - 1]!;
        } else {
          const prefix = await replayJournalRecord(
            { ...(rawJournal as StoredJournalRecord), entries: existingEntries.slice(0, excess) },
            input.projectId,
          );
          if (!prefix.ok) return prefix;
          if (prefix.value.discardedEntries > 0) {
            return storageErr("CORRUPTED_DATA", prefix.value.reason ?? "Stored journal cannot be replayed");
          }
          finalBaseDocument = prefix.value.document;
        }
        const serializedBase = validateAndSerializeDocument(finalBaseDocument, input.projectId);
        if (!serializedBase.ok) return serializedBase;
        finalBaseDocumentJson = serializedBase.value.json;
        finalBaseDocumentRevision = finalBaseDocument.manifest.revision;
        finalBaseStorageRevision = combinedEntries[excess - 1]!.storageRevision;
        finalEntries = combinedEntries.slice(excess);
      }
    }

    return storageOk({
      mode: "put",
      record: {
        journalKey: input.projectId,
        schemaVersion: DOCUMENT_JOURNAL_SCHEMA_VERSION,
        projectId: input.projectId,
        storageRevision: nextStorageRevision,
        baseStorageRevision: finalBaseStorageRevision,
        baseDocumentRevision: finalBaseDocumentRevision,
        baseDocumentJson: finalBaseDocumentJson,
        entries: finalEntries,
        updatedAt: nowIso,
      },
    });
  }

  async commit(
    input: CommitCheckpointInput,
    preparedAssets?: readonly PreparedProjectAsset[],
    /** Brief JSON written in the same transaction (new project from an archive/copy, recovery restore). */
    briefWrite?: unknown,
  ): Promise<StorageResult<CommitResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (briefWrite !== undefined && !isStorableBrief(briefWrite)) {
      return storageErr("VALIDATION", "Brief must be a JSON object with a string schema", {
        projectId: input.projectId,
      });
    }
    if (
      input.expectedRevision !== null &&
      (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0)
    ) {
      return storageErr(
        "VALIDATION",
        `expectedRevision must be null or a non-negative integer, got ${String(input.expectedRevision)}`
      );
    }

    const serialized = validateAndSerializeDocument(input.document, input.projectId);
    if (!serialized.ok) {
      return serialized;
    }

    const { document: validDoc, json: documentJson, byteLength } = serialized.value;
    const serializedHistory = serializeDocumentHistory(
      input.history,
      input.projectId,
      this.maxHistoryEntriesPerProject,
      input.namedPoints,
      this.maxNamedPointsPerProject,
      this.maxHistoryBytesPerProject,
    );
    if (!serializedHistory.ok) {
      return serializedHistory;
    }
    const historyPayload = serializedHistory.value;
    const nowIso = this.now().toISOString();

    const assetBatch = preparedAssets ?? [];
    for (const asset of assetBatch) {
      if (asset.projectId !== input.projectId) {
        return storageErr(
          "VALIDATION",
          `Asset ${asset.sha256} does not belong to project "${input.projectId}"`,
        );
      }
    }

    const journalPlanRes = await this.prepareJournalPlan(input, validDoc, documentJson, nowIso);
    if (!journalPlanRes.ok) {
      return journalPlanRes;
    }
    const journalPlan = journalPlanRes.value;

    // Shared asset blobs and usage counters are updated atomically with the
    // document/checkpoint/journal writes (RS11).
    const storeNames = [
      STORE_PROJECTS,
      STORE_CHECKPOINTS,
      STORE_HISTORY,
      STORE_JOURNAL,
      STORE_ASSETS,
      STORE_TRASH,
      STORE_ASSET_BLOBS,
      STORE_ASSET_REFS,
      ...(briefWrite !== undefined ? [STORE_BRIEFS] : []),
    ];

    const txRes = await this.withTransaction<CommitResult>(
      storeNames,
      "readwrite",
      async (tx) => {
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const checkpointsStore = tx.objectStore(STORE_CHECKPOINTS);
        const historyStore = tx.objectStore(STORE_HISTORY);
        const journalStore = tx.objectStore(STORE_JOURNAL);

        const rawExisting = await requestToPromise<unknown>(projectsStore.get(input.projectId));
        // Never overwrite a project written by a newer build.
        const newerExisting = findNewerFormatDocument([
          (rawExisting as { documentJson?: unknown } | undefined)?.documentJson,
        ]);
        if (newerExisting) return { ok: false, error: newerExisting };

        let nextStorageRevision: number;
        let createdAt = validDoc.manifest.created_at || nowIso;

        if (rawExisting === undefined) {
          if (input.expectedRevision !== null && input.expectedRevision !== 0) {
            return storageErr(
              "NOT_FOUND",
              `Cannot commit expectedRevision ${input.expectedRevision}: project "${input.projectId}" does not exist or was deleted`,
              { projectId: input.projectId, expectedRevision: input.expectedRevision }
            );
          }
          nextStorageRevision = 1;
        } else {
          if (!isValidStoredProjectRecord(rawExisting)) {
            return storageErr(
              "CORRUPTED_DATA",
              `Existing project record for "${input.projectId}" is corrupted`
            );
          }

          if (input.expectedRevision === null || input.expectedRevision === 0) {
            if (rawExisting.writerTabId !== this.tabId) {
              return storageErr(
                "TAB_CONFLICT",
                `Another tab ("${rawExisting.writerTabId}") already created project "${input.projectId}" at revision ${rawExisting.storageRevision}`,
                {
                  projectId: input.projectId,
                  expectedRevision: input.expectedRevision,
                  currentRevision: rawExisting.storageRevision,
                  currentWriterTabId: rawExisting.writerTabId,
                  localTabId: this.tabId,
                  currentUpdatedAt: rawExisting.updatedAt,
                }
              );
            }
            return storageErr(
              "REVISION_CONFLICT",
              `Project "${input.projectId}" already exists at revision ${rawExisting.storageRevision}`,
              {
                projectId: input.projectId,
                expectedRevision: input.expectedRevision,
                currentRevision: rawExisting.storageRevision,
                localTabId: this.tabId,
              }
            );
          }

          if (rawExisting.storageRevision !== input.expectedRevision) {
            if (rawExisting.writerTabId !== this.tabId) {
              return storageErr(
                "TAB_CONFLICT",
                `Tab conflict on "${input.projectId}": expected revision ${input.expectedRevision}, but tab "${rawExisting.writerTabId}" already committed revision ${rawExisting.storageRevision}`,
                {
                  projectId: input.projectId,
                  expectedRevision: input.expectedRevision,
                  currentRevision: rawExisting.storageRevision,
                  currentWriterTabId: rawExisting.writerTabId,
                  localTabId: this.tabId,
                  currentUpdatedAt: rawExisting.updatedAt,
                }
              );
            }
            return storageErr(
              "REVISION_CONFLICT",
              `Stale revision conflict on "${input.projectId}": expected ${input.expectedRevision}, current is ${rawExisting.storageRevision}`,
              {
                projectId: input.projectId,
                expectedRevision: input.expectedRevision,
                currentRevision: rawExisting.storageRevision,
                localTabId: this.tabId,
              }
            );
          }

          nextStorageRevision = rawExisting.storageRevision + 1;
          createdAt = rawExisting.createdAt;
        }

        const compactedHistory = compactHistoryPayload({
          payload: historyPayload,
          projectId: input.projectId,
          storageRevision: nextStorageRevision,
          updatedAt: nowIso,
          maxBytes: this.maxHistoryBytesPerProject,
        });
        if (!compactedHistory.ok) {
          return compactedHistory;
        }
        const historyToStore = compactedHistory.value;

        const nextRecord: StoredProjectRecord = {
          schemaVersion: STORAGE_SCHEMA_VERSION,
          projectId: input.projectId,
          documentId: validDoc.manifest.document_id.value,
          title: validDoc.manifest.title,
          formatVersion: validDoc.manifest.format_version,
          storageRevision: nextStorageRevision,
          documentRevision: validDoc.manifest.revision,
          documentJson,
          writerTabId: this.tabId,
          createdAt,
          updatedAt: nowIso,
        };

        const checkpointRecord: StoredCheckpointRecord = {
          checkpointKey: `${input.projectId}:${nextStorageRevision}`,
          schemaVersion: STORAGE_SCHEMA_VERSION,
          projectId: input.projectId,
          documentId: validDoc.manifest.document_id.value,
          storageRevision: nextStorageRevision,
          documentRevision: validDoc.manifest.revision,
          documentJson,
          writerTabId: this.tabId,
          createdAt: nowIso,
        };

        await requestToPromise(projectsStore.put(nextRecord));
        await requestToPromise(checkpointsStore.put(checkpointRecord));
        if (historyToStore) {
          const historyRecord = buildStoredHistoryRecord(
            input.projectId,
            nextStorageRevision,
            historyToStore,
            nowIso,
          );
          await requestToPromise(historyStore.put(historyRecord));
        } else {
          await requestToPromise(historyStore.delete(input.projectId));
        }
        if (journalPlan.mode === "put") {
          await requestToPromise(journalStore.put(journalPlan.record));
        } else {
          await requestToPromise(journalStore.delete(input.projectId));
        }
        if (assetBatch.length > 0) {
          await writePreparedAssets(tx, assetBatch, nowIso);
        }
        if (briefWrite !== undefined) {
          const briefRes = await putBriefInTx(tx, input.projectId, briefWrite, this.tabId, nowIso);
          if (!briefRes.ok) return briefRes;
        }

        if (this.maxCheckpointsPerProject > 0) {
          const checkpointsIndex = checkpointsStore.index(INDEX_CHECKPOINTS_PROJECT_ID);
          // K07 stage 4: only the keys. `getAll` read every stored checkpoint, each with its whole
          // document JSON (20 MB at 50 000 nodes, up to DEFAULT_MAX_CHECKPOINTS of them), on every save
          // just to count them and find the oldest.
          const keys = await requestToPromise<IDBValidKey[]>(checkpointsIndex.getAllKeys(input.projectId));
          if (keys.length > this.maxCheckpointsPerProject) {
            const stale = oldestCheckpointKeys(keys, input.projectId, keys.length - this.maxCheckpointsPerProject);
            if (stale) {
              for (const key of stale) await requestToPromise(checkpointsStore.delete(key));
            } else {
              // A key that is not `<projectId>:<revision>`: read the records, as before.
              const allCheckpoints = await requestToPromise<StoredCheckpointRecord[]>(
                checkpointsIndex.getAll(input.projectId)
              );
              allCheckpoints.sort((a, b) => a.storageRevision - b.storageRevision);
              const excess = allCheckpoints.length - this.maxCheckpointsPerProject;
              for (let i = 0; i < excess; i++) {
                await requestToPromise(checkpointsStore.delete(allCheckpoints[i].checkpointKey));
              }
            }
          }
        }

        // Recompute shared asset usage counters after all document, history and
        // checkpoint changes in this transaction (RS11). The fast path skips the
        // full scan for projects that never touch assets.
        const previousDocJson = isValidStoredProjectRecord(rawExisting)
          ? rawExisting.documentJson
          : undefined;
        const needsAssetReview =
          assetBatch.length > 0 ||
          jsonDocumentMayReferenceAsset(previousDocJson) ||
          jsonDocumentMayReferenceAsset(documentJson) ||
          historyPayloadMayReferenceAsset(historyPayload) ||
          (await transactionHasSharedAssetState(tx));
        if (needsAssetReview) {
          await refreshAssetReferencesTx(tx, nowIso);
        }

        if (this.onBeforeCommitCallback) {
          this.onBeforeCommitCallback({
            projectId: input.projectId,
            nextRevision: nextStorageRevision,
            byteLength,
            transaction: tx,
          });
        }

        return storageOk({
          projectId: input.projectId,
          documentId: nextRecord.documentId,
          revision: nextStorageRevision,
          documentRevision: nextRecord.documentRevision,
          writerTabId: this.tabId,
          updatedAt: nowIso,
          byteLength,
        });
      }
    );

    if (txRes.ok) {
      this.lastWrittenJournal =
        journalPlan.mode === "put" && hasUniqueIdempotencyKeys(journalPlan.record)
          ? { record: journalPlan.record, documentJson }
          : null;
      this.broadcastNotification({
        type: "checkpoint-committed",
        projectId: txRes.value.projectId,
        revision: txRes.value.revision,
        writerTabId: this.tabId,
        updatedAt: txRes.value.updatedAt,
      });
    }

    return txRes;
  }

  async list(): Promise<StorageResult<ProjectSummary[]>> {
    return this.listProjects();
  }

  async listProjects(): Promise<StorageResult<ProjectSummary[]>> {
    const txRes = await this.withTransaction<ProjectSummary[]>(
      [STORE_PROJECTS],
      "readonly",
      async (tx) => {
        const store = tx.objectStore(STORE_PROJECTS);
        const rawList = await requestToPromise<unknown[]>(store.getAll());
        const summaries: ProjectSummary[] = [];
        for (const item of rawList) {
          if (!isValidStoredProjectRecord(item)) {
            continue;
          }
          summaries.push({
            projectId: item.projectId,
            documentId: item.documentId,
            title: item.title,
            formatVersion: item.formatVersion,
            revision: item.storageRevision,
            documentRevision: item.documentRevision,
            writerTabId: item.writerTabId,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
            byteLength: utf8ByteLength(item.documentJson),
          });
        }
        summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return storageOk(summaries);
      }
    );

    return txRes;
  }

  /**
   * v8 migration: one `projectMeta` row per existing project (starred false, no folder,
   * lastOpenedAt from the legacy last-context data, else updatedAt). Idempotent: a project that
   * already has a row is left untouched, so running it twice never resets a star or folder.
   */
  private async backfillProjectMeta(db: IDBDatabase): Promise<void> {
    const legacy = readLegacyLastOpened();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_PROJECT_META], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Project meta backfill aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("Project meta backfill failed"));
      const projectsReq = tx.objectStore(STORE_PROJECTS).getAll();
      projectsReq.onsuccess = () => {
        const metaStore = tx.objectStore(STORE_PROJECT_META);
        const existingReq = metaStore.getAll();
        existingReq.onsuccess = () => {
          const have = new Set(
            (existingReq.result as unknown[]).filter(isValidMetaRecord).map((row) => row.projectId),
          );
          for (const item of projectsReq.result as unknown[]) {
            if (!isValidStoredProjectRecord(item) || have.has(item.projectId)) continue;
            metaStore.put(initialMetaRecord(item, legacy));
          }
        };
      };
    });
  }

  /** Meta rows and folders for the project list. Rows for projects that have none are simply absent. */
  async listLibrary(): Promise<StorageResult<ProjectLibrarySnapshot>> {
    return this.withTransaction<ProjectLibrarySnapshot>(
      [STORE_PROJECT_META, STORE_FOLDERS],
      "readonly",
      async (tx) => {
        const rawMeta = await requestToPromise<unknown[]>(tx.objectStore(STORE_PROJECT_META).getAll());
        const rawFolders = await requestToPromise<unknown[]>(tx.objectStore(STORE_FOLDERS).getAll());
        const meta: Record<string, StoredProjectMetaRecord> = {};
        for (const row of rawMeta) {
          if (isValidMetaRecord(row)) meta[row.projectId] = row;
        }
        return storageOk({ meta, folders: sortFolders(rawFolders.filter(isValidFolderRecord)) });
      },
    );
  }

  private async updateProjectMeta(
    projectId: string,
    update: (current: StoredProjectMetaRecord) => StoredProjectMetaRecord | null,
    requireFolderId?: string | null,
  ): Promise<StorageResult<StoredProjectMetaRecord>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }
    return this.withTransaction<StoredProjectMetaRecord>(
      [STORE_PROJECTS, STORE_PROJECT_META, STORE_FOLDERS],
      "readwrite",
      async (tx) => {
        const rawProject = await requestToPromise<unknown>(tx.objectStore(STORE_PROJECTS).get(projectId));
        if (!isValidStoredProjectRecord(rawProject)) {
          return storageErr("NOT_FOUND", `Project "${projectId}" was not found`, { projectId });
        }
        if (requireFolderId) {
          const folder = await requestToPromise<unknown>(tx.objectStore(STORE_FOLDERS).get(requireFolderId));
          if (!isValidFolderRecord(folder)) {
            return storageErr("NOT_FOUND", `Folder "${requireFolderId}" was not found`, { folderId: requireFolderId });
          }
        }
        const metaStore = tx.objectStore(STORE_PROJECT_META);
        const rawRow = await requestToPromise<unknown>(metaStore.get(projectId));
        const current = isValidMetaRecord(rawRow)
          ? rawRow
          : initialMetaRecord(rawProject, readLegacyLastOpened());
        const next = update(current);
        if (next === null) return storageOk(current);
        await requestToPromise(metaStore.put(next));
        return storageOk(next);
      },
    );
  }

  async setProjectStarred(projectId: string, starred: boolean): Promise<StorageResult<StoredProjectMetaRecord>> {
    return this.updateProjectMeta(projectId, (current) =>
      current.starred === starred ? null : { ...current, starred },
    );
  }

  /** Moves a project into a folder, or back to "No folder" with null. */
  async setProjectFolder(projectId: string, folderId: string | null): Promise<StorageResult<StoredProjectMetaRecord>> {
    return this.updateProjectMeta(
      projectId,
      (current) => (current.folderId === folderId ? null : { ...current, folderId }),
      folderId,
    );
  }

  async markProjectOpened(projectId: string, at?: Date): Promise<StorageResult<StoredProjectMetaRecord>> {
    const lastOpenedAt = (at ?? this.now()).toISOString();
    return this.updateProjectMeta(projectId, (current) => ({ ...current, lastOpenedAt }));
  }

  async createFolder(name: string): Promise<StorageResult<ProjectFolder>> {
    return this.withTransaction<ProjectFolder>([STORE_FOLDERS], "readwrite", async (tx) => {
      const store = tx.objectStore(STORE_FOLDERS);
      const folders = (await requestToPromise<unknown[]>(store.getAll())).filter(isValidFolderRecord);
      const checked = checkFolderName(name, folders);
      if (!checked.ok) return storageErr("VALIDATION", `Invalid folder name (${checked.reason})`, { reason: checked.reason });
      const folder: ProjectFolder = {
        id: createId().value,
        name: checked.name,
        createdAt: this.now().toISOString(),
        order: nextFolderOrder(folders),
      };
      await requestToPromise(store.put(folder));
      return storageOk(folder);
    });
  }

  async renameFolder(folderId: string, name: string): Promise<StorageResult<ProjectFolder>> {
    return this.withTransaction<ProjectFolder>([STORE_FOLDERS], "readwrite", async (tx) => {
      const store = tx.objectStore(STORE_FOLDERS);
      const folders = (await requestToPromise<unknown[]>(store.getAll())).filter(isValidFolderRecord);
      const current = folders.find((folder) => folder.id === folderId);
      if (!current) return storageErr("NOT_FOUND", `Folder "${folderId}" was not found`, { folderId });
      const checked = checkFolderName(name, folders, folderId);
      if (!checked.ok) return storageErr("VALIDATION", `Invalid folder name (${checked.reason})`, { reason: checked.reason });
      const next: ProjectFolder = { ...current, name: checked.name };
      await requestToPromise(store.put(next));
      return storageOk(next);
    });
  }

  /** Deletes the folder only. Its projects return to "No folder" in the same transaction; none is deleted. */
  async deleteFolder(folderId: string): Promise<StorageResult<DeleteFolderResult>> {
    return this.withTransaction<DeleteFolderResult>(
      [STORE_FOLDERS, STORE_PROJECT_META],
      "readwrite",
      async (tx) => {
        const folders = tx.objectStore(STORE_FOLDERS);
        const existing = await requestToPromise<unknown>(folders.get(folderId));
        if (!isValidFolderRecord(existing)) {
          return storageErr("NOT_FOUND", `Folder "${folderId}" was not found`, { folderId });
        }
        const metaStore = tx.objectStore(STORE_PROJECT_META);
        const rows = (await requestToPromise<unknown[]>(metaStore.getAll())).filter(isValidMetaRecord);
        let movedProjects = 0;
        for (const row of rows) {
          if (row.folderId !== folderId) continue;
          await requestToPromise(metaStore.put({ ...row, folderId: null }));
          movedProjects += 1;
        }
        await requestToPromise(folders.delete(folderId));
        return storageOk({ folderId, movedProjects });
      },
    );
  }

  async renameProject(input: RenameProjectInput): Promise<StorageResult<LoadedProject>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    const trimmedTitle = input.title.trim();
    if (trimmedTitle.length === 0) {
      return storageErr("VALIDATION", "Project title cannot be empty");
    }
    const secretErr = assertNoSecretLeakage(trimmedTitle, "project.title");
    if (secretErr) {
      return { ok: false, error: secretErr };
    }

    const current = await this.open(input.projectId);
    if (!current.ok) {
      return current;
    }

    const updatedDoc: Document = structuredClone(current.value.document);
    updatedDoc.manifest.title = trimmedTitle;
    updatedDoc.manifest.updated_at = this.now().toISOString();
    updatedDoc.manifest.revision = current.value.documentRevision + 1;

    const commitRes = await this.commit({
      projectId: input.projectId,
      expectedRevision: input.expectedRevision,
      document: updatedDoc,
      history: current.value.history,
      namedPoints: current.value.namedPoints,
    });
    if (!commitRes.ok) {
      return commitRes;
    }

    return storageOk({
      projectId: input.projectId,
      documentId: updatedDoc.manifest.document_id.value,
      title: updatedDoc.manifest.title,
      document: updatedDoc,
      revision: commitRes.value.revision,
      documentRevision: updatedDoc.manifest.revision,
      writerTabId: commitRes.value.writerTabId,
      createdAt: current.value.createdAt,
      updatedAt: commitRes.value.updatedAt,
      migrated: current.value.migrated,
      migrationBackup: current.value.migrationBackup,
      history: current.value.history,
      namedPoints: current.value.namedPoints,
    });
  }

  async updateProjectSettings(
    input: UpdateProjectSettingsInput,
  ): Promise<StorageResult<LoadedProject>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId \"${input.projectId}\"`);
    }
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
      return storageErr(
        "VALIDATION",
        `expectedRevision must be a positive integer, got ${String(input.expectedRevision)}`,
      );
    }
    if (input.title === undefined && input.artworkTheme === undefined) {
      return storageErr("VALIDATION", "No project settings to update");
    }
    let trimmedTitle: string | undefined;
    if (input.title !== undefined) {
      trimmedTitle = input.title.trim();
      if (trimmedTitle.length === 0) {
        return storageErr("VALIDATION", "Project title cannot be empty");
      }
      const secretErr = assertNoSecretLeakage(trimmedTitle, "project.title");
      if (secretErr) return { ok: false, error: secretErr };
    }
    if (
      input.artworkTheme !== undefined &&
      input.artworkTheme !== "light" &&
      input.artworkTheme !== "dark"
    ) {
      return storageErr(
        "VALIDATION",
        `artworkTheme must be \"light\" or \"dark\", got ${String(input.artworkTheme)}`,
      );
    }

    const current = await this.open(input.projectId);
    if (!current.ok) return current;
    if (current.value.revision !== input.expectedRevision) {
      return storageErr(
        "REVISION_CONFLICT",
        `Stale revision conflict on \"${input.projectId}\": expected ${input.expectedRevision}, current is ${current.value.revision}`,
        {
          projectId: input.projectId,
          expectedRevision: input.expectedRevision,
          currentRevision: current.value.revision,
        },
      );
    }

    const existingDoc = current.value.document;
    const existingTheme = existingDoc.manifest.artwork_theme ?? "light";
    const titleChanged = trimmedTitle !== undefined && trimmedTitle !== existingDoc.manifest.title;
    const themeChanged =
      input.artworkTheme !== undefined && input.artworkTheme !== existingTheme;
    if (!titleChanged && !themeChanged) {
      return storageOk(current.value);
    }

    const nowIso = this.now().toISOString();
    let nextDoc: Document;
    if (themeChanged) {
      const operations: Operation[] = [
        { kind: "SetArtworkTheme", theme: input.artworkTheme! },
      ];
      const store = new DocumentStore({ document: structuredClone(existingDoc) });
      const applied = store.applyBatch({
        expected_revision: existingDoc.manifest.revision,
        operations,
      });
      if (!applied.ok) {
        return storageErr(
          "VALIDATION",
          `Project setting setArtworkTheme could not be applied: ${applied.error.message}`,
          applied.error.details,
          applied.error,
        );
      }
      nextDoc = store.cloneDocument();
      if (titleChanged) nextDoc.manifest.title = trimmedTitle!;
      nextDoc.manifest.updated_at = nowIso;
      const commitRes = await this.commit({
        projectId: input.projectId,
        expectedRevision: input.expectedRevision,
        document: nextDoc,
        history: current.value.history,
        namedPoints: current.value.namedPoints,
        // A title change is outside the editor batch journal, so start a new
        // canonical snapshot boundary. A theme-only change is an ordinary
        // validated operation and appends to the existing coherent journal.
        journal: titleChanged
          ? []
          : [
              {
                baseRevision: existingDoc.manifest.revision,
                operations,
                idempotencyKey: null,
                updatedAt: nowIso,
              },
            ],
      });
      if (!commitRes.ok) return commitRes;
    } else {
      nextDoc = structuredClone(existingDoc);
      nextDoc.manifest.title = trimmedTitle!;
      nextDoc.manifest.updated_at = nowIso;
      nextDoc.manifest.revision = existingDoc.manifest.revision + 1;
      const commitRes = await this.commit({
        projectId: input.projectId,
        expectedRevision: input.expectedRevision,
        document: nextDoc,
        history: current.value.history,
        namedPoints: current.value.namedPoints,
        journal: [],
      });
      if (!commitRes.ok) return commitRes;
    }

    return this.open(input.projectId);
  }

  async deleteProject(input: DeleteProjectInput): Promise<StorageResult<DeleteProjectResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }

    const txRes = await this.withTransaction<DeleteProjectResult>(
      [
        STORE_PROJECTS,
        STORE_CHECKPOINTS,
        STORE_ASSETS,
        STORE_HISTORY,
        STORE_JOURNAL,
        STORE_TRASH,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
        STORE_BRIEFS,
        STORE_PROJECT_META,
      ],
      "readwrite",
      async (tx) => {
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const checkpointsStore = tx.objectStore(STORE_CHECKPOINTS);
        const assetsStore = tx.objectStore(STORE_ASSETS);
        const historyStore = tx.objectStore(STORE_HISTORY);
        const journalStore = tx.objectStore(STORE_JOURNAL);

        const rawExisting = await requestToPromise<unknown>(projectsStore.get(input.projectId));
        if (rawExisting === undefined) {
          return storageErr("NOT_FOUND", `Project "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }

        if (input.expectedRevision !== undefined && isValidStoredProjectRecord(rawExisting)) {
          if (rawExisting.storageRevision !== input.expectedRevision) {
            if (rawExisting.writerTabId !== this.tabId) {
              return storageErr(
                "TAB_CONFLICT",
                `Tab conflict deleting "${input.projectId}": expected revision ${input.expectedRevision}, current is ${rawExisting.storageRevision} from tab "${rawExisting.writerTabId}"`,
                {
                  projectId: input.projectId,
                  expectedRevision: input.expectedRevision,
                  currentRevision: rawExisting.storageRevision,
                  currentWriterTabId: rawExisting.writerTabId,
                  localTabId: this.tabId,
                }
              );
            }
            return storageErr(
              "REVISION_CONFLICT",
              `Revision conflict deleting "${input.projectId}": expected ${input.expectedRevision}, current is ${rawExisting.storageRevision}`,
              {
                projectId: input.projectId,
                expectedRevision: input.expectedRevision,
                currentRevision: rawExisting.storageRevision,
              }
            );
          }
        }

        await requestToPromise(projectsStore.delete(input.projectId));
        await requestToPromise(historyStore.delete(input.projectId));
        await requestToPromise(journalStore.delete(input.projectId));
        await requestToPromise(tx.objectStore(STORE_BRIEFS).delete(input.projectId));
        await requestToPromise(tx.objectStore(STORE_PROJECT_META).delete(input.projectId));
        const checkpointsIndex = checkpointsStore.index(INDEX_CHECKPOINTS_PROJECT_ID);
        const checkpoints = await requestToPromise<StoredCheckpointRecord[]>(
          checkpointsIndex.getAll(input.projectId)
        );
        for (const cp of checkpoints) {
          await requestToPromise(checkpointsStore.delete(cp.checkpointKey));
        }
        const assetIndex = assetsStore.index(INDEX_ASSETS_PROJECT_ID);
        const rawAssets = await requestToPromise<unknown[]>(assetIndex.getAll(input.projectId));
        let deletedAssets = 0;
        for (const raw of rawAssets) {
          const key = assetKeyFromRaw(input.projectId, raw);
          if (!key) continue;
          await requestToPromise(assetsStore.delete(key));
          deletedAssets += 1;
        }
        await refreshAssetReferencesTx(tx, this.now().toISOString());

        return storageOk({
          projectId: input.projectId,
          deletedCheckpoints: checkpoints.length,
          deletedAssets,
        });
      }
    );

    if (txRes.ok) {
      this.broadcastNotification({
        type: "project-deleted",
        projectId: input.projectId,
        revision: null,
        writerTabId: this.tabId,
        updatedAt: this.now().toISOString(),
      });
    }

    return txRes;
  }

  async duplicateProject(input: DuplicateProjectInput): Promise<StorageResult<DuplicateProjectResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
      return storageErr(
        "VALIDATION",
        `expectedRevision must be a positive integer, got ${String(input.expectedRevision)}`,
      );
    }
    if (input.newProjectId !== undefined && !isValidId(input.newProjectId)) {
      return storageErr("VALIDATION", `Invalid newProjectId "${input.newProjectId}"`);
    }
    if (input.newDocumentId !== undefined && !isValidId(input.newDocumentId)) {
      return storageErr("VALIDATION", `Invalid newDocumentId "${input.newDocumentId}"`);
    }
    if (input.newTitle !== undefined) {
      const trimmed = input.newTitle.trim();
      if (trimmed.length === 0) {
        return storageErr("VALIDATION", "newTitle cannot be empty");
      }
      const secretErr = assertNoSecretLeakage(trimmed, "project.title");
      if (secretErr) return { ok: false, error: secretErr };
    }

    const txRes = await this.withTransaction<DuplicateProjectResult>(
      [
        STORE_PROJECTS,
        STORE_CHECKPOINTS,
        STORE_ASSETS,
        STORE_HISTORY,
        STORE_JOURNAL,
        STORE_TRASH,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
        STORE_BRIEFS,
      ],
      "readwrite",
      async (tx) => {
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const checkpointsStore = tx.objectStore(STORE_CHECKPOINTS);
        const assetsStore = tx.objectStore(STORE_ASSETS);
        const historyStore = tx.objectStore(STORE_HISTORY);
        const journalStore = tx.objectStore(STORE_JOURNAL);
        const trashStore = tx.objectStore(STORE_TRASH);
        const blobStore = tx.objectStore(STORE_ASSET_BLOBS);

        const rawSource = await requestToPromise<unknown>(projectsStore.get(input.projectId));
        if (rawSource === undefined) {
          return storageErr("NOT_FOUND", `Project "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        if (!isValidStoredProjectRecord(rawSource)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Stored project record for "${input.projectId}" has invalid metadata`,
            { projectId: input.projectId },
          );
        }
        const conflict = existingProjectConflictError(
          rawSource,
          input.expectedRevision,
          this.tabId,
        );
        if (conflict) return { ok: false, error: conflict };

        const decoded = deserializeAndValidateDocument(
          rawSource.documentJson,
          rawSource.projectId,
        );
        if (!decoded.ok) return decoded;
        const sourceDoc = decoded.value.document;
        const sourceTitle = sourceDoc.manifest.title.trim() || rawSource.title.trim() || translateNow("projects.fallbackName");
        const referencedRefs = collectAssetRefs(sourceDoc);

        const assetIndex = assetsStore.index(INDEX_ASSETS_PROJECT_ID);
        const rawAssets = await requestToPromise<unknown[]>(
          assetIndex.getAll(input.projectId),
        );
        const assetBySha = new Map<string, StoredAssetRecord>();
        for (const raw of rawAssets) {
          const inspected = inspectStoredAsset(raw, input.projectId);
          if (!inspected.ok) {
            return storageErr(
              "CORRUPTED_DATA",
              `Asset ${inspected.rejected.assetKey} for "${input.projectId}" is invalid: ${inspected.rejected.reason}`,
              { projectId: input.projectId, rejected: inspected.rejected },
            );
          }
          if (assetBySha.has(inspected.record.sha256)) {
            return storageErr(
              "CORRUPTED_DATA",
              `Project "${input.projectId}" contains duplicate asset ${inspected.record.sha256}`,
              { projectId: input.projectId, sha256: inspected.record.sha256 },
            );
          }
          assetBySha.set(inspected.record.sha256, inspected.record);
        }
        for (const sha256 of referencedRefs) {
          if (!assetBySha.has(sha256)) {
            return storageErr(
              "NOT_FOUND",
              `Referenced asset "${sha256}" is missing for project "${input.projectId}"`,
              { projectId: input.projectId, sha256 },
            );
          }
        }

        const copiedRefs = withOtherPictures(referencedRefs, sourceDoc, assetBySha);

        const rawExistingProjects = await requestToPromise<unknown[]>(projectsStore.getAll());
        const occupiedTitles: string[] = [];
        for (const raw of rawExistingProjects) {
          if (isValidStoredProjectRecord(raw)) occupiedTitles.push(raw.title);
        }
        occupiedTitles.push(sourceTitle);
        const requestedBase =
          input.newTitle !== undefined ? input.newTitle.trim() : sourceTitle;
        const copySuffix = translateNow("projects.copySuffix");
        const duplicateTitle = uniqueProjectTitle(
          requestedBase,
          occupiedTitles,
          copySuffix,
        );
        const titleAdjusted =
          duplicateTitle !==
          (input.newTitle !== undefined ? requestedBase : `${sourceTitle}${copySuffix}`);

        const reservedIds = collectDocumentIds(sourceDoc);
        reservedIds.add(input.projectId);
        if (input.newProjectId !== undefined) reservedIds.add(input.newProjectId);
        if (input.newDocumentId !== undefined) reservedIds.add(input.newDocumentId);
        const checkpointsIndex = checkpointsStore.index(INDEX_CHECKPOINTS_PROJECT_ID);
        const idTaken = async (id: string): Promise<boolean> => {
          if (await requestToPromise(projectsStore.get(id)) !== undefined) return true;
          if (await requestToPromise(trashStore.get(id)) !== undefined) return true;
          if (await requestToPromise(historyStore.get(id)) !== undefined) return true;
          if (await requestToPromise(journalStore.get(id)) !== undefined) return true;
          if ((await requestToPromise<unknown[]>(checkpointsIndex.getAll(id))).length > 0) return true;
          if ((await requestToPromise<unknown[]>(assetIndex.getAll(id))).length > 0) return true;
          return false;
        };
        const generateFreshId = async (): Promise<string | null> => {
          for (let attempt = 0; attempt < 100; attempt += 1) {
            const candidate = createId().value;
            if (reservedIds.has(candidate)) continue;
            if (await idTaken(candidate)) continue;
            reservedIds.add(candidate);
            return candidate;
          }
          return null;
        };

        let newProjectId: string;
        let newDocumentId: string;
        try {
          newProjectId = input.newProjectId ?? (await generateFreshId())!;
          if (!newProjectId) {
            return storageErr("IO_FAILURE", "Could not allocate a unique project id for the copy");
          }
          if (collectDocumentIds(sourceDoc).has(newProjectId)) {
            return storageErr(
              "VALIDATION",
              `newProjectId "${newProjectId}" collides with an existing id in the source project`,
            );
          }
          if (await idTaken(newProjectId)) {
            return storageErr(
              "REVISION_CONFLICT",
              `newProjectId "${newProjectId}" is already occupied in local storage`,
              { projectId: newProjectId, reason: "PROJECT_ID_OCCUPIED" },
            );
          }
          reservedIds.add(newProjectId);
          newDocumentId = input.newDocumentId ?? (await generateFreshId())!;
          if (!newDocumentId) {
            return storageErr("IO_FAILURE", "Could not allocate a unique document id for the copy");
          }
          if (
            newDocumentId === newProjectId ||
            collectDocumentIds(sourceDoc).has(newDocumentId)
          ) {
            return storageErr(
              "VALIDATION",
              `newDocumentId "${newDocumentId}" collides with an existing id or project id`,
            );
          }
        } catch (cause) {
          return storageErr(
            "VALIDATION",
            cause instanceof Error ? cause.message : "Invalid replacement id",
            undefined,
            cause,
          );
        }

        const copy = structuredClone(sourceDoc);
        copy.manifest.project_id = parseId(newProjectId);
        copy.manifest.document_id = parseId(newDocumentId);
        copy.manifest.title = duplicateTitle;
        const nowIso = this.now().toISOString();
        copy.manifest.created_at = nowIso;
        copy.manifest.updated_at = nowIso;
        copy.manifest.revision = 1;
        // A copy is a new project: it does not claim the source's address. The icon stays.
        const droppedSiteUrl = copy.manifest.site?.url !== undefined;
        if (copy.manifest.site) delete copy.manifest.site.url;
        const serialized = validateAndSerializeDocument(copy, newProjectId);
        if (!serialized.ok) return serialized;

        const newRecord: StoredProjectRecord = {
          schemaVersion: STORAGE_SCHEMA_VERSION,
          projectId: newProjectId,
          documentId: newDocumentId,
          title: duplicateTitle,
          formatVersion: serialized.value.document.manifest.format_version,
          storageRevision: 1,
          documentRevision: 1,
          documentJson: serialized.value.json,
          writerTabId: this.tabId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const checkpointRecord: StoredCheckpointRecord = {
          checkpointKey: `${newProjectId}:1`,
          schemaVersion: STORAGE_SCHEMA_VERSION,
          projectId: newProjectId,
          documentId: newDocumentId,
          storageRevision: 1,
          documentRevision: 1,
          documentJson: serialized.value.json,
          writerTabId: this.tabId,
          createdAt: nowIso,
        };
        await requestToPromise(projectsStore.put(newRecord));
        await requestToPromise(checkpointsStore.put(checkpointRecord));
        await requestToPromise(historyStore.delete(newProjectId));
        await requestToPromise(journalStore.delete(newProjectId));
        const sourceBrief = await requestToPromise<unknown>(
          tx.objectStore(STORE_BRIEFS).get(input.projectId),
        );
        if (isValidStoredBriefRecord(sourceBrief, input.projectId)) {
          const copiedBrief = await putBriefInTx(
            tx,
            newProjectId,
            sourceBrief.brief,
            this.tabId,
            nowIso,
          );
          if (!copiedBrief.ok) return copiedBrief;
        }
        for (const sha256 of copiedRefs) {
          const source = assetBySha.get(sha256)!;
          const copied: StoredAssetRecord = {
            schemaVersion: ASSET_RECORD_SCHEMA_VERSION,
            assetKey: assetStorageKey(newProjectId, sha256),
            projectId: newProjectId,
            sha256,
            mimeType: source.mimeType,
            byteSize: source.byteSize,
            width: source.width,
            height: source.height,
            license: source.license,
            source: source.source,
            bytes: new Uint8Array(source.bytes),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          await requestToPromise(assetsStore.put(copied));
          await putSharedAssetBlobInStore(blobStore, source, nowIso);
        }
        await refreshAssetReferencesTx(tx, nowIso);

        if (this.onBeforeCommitCallback) {
          this.onBeforeCommitCallback({
            projectId: newProjectId,
            nextRevision: 1,
            byteLength: serialized.value.byteLength,
            transaction: tx,
          });
        }

        return storageOk({
          project: {
            projectId: newProjectId,
            documentId: newDocumentId,
            title: duplicateTitle,
            document: serialized.value.document,
            revision: 1,
            documentRevision: 1,
            writerTabId: this.tabId,
            createdAt: nowIso,
            updatedAt: nowIso,
            migrated: false,
            migrationBackup: null,
            history: null,
            namedPoints: [],
            journal: null,
          },
          sourceRevision: rawSource.storageRevision,
          copiedAssetHashes: copiedRefs,
          titleAdjusted,
          droppedSiteUrl,
        });
      },
    );

    if (txRes.ok) {
      this.broadcastNotification({
        type: "checkpoint-committed",
        projectId: txRes.value.project.projectId,
        revision: 1,
        writerTabId: this.tabId,
        updatedAt: txRes.value.project.updatedAt,
      });
    }
    return txRes;
  }

  async listTrash(): Promise<StorageResult<TrashedProjectSummary[]>> {
    return this.withTransaction<TrashedProjectSummary[]>(
      [STORE_TRASH],
      "readonly",
      async (tx) => {
        const rawList = await requestToPromise<unknown[]>(
          tx.objectStore(STORE_TRASH).getAll(),
        );
        const summaries: TrashedProjectSummary[] = [];
        for (const raw of rawList) {
          if (!isValidTrashedProjectRecord(raw)) continue;
          summaries.push({
            projectId: raw.projectId,
            documentId: raw.project.documentId,
            title: raw.title,
            storageRevision: raw.storageRevision,
            documentRevision: raw.documentRevision,
            deletedAt: raw.deletedAt,
            trashRevision: raw.trashRevision,
            assetCount: raw.assets.length,
          });
        }
        summaries.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
        return storageOk(summaries);
      },
    );
  }

  /** The document and the pictures of a project in the bin, to show it. Nothing is changed. */
  async readTrashedProject(projectId: string): Promise<StorageResult<TrashedProjectContent>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }
    const found = await this.withTransaction<unknown>([STORE_TRASH], "readonly", async (tx) =>
      storageOk(await requestToPromise<unknown>(tx.objectStore(STORE_TRASH).get(projectId))),
    );
    if (!found.ok) return found;
    const raw = found.value;
    if (raw === undefined) {
      return storageErr("NOT_FOUND", `Trash entry "${projectId}" was not found`, { projectId });
    }
    if (!isValidTrashedProjectRecord(raw)) {
      return storageErr("CORRUPTED_DATA", `Trash entry "${projectId}" has invalid metadata`, { projectId });
    }
    const decoded = deserializeAndValidateDocument(raw.project.documentJson, projectId);
    if (!decoded.ok) return decoded;
    const assets: LoadedAsset[] = [];
    for (const rawAsset of raw.assets) {
      const inspected = inspectStoredAsset(rawAsset, projectId);
      if (inspected.ok) assets.push(toLoadedAsset(inspected.record));
    }
    return storageOk({
      projectId,
      documentId: raw.project.documentId,
      revision: raw.storageRevision,
      documentRevision: raw.documentRevision,
      document: decoded.value.document,
      assets,
    });
  }

  async moveProjectToTrash(
    input: DeleteProjectInput,
  ): Promise<StorageResult<MoveProjectToTrashResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (
      input.expectedRevision !== undefined &&
      (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1)
    ) {
      return storageErr(
        "VALIDATION",
        `expectedRevision must be a positive integer, got ${String(input.expectedRevision)}`,
      );
    }

    const txRes = await this.withTransaction<MoveProjectToTrashResult>(
      [
        STORE_PROJECTS,
        STORE_CHECKPOINTS,
        STORE_ASSETS,
        STORE_HISTORY,
        STORE_JOURNAL,
        STORE_TRASH,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
        STORE_BRIEFS,
      ],
      "readwrite",
      async (tx) => {
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const checkpointsStore = tx.objectStore(STORE_CHECKPOINTS);
        const assetsStore = tx.objectStore(STORE_ASSETS);
        const historyStore = tx.objectStore(STORE_HISTORY);
        const journalStore = tx.objectStore(STORE_JOURNAL);
        const trashStore = tx.objectStore(STORE_TRASH);
        const briefsStore = tx.objectStore(STORE_BRIEFS);

        const rawExisting = await requestToPromise<unknown>(projectsStore.get(input.projectId));
        if (rawExisting === undefined) {
          return storageErr("NOT_FOUND", `Project "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        if (!isValidStoredProjectRecord(rawExisting)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Stored project record for "${input.projectId}" has invalid metadata`,
            { projectId: input.projectId },
          );
        }
        if (input.expectedRevision !== undefined) {
          const conflict = existingProjectConflictError(
            rawExisting,
            input.expectedRevision,
            this.tabId,
          );
          if (conflict) return { ok: false, error: conflict };
        }
        const existingTrash = await requestToPromise<unknown>(trashStore.get(input.projectId));
        if (existingTrash !== undefined) {
          return storageErr(
            "REVISION_CONFLICT",
            `Trash already contains a project with id "${input.projectId}"`,
            { projectId: input.projectId, reason: "TRASH_ID_OCCUPIED" },
          );
        }

        const checkpointsIndex = checkpointsStore.index(INDEX_CHECKPOINTS_PROJECT_ID);
        const checkpoints = await requestToPromise<StoredCheckpointRecord[]>(
          checkpointsIndex.getAll(input.projectId),
        );
        const assetIndex = assetsStore.index(INDEX_ASSETS_PROJECT_ID);
        const rawAssets = await requestToPromise<StoredAssetRecord[]>(
          assetIndex.getAll(input.projectId),
        );
        const rawHistory = await requestToPromise<unknown>(historyStore.get(input.projectId));
        const rawJournal = await requestToPromise<unknown>(journalStore.get(input.projectId));
        const rawBrief = await requestToPromise<unknown>(briefsStore.get(input.projectId));
        const nowIso = this.now().toISOString();
        const trashed: TrashedProjectRecord = {
          schemaVersion: PROJECT_TRASH_RECORD_SCHEMA_VERSION,
          projectId: input.projectId,
          title: rawExisting.title,
          deletedAt: nowIso,
          trashRevision: 1,
          storageRevision: rawExisting.storageRevision,
          documentRevision: rawExisting.documentRevision,
          project: structuredClone(rawExisting),
          checkpoints: structuredClone(checkpoints),
          assets: structuredClone(rawAssets),
          history: rawHistory === undefined ? null : structuredClone(rawHistory as StoredHistoryRecord),
          journal: rawJournal === undefined ? null : structuredClone(rawJournal as StoredJournalRecord),
          brief: isValidStoredBriefRecord(rawBrief, input.projectId) ? structuredClone(rawBrief) : null,
        };

        await requestToPromise(trashStore.put(trashed));
        await requestToPromise(projectsStore.delete(input.projectId));
        await requestToPromise(historyStore.delete(input.projectId));
        await requestToPromise(journalStore.delete(input.projectId));
        await requestToPromise(briefsStore.delete(input.projectId));
        for (const checkpoint of checkpoints) {
          await requestToPromise(checkpointsStore.delete(checkpoint.checkpointKey));
        }
        for (const asset of rawAssets) {
          const key = assetKeyFromRaw(input.projectId, asset);
          if (key) await requestToPromise(assetsStore.delete(key));
        }
        await refreshAssetReferencesTx(tx, nowIso);

        return storageOk({
          projectId: input.projectId,
          title: rawExisting.title,
          deletedAt: nowIso,
          trashRevision: 1,
        });
      },
    );

    if (txRes.ok) {
      this.broadcastNotification({
        type: "project-deleted",
        projectId: input.projectId,
        revision: null,
        writerTabId: this.tabId,
        updatedAt: txRes.value.deletedAt,
      });
    }
    return txRes;
  }

  async restoreProjectFromTrash(
    input: RestoreProjectInput,
  ): Promise<StorageResult<RestoreProjectResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (
      input.expectedTrashRevision !== undefined &&
      (!Number.isInteger(input.expectedTrashRevision) || input.expectedTrashRevision < 1)
    ) {
      return storageErr(
        "VALIDATION",
        `expectedTrashRevision must be a positive integer, got ${String(input.expectedTrashRevision)}`,
      );
    }
    if (input.newTitle !== undefined) {
      const trimmed = input.newTitle.trim();
      if (trimmed.length === 0) {
        return storageErr("VALIDATION", "newTitle cannot be empty");
      }
      const secretErr = assertNoSecretLeakage(trimmed, "project.title");
      if (secretErr) return { ok: false, error: secretErr };
    }

    const txRes = await this.withTransaction<{
      projectId: string;
      originalTitle: string;
      titleAdjusted: boolean;
      revision: number;
      updatedAt: string;
    }>(
      [
        STORE_TRASH,
        STORE_PROJECTS,
        STORE_CHECKPOINTS,
        STORE_ASSETS,
        STORE_HISTORY,
        STORE_JOURNAL,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
        STORE_BRIEFS,
      ],
      "readwrite",
      async (tx) => {
        const trashStore = tx.objectStore(STORE_TRASH);
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const checkpointsStore = tx.objectStore(STORE_CHECKPOINTS);
        const assetsStore = tx.objectStore(STORE_ASSETS);
        const historyStore = tx.objectStore(STORE_HISTORY);
        const journalStore = tx.objectStore(STORE_JOURNAL);

        const rawTrash = await requestToPromise<unknown>(trashStore.get(input.projectId));
        if (rawTrash === undefined) {
          return storageErr("NOT_FOUND", `Trash entry "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        if (!isValidTrashedProjectRecord(rawTrash)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Trash entry "${input.projectId}" has invalid metadata`,
            { projectId: input.projectId },
          );
        }
        if (
          input.expectedTrashRevision !== undefined &&
          rawTrash.trashRevision !== input.expectedTrashRevision
        ) {
          return storageErr(
            "REVISION_CONFLICT",
            `Stale trash revision on "${input.projectId}": expected ${input.expectedTrashRevision}, current is ${rawTrash.trashRevision}`,
            {
              projectId: input.projectId,
              expectedTrashRevision: input.expectedTrashRevision,
              currentTrashRevision: rawTrash.trashRevision,
            },
          );
        }
        const activeExisting = await requestToPromise<unknown>(
          projectsStore.get(input.projectId),
        );
        if (activeExisting !== undefined) {
          return storageErr(
            "REVISION_CONFLICT",
            `Cannot restore "${input.projectId}" because an active project with that id already exists`,
            {
              projectId: input.projectId,
              reason: "ACTIVE_PROJECT_ID_OCCUPIED",
              currentRevision: isValidStoredProjectRecord(activeExisting)
                ? activeExisting.storageRevision
                : null,
            },
          );
        }

        const decoded = deserializeAndValidateDocument(
          rawTrash.project.documentJson,
          input.projectId,
        );
        if (!decoded.ok) return decoded;
        const storedDoc = decoded.value.document;
        if (
          storedDoc.manifest.document_id.value !== rawTrash.project.documentId ||
          storedDoc.manifest.revision !== rawTrash.project.documentRevision ||
          storedDoc.manifest.title !== rawTrash.project.title
        ) {
          return storageErr(
            "CORRUPTED_DATA",
            `Trash entry "${input.projectId}" document metadata does not match its project record`,
            { projectId: input.projectId },
          );
        }

        const assetsToWrite: StoredAssetRecord[] = [];
        const assetBySha = new Map<string, StoredAssetRecord>();
        for (const rawAsset of rawTrash.assets) {
          const inspected = inspectStoredAsset(rawAsset, input.projectId);
          if (!inspected.ok) {
            return storageErr(
              "CORRUPTED_DATA",
              `Asset ${inspected.rejected.assetKey} in trash entry "${input.projectId}" is invalid: ${inspected.rejected.reason}`,
              { projectId: input.projectId, rejected: inspected.rejected },
            );
          }
          if (assetBySha.has(inspected.record.sha256)) {
            return storageErr(
              "CORRUPTED_DATA",
              `Trash entry "${input.projectId}" contains duplicate asset ${inspected.record.sha256}`,
              { projectId: input.projectId, sha256: inspected.record.sha256 },
            );
          }
          assetBySha.set(inspected.record.sha256, inspected.record);
          assetsToWrite.push(inspected.record);
        }
        for (const sha256 of collectAssetRefs(storedDoc)) {
          if (!assetBySha.has(sha256)) {
            return storageErr(
              "NOT_FOUND",
              `Referenced asset "${sha256}" is missing from trash entry "${input.projectId}"`,
              { projectId: input.projectId, sha256 },
            );
          }
        }

        const rawActiveProjects = await requestToPromise<unknown[]>(projectsStore.getAll());
        const occupiedTitles: string[] = [];
        for (const raw of rawActiveProjects) {
          if (isValidStoredProjectRecord(raw)) occupiedTitles.push(raw.title);
        }
        const requestedTitle =
          input.newTitle !== undefined
            ? input.newTitle.trim()
            : rawTrash.title.trim() || storedDoc.manifest.title.trim() || translateNow("projects.fallbackName");
        const restoredTitle = uniqueProjectTitle(
          requestedTitle,
          occupiedTitles,
          translateNow("projects.restoredSuffix"),
        );
        const documentNeedsRename = storedDoc.manifest.title !== restoredTitle;
        const nowIso = this.now().toISOString();
        let projectRecord: StoredProjectRecord;
        let historyRecord: StoredHistoryRecord | null =
          rawTrash.history === null ? null : structuredClone(rawTrash.history);
        let checkpointsToWrite: StoredCheckpointRecord[] = structuredClone(rawTrash.checkpoints);
        let journalRecordToWrite: StoredJournalRecord | null =
          rawTrash.journal === null ? null : structuredClone(rawTrash.journal);

        if (documentNeedsRename) {
          const renamedDoc = structuredClone(storedDoc);
          renamedDoc.manifest.title = restoredTitle;
          renamedDoc.manifest.updated_at = nowIso;
          renamedDoc.manifest.revision = storedDoc.manifest.revision + 1;
          const serialized = validateAndSerializeDocument(renamedDoc, input.projectId);
          if (!serialized.ok) return serialized;
          const nextStorageRevision = rawTrash.storageRevision + 1;
          // A forced rename changes manifest.title and revisions outside the
          // editor batch journal, so the restored document cannot replay from
          // the old base snapshot. Reuse the repository's snapshot-boundary
          // semantics (as resetPlan does) instead of keeping obsolete entries.
          // Retention tradeoff: pre-trash journal entries are dropped, while
          // the durable document, history, named points, checkpoints and assets
          // are preserved; later editor saves append entries from this boundary.
          // Legacy or corrupt journal records are replaced by this valid
          // boundary rather than being replayed or failing the restore.
          if (journalRecordToWrite !== null) {
            journalRecordToWrite = {
              journalKey: input.projectId,
              schemaVersion: DOCUMENT_JOURNAL_SCHEMA_VERSION,
              projectId: input.projectId,
              storageRevision: nextStorageRevision,
              baseStorageRevision: nextStorageRevision,
              baseDocumentRevision: renamedDoc.manifest.revision,
              baseDocumentJson: serialized.value.json,
              entries: [],
              updatedAt: nowIso,
            };
          }
          projectRecord = {
            ...structuredClone(rawTrash.project),
            title: restoredTitle,
            storageRevision: nextStorageRevision,
            documentRevision: renamedDoc.manifest.revision,
            documentJson: serialized.value.json,
            writerTabId: this.tabId,
            updatedAt: nowIso,
          };
          const newCheckpoint: StoredCheckpointRecord = {
            checkpointKey: `${input.projectId}:${nextStorageRevision}`,
            schemaVersion: STORAGE_SCHEMA_VERSION,
            projectId: input.projectId,
            documentId: projectRecord.documentId,
            storageRevision: nextStorageRevision,
            documentRevision: renamedDoc.manifest.revision,
            documentJson: serialized.value.json,
            writerTabId: this.tabId,
            createdAt: nowIso,
          };
          checkpointsToWrite = checkpointsToWrite.filter(
            (checkpoint) => checkpoint.checkpointKey !== newCheckpoint.checkpointKey,
          );
          checkpointsToWrite.push(newCheckpoint);
          if (this.maxCheckpointsPerProject > 0 && checkpointsToWrite.length > this.maxCheckpointsPerProject) {
            checkpointsToWrite.sort((a, b) => a.storageRevision - b.storageRevision);
            checkpointsToWrite = checkpointsToWrite.slice(
              checkpointsToWrite.length - this.maxCheckpointsPerProject,
            );
          }
          if (
            historyRecord &&
            historyRecord.projectId === input.projectId &&
            historyRecord.historyKey === input.projectId
          ) {
            historyRecord = {
              ...historyRecord,
              storageRevision: nextStorageRevision,
              updatedAt: nowIso,
            };
          }
        } else {
          projectRecord = structuredClone(rawTrash.project);
        }

        // Replace any stale active-store rows for this id before restoring the snapshot.
        const checkpointsIndex = checkpointsStore.index(INDEX_CHECKPOINTS_PROJECT_ID);
        const staleCheckpoints = await requestToPromise<StoredCheckpointRecord[]>(
          checkpointsIndex.getAll(input.projectId),
        );
        for (const stale of staleCheckpoints) {
          await requestToPromise(checkpointsStore.delete(stale.checkpointKey));
        }
        const assetIndex = assetsStore.index(INDEX_ASSETS_PROJECT_ID);
        const staleAssets = await requestToPromise<unknown[]>(
          assetIndex.getAll(input.projectId),
        );
        for (const stale of staleAssets) {
          const key = assetKeyFromRaw(input.projectId, stale);
          if (key) await requestToPromise(assetsStore.delete(key));
        }
        await requestToPromise(projectsStore.delete(input.projectId));
        await requestToPromise(historyStore.delete(input.projectId));
        await requestToPromise(journalStore.delete(input.projectId));

        await requestToPromise(projectsStore.put(projectRecord));
        for (const checkpoint of checkpointsToWrite) {
          await requestToPromise(checkpointsStore.put(checkpoint));
        }
        const blobStore = tx.objectStore(STORE_ASSET_BLOBS);
        for (const asset of assetsToWrite) {
          await requestToPromise(assetsStore.put(asset));
          await putSharedAssetBlobInStore(blobStore, asset, nowIso);
        }
        if (historyRecord !== null) {
          await requestToPromise(historyStore.put(historyRecord));
        }
        if (journalRecordToWrite !== null) {
          await requestToPromise(journalStore.put(journalRecordToWrite));
        }
        const briefsStore = tx.objectStore(STORE_BRIEFS);
        await requestToPromise(briefsStore.delete(input.projectId));
        if (isValidStoredBriefRecord(rawTrash.brief, input.projectId)) {
          await requestToPromise(briefsStore.put(structuredClone(rawTrash.brief)));
        }
        await requestToPromise(trashStore.delete(input.projectId));
        await refreshAssetReferencesTx(tx, nowIso);

        return storageOk({
          projectId: input.projectId,
          originalTitle: rawTrash.title,
          titleAdjusted: restoredTitle !== rawTrash.title,
          revision: projectRecord.storageRevision,
          updatedAt: projectRecord.updatedAt,
        });
      },
    );

    if (!txRes.ok) return txRes;
    const opened = await this.open(input.projectId);
    if (!opened.ok) return opened;
    this.broadcastNotification({
      type: "checkpoint-committed",
      projectId: input.projectId,
      revision: txRes.value.revision,
      writerTabId: this.tabId,
      updatedAt: txRes.value.updatedAt,
    });
    return storageOk({
      project: opened.value,
      originalTitle: txRes.value.originalTitle,
      titleAdjusted: txRes.value.titleAdjusted,
    });
  }

  async deleteTrashedProject(
    input: DeleteTrashedProjectInput,
  ): Promise<StorageResult<DeleteTrashedProjectResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (
      input.expectedTrashRevision !== undefined &&
      (!Number.isInteger(input.expectedTrashRevision) || input.expectedTrashRevision < 1)
    ) {
      return storageErr(
        "VALIDATION",
        `expectedTrashRevision must be a positive integer, got ${String(input.expectedTrashRevision)}`,
      );
    }
    return this.withTransaction<DeleteTrashedProjectResult>(
      [
        STORE_TRASH,
        STORE_PROJECTS,
        STORE_CHECKPOINTS,
        STORE_ASSETS,
        STORE_HISTORY,
        STORE_JOURNAL,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
        STORE_PROJECT_META,
      ],
      "readwrite",
      async (tx) => {
        const store = tx.objectStore(STORE_TRASH);
        const raw = await requestToPromise<unknown>(store.get(input.projectId));
        if (raw === undefined) {
          return storageErr("NOT_FOUND", `Trash entry "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        if (!isValidTrashedProjectRecord(raw)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Trash entry "${input.projectId}" has invalid metadata`,
            { projectId: input.projectId },
          );
        }
        if (
          input.expectedTrashRevision !== undefined &&
          raw.trashRevision !== input.expectedTrashRevision
        ) {
          return storageErr(
            "REVISION_CONFLICT",
            `Stale trash revision on "${input.projectId}": expected ${input.expectedTrashRevision}, current is ${raw.trashRevision}`,
            {
              projectId: input.projectId,
              expectedTrashRevision: input.expectedTrashRevision,
              currentTrashRevision: raw.trashRevision,
            },
          );
        }
        await requestToPromise(store.delete(input.projectId));
        await requestToPromise(tx.objectStore(STORE_PROJECT_META).delete(input.projectId));
        await refreshAssetReferencesTx(tx, this.now().toISOString());
        return storageOk({ projectId: input.projectId, title: raw.title });
      },
    );
  }

  async recover(projectId: string): Promise<StorageResult<RecoverResult>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }

    const txRes = await this.withTransaction<{
      projectRecord: unknown;
      checkpoints: StoredCheckpointRecord[];
      history: unknown;
      journal: unknown;
    }>([STORE_PROJECTS, STORE_CHECKPOINTS, STORE_HISTORY, STORE_JOURNAL], "readonly", async (tx) => {
      const projectsStore = tx.objectStore(STORE_PROJECTS);
      const checkpointsStore = tx.objectStore(STORE_CHECKPOINTS);
      const checkpointsIndex = checkpointsStore.index(INDEX_CHECKPOINTS_PROJECT_ID);

      const projectRecord = await requestToPromise<unknown>(projectsStore.get(projectId));
      const checkpoints = await requestToPromise<StoredCheckpointRecord[]>(
        checkpointsIndex.getAll(projectId)
      );
      const history = await requestToPromise<unknown>(
        tx.objectStore(STORE_HISTORY).get(projectId)
      );
      const journal = await requestToPromise<unknown>(
        tx.objectStore(STORE_JOURNAL).get(projectId)
      );
      return storageOk({ projectRecord, checkpoints, history, journal });
    });

    if (!txRes.ok) {
      return txRes;
    }

    const discardedCorruptedRevisions: number[] = [];
    const { projectRecord, checkpoints, history, journal } = txRes.value;
    const journalRes = journal !== undefined ? await replayJournalRecord(journal, projectId) : null;
    const journalRecovery = (): StorageResult<RecoverResult> | null => {
      if (!journalRes?.ok) return null;
      const replayed = journalRes.value;
      const lastEntry =
        replayed.validEntries > 0
          ? replayed.record.entries[replayed.validEntries - 1]!
          : null;
      const project: LoadedProject = {
        projectId,
        documentId: replayed.document.manifest.document_id.value,
        title: replayed.document.manifest.title,
        document: replayed.document,
        revision: lastEntry?.storageRevision ?? replayed.record.baseStorageRevision,
        documentRevision: replayed.document.manifest.revision,
        writerTabId: isValidStoredProjectRecord(projectRecord)
          ? projectRecord.writerTabId
          : "journal-recovery",
        createdAt: isValidStoredProjectRecord(projectRecord)
          ? projectRecord.createdAt
          : replayed.document.manifest.created_at,
        updatedAt: lastEntry?.updatedAt ?? replayed.document.manifest.updated_at,
        migrated: false,
        migrationBackup: null,
        history: null,
        namedPoints: [],
        journal: {
          baseDocumentRevision: replayed.record.baseDocumentRevision,
          baseStorageRevision: replayed.record.baseStorageRevision,
          entryCount: replayed.validEntries,
          discardedEntries: replayed.discardedEntries,
          replayed: replayed.discardedEntries === 0,
          lastOrder: lastEntry?.order ?? null,
        },
      };
      return storageOk({
        project,
        recoveredFromCheckpoint: false,
        recoveredFromJournal: true,
        discardedJournalEntries: replayed.discardedEntries,
        discardedCorruptedRevisions,
      });
    };

    if (isValidStoredProjectRecord(projectRecord)) {
      const loaded = await this.recordToLoadedProject(projectRecord, history, journal);
      if (loaded.ok) {
        return storageOk({
          project: loaded.value,
          recoveredFromCheckpoint: false,
          discardedCorruptedRevisions,
        });
      }
      // A newer format is not corruption: falling back to an older snapshot would lose data.
      if (loaded.error.code === "UNSUPPORTED_NEWER_FORMAT") return loaded;
      discardedCorruptedRevisions.push(projectRecord.storageRevision);
    }
    const newerSnapshot = findNewerFormatDocument([
      ...storedSnapshotJsons(history, journal),
      ...checkpoints.map((checkpoint) => checkpoint?.documentJson),
    ]);
    if (newerSnapshot) return { ok: false, error: newerSnapshot };

    const recoveredJournal = journalRecovery();
    if (recoveredJournal) {
      return recoveredJournal;
    }

    const sorted = [...checkpoints].sort((a, b) => b.storageRevision - a.storageRevision);
    for (const cp of sorted) {
      if (
        !cp ||
        typeof cp.documentJson !== "string" ||
        typeof cp.storageRevision !== "number"
      ) {
        continue;
      }
      const decoded = deserializeAndValidateDocument(cp.documentJson, projectId);
      if (decoded.ok) {
        return storageOk({
          project: {
            projectId,
            documentId: decoded.value.document.manifest.document_id.value,
            title: decoded.value.document.manifest.title,
            document: decoded.value.document,
            revision: cp.storageRevision,
            documentRevision: decoded.value.document.manifest.revision,
            writerTabId: cp.writerTabId,
            createdAt: cp.createdAt,
            updatedAt: cp.createdAt,
            migrated: decoded.value.migrated,
            migrationBackup: decoded.value.backup,
            history: null,
            namedPoints: [],
          },
          recoveredFromCheckpoint: true,
          discardedCorruptedRevisions,
        });
      }
      discardedCorruptedRevisions.push(cp.storageRevision);
    }

    return storageErr(
      discardedCorruptedRevisions.length > 0 ? "CORRUPTED_DATA" : "NOT_FOUND",
      discardedCorruptedRevisions.length > 0
        ? `No valid checkpoint could be recovered for project "${projectId}"`
        : `No checkpoints found for project "${projectId}"`,
      { projectId, discardedCorruptedRevisions }
    );
  }

  /** Stored brief of a project, or null when it has none yet (D21). */
  async getProjectBrief(projectId: string): Promise<StorageResult<StoredBriefRecord | null>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }
    return this.withTransaction<StoredBriefRecord | null>([STORE_BRIEFS], "readonly", async (tx) => {
      const raw = await requestToPromise<unknown>(tx.objectStore(STORE_BRIEFS).get(projectId));
      if (raw === undefined) return storageOk(null);
      if (!isValidStoredBriefRecord(raw, projectId)) {
        return storageErr("CORRUPTED_DATA", `Stored brief of "${projectId}" is invalid`, { projectId });
      }
      return storageOk(structuredClone(raw));
    });
  }

  /** Create or replace the brief of an existing project. A stale `expectedRevision` is a conflict, not an overwrite. */
  async putProjectBrief(input: PutProjectBriefInput): Promise<StorageResult<StoredBriefRecord>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (!isStorableBrief(input.brief)) {
      return storageErr("VALIDATION", "Brief must be a JSON object with a string schema", {
        projectId: input.projectId,
      });
    }
    return this.withTransaction<StoredBriefRecord>(
      [STORE_PROJECTS, STORE_BRIEFS],
      "readwrite",
      async (tx) => {
        const project = await requestToPromise<unknown>(
          tx.objectStore(STORE_PROJECTS).get(input.projectId),
        );
        if (project === undefined) {
          return storageErr("NOT_FOUND", `Project "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        return putBriefInTx(
          tx,
          input.projectId,
          input.brief,
          this.tabId,
          this.now().toISOString(),
          input.expectedRevision,
        );
      },
    );
  }

  async exportBackup(input: ExportBackupInput): Promise<StorageResult<ExportBackupResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }

    // Best-effort read of ONLY the requested single project's committed record.
    // Never copies other projects, localStorage, sessionStorage, or unrelated stores.
    let committedFallback: RecoveryCommittedFallback | null = null;
    let briefJson: unknown;
    if (this.idbFactory) {
      const briefRes = await this.getProjectBrief(input.projectId);
      if (!briefRes.ok) return briefRes;
      if (briefRes.value) briefJson = briefRes.value.brief;
      const committedRes = await this.open(input.projectId);
      if (committedRes.ok) {
        const serializedFallback = validateAndSerializeDocument(
          committedRes.value.document,
          input.projectId
        );
        if (serializedFallback.ok) {
          committedFallback = {
            storageRevision: committedRes.value.revision,
            documentRevision: committedRes.value.documentRevision,
            updatedAt: committedRes.value.updatedAt,
            documentJson: serializedFallback.value.json,
          };
        }
      } else if (
        committedRes.error.code === "UNSUPPORTED_NEWER_FORMAT" &&
        !input.unsavedDocument
      ) {
        return committedRes;
      } else if (committedRes.error.code === "CORRUPTED_DATA") {
        const recovered = await this.recover(input.projectId);
        if (recovered.ok) {
          const serializedRecovered = validateAndSerializeDocument(
            recovered.value.project.document,
            input.projectId
          );
          if (serializedRecovered.ok) {
            committedFallback = {
              storageRevision: recovered.value.project.revision,
              documentRevision: recovered.value.project.documentRevision,
              updatedAt: recovered.value.project.updatedAt,
              documentJson: serializedRecovered.value.json,
            };
          }
        }
      }
    }

    if (input.unsavedDocument) {
      return buildRecoveryBundle({
        projectId: input.projectId,
        activeDocument: input.unsavedDocument,
        source: "unsaved",
        baseRevision:
          input.baseRevision !== undefined
            ? input.baseRevision
            : (committedFallback?.storageRevision ?? null),
        reason: input.reason,
        committedFallback,
        exportedAt: this.now().toISOString(),
        brief: briefJson,
      });
    }

    if (committedFallback) {
      const decoded = deserializeAndValidateDocument(
        committedFallback.documentJson,
        input.projectId
      );
      if (!decoded.ok) {
        return decoded;
      }
      return buildRecoveryBundle({
        projectId: input.projectId,
        activeDocument: decoded.value.document,
        source: "committed",
        baseRevision: committedFallback.storageRevision,
        reason: input.reason,
        committedFallback: null,
        exportedAt: this.now().toISOString(),
        brief: briefJson,
      });
    }

    return storageErr(
      "NOT_FOUND",
      `No unsaved snapshot or committed checkpoint available to export for project "${input.projectId}"`,
      { projectId: input.projectId }
    );
  }

  async importRecovery(input: ImportRecoveryInput): Promise<StorageResult<LoadedProject>> {
    const parsed = parseRecoveryBundle(input.bundleOrJson);
    if (!parsed.ok) {
      return parsed;
    }

    const mode = input.mode ?? (input.newProjectId ? "save_as_new" : "restore_existing");
    const doc = structuredClone(parsed.value.activeDocument);

    if (mode === "save_as_new") {
      try {
        const reservedIds = new Set(
          [
            parsed.value.bundle.projectId,
            parsed.value.bundle.documentId,
            input.newProjectId,
            input.newDocumentId,
          ].filter((id): id is string => id !== undefined)
        );
        const generateUniqueId = () => {
          let id = createId().value;
          while (reservedIds.has(id)) {
            id = createId().value;
          }
          reservedIds.add(id);
          return id;
        };
        const projectId = input.newProjectId ?? generateUniqueId();
        reservedIds.add(projectId);
        const documentId = input.newDocumentId ?? generateUniqueId();
        doc.manifest.project_id = parseId(projectId);
        doc.manifest.document_id = parseId(documentId);
      } catch (cause) {
        return storageErr(
          "VALIDATION",
          cause instanceof Error ? cause.message : "Invalid replacement id",
          undefined,
          cause
        );
      }
      if (input.newTitle !== undefined) {
        const trimmed = input.newTitle.trim();
        if (trimmed.length === 0) {
          return storageErr("VALIDATION", "newTitle cannot be empty");
        }
        doc.manifest.title = trimmed;
      }
      const nowIso = this.now().toISOString();
      doc.manifest.updated_at = nowIso;
      const valid = validateStrict(doc);
      if (!valid.ok) {
        return storageErr("VALIDATION", valid.error.message, valid.error.details, valid.error);
      }

      const commitRes = await this.commit(
        {
          projectId: valid.value.manifest.project_id.value,
          expectedRevision: null,
          document: valid.value,
        },
        undefined,
        parsed.value.brief,
      );
      if (!commitRes.ok) {
        return commitRes;
      }
      return storageOk({
        projectId: valid.value.manifest.project_id.value,
        documentId: valid.value.manifest.document_id.value,
        title: valid.value.manifest.title,
        document: valid.value,
        revision: commitRes.value.revision,
        documentRevision: valid.value.manifest.revision,
        writerTabId: commitRes.value.writerTabId,
        createdAt: valid.value.manifest.created_at,
        updatedAt: commitRes.value.updatedAt,
        migrated: parsed.value.migrated,
        migrationBackup: parsed.value.migrationBackup,
        history: null,
        namedPoints: [],
      });
    }

    const targetProjectId = parsed.value.bundle.projectId;
    if (input.newTitle !== undefined) {
      const trimmed = input.newTitle.trim();
      if (trimmed.length === 0) {
        return storageErr("VALIDATION", "newTitle cannot be empty");
      }
      doc.manifest.title = trimmed;
    }
    doc.manifest.updated_at = this.now().toISOString();

    const currentRev = await this.readRevision(targetProjectId);
    if (!currentRev.ok) {
      return currentRev;
    }

    const expectedRevision =
      input.expectedRevision !== undefined
        ? input.expectedRevision
        : currentRev.value
          ? currentRev.value.revision
          : null;

    const commitRes = await this.commit(
      {
        projectId: targetProjectId,
        expectedRevision,
        document: doc,
      },
      undefined,
      parsed.value.brief,
    );
    if (!commitRes.ok) {
      return commitRes;
    }

    return storageOk({
      projectId: targetProjectId,
      documentId: doc.manifest.document_id.value,
      title: doc.manifest.title,
      document: doc,
      revision: commitRes.value.revision,
      documentRevision: doc.manifest.revision,
      writerTabId: commitRes.value.writerTabId,
      createdAt: doc.manifest.created_at,
      updatedAt: commitRes.value.updatedAt,
      migrated: parsed.value.migrated,
      migrationBackup: parsed.value.migrationBackup,
      history: null,
      namedPoints: [],
    });
  }

  async copyNamedPoint(input: CopyNamedPointInput): Promise<StorageResult<CopyNamedPointResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    if (typeof input.pointId !== "string" || input.pointId.length === 0) {
      return storageErr("VALIDATION", "pointId cannot be empty");
    }

    const opened = await this.open(input.projectId);
    if (!opened.ok) return opened;
    const point = opened.value.namedPoints.find((entry) => entry.id === input.pointId);
    if (!point) {
      return storageErr("NOT_FOUND", `Named point "${input.pointId}" was not found`, {
        projectId: input.projectId,
        pointId: input.pointId,
      });
    }

    const copied = await this.copyDocumentToNewProject({
      sourceProjectId: input.projectId,
      sourceTitle: opened.value.title,
      document: point.document,
      label: point.name,
      kind: "named point",
      ...(input.newProjectId !== undefined ? { newProjectId: input.newProjectId } : {}),
      ...(input.newDocumentId !== undefined ? { newDocumentId: input.newDocumentId } : {}),
      ...(input.newTitle !== undefined ? { newTitle: input.newTitle } : {}),
    });
    if (!copied.ok) return copied;
    return storageOk({
      project: copied.value.project,
      pointName: point.name,
      sourceRevision: point.revision,
      copiedAssetHashes: copied.value.copiedAssetHashes,
    });
  }

  /** Save an arbitrary document (e.g. unsaved local edits after a tab conflict) as a brand-new project. */
  async copyDocumentAsNewProject(
    input: CopyDocumentAsNewProjectInput,
  ): Promise<StorageResult<CopyDocumentAsNewProjectResult>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    const opened = await this.open(input.projectId);
    if (!opened.ok) return opened;
    return this.copyDocumentToNewProject({
      sourceProjectId: input.projectId,
      sourceTitle: input.document.manifest.title || opened.value.title,
      document: input.document,
      label: input.label,
      kind: "document",
      ...(input.newTitle !== undefined ? { newTitle: input.newTitle } : {}),
    });
  }

  /**
   * RS02: the last good state of a project whose record cannot be read (from the journal, else a
   * checkpoint) as a new project. The damaged records stay as they are.
   */
  async copyLastGoodVersion(
    projectId: string,
    label: string,
  ): Promise<StorageResult<CopyDocumentAsNewProjectResult>> {
    const recovered = await this.recover(projectId);
    if (!recovered.ok) return recovered;
    const { document, title } = recovered.value.project;
    return this.copyDocumentToNewProject({
      sourceProjectId: projectId,
      sourceTitle: title,
      document,
      label,
      kind: "document",
    });
  }

  private async copyDocumentToNewProject(input: {
    sourceProjectId: string;
    sourceTitle: string;
    document: Document;
    label: string;
    kind: "named point" | "document";
    newProjectId?: string;
    newDocumentId?: string;
    newTitle?: string;
  }): Promise<StorageResult<CopyDocumentAsNewProjectResult>> {
    const sourceAssets = await this.listProjectAssets(input.sourceProjectId);
    if (!sourceAssets.ok) return sourceAssets;
    const assetBySha = new Map(sourceAssets.value.assets.map((asset) => [asset.sha256, asset]));
    const referencedRefs = collectAssetRefs(input.document);
    const missingAssetRefs = referencedRefs.filter((sha256) => !assetBySha.has(sha256));
    if (missingAssetRefs.length > 0) {
      return storageErr(
        "NOT_FOUND",
        `${input.kind === "named point" ? "Cannot copy named point" : "Cannot copy document"} "${input.label}": missing referenced assets (${missingAssetRefs.join(", ")})`,
        { projectId: input.sourceProjectId, missingAssetRefs },
      );
    }

    const copy = structuredClone(input.document);
    // A copy is a new project: it does not claim the source's address. The icon stays.
    const droppedSiteUrl = copy.manifest.site?.url !== undefined;
    if (copy.manifest.site) delete copy.manifest.site.url;
    const reservedIds = collectDocumentIds(copy);
    reservedIds.add(input.sourceProjectId);
    if (input.newProjectId !== undefined) reservedIds.add(input.newProjectId);
    if (input.newDocumentId !== undefined) reservedIds.add(input.newDocumentId);
    const generateUniqueId = () => {
      let id = createId().value;
      while (reservedIds.has(id)) {
        id = createId().value;
      }
      reservedIds.add(id);
      return id;
    };
    let projectId: string;
    let documentId: string;
    try {
      projectId = input.newProjectId ?? generateUniqueId();
      documentId = input.newDocumentId ?? generateUniqueId();
      if (collectDocumentIds(copy).has(projectId)) {
        return storageErr(
          "VALIDATION",
          `newProjectId "${projectId}" collides with an existing id in the named point`,
        );
      }
      if (projectId === documentId || collectDocumentIds(copy).has(documentId)) {
        return storageErr(
          "VALIDATION",
          `newDocumentId "${documentId}" collides with an existing id or project id`,
        );
      }
      copy.manifest.project_id = parseId(projectId);
      copy.manifest.document_id = parseId(documentId);
    } catch (cause) {
      return storageErr(
        "VALIDATION",
        cause instanceof Error ? cause.message : "Invalid replacement id",
        undefined,
        cause,
      );
    }

    const sourceTitle = input.sourceTitle.trim() || translateNow("projects.fallbackName");
    const requestedTitle = input.newTitle === undefined ? null : input.newTitle.trim();
    if (requestedTitle !== null && requestedTitle.length === 0) {
      return storageErr("VALIDATION", "newTitle cannot be empty");
    }
    const title = requestedTitle ?? `${sourceTitle} — ${input.label}`.slice(0, 128).trim();
    const nowIso = this.now().toISOString();
    copy.manifest.title = title;
    copy.manifest.created_at = nowIso;
    copy.manifest.updated_at = nowIso;
    copy.manifest.revision = 1;
    const valid = validateStrict(copy);
    if (!valid.ok) {
      return storageErr("VALIDATION", valid.error.message, valid.error.details, valid.error);
    }

    const copiedRefs = withOtherPictures(referencedRefs, input.document, assetBySha);
    const drafts = copiedRefs.map((sha256) => {
      const asset = assetBySha.get(sha256)!;
      return {
        bytes: asset.bytes,
        sha256: asset.sha256,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        license: asset.license,
        source: asset.source,
      };
    });
    // D21: the copy keeps the brief of the project it was made from.
    const sourceBrief = await this.getProjectBrief(input.sourceProjectId);
    if (!sourceBrief.ok) return sourceBrief;
    const created = await this.createProject({
      projectId,
      documentId,
      title,
      initialDocument: valid.value,
      ...(drafts.length > 0 ? { initialAssets: drafts } : {}),
      ...(sourceBrief.value ? { initialBrief: sourceBrief.value.brief } : {}),
    });
    if (!created.ok) return created;

    return storageOk({ project: created.value, copiedAssetHashes: copiedRefs, droppedSiteUrl });
  }

  async listProjectAssets(projectId: string): Promise<StorageResult<ProjectAssetList>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }

    const txRes = await this.withTransaction<unknown[]>(
      [STORE_ASSETS],
      "readonly",
      async (tx) => {
        const index = tx.objectStore(STORE_ASSETS).index(INDEX_ASSETS_PROJECT_ID);
        const raw = await requestToPromise<unknown[]>(index.getAll(projectId));
        return storageOk(raw);
      },
    );
    if (!txRes.ok) return txRes;

    const assets: LoadedAsset[] = [];
    const rejected: ProjectAssetList["rejected"] = [];
    for (const raw of txRes.value) {
      const inspected = inspectStoredAsset(raw, projectId);
      if (!inspected.ok) {
        rejected.push(inspected.rejected);
        continue;
      }
      const digest = await sha256Hex(inspected.record.bytes);
      if (digest !== inspected.record.sha256) {
        rejected.push({
          assetKey: inspected.record.assetKey,
          sha256: inspected.record.sha256,
          reason: "Stored bytes do not match the recorded SHA-256",
        });
        continue;
      }
      assets.push(toLoadedAsset(inspected.record));
    }
    assets.sort((a, b) => a.sha256.localeCompare(b.sha256));
    return storageOk({ assets, rejected });
  }

  async listProjectAssetHashes(projectId: string): Promise<StorageResult<string[]>> {
    if (!isValidId(projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${projectId}"`);
    }
    return this.withTransaction<string[]>([STORE_ASSETS], "readonly", async (tx) => {
      const index = tx.objectStore(STORE_ASSETS).index(INDEX_ASSETS_PROJECT_ID);
      const keys = await requestToPromise<IDBValidKey[]>(index.getAllKeys(projectId));
      return storageOk(keys.map((key) => String(key).slice(projectId.length + 1)));
    });
  }

  async putProjectAsset(input: PutProjectAssetInput): Promise<StorageResult<LoadedAsset>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    const prepared = await prepareProjectAsset(input.projectId, input.draft);
    if (!prepared.ok) return prepared;

    return this.withTransaction<LoadedAsset>(
      [
        STORE_PROJECTS,
        STORE_ASSETS,
        STORE_CHECKPOINTS,
        STORE_HISTORY,
        STORE_TRASH,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
      ],
      "readwrite",
      async (tx) => {
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const rawProject = await requestToPromise<unknown>(projectsStore.get(input.projectId));
        if (rawProject === undefined) {
          return storageErr("NOT_FOUND", `Project "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        if (!isValidStoredProjectRecord(rawProject)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Existing project record for "${input.projectId}" is corrupted`,
          );
        }
        const lease = assetLeaseError(rawProject, input.expectedRevision, this.tabId);
        if (lease) return { ok: false, error: lease };

        const nowIso = this.now().toISOString();
        await writePreparedAssets(tx, [prepared.value], nowIso);
        await refreshAssetReferencesTx(tx, nowIso);
        const stored = await requestToPromise<unknown>(
          tx.objectStore(STORE_ASSETS).get(assetStorageKey(input.projectId, prepared.value.sha256)),
        );
        const inspected = inspectStoredAsset(stored, input.projectId);
        if (!inspected.ok) {
          return storageErr("IO_FAILURE", "Stored asset could not be read back after write");
        }
        return storageOk(toLoadedAsset(inspected.record));
      },
    );
  }

  async deleteProjectAsset(
    input: DeleteProjectAssetInput,
  ): Promise<StorageResult<{ projectId: string; sha256: string }>> {
    if (!isValidId(input.projectId)) {
      return storageErr("VALIDATION", `Invalid projectId "${input.projectId}"`);
    }
    const sha256 = input.sha256.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      return storageErr("VALIDATION", "Asset SHA-256 must be 64 lowercase hex characters");
    }

    return this.withTransaction<{ projectId: string; sha256: string }>(
      [
        STORE_PROJECTS,
        STORE_ASSETS,
        STORE_CHECKPOINTS,
        STORE_HISTORY,
        STORE_TRASH,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
      ],
      "readwrite",
      async (tx) => {
        const projectsStore = tx.objectStore(STORE_PROJECTS);
        const rawProject = await requestToPromise<unknown>(projectsStore.get(input.projectId));
        if (rawProject === undefined) {
          return storageErr("NOT_FOUND", `Project "${input.projectId}" was not found`, {
            projectId: input.projectId,
          });
        }
        if (!isValidStoredProjectRecord(rawProject)) {
          return storageErr(
            "CORRUPTED_DATA",
            `Existing project record for "${input.projectId}" is corrupted`,
          );
        }
        const lease = assetLeaseError(rawProject, input.expectedRevision, this.tabId);
        if (lease) return { ok: false, error: lease };

        const assetsStore = tx.objectStore(STORE_ASSETS);
        const key = assetStorageKey(input.projectId, sha256);
        const existing = await requestToPromise<unknown>(assetsStore.get(key));
        if (existing === undefined) {
          return storageErr("NOT_FOUND", `Asset ${sha256} was not found in project "${input.projectId}"`, {
            projectId: input.projectId,
            sha256,
          });
        }
        await requestToPromise(assetsStore.delete(key));
        await refreshAssetReferencesTx(tx, this.now().toISOString());
        return storageOk({ projectId: input.projectId, sha256 });
      },
    );
  }

  /**
   * Recompute shared asset usage counters across projects, trash and retained
   * revisions (checkpoints, history, named points) and delete unreferenced
   * shared blobs. Everything runs in one readwrite transaction, so an
   * interrupted review removes nothing (RS11).
   */
  async reviewAssetReferences(): Promise<StorageResult<AssetReferenceReviewResult>> {
    return this.withTransaction<AssetReferenceReviewResult>(
      [
        STORE_PROJECTS,
        STORE_CHECKPOINTS,
        STORE_ASSETS,
        STORE_HISTORY,
        STORE_JOURNAL,
        STORE_TRASH,
        STORE_ASSET_BLOBS,
        STORE_ASSET_REFS,
      ],
      "readwrite",
      async (tx) => {
        const nowIso = this.now().toISOString();
        const report = await refreshAssetReferencesTx(tx, nowIso);
        if (this.onBeforeAssetReferenceReviewCommitCallback) {
          this.onBeforeAssetReferenceReviewCommitCallback({ transaction: tx });
        }
        return storageOk(report);
      },
    );
  }

  async listSharedAssets(): Promise<StorageResult<SharedAssetSummary[]>> {
    const txRes = await this.withTransaction<{
      blobs: unknown[];
      refs: unknown[];
    }>(
      [STORE_ASSET_BLOBS, STORE_ASSET_REFS],
      "readonly",
      async (tx) => {
        const blobs = await requestToPromise<unknown[]>(
          tx.objectStore(STORE_ASSET_BLOBS).getAll(),
        );
        const refs = await requestToPromise<unknown[]>(
          tx.objectStore(STORE_ASSET_REFS).getAll(),
        );
        return storageOk({ blobs, refs });
      },
    );
    if (!txRes.ok) return txRes;
    const blobBySha = new Map<string, StoredAssetBlobRecord>();
    for (const raw of txRes.value.blobs) {
      if (!raw || typeof raw !== "object") continue;
      const record = raw as StoredAssetBlobRecord;
      if (typeof record.sha256 === "string") blobBySha.set(record.sha256, record);
    }
    const refBySha = new Map<string, StoredAssetReferenceRecord>();
    for (const raw of txRes.value.refs) {
      if (!raw || typeof raw !== "object") continue;
      const record = raw as StoredAssetReferenceRecord;
      if (typeof record.sha256 === "string") refBySha.set(record.sha256, record);
    }
    const shas = new Set<string>([...blobBySha.keys(), ...refBySha.keys()]);
    const summaries: SharedAssetSummary[] = Array.from(shas)
      .sort()
      .map((sha256) => {
        const blob = blobBySha.get(sha256);
        const references = refBySha.get(sha256) ?? null;
        return {
          sha256,
          blobPresent: Boolean(blob),
          byteSize: blob?.byteSize ?? null,
          mimeType: blob?.mimeType ?? null,
          references,
        };
      });
    return storageOk(summaries);
  }
}

type JournalPlan =
  | { mode: "delete" }
  | { mode: "put"; record: StoredJournalRecord };

/** Replay stops at a repeated key, so a journal that has one must go through the replay. */
function hasUniqueIdempotencyKeys(record: StoredJournalRecord): boolean {
  const keys = record.entries.flatMap((entry) => (entry.idempotencyKey === null ? [] : [entry.idempotencyKey]));
  return new Set(keys).size === keys.length;
}

/** True when the stored value has exactly the content of `written`. */
function isSameJournalRecord(raw: unknown, written: StoredJournalRecord): boolean {
  if (!raw || typeof raw !== "object") return false;
  const { baseDocumentJson, ...rest } = raw as StoredJournalRecord;
  const { baseDocumentJson: writtenBase, ...writtenRest } = written;
  return baseDocumentJson === writtenBase && canonicalJson(rest) === canonicalJson(writtenRest);
}

function existingProjectConflictError(
  record: StoredProjectRecord,
  expectedRevision: number | null,
  tabId: string,
): StorageError | null {
  if (expectedRevision === null || expectedRevision === 0) {
    if (record.writerTabId !== tabId) {
      return new StorageError(
        "TAB_CONFLICT",
        `Another tab ("${record.writerTabId}") already created project "${record.projectId}" at revision ${record.storageRevision}`,
        {
          projectId: record.projectId,
          expectedRevision,
          currentRevision: record.storageRevision,
          currentWriterTabId: record.writerTabId,
          localTabId: tabId,
          currentUpdatedAt: record.updatedAt,
        },
      );
    }
    return new StorageError(
      "REVISION_CONFLICT",
      `Project "${record.projectId}" already exists at revision ${record.storageRevision}`,
      {
        projectId: record.projectId,
        expectedRevision,
        currentRevision: record.storageRevision,
        localTabId: tabId,
      },
    );
  }
  if (record.storageRevision !== expectedRevision) {
    if (record.writerTabId !== tabId) {
      return new StorageError(
        "TAB_CONFLICT",
        `Tab conflict on "${record.projectId}": expected revision ${expectedRevision}, but tab "${record.writerTabId}" already committed revision ${record.storageRevision}`,
        {
          projectId: record.projectId,
          expectedRevision,
          currentRevision: record.storageRevision,
          currentWriterTabId: record.writerTabId,
          localTabId: tabId,
          currentUpdatedAt: record.updatedAt,
        },
      );
    }
    return new StorageError(
      "REVISION_CONFLICT",
      `Stale revision conflict on "${record.projectId}": expected ${expectedRevision}, current is ${record.storageRevision}`,
      {
        projectId: record.projectId,
        expectedRevision,
        currentRevision: record.storageRevision,
        localTabId: tabId,
      },
    );
  }
  return null;
}

function assetLeaseError(
  record: StoredProjectRecord,
  expectedRevision: number | undefined,
  tabId: string,
): StorageError | null {
  if (expectedRevision === undefined) return null;
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    return new StorageError(
      "VALIDATION",
      `expectedRevision must be a positive integer, got ${String(expectedRevision)}`,
    );
  }
  if (record.storageRevision === expectedRevision) return null;
  if (record.writerTabId !== tabId) {
    return new StorageError(
      "TAB_CONFLICT",
      `Tab conflict on assets for "${record.projectId}": expected revision ${expectedRevision}, but tab "${record.writerTabId}" already committed revision ${record.storageRevision}`,
      {
        projectId: record.projectId,
        expectedRevision,
        currentRevision: record.storageRevision,
        currentWriterTabId: record.writerTabId,
        localTabId: tabId,
        currentUpdatedAt: record.updatedAt,
      },
    );
  }
  if (expectedRevision > record.storageRevision) {
    return new StorageError(
      "REVISION_CONFLICT",
      `Asset write expected revision ${expectedRevision}, but project "${record.projectId}" is at ${record.storageRevision}`,
      {
        projectId: record.projectId,
        expectedRevision,
        currentRevision: record.storageRevision,
      },
    );
  }
  return null;
}

function assetKeyFromRaw(projectId: string, raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const sha256 = (raw as { sha256?: unknown }).sha256;
  if (typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256)) {
    return assetStorageKey(projectId, sha256);
  }
  const assetKey = (raw as { assetKey?: unknown }).assetKey;
  if (typeof assetKey === "string" && assetKey.startsWith(`${projectId}:`)) {
    return assetKey;
  }
  return null;
}

async function writePreparedAssets(
  tx: IDBTransaction,
  assets: readonly PreparedProjectAsset[],
  nowIso: string,
): Promise<void> {
  const store = tx.objectStore(STORE_ASSETS);
  const blobStore = tx.objectStore(STORE_ASSET_BLOBS);
  for (const asset of assets) {
    const assetKey = assetStorageKey(asset.projectId, asset.sha256);
    const existing = await requestToPromise<unknown>(store.get(assetKey));
    const createdAt =
      existing &&
      typeof existing === "object" &&
      typeof (existing as { createdAt?: unknown }).createdAt === "string"
        ? (existing as { createdAt: string }).createdAt
        : nowIso;
    const record: StoredAssetRecord = {
      schemaVersion: ASSET_RECORD_SCHEMA_VERSION,
      assetKey,
      projectId: asset.projectId,
      sha256: asset.sha256,
      mimeType: asset.mimeType,
      byteSize: asset.byteSize,
      width: asset.width,
      height: asset.height,
      license: asset.license,
      source: asset.source,
      bytes: asset.bytes,
      createdAt,
      updatedAt: nowIso,
    };
    await requestToPromise(store.put(record));
    await putSharedAssetBlobInStore(blobStore, asset, nowIso);
  }
}

interface SharedBlobSource {
  sha256: string;
  mimeType: StoredAssetRecord["mimeType"];
  byteSize: number;
  width: number | null;
  height: number | null;
  bytes: Uint8Array;
}

async function putSharedAssetBlobInStore(
  blobStore: IDBObjectStore,
  source: SharedBlobSource,
  nowIso: string,
): Promise<void> {
  const existing = await requestToPromise<unknown>(blobStore.get(source.sha256));
  const createdAt =
    existing &&
    typeof existing === "object" &&
    typeof (existing as { createdAt?: unknown }).createdAt === "string"
      ? (existing as { createdAt: string }).createdAt
      : nowIso;
  const bytes = new Uint8Array(source.bytes.byteLength);
  bytes.set(source.bytes);
  const record: StoredAssetBlobRecord = {
    schemaVersion: SHARED_ASSET_SCHEMA_VERSION,
    sha256: source.sha256,
    mimeType: source.mimeType,
    byteSize: source.byteSize,
    width: source.width,
    height: source.height,
    bytes,
    createdAt,
    updatedAt: nowIso,
  };
  await requestToPromise(blobStore.put(record));
}

function jsonDocumentMayReferenceAsset(json: string | undefined): boolean {
  return typeof json === "string" && ASSET_REF_MARKER_PATTERN.test(json);
}

function historyPayloadMayReferenceAsset(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const check = (entries: unknown): boolean => {
    if (!Array.isArray(entries)) return false;
    return entries.some((entry) => {
      if (!entry || typeof entry !== "object") return false;
      const docJson = (entry as Record<string, unknown>).documentJson;
      return typeof docJson === "string" && jsonDocumentMayReferenceAsset(docJson);
    });
  };
  const record = payload as Record<string, unknown>;
  return (
    check(record.past) || check(record.future) || check(record.namedPoints)
  );
}

async function transactionHasSharedAssetState(tx: IDBTransaction): Promise<boolean> {
  const refs = await requestToPromise<unknown[]>(tx.objectStore(STORE_ASSET_REFS).getAll());
  if (refs.length > 0) return true;
  const blobs = await requestToPromise<unknown[]>(tx.objectStore(STORE_ASSET_BLOBS).getAll());
  if (blobs.length > 0) return true;
  const assets = await requestToPromise<unknown[]>(tx.objectStore(STORE_ASSETS).getAll());
  return assets.length > 0;
}

/** Document snapshots held by a project's history and journal records. */
function storedSnapshotJsons(rawHistory: unknown, rawJournal: unknown): unknown[] {
  const history = (rawHistory ?? {}) as Partial<Record<"past" | "future" | "namedPoints", unknown>>;
  const entries = [history.past, history.future, history.namedPoints].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  return [
    ...entries.map((entry) => (entry as { documentJson?: unknown } | null)?.documentJson),
    (rawJournal as { baseDocumentJson?: unknown } | null | undefined)?.baseDocumentJson,
  ];
}

function collectAssetRefsFromUnknown(value: unknown, refs: Set<string>, depth = 0): void {
  if (depth > 128 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectAssetRefsFromUnknown(item, refs, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === "asset_ref" && typeof child === "string" && child.length > 0) {
      refs.add(child);
    } else if (key === "fonts" || key === "font") {
      // The files of project fonts: the list of a document, or the font an edit adds.
      for (const font of Array.isArray(child) ? child : [child]) {
        const sha256 = (font as { sha256?: unknown } | null)?.sha256;
        if (typeof sha256 === "string" && sha256.length > 0) refs.add(sha256);
      }
    } else {
      collectAssetRefsFromUnknown(child, refs, depth + 1);
    }
  }
}

function collectAssetRefsFromJsonText(json: string): string[] {
  if (!ASSET_REF_MARKER_PATTERN.test(json)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  const refs = new Set<string>();
  collectAssetRefsFromUnknown(parsed, refs);
  return Array.from(refs);
}

function copyByteView(value: unknown): Uint8Array | null {
  if (!value || typeof value !== "object") return null;
  const source = value as { length?: unknown; byteLength?: unknown; [index: number]: unknown };
  if (typeof source.length !== "number" || typeof source.byteLength !== "number") return null;
  if (source.length < 1 || source.byteLength !== source.length) return null;
  const bytes = new Uint8Array(source.length);
  for (let i = 0; i < source.length; i += 1) {
    const byte = source[i];
    if (typeof byte !== "number" || byte < 0 || byte > 255) return null;
    bytes[i] = byte;
  }
  return bytes;
}

function extractSharedBlobSource(raw: unknown): SharedBlobSource | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Partial<StoredAssetRecord>;
  if (typeof record.sha256 !== "string" || !ASSET_SHA256_PATTERN.test(record.sha256)) return null;
  if (
    record.mimeType !== "image/svg+xml" &&
    record.mimeType !== "image/png" &&
    record.mimeType !== "image/jpeg" &&
    record.mimeType !== "image/gif" &&
    record.mimeType !== "font/ttf" &&
    record.mimeType !== "font/otf"
  ) {
    return null;
  }
  if (typeof record.byteSize !== "number" || !Number.isInteger(record.byteSize)) return null;
  const bytes = copyByteView(record.bytes);
  if (!bytes || bytes.byteLength !== record.byteSize) return null;
  const width = typeof record.width === "number" ? record.width : null;
  const height = typeof record.height === "number" ? record.height : null;
  return {
    sha256: record.sha256,
    mimeType: record.mimeType,
    byteSize: record.byteSize,
    width,
    height,
    bytes,
  };
}

interface AssetUsageAccumulator {
  projects: Set<string>;
  trash: Set<string>;
  revisions: Map<string, AssetRevisionReference>;
}

function addRevisionReference(
  usage: Map<string, AssetUsageAccumulator>,
  sha256: string,
  projectId: string,
  kind: AssetRevisionReference["kind"],
): void {
  let entry = usage.get(sha256);
  if (!entry) {
    entry = { projects: new Set(), trash: new Set(), revisions: new Map() };
    usage.set(sha256, entry);
  }
  const key = `${projectId}:${kind}`;
  const existing = entry.revisions.get(key);
  if (existing) existing.count += 1;
  else entry.revisions.set(key, { projectId, kind, count: 1 });
}

function addUsageSet(
  usage: Map<string, AssetUsageAccumulator>,
  sha256: string,
  field: "projects" | "trash",
  id: string,
): void {
  let entry = usage.get(sha256);
  if (!entry) {
    entry = { projects: new Set(), trash: new Set(), revisions: new Map() };
    usage.set(sha256, entry);
  }
  entry[field].add(id);
}

async function refreshAssetReferencesTx(
  tx: IDBTransaction,
  nowIso: string,
): Promise<AssetReferenceReviewResult> {
  const usage = new Map<string, AssetUsageAccumulator>();
  const blobSources = new Map<string, SharedBlobSource>();

  const addDocumentRefs = (
    documentJson: unknown,
    acc: (sha256: string) => void,
  ): void => {
    if (typeof documentJson !== "string") return;
    for (const sha256 of collectAssetRefsFromJsonText(documentJson)) acc(sha256);
  };

  const rawProjects = await requestToPromise<unknown[]>(
    tx.objectStore(STORE_PROJECTS).getAll(),
  );
  for (const raw of rawProjects) {
    if (!isValidStoredProjectRecord(raw)) continue;
    addDocumentRefs(raw.documentJson, (sha) => addUsageSet(usage, sha, "projects", raw.projectId));
  }

  const rawAssets = await requestToPromise<unknown[]>(
    tx.objectStore(STORE_ASSETS).getAll(),
  );
  for (const raw of rawAssets) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as { projectId?: unknown; sha256?: unknown };
    if (typeof record.projectId !== "string") continue;
    if (typeof record.sha256 !== "string" || !ASSET_SHA256_PATTERN.test(record.sha256)) continue;
    addUsageSet(usage, record.sha256, "projects", record.projectId);
    const source = extractSharedBlobSource(raw);
    if (source && !blobSources.has(source.sha256)) blobSources.set(source.sha256, source);
  }

  const rawCheckpoints = await requestToPromise<unknown[]>(
    tx.objectStore(STORE_CHECKPOINTS).getAll(),
  );
  for (const raw of rawCheckpoints) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as { projectId?: unknown; documentJson?: unknown };
    if (typeof record.projectId !== "string") continue;
    addDocumentRefs(record.documentJson, (sha) =>
      addRevisionReference(usage, sha, record.projectId as string, "checkpoint"),
    );
  }

  const rawHistory = await requestToPromise<unknown[]>(
    tx.objectStore(STORE_HISTORY).getAll(),
  );
  for (const raw of rawHistory) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as {
      projectId?: unknown;
      past?: unknown;
      future?: unknown;
      namedPoints?: unknown;
    };
    if (typeof record.projectId !== "string") continue;
    const projectId = record.projectId;
    for (const stack of [record.past, record.future]) {
      if (!Array.isArray(stack)) continue;
      for (const entry of stack) {
        if (!entry || typeof entry !== "object") continue;
        addDocumentRefs((entry as { documentJson?: unknown }).documentJson, (sha) =>
          addRevisionReference(usage, sha, projectId, "history"),
        );
      }
    }
    if (Array.isArray(record.namedPoints)) {
      for (const point of record.namedPoints) {
        if (!point || typeof point !== "object") continue;
        addDocumentRefs((point as { documentJson?: unknown }).documentJson, (sha) =>
          addRevisionReference(usage, sha, projectId, "namedPoint"),
        );
      }
    }
  }

  const rawTrash = await requestToPromise<unknown[]>(
    tx.objectStore(STORE_TRASH).getAll(),
  );
  for (const raw of rawTrash) {
    if (!isValidTrashedProjectRecord(raw)) continue;
    const trashId = raw.projectId;
    const touchTrash = (sha256: string) => addUsageSet(usage, sha256, "trash", trashId);
    addDocumentRefs(raw.project.documentJson, touchTrash);
    for (const checkpoint of raw.checkpoints) {
      if (!checkpoint || typeof checkpoint !== "object") continue;
      addDocumentRefs((checkpoint as { documentJson?: unknown }).documentJson, touchTrash);
    }
    if (raw.history) {
      const history = raw.history as {
        past?: unknown;
        future?: unknown;
        namedPoints?: unknown;
      };
      for (const stack of [history.past, history.future, history.namedPoints]) {
        if (!Array.isArray(stack)) continue;
        for (const entry of stack) {
          if (!entry || typeof entry !== "object") continue;
          addDocumentRefs((entry as { documentJson?: unknown }).documentJson, touchTrash);
        }
      }
    }
    for (const asset of raw.assets) {
      if (!asset || typeof asset !== "object") continue;
      const sha256 = (asset as { sha256?: unknown }).sha256;
      if (typeof sha256 === "string" && ASSET_SHA256_PATTERN.test(sha256)) {
        touchTrash(sha256);
        const source = extractSharedBlobSource(asset);
        if (source && !blobSources.has(source.sha256)) blobSources.set(source.sha256, source);
      }
    }
  }

  const refsStore = tx.objectStore(STORE_ASSET_REFS);
  const blobStore = tx.objectStore(STORE_ASSET_BLOBS);
  const rawRefs = await requestToPromise<unknown[]>(refsStore.getAll());
  const rawBlobs = await requestToPromise<unknown[]>(blobStore.getAll());
  const existingRefKeys = new Set<string>();
  for (const raw of rawRefs) {
    if (raw && typeof raw === "object") {
      const sha256 = (raw as { sha256?: unknown }).sha256;
      if (typeof sha256 === "string") existingRefKeys.add(sha256);
    }
  }
  const existingBlobKeys = new Set<string>();
  for (const raw of rawBlobs) {
    if (raw && typeof raw === "object") {
      const sha256 = (raw as { sha256?: unknown }).sha256;
      if (typeof sha256 === "string") existingBlobKeys.add(sha256);
    }
  }

  const allShas = new Set<string>([
    ...usage.keys(),
    ...existingRefKeys,
    ...existingBlobKeys,
  ]);
  const sortedShas = Array.from(allShas).sort();
  const references: StoredAssetReferenceRecord[] = [];
  const keptBlobs: string[] = [];
  const removedBlobs: string[] = [];

  for (const sha256 of sortedShas) {
    const entry = usage.get(sha256);
    const projects = entry ? Array.from(entry.projects).sort() : [];
    const trash = entry ? Array.from(entry.trash).sort() : [];
    const revisions = entry
      ? Array.from(entry.revisions.values()).sort((a, b) => {
          if (a.projectId !== b.projectId) return a.projectId.localeCompare(b.projectId);
          return a.kind.localeCompare(b.kind);
        })
      : [];
    const revisionCount = revisions.reduce((sum, item) => sum + item.count, 0);
    const projectCount = projects.length;
    const trashCount = trash.length;
    const totalCount = projectCount + trashCount + revisionCount;
    if (totalCount > 0) {
      const record: StoredAssetReferenceRecord = {
        schemaVersion: SHARED_ASSET_SCHEMA_VERSION,
        sha256,
        projectCount,
        trashCount,
        revisionCount,
        totalCount,
        projects,
        trash,
        revisions,
        updatedAt: nowIso,
      };
      await requestToPromise(refsStore.put(record));
      references.push(record);
      if (!existingBlobKeys.has(sha256) && blobSources.has(sha256)) {
        await putSharedAssetBlobInStore(blobStore, blobSources.get(sha256)!, nowIso);
        existingBlobKeys.add(sha256);
      }
      if (existingBlobKeys.has(sha256)) keptBlobs.push(sha256);
    } else {
      if (existingRefKeys.has(sha256)) {
        await requestToPromise(refsStore.delete(sha256));
      }
      if (existingBlobKeys.has(sha256)) {
        await requestToPromise(blobStore.delete(sha256));
        removedBlobs.push(sha256);
      }
    }
  }

  return {
    reviewedAt: nowIso,
    keptBlobs,
    removedBlobs,
    references,
  };
}

/** The files a project cannot do without: those of its image layers and its fonts. */
function collectAssetRefs(document: Document): string[] {
  const refs = new Set<string>();
  const addNodes = (nodes: readonly { asset_ref?: string | null; overrides?: Record<string, unknown> }[]) => {
    for (const node of nodes) {
      if (typeof node.asset_ref === "string" && node.asset_ref.length > 0) {
        refs.add(node.asset_ref);
      }
      for (const hash of instanceValueUses(node.overrides ?? {}).assets) refs.add(hash);
    }
  };
  for (const page of document.manifest.pages) {
    addNodes(page.nodes);
    // The social picture of a page is a stored file too (`site.search.1`).
    const webImage = page.web?.image;
    if (webImage && "asset_ref" in webImage && typeof webImage.asset_ref === "string" && webImage.asset_ref.length > 0) {
      refs.add(webImage.asset_ref);
    }
  }
  for (const component of document.components) {
    addNodes(component.nodes);
  }
  // The site icon is a stored file too (`site.search.1`).
  const siteIcon = document.manifest.site?.icon?.asset_ref;
  if (typeof siteIcon === "string" && siteIcon.length > 0) refs.add(siteIcon);
  for (const font of document.fonts ?? []) refs.add(font.sha256);
  return [...refs].sort();
}

/**
 * `needed` and the files of all other pictures a document names: of fills, strokes, overrides and library releases.
 * One of these that the project does not have is left out; it is drawn as missing in the copy as in the project.
 */
function withOtherPictures(needed: readonly string[], document: Document, atHand: ReadonlyMap<string, unknown>): string[] {
  const others = new Set([...pictureRefs(document)]);
  const addNodes = (nodes: readonly { overrides?: Record<string, unknown> }[]) => {
    for (const node of nodes) {
      for (const hash of instanceValueUses(node.overrides ?? {}).assets) others.add(hash);
    }
  };
  for (const page of document.manifest.pages) addNodes(page.nodes);
  for (const component of document.components) addNodes(component.nodes);
  return [...new Set([...needed, ...[...others].filter((sha256) => atHand.has(sha256))])].sort();
}

function collectDocumentIds(document: Document): Set<string> {
  const ids = new Set<string>();
  ids.add(document.manifest.project_id.value);
  ids.add(document.manifest.document_id.value);
  for (const page of document.manifest.pages) {
    ids.add(page.id.value);
    for (const node of page.nodes) ids.add(node.id.value);
  }
  for (const token of document.tokens) ids.add(token.id.value);
  for (const component of document.components) {
    ids.add(component.id.value);
    ids.add(component.root_node_id.value);
    for (const node of component.nodes) ids.add(node.id.value);
  }
  return ids;
}

export function createCheckpointRepository(
  options?: IndexedDbRepositoryOptions
): IndexedDbCheckpointRepository {
  if (isTemporaryModeEnabled()) {
    return createTemporaryRepository({
      tabId: options?.tabId,
      now: options?.now,
    }) as unknown as IndexedDbCheckpointRepository;
  }
  return new IndexedDbCheckpointRepository(options);
}
