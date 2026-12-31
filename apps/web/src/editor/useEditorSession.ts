import * as React from "react";
import { summarizeChange } from "./changeSummary.ts";
import type { ApplyResult, CommandResult, Document, DocumentStore } from "@layouthero/core";
import { operationsWithCjkSwitch, operationsWithEmojiSwitch, snapshotView } from "@layouthero/core";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import type {
  JournalBatchInput,
  NamedPointSnapshot,
  ProjectSessionState,
  ProjectStorageSession,
} from "../storage/index.ts";
import {
  appendHistory,
  compareRevisionDocuments,
  countNodes,
  labelForOperations,
  nameRevision,
  openHistory,
  planRestore,
  upsertNamedPoint,
  type RevisionComparison,
  type SessionHistoryEntry,
} from "./history.ts";
import { commandConflictMessage, isBlockingCommandCode, storageStatusText } from "./messages.ts";
import type { DiskFileUiState } from "./diskFileActions.ts";
import type { DiskConflictSides } from "./diskConflictSides.ts";
import { useDiskFile } from "./useDiskFile.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { translateNow } from "../i18n/index.ts";

/** What a message says: a fact, a thing done, or a failure. */
export type NoticeLevel = "info" | "done" | "error";

/** A button on a message: a word and what it does when pressed. */
export interface NoticeAction {
  label: string;
  onAction: () => void;
}

export interface EditorSession {
  storage: ProjectSessionState | null;
  revision: number;
  canUndo: boolean;
  canRedo: boolean;
  undoTarget: number | null;
  historyUnavailable: boolean;
  history: SessionHistoryEntry[];
  namedPoints: NamedPointSnapshot[];
  conflict: string | null;
  notice: string | null;
  /** Absent: "info". */
  noticeLevel?: NoticeLevel;
  /** A button on the message, when one is given. */
  noticeAction?: NoticeAction;
  apply: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  undo: (undoRef?: number, mode?: "undo" | "restore") => void;
  redo: () => void;
  save: () => void;
  openFile: () => void;
  saveAs: () => void;
  /** File-on-disk state for the top bar; `unsupported` where the file interface is absent. */
  diskState: DiskFileUiState;
  /** Ask for permission again, from the Allow button. */
  allowDiskFile: () => void;
  /** Set when a file write found the file changed on disk; the changed-on-disk question shows it. */
  diskConflict: { fileName: string } | null;
  /** What the question says about the two versions. */
  diskConflictSides: DiskConflictSides | null;
  resolveDiskConflict: (action: "keepMine" | "saveAs" | "openDisk") => void;
  dismissDiskConflict: () => void;
  /** Project id opened by `openFile`; the host navigates to it. */
  diskOpenedProjectId: string | null;
  /** Grows when the disk file brought pictures the editor has not read yet. */
  diskReloads: number;
  /** An answer to the changed-on-disk question is being carried out. */
  diskBusy: boolean;
  notify: (message: string, level?: NoticeLevel, action?: NoticeAction) => void;
  nameCheckpoint: (name: string) => string | null;
  copyNamedPoint: (pointId: string) => Promise<CopyNamedPointOutcome>;
  restore: (entryId: string) => void;
  /** Read-only compare of the current document with a stored revision snapshot. */
  compareRevision: (revision: number) => RevisionComparison | null;
  /** The document as it was at a revision, to look at only; null when neither the history nor a named point has it. */
  documentAt?: (revision: number) => Document | null;
  /** The revisions `restore` can reach. Absent: not known. */
  restorable?: readonly number[];
  /** Take the message away. */
  dismissNotice?: () => void;
}

export type CopyNamedPointOutcome =
  | {
      ok: true;
      projectId: string;
      pageId: string;
      title: string;
      copiedAssetHashes: string[];
    }
  | { ok: false; message: string };

interface StackSnapshot {
  undo: number;
  redo: number;
  undoTarget: number | null;
  /** Revisions the store can go back to, in either direction. */
  reachable: number[];
}

