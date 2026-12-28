import type { Document, DocumentHistorySnapshot } from "@layouthero/core";
import { compareConflictDocuments } from "./conflict.ts";
import type { IndexedDbCheckpointRepository } from "./indexedDbRepository.ts";
import type { RecoverySnapshot } from "./recoveryCopy.ts";
import {
  DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  DEFAULT_AUTOSAVE_MAX_WAIT_MS,
  StorageError,
  type CommitResult,
  type ConflictNotification,
  type CopyDocumentAsNewProjectResult,
  type CopyNamedPointResult,
  type ExportBackupResult,
  type JournalBatchInput,
  type LoadedAsset,
  type LoadedProject,
  type NamedPointSnapshot,
  type ProjectAssetDraft,
  type ProjectAssetList,
  type ProjectSessionLoadOptions,
  type ProjectSessionState,
  type StorageResult,
  type StoredBriefRecord,
} from "./types.ts";

export type { ProjectSessionLoadOptions } from "./types.ts";

interface ActiveSaveHandle {
  editSeq: number;
  promise: Promise<StorageResult<CommitResult>>;
}

export interface ProjectSessionOptions {
  repository: IndexedDbCheckpointRepository;
  projectId: string;
  initialProject?: LoadedProject;
  autosaveDebounceMs?: number | null;
  /** Upper bound for continuous edits before an autosave attempt. Ignored when autosave is disabled. */
  autosaveMaxWaitMs?: number | null;
  onStateChange?: (state: ProjectSessionState) => void;
  onPeerConflict?: (notification: ConflictNotification) => void;
  /** Called after a save made the whole in-memory document durable (nothing left unsaved). */
  onDurableSave?: () => void;
}

export class ProjectStorageSession {
  private readonly repository: IndexedDbCheckpointRepository;
  private readonly projectId: string;
  private readonly autosaveDebounceMs: number | null;
  private readonly autosaveMaxWaitMs: number | null;
  private readonly listeners = new Set<(state: ProjectSessionState) => void>();
  private readonly peerConflictListeners = new Set<(n: ConflictNotification) => void>();
  private readonly contentListeners = new Set<() => void>();

  private state: ProjectSessionState | null = null;
  private history: DocumentHistorySnapshot | null = null;
  /** The document `markDirty` kept by reference (see its `shared` option); `null` when the state holds the session's own copy. */
  private sharedDocument: Document | null = null;
  private namedPoints: NamedPointSnapshot[] = [];
  private pendingJournal: JournalBatchInput[] = [];
  private journalEpoch = 0;
  private journalBarrier = false;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private autosaveMaxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private operationQueue: Promise<void> = Promise.resolve();
  private activeSave: ActiveSaveHandle | null = null;
  private pendingSave: Promise<StorageResult<CommitResult>> | null = null;
  private queuedLoadCount = 0;
  private unsubscribeBroadcast: (() => void) | null = null;
  private localEditSeq = 0;
  private conflictCompareSeq = 0;
  private disposed = false;
  /** True while the last brief write failed; the error shows through the same save status as the document. */
  private briefSaveFailed = false;
  private pendingBriefWrites = 0;
  private readonly briefWrites = new Set<Promise<unknown>>();
  private readonly onDurableSave: (() => void) | null;
  /** Manifest revision of the last durable version; base of the journal and of recovery copies. */
  private durableDocumentRevision = 0;

