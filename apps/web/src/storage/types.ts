import type { ArchiveMigrationOptions, ArtworkTheme, Document, DocumentHistorySnapshot, FormatVersion, Id, Operation } from "@layouthero/core";

export const STORAGE_SCHEMA_VERSION = 1 as const;
/** Asset object records. IndexedDB version 2 added the assets store (database is now version 3). */
export const ASSET_RECORD_SCHEMA_VERSION = 1 as const;
/** Persistent undo/redo records. The IndexedDB database moves from version 2 to 3. */
export const DOCUMENT_HISTORY_SCHEMA_VERSION = 1 as const;
/** Committed editor batch journal. The IndexedDB database moves from version 3 to 4. */
export const DOCUMENT_JOURNAL_SCHEMA_VERSION = 1 as const;
/** Restorable project trash record. The IndexedDB database moves from version 4 to 5. */
export const PROJECT_TRASH_RECORD_SCHEMA_VERSION = 1 as const;
/** Shared content-addressed asset blob and usage counter records (IndexedDB version 6, RS11). */
export const SHARED_ASSET_SCHEMA_VERSION = 1 as const;
/** Per-project brief record (IndexedDB version 7, D21). The brief lives next to, not inside, the document. */
export const PROJECT_BRIEF_RECORD_SCHEMA_VERSION = 1 as const;
/**
 * Project library metadata: star, folder and last-opened time (IndexedDB version 8, UX03).
 * App-local organisation only. It lives in its own stores, never in the project record, the
 * document, a recovery bundle or a `.lhproj` archive, so exporting never carries it.
 */
export const PROJECT_META_RECORD_SCHEMA_VERSION = 1 as const;
export const DEFAULT_MAX_HISTORY_ENTRIES = 50;
/** UTF-8 JSON byte budget for one stored project history record. */
export const DEFAULT_MAX_HISTORY_BYTES = 8 * 1024 * 1024;
export const DEFAULT_MAX_JOURNAL_ENTRIES = 200;
export const DEFAULT_MAX_NAMED_POINTS = 20;
export const MAX_NAMED_POINT_NAME_LENGTH = 80;
export const RECOVERY_BUNDLE_VERSION = 1 as const;
export const RECOVERY_BUNDLE_TYPE = "layouthero-recovery" as const;
export const DEFAULT_DB_NAME = "layouthero-checkpoints";
export const DEFAULT_BROADCAST_CHANNEL = "layouthero-checkpoints-sync";
export const DEFAULT_MAX_CHECKPOINTS = 5;
export const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 500;
export const DEFAULT_AUTOSAVE_MAX_WAIT_MS = 5000;

export type StorageErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "REVISION_CONFLICT"
  | "TAB_CONFLICT"
  | "UNSAVED_CHANGES"
  | "QUOTA_EXCEEDED"
  | "TRANSACTION_ABORTED"
  | "CORRUPTED_DATA"
  | "INDEXEDDB_UNAVAILABLE"
  | "DB_BLOCKED"
  | "DB_NEWER"
  | "SECURITY_VIOLATION"
  | "UNSUPPORTED_NEWER_FORMAT"
  | "IO_FAILURE";

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly details?: unknown;
  readonly causeError?: unknown;

  constructor(
    code: StorageErrorCode,
    message: string,
    details?: unknown,
    causeError?: unknown
  ) {
    super(message);
    this.name = "StorageError";
    this.code = code;
    this.details = details;
    this.causeError = causeError;
  }
}

export type StorageResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: StorageError };