export function useEditorSession(
  store: DocumentStore,
  session: ProjectStorageSession,
  setDocument: (document: Document) => void,
): EditorSession {
  const initialHistoryRef = React.useRef<ReturnType<DocumentStore["exportHistory"]> | null>(null);
  if (initialHistoryRef.current === null) {
    initialHistoryRef.current = store.exportHistory();
  }
  const initialHistory = initialHistoryRef.current;

  const [storage, setStorage] = React.useState<ProjectSessionState | null>(() => session.getState());
  const [history, setHistory] = React.useState<SessionHistoryEntry[]>(() =>
    openHistory(snapshotView(store.getSnapshot()), initialHistory),
  );
  const [namedPoints, setNamedPoints] = React.useState<NamedPointSnapshot[]>(() =>
    session.getNamedPoints(),
  );
  const namedPointsRef = React.useRef(namedPoints);
  namedPointsRef.current = namedPoints;
  const [revision, setRevision] = React.useState(() => store.getRevision());
  const [stacks, setStacks] = React.useState<StackSnapshot>(() => ({
    undo: initialHistory.past.length,
    redo: initialHistory.future.length,
    undoTarget: initialHistory.past.at(-1)?.target_revision ?? null,
    reachable: [...initialHistory.past, ...initialHistory.future].map((entry) => entry.target_revision),
  }));
  const [conflict, setConflict] = React.useState<string | null>(null);
  const [{ text: notice, level: noticeLevel, action: noticeAction }, setMessage] = React.useState<{ text: string | null; level: NoticeLevel; action?: NoticeAction }>({ text: null, level: "info" });
  const setNotice = React.useCallback((text: string | null, level: NoticeLevel = "info", action?: NoticeAction) => setMessage({ text, level, ...(action ? { action } : {}) }), []);
  const [historyUnavailable] = React.useState(
    () => store.getRevision() > 1 && initialHistory.past.length + initialHistory.future.length === 0,
  );
  const undoTargets = React.useRef<number[]>(initialHistory.past.map((entry) => entry.target_revision));
  const redoTargets = React.useRef<number[]>(initialHistory.future.map((entry) => entry.target_revision));
  const historyRef = React.useRef(history);
  historyRef.current = history;

  const snapshotDocument = React.useCallback(
    (revision: number): Document | null => {
      const currentDocument = snapshotView(store.getSnapshot());
      if (currentDocument.manifest.revision === revision) return currentDocument;
      // The store's own entries, which nobody changes: a copy of up to 50 documents only to look at one is dear.
      const snapshot = store.getHistorySnapshot();
      const entry = [...snapshot.future, ...snapshot.past].find((item) => item.target_revision === revision);
      return entry?.document ?? namedPointsRef.current.find((point) => point.revision === revision)?.document ?? null;
    },
    [store],
  );

  const compareRevision = React.useCallback(
    (revision: number): RevisionComparison | null => {
      const currentDocument = snapshotView(store.getSnapshot());
      const selectedDocument = snapshotDocument(revision);
      if (!selectedDocument) return null;
      return compareRevisionDocuments(
        { revision: currentDocument.manifest.revision, document: currentDocument },
        { revision, document: selectedDocument },
      );
    },
    [snapshotDocument, store],
  );

  React.useEffect(
    () =>
      session.subscribe((next) => {
        setStorage(next);
        const storedPoints = session.getNamedPoints();
        namedPointsRef.current = storedPoints;
        setNamedPoints(storedPoints);
      }),
    [session],
  );

  const publishStacks = React.useCallback(() => {
    setStacks({
      undo: undoTargets.current.length,
      redo: redoTargets.current.length,
      undoTarget: undoTargets.current.at(-1) ?? null,
      reachable: [...undoTargets.current, ...redoTargets.current],
    });
  }, []);

  const persist = React.useCallback(
    (
      document: Document,
      points: NamedPointSnapshot[] = namedPointsRef.current,
      immediate = false,
      journalEntry: JournalBatchInput | null = null,
    ) => {
      // Every caller passes the store's snapshot, and the history is the store's own entries: both are
      // immutable, so the session keeps them by reference. Copying them here (`exportHistory()`,
      // then two structured clones in `markDirty`) cost far more than the K07 commit budget once the
      // undo history was full (50 entries).
      const snapshot = store.getHistorySnapshot();
      undoTargets.current = snapshot.past.map((entry) => entry.target_revision);
      redoTargets.current = snapshot.future.map((entry) => entry.target_revision);
      publishStacks();
      session.markDirty(document, snapshot, points, journalEntry, { shared: true });
      if (immediate) void session.save();
    },
    [publishStacks, session, store],
  );

  const publishDocument = React.useCallback(
    (document: Document, journalEntry: JournalBatchInput | null = null) => {
      setDocument(document);
      setRevision(document.manifest.revision);
      persist(document, namedPointsRef.current, false, journalEntry);
    },
    [persist, setDocument],
  );

  const [, setTurn] = React.useState(0);
  /**
   * React throws from a state update once 50 commits in a row left background work waiting. That is meant
   * for endless loops, but edits that arrive without a pause (a held Ctrl+Z on a big page) look the same:
   * the browser serves input first. Thrown after the store changed, it would leave the edit unsaved and
   * every later one refused as a revision conflict. So take it here, before the store changes; React
   * starts counting again.
   */
  const beforeChange = React.useCallback(() => {
    try {
      setTurn((turn) => turn + 1);
    } catch {
      // The count is reset; the updates of this edit go through.
    }
  }, []);

  const undo = React.useCallback(
    (undoRef?: number, mode: "undo" | "restore" = "undo") => {
      beforeChange();
      const before = store.getRevision();
      const undone = snapshotView(store.getSnapshot());
      const result = store.undo({
        expected_revision: before,
        undo_ref: undoRef,
      });
      if (!result.ok) {
        const message = commandConflictMessage(result.error) ?? commandErrorText(result.error);
        if (result.error.code === "NOTHING_TO_UNDO") {
          undoTargets.current = [];
          publishStacks();
        }
        if (isBlockingCommandCode(result.error.code)) {
          setConflict(message);
          setNotice(null);
        } else {
          setNotice(message, result.error.code === "NOTHING_TO_UNDO" ? "info" : "error");
        }
        return;
      }
      const document = snapshotView(store.getSnapshot());
      setHistory((current) =>
        appendHistory(current, {
          revision: result.value.revision,
          kind: "undo",
          label:
            mode === "restore"
              ? translateNow("history.restoreLabel", { revision: undoRef ?? before })
              : translateNow("history.undoLabel"),
          change: mode === "restore" ? null : summarizeChange(document, undone, result.value.changed_ids),
          at: document.manifest.updated_at,
          name: null,
          nodeCount: countNodes(document),
        }),
      );
      setConflict(null);
      setNotice(
        mode === "restore"
          ? translateNow("session.restored", { from: undoRef ?? "", revision: result.value.revision })
          : translateNow("session.undone", { revision: result.value.revision }),
      );
      publishDocument(document);
    },
    [beforeChange, publishDocument, publishStacks, store],
  );

  const redo = React.useCallback(() => {
    beforeChange();
    const before = store.getRevision();
    const previous = snapshotView(store.getSnapshot());
    const result = store.redo({ expected_revision: before });
    if (!result.ok) {
      const message = commandConflictMessage(result.error) ?? commandErrorText(result.error);
      if (result.error.code === "NOTHING_TO_REDO") {
        redoTargets.current = [];
        publishStacks();
      }
      if (isBlockingCommandCode(result.error.code)) {
        setConflict(message);
        setNotice(null);
      } else {
        setNotice(message, result.error.code === "NOTHING_TO_REDO" ? "info" : "error");
      }
      return;
    }
    const document = snapshotView(store.getSnapshot());
    setHistory((current) =>
      appendHistory(current, {
        revision: result.value.revision,
        kind: "redo",
        label: translateNow("history.redoLabel"),
        change: summarizeChange(previous, document, result.value.changed_ids),
        at: document.manifest.updated_at,
        name: null,
        nodeCount: countNodes(document),
      }),
    );
    setConflict(null);
    setNotice(translateNow("session.redone", { revision: result.value.revision }));
    publishDocument(document);
  }, [beforeChange, publishDocument, publishStacks, store]);

  const apply = React.useCallback(
    (batch: CanvasBatch): CommandResult<ApplyResult> => {
      beforeChange();
      const previous = snapshotView(store.getSnapshot());
      // More of the step before (a key held down): its row in the history stands for the whole of it.
      const top = batch.join_step === undefined ? undefined : store.getHistorySnapshot().past.at(-1);
      const step = top?.target_revision === batch.join_step ? top : undefined;
      // The first emoji a person types or pastes is drawn in color (`text.emoji.1`), and the first Japanese or
      // Korean letters with their font (`text.cjk.1`), in the same undo step.
      const operations = operationsWithCjkSwitch(previous, operationsWithEmojiSwitch(previous, batch.operations), navigator.languages ?? []);
      const result = applyCanvasCommand(store, { ...batch, operations });
      if (!result.ok) {
        const message = commandConflictMessage(result.error);
        if (message && isBlockingCommandCode(result.error.code)) {
          setConflict(message);
          setNotice(null);
        }
        return result;
      }
      const document = snapshotView(store.getSnapshot());
      const changed = step ? store.getHistorySnapshot().past.at(-1)!.changed_ids : result.value.changed_ids;
      setHistory((current) => {
        const last = current.at(-1);
        // The state between the press and the rest of it can no longer be gone back to; a named one stays listed.
        const rows = step && last?.revision === batch.expected_revision && !last.name ? current.slice(0, -1) : current;
        return appendHistory(rows, {
          revision: result.value.revision,
          kind: "edit",
          label: batch.history_label ?? labelForOperations(batch.asked ?? batch.operations),
          change: batch.history_label ? null : summarizeChange(step?.document ?? previous, document, changed),
          at: document.manifest.updated_at,
          name: null,
          nodeCount: countNodes(document),
        });
      });
      setConflict(null);
      setNotice(null);
      publishDocument(document, {
        baseRevision: batch.expected_revision,
        // With the updates of the components that followed: the save plays the entry again.
        operations: structuredClone([...(result.value.operations ?? operations)]),
        idempotencyKey: batch.idempotency_key ?? null,
        updatedAt: document.manifest.updated_at,
      });
      return result;
    },
    [beforeChange, publishDocument, store],
  );

  const notify = React.useCallback((message: string, level?: NoticeLevel, action?: NoticeAction) => {
    setNotice(message, level, action);
  }, [setNotice]);
  const dismissNotice = React.useCallback(() => setNotice(null), [setNotice]);

  const nameCheckpoint = React.useCallback(
    (rawName: string): string | null => {
      const revision = store.getRevision();
      const result = nameRevision(historyRef.current, revision, rawName);
      if (!result.ok) return result.message;
      const pointResult = upsertNamedPoint(namedPointsRef.current, {
        name: result.name,
        document: snapshotView(store.getSnapshot()),
        revision,
        createdAt: new Date().toISOString(),
      });
      if (!pointResult.ok) return pointResult.message;
      historyRef.current = result.log;
      namedPointsRef.current = pointResult.points;
      setHistory(result.log);
      setNamedPoints(pointResult.points);
      setConflict(null);
      setNotice(translateNow("session.pointNamed", { name: result.name, revision }), "done");
      persist(snapshotView(store.getSnapshot()), pointResult.points, true);
      return null;
    },
    [persist, store],
  );

  /**
   * The content of the open project becomes `incoming`, after the present one is stored as a named point. Waits
   * for that: when it cannot be stored, nothing is replaced.
   */
  const replaceContent = React.useCallback(
    async (incoming: Document, pointName: string): Promise<{ ok: true } | { ok: false; message: string }> => {
      const notKept = { ok: false as const, message: translateNow("diskFile.pointNotStored") };
      const before = store.getRevision();
      // A named point of this revision already holds exactly this document, under the person's own name.
      if (!namedPointsRef.current.some((point) => point.revision === before)) {
        const message = nameCheckpoint(pointName);
        if (message) return { ok: false, message: `${notKept.message} ${message}` };
      }
      if (!(await session.save()).ok) return notKept;
      beforeChange();
      const previous = snapshotView(store.getSnapshot());
      const result = store.replaceDocument({ expected_revision: before, document: incoming });
      if (!result.ok) return { ok: false, message: commandErrorText(result.error) };
      const document = snapshotView(store.getSnapshot());
      setHistory((current) =>
        appendHistory(current, {
          revision: result.value.revision,
          kind: "restore",
          label: translateNow("diskFile.openedDiskVersion"),
          change: summarizeChange(previous, document, result.value.changed_ids),
          at: document.manifest.updated_at,
          name: null,
          nodeCount: countNodes(document),
        }),
      );
      setConflict(null);
      publishDocument(document);
      if (!(await session.save()).ok) return { ok: false, message: translateNow("diskFile.versionNotStored") };
      return { ok: true };
    },
    [beforeChange, nameCheckpoint, publishDocument, session, setNotice, store],
  );

  const disk = useDiskFile({ store, session, storage, setNotice, replaceContent });

  const copyNamedPoint = React.useCallback(
    async (pointId: string): Promise<CopyNamedPointOutcome> => {
      const state = session.getState();
      if (state?.status === "conflict") {
        const message = storageStatusText(state).text;
        setConflict(message);
        setNotice(null);
        return { ok: false, message };
      }
      const result = await session.copyNamedPointToNewProject(pointId);
      if (!result.ok) {
        const message = commandConflictMessage(result.error) ?? commandErrorText(result.error);
        if (isBlockingCommandCode(result.error.code)) {
          setConflict(message);
          setNotice(null);
        } else {
          setNotice(message, "error");
        }
        return { ok: false, message };
      }
      const pageId = result.value.project.document.manifest.pages[0]?.id.value;
      if (!pageId) {
        return { ok: false, message: translateNow("session.copyNoPage") };
      }
      setConflict(null);
      setNotice(
        translateNow("session.copyCreated", {
          title: result.value.project.title,
          point: result.value.pointName,
        }),
        "done",
      );
      return {
        ok: true,
        projectId: result.value.project.projectId,
        pageId,
        title: result.value.project.title,
        copiedAssetHashes: result.value.copiedAssetHashes,
      };
    },
    [session],
  );

  const restore = React.useCallback(
    (entryId: string) => {
      const state = session.getState();
      if (state?.status === "conflict") {
        setConflict(storageStatusText(state).text);
        setNotice(null);
        return;
      }
      const selected = historyRef.current.find((entry) => entry.id === entryId) ?? null;
      const plan = planRestore({
        currentRevision: store.getRevision(),
        selected,
        availableRevisions: [...undoTargets.current, ...redoTargets.current],
      });
      if (!plan.ok) {
        setConflict(plan.message);
        setNotice(null);
        return;
      }
      const before = store.getRevision();
      const result = store.restore({
        expected_revision: before,
        target_revision: plan.targetRevision,
      });
      if (!result.ok) {
        const unavailable = translateNow("history.pointNotAvailable");
        const message =
          result.error.code === "NOTHING_TO_UNDO"
            ? unavailable
            : commandConflictMessage(result.error) ?? commandErrorText(result.error);
        if (isBlockingCommandCode(result.error.code)) {
          setConflict(message);
          setNotice(null);
        } else {
          setNotice(message, "error");
          setConflict(null);
        }
        return;
      }
      const document = snapshotView(store.getSnapshot());
      setHistory((current) =>
        appendHistory(current, {
          revision: result.value.revision,
          kind: "restore",
          label: translateNow("history.restoreLabel", { revision: plan.targetRevision }),
          at: document.manifest.updated_at,
          name: null,
          nodeCount: countNodes(document),
        }),
      );
      setConflict(null);
      setNotice(
        translateNow("session.restored", { from: plan.targetRevision, revision: result.value.revision }),
        "done",
      );
      publishDocument(document);
    },
    [publishDocument, session, store],
  );

  return {
    storage,
    revision,
    canUndo: stacks.undo > 0,
    canRedo: stacks.redo > 0,
    undoTarget: stacks.undoTarget,
    historyUnavailable,
    history,
    namedPoints,
    conflict,
    notice,
    noticeLevel,
    noticeAction,
    apply,
    undo,
    redo,
    ...disk,
    notify,
    nameCheckpoint,
    copyNamedPoint,
    restore,
    compareRevision,
    documentAt: snapshotDocument,
    restorable: stacks.reachable,
    dismissNotice,
  };
}