  constructor(options: ProjectSessionOptions) {
    this.repository = options.repository;
    this.projectId = options.projectId;
    this.onDurableSave = options.onDurableSave ?? null;
    this.autosaveDebounceMs =
      options.autosaveDebounceMs === undefined
        ? DEFAULT_AUTOSAVE_DEBOUNCE_MS
        : options.autosaveDebounceMs;
    this.autosaveMaxWaitMs =
      options.autosaveMaxWaitMs === undefined
        ? DEFAULT_AUTOSAVE_MAX_WAIT_MS
        : options.autosaveMaxWaitMs;

    if (options.onStateChange) {
      this.listeners.add(options.onStateChange);
    }
    if (options.onPeerConflict) {
      this.peerConflictListeners.add(options.onPeerConflict);
    }

    if (options.initialProject) {
      this.history = options.initialProject.history
        ? structuredClone(options.initialProject.history)
        : null;
      this.namedPoints = structuredClone(options.initialProject.namedPoints ?? []);
      this.state = {
        projectId: options.initialProject.projectId,
        document: structuredClone(options.initialProject.document),
        revision: options.initialProject.revision,
        documentRevision: options.initialProject.documentRevision,
        status: "clean",
        dirty: false,
        lastSavedAt: options.initialProject.updatedAt,
        lastError: null,
        conflictComparison: null,
      };
      this.durableDocumentRevision = options.initialProject.documentRevision;
    }

    this.unsubscribeBroadcast = this.repository.subscribeConflicts((notification) => {
      if (this.disposed || notification.projectId !== this.projectId) return;
      if (this.state && this.state.revision !== notification.revision) {
        this.state = {
          ...this.state,
          status: "conflict",
          conflictComparison: null,
        };
        this.emitState();
        void this.refreshConflictComparison();
      }
      for (const listener of [...this.peerConflictListeners]) {
        if (this.disposed) return;
        try {
          listener(notification);
        } catch {
          // Isolate peer conflict callback errors so sync handling continues safely.
        }
      }
    });
  }

  /** True while a brief write is in flight (not covered by `dirty`, which tracks the document). */
  hasPendingBriefWrite(): boolean {
    return this.pendingBriefWrites > 0;
  }

  /** Resolves once every brief write started so far has committed or failed (never rejects). */
  async whenBriefWritesSettled(): Promise<void> {
    while (this.briefWrites.size > 0) {
      await Promise.allSettled([...this.briefWrites]);
    }
  }

  getState(): ProjectSessionState | null {
    return this.state ? cloneSessionState(this.state, this.sharedDocument) : null;
  }

  getNamedPoints(): NamedPointSnapshot[] {
    return structuredClone(this.namedPoints);
  }