export interface StoredProjectRecord {
  schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  projectId: string;
  documentId: string;
  title: string;
  formatVersion: FormatVersion;
  storageRevision: number;
  documentRevision: number;
  documentJson: string;
  writerTabId: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredCheckpointRecord {
  checkpointKey: string;
  schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  projectId: string;
  documentId: string;
  storageRevision: number;
  documentRevision: number;
  documentJson: string;
  writerTabId: string;
  createdAt: string;
}

export interface StoredHistoryEntry {
  targetRevision: number;
  changedIds: Id[];
  documentJson: string;
  idempotencyKey: string | null;
}

export interface StoredNamedPointRecord {
  pointId: string;
  name: string;
  revision: number;
  documentJson: string;
  createdAt: string;
}

export interface StoredHistoryRecord {
  historyKey: string;
  schemaVersion: typeof DOCUMENT_HISTORY_SCHEMA_VERSION;
  projectId: string;
  storageRevision: number;
  past: StoredHistoryEntry[];
  future: StoredHistoryEntry[];
  /** Additive in schema version 1; old records without it load as an empty list. */
  namedPoints?: StoredNamedPointRecord[];
  updatedAt: string;
}

export interface NamedPointSnapshot {
  id: string;
  name: string;
  revision: number;
  document: Document;
  createdAt: string;
}

export interface JournalBatchInput {
  /** Document revision before this batch. */
  baseRevision: number;
  operations: Operation[];
  idempotencyKey?: string | null;
  /** Resulting document updated_at value, kept so replay is canonical. */
  updatedAt: string;
}

export interface StoredJournalEntry {
  order: number;
  baseRevision: number;
  resultRevision: number;
  storageRevision: number;
  operationsJson: string;
  idempotencyKey: string | null;
  updatedAt: string;
  checksum: string;
}

export interface StoredJournalRecord {
  journalKey: string;
  schemaVersion: typeof DOCUMENT_JOURNAL_SCHEMA_VERSION;
  projectId: string;
  storageRevision: number;
  baseStorageRevision: number;
  baseDocumentRevision: number;
  baseDocumentJson: string;
  entries: StoredJournalEntry[];
  updatedAt: string;
}

export interface LoadedJournal {
  baseDocumentRevision: number;
  baseStorageRevision: number;
  entryCount: number;
  discardedEntries: number;
  replayed: boolean;
  lastOrder: number | null;
}

/**
 * One brief per project (D21). `brief` is stored as parsed JSON and is never
 * rewritten by this layer: a schema this build does not know is kept verbatim
 * and re-exported, so a newer brief survives open/save/export in an older build.
 */
export interface StoredBriefRecord {
  schemaVersion: typeof PROJECT_BRIEF_RECORD_SCHEMA_VERSION;
  projectId: string;
  /** Value of `brief.schema`, kept alongside for cheap compatibility checks. */
  briefSchema: string;
  brief: unknown;
  /** Starts at 1 and increases on every write; guards against stale-tab overwrites. */
  revision: number;
  writerTabId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PutProjectBriefInput {
  projectId: string;
  /** JSON object with a string `schema`. */
  brief: unknown;
  /** Revision the caller last saw: `null` = no brief stored yet. Omit to overwrite without a check. */
  expectedRevision?: number | null;
}

/** What an archive import did with brief.json (D21). */
export interface BriefImportInfo {
  schema: string;
  /** False when the schema is newer than this build: the brief was preserved, not interpreted. */
  supported: boolean;
}

export interface LoadedProject {
  projectId: string;
  documentId: string;
  title: string;
  document: Document;
  revision: number;
  documentRevision: number;
  writerTabId: string;
  createdAt: string;
  updatedAt: string;
  migrated: boolean;
  migrationBackup: string | null;
  /** Migration steps that were applied when importing an older .lhproj (RS08). */
  archiveMigrations?: string[];
  /** Null for legacy records without saved history or when saved history is invalid. */
  history: DocumentHistorySnapshot | null;
  /** Bounded named points saved independently from the undo/redo cursor. */
  namedPoints: NamedPointSnapshot[];
  /** Verified operation journal summary when a journal record exists. */
  journal?: LoadedJournal | null;
  /** Set when an imported archive carried a brief (D21). */
  briefImport?: BriefImportInfo | null;
}

export interface RevisionInfo {
  projectId: string;
  documentId: string;
  revision: number;
  documentRevision: number;
  writerTabId: string;
  updatedAt: string;
}

export interface ProjectSummary {
  projectId: string;
  documentId: string;
  title: string;
  formatVersion: FormatVersion;
  revision: number;
  documentRevision: number;
  writerTabId: string;
  createdAt: string;
  updatedAt: string;
  byteLength: number;
}

export interface CreateProjectInput {
  title: string;
  projectId?: string;
  documentId?: string;
  pageName?: string;
  initialDocument?: Document;
  /** Written in the same transaction as the new project. A failure stores neither. */
  initialAssets?: readonly ProjectAssetDraft[];
  /** Project brief JSON, written in the same transaction as the new project (D21). */
  initialBrief?: unknown;
}

export interface CommitCheckpointInput {
  projectId: string;
  expectedRevision: number | null;
  document: Document;
  /**
   * Bounded undo/redo cursor saved atomically with the document.
   * Omit or pass null to clear saved history for this commit.
   */
  history?: DocumentHistorySnapshot | null;
  /**
   * Bounded named points saved in the same transaction as the document.
   * Omit or pass null to clear named points for this commit.
   */
  namedPoints?: readonly NamedPointSnapshot[] | null;
  /**
   * Editor batches committed with this document. Omit for non-journaled
   * repository writes; pass an empty list to preserve or reset the journal
   * according to whether the document changed.
   */
  journal?: readonly JournalBatchInput[];
}

export interface CommitResult {
  projectId: string;
  documentId: string;
  revision: number;
  documentRevision: number;
  writerTabId: string;
  updatedAt: string;
  byteLength: number;
}

export interface RenameProjectInput {
  projectId: string;
  expectedRevision: number;
  title: string;
}

export interface UpdateProjectSettingsInput {
  projectId: string;
  expectedRevision: number;
  title?: string;
  artworkTheme?: ArtworkTheme;
}

export interface DeleteProjectInput {
  projectId: string;
  expectedRevision?: number;
}

export interface DeleteProjectResult {
  projectId: string;
  deletedCheckpoints: number;
  deletedAssets: number;
}

export interface TrashedProjectRecord {
  schemaVersion: typeof PROJECT_TRASH_RECORD_SCHEMA_VERSION;
  projectId: string;
  title: string;
  deletedAt: string;
  trashRevision: number;
  storageRevision: number;
  documentRevision: number;
  project: StoredProjectRecord;
  checkpoints: StoredCheckpointRecord[];
  assets: StoredAssetRecord[];
  history: StoredHistoryRecord | null;
  journal: StoredJournalRecord | null;
  /** Brief that goes to trash and back with the project (D21). Absent in entries written before version 7. */
  brief?: StoredBriefRecord | null;
}

/** What a project in the bin holds, read to show it. */
export interface TrashedProjectContent extends Pick<LoadedProject, "projectId" | "documentId" | "revision" | "documentRevision" | "document"> {
  assets: LoadedAsset[];
}

export interface TrashedProjectSummary {
  projectId: string;
  documentId: string;
  title: string;
  storageRevision: number;
  documentRevision: number;
  deletedAt: string;
  trashRevision: number;
  assetCount: number;
}

export interface DuplicateProjectInput {
  projectId: string;
  expectedRevision: number;
  newProjectId?: string;
  newDocumentId?: string;
  newTitle?: string;
}

export interface DuplicateProjectResult {
  project: LoadedProject;
  sourceRevision: number;
  copiedAssetHashes: string[];
  titleAdjusted: boolean;
  /** The source had a site address: a copy is a new project and does not claim it (`site.search.1`). */
  droppedSiteUrl: boolean;
}

export interface MoveProjectToTrashResult {
  projectId: string;
  title: string;
  deletedAt: string;
  trashRevision: number;
}

export interface RestoreProjectInput {
  projectId: string;
  expectedTrashRevision?: number;
  newTitle?: string;
}

export interface RestoreProjectResult {
  project: LoadedProject;
  originalTitle: string;
  titleAdjusted: boolean;
}

export interface DeleteTrashedProjectInput {
  projectId: string;
  expectedTrashRevision?: number;
}

export interface DeleteTrashedProjectResult {
  projectId: string;
  title: string;
}

/** Pictures, and the font files of the project. */
export type AssetMimeType = "image/svg+xml" | "image/png" | "image/jpeg" | "image/gif" | "font/ttf" | "font/otf";

export interface ProjectAssetDraft {
  bytes: Uint8Array;
  /** When set, must equal the SHA-256 of the bytes that will actually be stored. */
  sha256?: string;
  mimeType?: string;
  width?: number | null;
  height?: number | null;
  license?: string | null;
  source?: string | null;
}

export interface PreparedProjectAsset {
  projectId: string;
  sha256: string;
  mimeType: AssetMimeType;
  byteSize: number;
  width: number | null;
  height: number | null;
  license: string | null;
  source: string | null;
  bytes: Uint8Array;
}

export interface StoredAssetRecord extends PreparedProjectAsset {
  schemaVersion: typeof ASSET_RECORD_SCHEMA_VERSION;
  assetKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedAsset {
  projectId: string;
  sha256: string;
  mimeType: AssetMimeType;
  byteSize: number;
  width: number | null;
  height: number | null;
  license: string | null;
  source: string | null;
  bytes: Uint8Array;
  createdAt: string;
  updatedAt: string;
}

export interface RejectedAsset {
  assetKey: string;
  sha256: string | null;
  reason: string;
}

export interface ProjectAssetList {
  assets: LoadedAsset[];
  rejected: RejectedAsset[];
}

export interface PutProjectAssetInput {
  projectId: string;
  draft: ProjectAssetDraft;
  /**
   * Document storage revision observed by this tab.
   * A matching revision is writable. A newer revision from this same tab still
   * accepts the asset. A newer revision from another tab is a tab conflict.
   */
  expectedRevision?: number;
}

export interface DeleteProjectAssetInput {
  projectId: string;
  sha256: string;
  expectedRevision?: number;
}

export interface RecoverResult {
  project: LoadedProject;
  recoveredFromCheckpoint: boolean;
  discardedCorruptedRevisions: number[];
  recoveredFromJournal?: boolean;
  discardedJournalEntries?: number;
}

export interface RecoverySnapshotPayload {
  source: "unsaved" | "committed";
  documentJson: string;
  documentRevision: number;
}

export interface RecoveryCommittedFallback {
  storageRevision: number;
  documentRevision: number;
  updatedAt: string;
  documentJson: string;
}

export interface RecoveryBundleV1 {
  bundleType: typeof RECOVERY_BUNDLE_TYPE;
  bundleVersion: typeof RECOVERY_BUNDLE_VERSION;
  exportedAt: string;
  projectId: string;
  documentId: string;
  reason: string | null;
  baseRevision: number | null;
  activeSnapshot: RecoverySnapshotPayload;
  committedFallback: RecoveryCommittedFallback | null;
  /** Project brief JSON (D21). Optional: bundles written before the brief moved into the project have none. */
  brief?: unknown;
}

export interface ExportBackupInput {
  projectId: string;
  unsavedDocument?: Document;
  baseRevision?: number | null;
  reason?: string;
}

export interface ExportBackupResult {
  bundle: RecoveryBundleV1;
  json: string;
  byteLength: number;
}

export interface ImportRecoveryInput {
  bundleOrJson: RecoveryBundleV1 | string;
  mode?: "restore_existing" | "save_as_new";
  expectedRevision?: number;
  newProjectId?: string;
  newDocumentId?: string;
  newTitle?: string;
}

export interface ImportArchiveProjectInput {
  /** Length-prefixed .lhproj container bytes. */
  bytes: Uint8Array;
  /** Optional explicit IDs; when omitted fresh IDs are allocated. */
  newProjectId?: string;
  newDocumentId?: string;
  newTitle?: string;
  /** Optional hooks for controlled migration interruption tests (RS08/RS13). */
  migrationOptions?: ArchiveMigrationOptions;
}

export interface ConflictNotification {
  type: "checkpoint-committed" | "project-deleted";
  projectId: string;
  revision: number | null;
  writerTabId: string;
  updatedAt: string;
}

export type ConflictListener = (event: ConflictNotification) => void;

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export type BroadcastChannelFactory = (name: string) => BroadcastChannelLike | null;

export interface BeforeCommitHookContext {
  projectId: string;
  nextRevision: number;
  byteLength: number;
  transaction: IDBTransaction;
}

export interface CopyNamedPointInput {
  projectId: string;
  pointId: string;
  newProjectId?: string;
  newDocumentId?: string;
  newTitle?: string;
}

export interface CopyDocumentAsNewProjectInput {
  /** Source project, used for title and shared assets. */
  projectId: string;
  document: Document;
  label: string;
  newTitle?: string;
}

export interface CopyDocumentAsNewProjectResult {
  project: LoadedProject;
  copiedAssetHashes: string[];
  droppedSiteUrl: boolean;
}

export interface CopyNamedPointResult {
  project: LoadedProject;
  pointName: string;
  sourceRevision: number;
  copiedAssetHashes: string[];
}

export interface StoredAssetBlobRecord {
  schemaVersion: typeof SHARED_ASSET_SCHEMA_VERSION;
  sha256: string;
  mimeType: AssetMimeType;
  byteSize: number;
  width: number | null;
  height: number | null;
  bytes: Uint8Array;
  createdAt: string;
  updatedAt: string;
}

export interface AssetRevisionReference {
  projectId: string;
  kind: "checkpoint" | "history" | "namedPoint";
  count: number;
}

export interface StoredAssetReferenceRecord {
  schemaVersion: typeof SHARED_ASSET_SCHEMA_VERSION;
  sha256: string;
  projectCount: number;
  trashCount: number;
  revisionCount: number;
  totalCount: number;
  projects: string[];
  trash: string[];
  revisions: AssetRevisionReference[];
  updatedAt: string;
}

export interface SharedAssetSummary {
  sha256: string;
  blobPresent: boolean;
  byteSize: number | null;
  mimeType: string | null;
  references: StoredAssetReferenceRecord | null;
}

export interface AssetReferenceReviewResult {
  reviewedAt: string;
  keptBlobs: string[];
  removedBlobs: string[];
  references: StoredAssetReferenceRecord[];
}

export interface IndexedDbRepositoryOptions {
  dbName?: string;
  tabId?: string;
  maxCheckpointsPerProject?: number;
  maxHistoryEntries?: number;
  maxHistoryBytes?: number;
  maxJournalEntries?: number;
  maxNamedPoints?: number;
  indexedDB?: IDBFactory;
  broadcastChannelName?: string | null;
  broadcastChannelFactory?: BroadcastChannelFactory;
  onVersionChange?: () => void;
  onBeforeCommit?: (context: BeforeCommitHookContext) => void;
  /** Called inside the atomic asset reference review transaction before commit (RS11). */
  onBeforeAssetReferenceReviewCommit?: (context: { transaction: IDBTransaction }) => void;
  now?: () => Date;
}

export type SessionSaveStatus = "clean" | "dirty" | "saving" | "conflict" | "error";

export interface ConflictNodeDifference {
  id: string;
  name: string;
  kind: string;
  pageName: string;
}

export interface ConflictComparison {
  projectId: string;
  checkedAt: string;
  local: {
    baseStorageRevision: number | null;
    documentRevision: number;
    title: string;
    nodeCount: number;
  };
  durable: {
    storageRevision: number;
    documentRevision: number;
    title: string;
    nodeCount: number;
    writerTabId: string;
    updatedAt: string;
  };
  localOnlyNodes: ConflictNodeDifference[];
  durableOnlyNodes: ConflictNodeDifference[];
  changedNodes: ConflictNodeDifference[];
  titleChanged: boolean;
}

export interface ProjectSessionLoadOptions {
  /**
   * Explicitly discard pre-existing unsaved in-memory edits before loading from IndexedDB.
   * Edits arriving after open/reopen begins are still preserved.
   */
  discardUnsaved?: boolean;
}

export interface ProjectSessionState {
  projectId: string;
  document: Document;
  revision: number | null;
  documentRevision: number;
  status: SessionSaveStatus;
  dirty: boolean;
  lastSavedAt: string | null;
  lastError: StorageError | null;
  /** Difference from the current durable version when status is "conflict". */
  conflictComparison: ConflictComparison | null;
  /** Document revision that was last written to a separate project (`saveLocalAsCopy`): until the next edit nothing is lost. */
  copiedRevision?: number;
}

/** Stored row of the `projectMeta` store (one per project, created lazily or by the v8 migration). */
export interface StoredProjectMetaRecord {
  schemaVersion: typeof PROJECT_META_RECORD_SCHEMA_VERSION;
  projectId: string;
  starred: boolean;
  folderId: string | null;
  /** ISO time the project was last opened (or, before it was ever opened here, last updated). */
  lastOpenedAt: string;
}

/** Library fields of one project as the UI sees them (defaults applied for a missing row). */
export interface ProjectLibraryMeta {
  starred: boolean;
  folderId: string | null;
  lastOpenedAt: string;
}

/** A flat, single-level project folder (row of the `folders` store). */
export interface ProjectFolder {
  id: string;
  name: string;
  createdAt: string;
  order: number;
}

/** What the project list needs besides the summaries: raw meta rows by project id, and the folders. */
export interface ProjectLibrarySnapshot {
  meta: Record<string, StoredProjectMetaRecord>;
  folders: ProjectFolder[];
}

export interface DeleteFolderResult {
  folderId: string;
  /** Projects that were returned to "No folder". Never deleted. */
  movedProjects: number;
}