  subscribe(listener: (state: ProjectSessionState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState(): void {
    if (!this.state || this.disposed) return;
    const baseSnapshot = this.state;
    for (const listener of [...this.listeners]) {
      if (this.disposed) return;
      try {
        listener(cloneSessionState(baseSnapshot, this.sharedDocument));
      } catch {
        // Isolate listener errors so callbacks never mask save results or alter transaction semantics.
      }
    }
  }

  private clearAutosaveDebounceTimer(): void {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  private clearAutosaveTimer(): void {
    this.clearAutosaveDebounceTimer();
    if (this.autosaveMaxWaitTimer !== null) {
      clearTimeout(this.autosaveMaxWaitTimer);
      this.autosaveMaxWaitTimer = null;
    }
  }

  private enqueueOperation<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.operationQueue.then(fn, fn);
    this.operationQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  open(options?: ProjectSessionLoadOptions): Promise<StorageResult<LoadedProject>> {
    return this.enqueueLoad("open", options);
  }

  reopen(options?: ProjectSessionLoadOptions): Promise<StorageResult<LoadedProject>> {
    return this.enqueueLoad("reopen", options);
  }

  private enqueueLoad(
    mode: "open" | "reopen",
    options?: ProjectSessionLoadOptions
  ): Promise<StorageResult<LoadedProject>> {
    if (this.disposed) {
      return Promise.resolve({
        ok: false,
        error: new StorageError(
          "VALIDATION",
          `Session for "${this.projectId}" has been disposed`
        ),
      });
    }

    const editSeqAtCall = this.localEditSeq;
    const discardUnsaved = options?.discardUnsaved === true;
    this.queuedLoadCount += 1;
    // Do not allow subsequent save() calls to coalesce ahead of this load.
    this.pendingSave = null;

    return this.enqueueOperation(async () => {
      try {
        return await this.executeLoad(mode, editSeqAtCall, discardUnsaved);
      } finally {
        this.queuedLoadCount -= 1;
      }
    });
  }

  private async executeLoad(
    mode: "open" | "reopen",
    editSeqAtCall: number,
    discardUnsaved: boolean
  ): Promise<StorageResult<LoadedProject>> {
    if (this.disposed) {
      return {
        ok: false,
        error: new StorageError(
          "VALIDATION",
          `Session for "${this.projectId}" has been disposed`
        ),
      };
    }

    if (this.localEditSeq !== editSeqAtCall) {
      return {
        ok: false,
        error: new StorageError(
          "UNSAVED_CHANGES",
          `Cannot ${mode} "${this.projectId}": new unsaved edits arrived while ${mode} was queued`,
          { projectId: this.projectId }
        ),
      };
    }

    if (this.state?.dirty && !discardUnsaved) {
      return {
        ok: false,
        error: new StorageError(
          "UNSAVED_CHANGES",
          `Cannot ${mode} "${this.projectId}" with unsaved changes without explicit discardUnsaved`,
          { projectId: this.projectId, revision: this.state.revision }
        ),
      };
    }

    if (discardUnsaved) {
      this.clearAutosaveTimer();
    }

    const editSeqBeforeRepo = this.localEditSeq;
    const res =
      mode === "reopen"
        ? await this.repository.reopen(this.projectId)
        : await this.repository.open(this.projectId);

    if (!res.ok) {
      return res;
    }

    if (this.disposed) {
      return {
        ok: false,
        error: new StorageError(
          "VALIDATION",
          `Session for "${this.projectId}" has been disposed`
        ),
      };
    }

    if (this.localEditSeq !== editSeqBeforeRepo) {
      // Preserve edits entered while repository open/reopen was in flight.
      if (this.state && this.state.revision === null) {
        this.state = {
          ...this.state,
          revision: res.value.revision,
          lastSavedAt: res.value.updatedAt,
        };
        this.emitState();
      }
      return {
        ok: false,
        error: new StorageError(
          "UNSAVED_CHANGES",
          `Cannot apply ${mode} for "${this.projectId}": new unsaved edits arrived in flight`,
          { projectId: this.projectId, diskRevision: res.value.revision }
        ),
      };
    }

    this.clearAutosaveTimer();
    this.history = res.value.history ? structuredClone(res.value.history) : null;
    this.namedPoints = structuredClone(res.value.namedPoints ?? []);
    this.pendingJournal = [];
    this.journalEpoch += 1;
    this.journalBarrier = false;
    this.conflictCompareSeq += 1;
    this.durableDocumentRevision = res.value.documentRevision;
    this.state = {
      projectId: res.value.projectId,
      document: structuredClone(res.value.document),
      revision: res.value.revision,
      documentRevision: res.value.documentRevision,
      status: "clean",
      dirty: false,
      lastSavedAt: res.value.updatedAt,
      lastError: null,
      conflictComparison: null,
    };
    this.emitState();
    return res;
  }

  /**
   * Record an edit. By default the document and history are copied, so the caller may keep
   * working on them. With `options.shared` the caller promises that `nextDocument` and `history` are
   * immutable snapshots (`DocumentStore.getSnapshot()` and `getHistorySnapshot()`): they are kept
   * by reference, and so are handed to subscribers, instead of being structured-cloned on every
   * edit (the clones cost more than the whole K07 commit budget: see `k07-save-phases.test.ts`).
   * The save still takes its own copy before it writes.
   */
  markDirty(
    nextDocument: Document,
    history: DocumentHistorySnapshot | null = null,
    namedPoints?: readonly NamedPointSnapshot[] | null,
    journalEntry?: JournalBatchInput | null,
    options?: { shared?: boolean },
  ): void {
    if (this.disposed) return;
    this.localEditSeq += 1;
    const shared = options?.shared === true;
    this.sharedDocument = shared ? nextDocument : null;
    this.history = history ? (shared ? history : structuredClone(history)) : null;
    if (namedPoints !== undefined) {
      this.namedPoints = namedPoints ? structuredClone([...namedPoints]) : [];
    }
    const previousDocument = this.state?.document ?? null;
    if (journalEntry) {
      if (!this.journalBarrier) {
        this.pendingJournal.push(structuredClone(journalEntry));
      }
    } else if (
      previousDocument &&
      (previousDocument.manifest.revision !== nextDocument.manifest.revision ||
        previousDocument.manifest.updated_at !== nextDocument.manifest.updated_at)
    ) {
      // Undo, redo, restore or a non-batch document change starts a new
      // journal boundary. Batches from the abandoned branch must not replay;
      // later batches wait for the next commit to establish a new baseline.
      this.pendingJournal = [];
      this.journalEpoch += 1;
      this.journalBarrier = true;
    }
    const prevRevision = this.state?.revision ?? null;
    const prevSavedAt = this.state?.lastSavedAt ?? null;
    this.state = {
      projectId: this.projectId,
      document: shared ? nextDocument : structuredClone(nextDocument),
      revision: prevRevision,
      documentRevision: nextDocument.manifest.revision,
      status: "dirty",
      dirty: true,
      lastSavedAt: prevSavedAt,
      lastError: null,
      conflictComparison: null,
    };
    this.emitState();

    if (this.autosaveDebounceMs !== null && this.autosaveDebounceMs >= 0) {
      this.clearAutosaveDebounceTimer();
      this.autosaveTimer = setTimeout(() => {
        this.autosaveTimer = null;
        void this.save();
      }, this.autosaveDebounceMs);
      if (
        this.autosaveMaxWaitTimer === null &&
        this.autosaveMaxWaitMs !== null &&
        this.autosaveMaxWaitMs >= 0
      ) {
        this.autosaveMaxWaitTimer = setTimeout(() => {
          this.autosaveMaxWaitTimer = null;
          void this.save();
        }, this.autosaveMaxWaitMs);
      }
    }
  }

  save(): Promise<StorageResult<CommitResult>> {
    this.clearAutosaveTimer();
    if (this.disposed) {
      return Promise.resolve({
        ok: false,
        error: new StorageError(
          "VALIDATION",
          `Session for "${this.projectId}" has been disposed`
        ),
      });
    }
    if (!this.state && this.queuedLoadCount === 0) {
      return Promise.resolve({
        ok: false,
        error: new StorageError(
          "NOT_FOUND",
          `Session for "${this.projectId}" has no loaded document`
        ),
      });
    }

    if (
      this.activeSave &&
      this.queuedLoadCount === 0 &&
      !this.pendingSave &&
      this.localEditSeq === this.activeSave.editSeq
    ) {
      return this.activeSave.promise;
    }

    if (this.pendingSave) {
      return this.pendingSave;
    }

    const scheduledPromise: Promise<StorageResult<CommitResult>> = this.enqueueOperation(() => {
      if (this.pendingSave === scheduledPromise) {
        this.pendingSave = null;
      }
      return this.executeSave(scheduledPromise);
    });
    this.pendingSave = scheduledPromise;
    return scheduledPromise;
  }

  private async executeSave(
    scheduledPromise: Promise<StorageResult<CommitResult>>
  ): Promise<StorageResult<CommitResult>> {
    if (this.disposed) {
      return {
        ok: false,
        error: new StorageError(
          "VALIDATION",
          `Session for "${this.projectId}" has been disposed`
        ),
      };
    }
    if (!this.state) {
      return {
        ok: false,
        error: new StorageError(
          "NOT_FOUND",
          `Session for "${this.projectId}" has no loaded document`
        ),
      };
    }

    // A shared document and its history are immutable store snapshots, and `commit` only reads them.
    const shared = this.sharedDocument !== null && this.sharedDocument === this.state.document;
    const docSnapshot = shared ? this.state.document : structuredClone(this.state.document);
    const historySnapshot = this.history && !shared ? structuredClone(this.history) : this.history;
    const namedPointsSnapshot = structuredClone(this.namedPoints);
    const journalSnapshot = structuredClone(this.pendingJournal);
    const journalEpochAtStart = this.journalEpoch;
    const journalCountAtStart = this.pendingJournal.length;
    const expectedRevision = this.state.revision;
    const editSeqAtStart = this.localEditSeq;

    this.activeSave = {
      editSeq: editSeqAtStart,
      promise: scheduledPromise,
    };

    this.state = {
      ...this.state,
      status: "saving",
      lastError: null,
      conflictComparison: null,
    };
    this.emitState();

    if (this.disposed) {
      if (this.activeSave?.promise === scheduledPromise) {
        this.activeSave = null;
      }
      return {
        ok: false,
        error: new StorageError(
          "VALIDATION",
          `Session for "${this.projectId}" has been disposed`
        ),
      };
    }

    try {
      const res = await this.repository.commit({
        projectId: this.projectId,
        expectedRevision,
        document: docSnapshot,
        history: historySnapshot,
        namedPoints: namedPointsSnapshot,
        journal: journalSnapshot,
      });

      if (!res.ok) {
        const isConflict =
          res.error.code === "TAB_CONFLICT" || res.error.code === "REVISION_CONFLICT";
        this.applySaveFailure(res.error);
        if (isConflict) {
          await this.refreshConflictComparison();
        }
        return res;
      }

      // Remove only the batches included in this commit. Batches added while
      // the commit was in flight stay pending for the next save.
      if (this.journalEpoch === journalEpochAtStart) {
        this.pendingJournal = this.pendingJournal.slice(journalCountAtStart);
      }

      // Check whether markDirty happened again while the commit was in-flight.
      const stillDirty = this.localEditSeq !== editSeqAtStart;
      if (!stillDirty) {
        this.journalBarrier = false;
      }
      if (!stillDirty) {
        this.history = historySnapshot;
        this.namedPoints = namedPointsSnapshot;
      }

      this.state = {
        projectId: this.projectId,
        document: stillDirty && this.state ? this.state.document : docSnapshot,
        revision: res.value.revision,
        documentRevision:
          stillDirty && this.state
            ? this.state.documentRevision
            : res.value.documentRevision,
        status: stillDirty ? "dirty" : "clean",
        dirty: stillDirty,
        lastSavedAt: res.value.updatedAt,
        lastError: null,
        conflictComparison: null,
      };
      this.durableDocumentRevision = docSnapshot.manifest.revision;
      this.emitState();
      if (!stillDirty) {
        try {
          this.onDurableSave?.();
        } catch {
          // A cleanup callback must not turn a successful save into a failure.
        }
      }
      return res;
    } finally {
      if (this.activeSave?.promise === scheduledPromise) {
        this.activeSave = null;
      }
    }
  }

  private applySaveFailure(error: StorageError): void {
    if (!this.state) return;
    const isConflict = error.code === "TAB_CONFLICT" || error.code === "REVISION_CONFLICT";
    this.state = {
      ...this.state,
      status: isConflict ? "conflict" : "error",
      dirty: true,
      lastError: error,
      conflictComparison: null,
    };
    this.emitState();
  }

  private async refreshConflictComparison(): Promise<void> {
    if (this.disposed || !this.state) return;
    const seq = ++this.conflictCompareSeq;
    const editSeqAtStart = this.localEditSeq;
    const localDocument = structuredClone(this.state.document);
    const baseStorageRevision = this.state.revision;
    const res = await this.repository.open(this.projectId);
    if (this.disposed || seq !== this.conflictCompareSeq) return;
    if (!this.state || this.state.status !== "conflict") return;
    if (this.localEditSeq !== editSeqAtStart) return;
    if (!res.ok) {
      if (this.state.conflictComparison !== null) {
        this.state = { ...this.state, conflictComparison: null };
        this.emitState();
      }
      return;
    }
    const comparison = compareConflictDocuments({
      projectId: this.projectId,
      localDocument,
      baseStorageRevision,
      durableDocument: res.value.document,
      durableStorageRevision: res.value.revision,
      durableWriterTabId: res.value.writerTabId,
      durableUpdatedAt: res.value.updatedAt,
    });
    this.state = { ...this.state, conflictComparison: comparison };
    this.emitState();
  }

  async copyNamedPointToNewProject(
    pointId: string,
  ): Promise<StorageResult<CopyNamedPointResult>> {
    if (this.disposed) {
      return {
        ok: false,
        error: new StorageError("VALIDATION", "Project session is closed"),
      };
    }
    if (this.state?.dirty) {
      const saved = await this.save();
      if (!saved.ok) return saved;
    }
    return this.repository.copyNamedPoint({ projectId: this.projectId, pointId });
  }

  /**
   * Save the current in-memory document (including unsaved local edits) as a new
   * project. Safe during a tab/revision conflict: nothing is written to this project.
   */
  async saveLocalAsCopy(label: string): Promise<StorageResult<CopyDocumentAsNewProjectResult>> {
    if (this.disposed || !this.state) {
      return {
        ok: false,
        error: new StorageError("VALIDATION", "Project session is not ready to copy"),
      };
    }
    const copiedRevision = this.state.documentRevision;
    const result = await this.repository.copyDocumentAsNewProject({
      projectId: this.projectId,
      document: structuredClone(this.state.document),
      label,
    });
    if (result.ok && this.state && !this.disposed) {
      this.state = { ...this.state, copiedRevision };
      this.emitState();
    }
    return result;
  }

  /** Calls `listener` after a picture or the plan was written here: the document does not change with them. */
  subscribeContent(listener: () => void): () => void {
    this.contentListeners.add(listener);
    return () => this.contentListeners.delete(listener);
  }

  private emitContent(): void {
    for (const listener of this.contentListeners) listener();
  }

  /** The hashes of a project's pictures, without reading their bytes. */
  async listAssetHashes(projectId: string = this.projectId): Promise<StorageResult<string[]>> {
    if (this.disposed) {
      return { ok: false, error: new StorageError("VALIDATION", "Project session is closed") };
    }
    return this.repository.listProjectAssetHashes(projectId);
  }

  /** Stored project brief (D21), or null when the project has none yet. */
  async loadBrief(): Promise<StorageResult<StoredBriefRecord | null>> {
    if (this.disposed) {
      return { ok: false, error: new StorageError("VALIDATION", "Project session is closed") };
    }
    return this.repository.getProjectBrief(this.projectId);
  }

  /**
   * Write the project brief. A failure is returned to the caller and also raised
   * as the session's visible save error (status "error"), so it is not swallowed.
   * The next successful brief write clears that error again.
   */
  async saveBrief(
    brief: unknown,
    expectedRevision?: number | null,
  ): Promise<StorageResult<StoredBriefRecord>> {
    if (this.disposed) {
      return { ok: false, error: new StorageError("VALIDATION", "Project session is closed") };
    }
    this.pendingBriefWrites += 1;
    let result: StorageResult<StoredBriefRecord>;
    const write = this.repository.putProjectBrief({
      projectId: this.projectId,
      brief,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    });
    this.briefWrites.add(write);
    try {
      result = await write;
    } finally {
      this.briefWrites.delete(write);
      this.pendingBriefWrites -= 1;
    }
    if (this.disposed) return result;
    if (result.ok) this.emitContent();
    if (!result.ok) {
      this.briefSaveFailed = true;
      if (this.state && this.state.status !== "conflict") {
        this.state = { ...this.state, status: "error", lastError: result.error };
        this.emitState();
      }
    } else if (this.briefSaveFailed) {
      this.briefSaveFailed = false;
      if (this.state && this.state.status === "error") {
        this.state = {
          ...this.state,
          status: this.state.dirty ? "dirty" : "clean",
          lastError: null,
        };
        this.emitState();
      }
    }
    return result;
  }

  /**
   * The title of a project of this browser, or `null` when it is in the trash or gone. A list that cannot be
   * read counts as "there": nothing is taken from a project on a guess.
   */
  async projectTitle(projectId: string): Promise<string | null> {
    const list = await this.repository.listProjects();
    if (!list.ok) return "";
    return list.value.find((project) => project.projectId === projectId)?.title ?? null;
  }

  async importArchiveAsNewProject(bytes: Uint8Array): Promise<StorageResult<LoadedProject>> {
    if (this.disposed) {
      return {
        ok: false,
        error: new StorageError("VALIDATION", "Project session is closed"),
      };
    }
    return this.repository.importProjectArchive({ bytes });
  }

  async listAssets(): Promise<StorageResult<ProjectAssetList>> {
    if (this.disposed) {
      return {
        ok: false,
        error: new StorageError("VALIDATION", "Project session is closed"),
      };
    }
    return this.repository.listProjectAssets(this.projectId);
  }

  async putAsset(draft: ProjectAssetDraft): Promise<StorageResult<LoadedAsset>> {
    if (this.disposed || this.state?.revision == null) {
      return {
        ok: false,
        error: new StorageError("VALIDATION", "Project session is not ready to store an asset"),
      };
    }
    const result = await this.repository.putProjectAsset({
      projectId: this.projectId,
      draft,
      expectedRevision: this.state.revision,
    });
    if (result.ok) this.emitContent();
    return result;
  }

  async deleteAsset(sha256: string): Promise<StorageResult<{ projectId: string; sha256: string }>> {
    if (this.disposed || this.state?.revision == null) {
      return {
        ok: false,
        error: new StorageError("VALIDATION", "Project session is not ready to delete an asset"),
      };
    }
    const result = await this.repository.deleteProjectAsset({
      projectId: this.projectId,
      sha256,
      expectedRevision: this.state.revision,
    });
    if (result.ok) this.emitContent();
    return result;
  }

  /**
   * Unsaved state for the synchronous close-time recovery copy, or null when nothing is unsaved.
   * Synchronous and read-only: the document is returned without cloning (it is serialized at once).
   */
  getRecoverySnapshot(): RecoverySnapshot | null {
    if (this.disposed || !this.state?.dirty) return null;
    return {
      projectId: this.projectId,
      baseRevision: this.state.revision,
      baseDocumentRevision: this.durableDocumentRevision,
      document: this.state.document,
      ops: this.journalBarrier || this.pendingJournal.length === 0 ? null : this.pendingJournal,
    };
  }

  async exportRecovery(reason?: string): Promise<StorageResult<ExportBackupResult>> {
    return this.repository.exportBackup({
      projectId: this.projectId,
      unsavedDocument: this.state ? structuredClone(this.state.document) : undefined,
      baseRevision: this.state?.revision ?? null,
      reason,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.pendingJournal = [];
    this.journalEpoch += 1;
    this.journalBarrier = false;
    this.clearAutosaveTimer();
    this.unsubscribeBroadcast?.();
    this.unsubscribeBroadcast = null;
    this.listeners.clear();
    this.peerConflictListeners.clear();
  }
}

/** `shared` is the document the session was given as an immutable snapshot: it is passed on as it is. */
function cloneSessionState(state: ProjectSessionState, shared: Document | null = null): ProjectSessionState {
  return {
    ...state,
    document: state.document === shared ? state.document : structuredClone(state.document),
    lastError: state.lastError,
    conflictComparison: state.conflictComparison
      ? structuredClone(state.conflictComparison)
      : null,
  };
}

export function createProjectSession(options: ProjectSessionOptions): ProjectStorageSession {
  return new ProjectStorageSession(options);
}
