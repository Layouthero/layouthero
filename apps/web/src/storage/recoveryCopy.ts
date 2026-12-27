import {
  computeRequiredFeatures,
  DocumentStore,
  createFollowingStore,
  listUnsupportedFeatures,
  toJson,
  type Document, type DocumentHistorySnapshot,
} from "@layouthero/core";
import { compareConflictDocuments } from "./conflict.ts";
import { assertNoSecretLeakage, deserializeAndValidateDocument, findNewerFormatDocument, missingFeatures } from "./serialization.ts";
import type { JournalBatchInput } from "./types.ts";

/**
 * Synchronous recovery copy (localStorage) for edits that never reached IndexedDB because the tab
 * closed inside the autosave debounce or while a save was in flight. IndexedDB writes started in
 * `pagehide` are not guaranteed to finish; a `localStorage.setItem` is.
 *
 * Not the `.lhproj` format and not the IndexedDB schema. Holds only the document (or its op log),
 * never credentials: nothing here touches the secrets vault.
 */
export const RECOVERY_SCHEMA = "lh-recovery-v1";
export const RECOVERY_KEY_PREFIX = "lh-recovery-v1:";
export const RECOVERY_SKIP_PREFIX = "lh-recovery-skipped-v1:";

/**
 * Per-record budgets in UTF-16 code units (localStorage quota is counted in characters, about 5 M
 * per origin). A full-document copy above the first budget degrades to an op log; an op log above
 * the second stores nothing and sets the skip flag.
 */
export const RECOVERY_FULL_MAX_CHARS = 1_500_000;
export const RECOVERY_OPS_MAX_CHARS = 750_000;

export type RecoverySkipReason = "too-large" | "quota" | "not-serializable";

export interface RecoveryRecord {
  schema: typeof RECOVERY_SCHEMA;
  projectId: string;
  /** Tab/session id of the writer. */
  sessionId: string;
  /** Durable storage revision the unsaved edits were based on. */
  baseRevision: number;
  /** Document (manifest) revision of that durable version. */
  baseDocumentRevision: number;
  /** Manifest revision of the unsaved document. */
  documentRevision: number;
  kind: "document" | "ops";
  /** Features the unsaved document needs. A build lacking one keeps the copy untouched. */
  requiredFeatures?: string[];
  /** Full document wire (`toJson`), when `kind` is `document`. */
  documentJson?: string;
  /** Batches since the last durable save, when `kind` is `ops`. */
  ops?: JournalBatchInput[];
  writtenAt: string;
  appVersion: string;
}

export interface RecoverySkipFlag {
  schema: typeof RECOVERY_SCHEMA;
  projectId: string;
  baseRevision: number;
  reason: RecoverySkipReason;
  at: string;
}

export interface RecoverySnapshot {
  projectId: string;
  baseRevision: number | null;
  baseDocumentRevision: number;
  /** Read-only: serialized immediately, never retained or mutated. */
  document: Document;
  /** Null when the op log is unusable (undo/redo/restore broke the chain). */
  ops: readonly JournalBatchInput[] | null;
}

/** The slice of `Storage` used here (a fake with a small quota implements it in tests). */
export type RecoveryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export interface RecoveryWriteOptions {
  storage: RecoveryStorage | null;
  sessionId: string;
  appVersion: string;
  now?: () => Date;
  fullMaxChars?: number;
  opsMaxChars?: number;
}

export type RecoveryWriteOutcome =
  | { kind: "document" | "ops"; chars: number }
  | { kind: "skipped"; reason: RecoverySkipReason; fullChars: number | null; opsChars: number | null }
  | { kind: "unavailable" };

export const recoveryKey = (projectId: string, sessionId: string) =>
  `${RECOVERY_KEY_PREFIX}${encodeURIComponent(projectId)}:${encodeURIComponent(sessionId)}`;
const projectKeyPrefix = (projectId: string) => `${RECOVERY_KEY_PREFIX}${encodeURIComponent(projectId)}:`;
const skipKey = (projectId: string) => `${RECOVERY_SKIP_PREFIX}${encodeURIComponent(projectId)}`;

export function defaultRecoveryStorage(): RecoveryStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function keysWithPrefix(storage: RecoveryStorage, prefix: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

function safeRemove(storage: RecoveryStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Never throw out of an unload handler.
  }
}

function trySet(storage: RecoveryStorage, key: string, value: string): boolean {
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write the copy for one unsaved state. Synchronous, never throws, never blocks on I/O.
 * Strategy: measure first. Full document if it fits `fullMaxChars`; otherwise (or when the browser
 * still refuses it) the op log since the last durable save if it fits `opsMaxChars`; otherwise
 * nothing is stored and a small flag records that, so the next start can say so honestly.
 */
export function writeRecoveryCopy(
  snapshot: RecoverySnapshot,
  options: RecoveryWriteOptions,
): RecoveryWriteOutcome {
  const storage = options.storage;
  if (!storage || snapshot.baseRevision === null) return { kind: "unavailable" };
  const now = (options.now ?? (() => new Date()))();
  const key = recoveryKey(snapshot.projectId, options.sessionId);
  const base = {
    schema: RECOVERY_SCHEMA,
    projectId: snapshot.projectId,
    sessionId: options.sessionId,
    baseRevision: snapshot.baseRevision,
    baseDocumentRevision: snapshot.baseDocumentRevision,
    documentRevision: snapshot.document.manifest.revision,
    requiredFeatures: computeRequiredFeatures(snapshot.document),
    writtenAt: now.toISOString(),
    appVersion: options.appVersion,
  } as const;

  const skip = (reason: RecoverySkipReason, fullChars: number | null, opsChars: number | null) => {
    const flag: RecoverySkipFlag = {
      schema: RECOVERY_SCHEMA,
      projectId: snapshot.projectId,
      baseRevision: snapshot.baseRevision as number,
      reason,
      at: base.writtenAt,
    };
    // An older copy would be misleading next to a flag that says nothing was kept.
    safeRemove(storage, key);
    trySet(storage, skipKey(snapshot.projectId), JSON.stringify(flag));
    return { kind: "skipped", reason, fullChars, opsChars } satisfies RecoveryWriteOutcome;
  };

  try {
    const secret = assertNoSecretLeakage(snapshot.document, "recovery.document");
    if (secret) return skip("not-serializable", null, null);

    const fullMax = options.fullMaxChars ?? RECOVERY_FULL_MAX_CHARS;
    const opsMax = options.opsMaxChars ?? RECOVERY_OPS_MAX_CHARS;
    const fullRecord: RecoveryRecord = { ...base, kind: "document", documentJson: toJson(snapshot.document) };
    const fullText = JSON.stringify(fullRecord);
    // Free our own previous copy first so it does not count against the quota.
    safeRemove(storage, key);
    if (fullText.length <= fullMax && trySet(storage, key, fullText)) {
      safeRemove(storage, skipKey(snapshot.projectId));
      return { kind: "document", chars: fullText.length };
    }

    let opsChars: number | null = null;
    if (snapshot.ops && snapshot.ops.length > 0 && !assertNoSecretLeakage(snapshot.ops, "recovery.ops")) {
      const opsRecord: RecoveryRecord = { ...base, kind: "ops", ops: structuredClone([...snapshot.ops]) };
      const opsText = JSON.stringify(opsRecord);
      opsChars = opsText.length;
      if (opsText.length <= opsMax && trySet(storage, key, opsText)) {
        safeRemove(storage, skipKey(snapshot.projectId));
        return { kind: "ops", chars: opsText.length };
      }
    }
    return skip(fullText.length > fullMax ? "too-large" : "quota", fullText.length, opsChars);
  } catch {
    return skip("not-serializable", null, null);
  }
}

/** Removes every copy of a permanently deleted project, also one written by a newer build. */
export function removeAllRecoveryCopies(storage: RecoveryStorage | null, projectId: string): void {
  if (!storage) return;
  try {
    for (const key of keysWithPrefix(storage, projectKeyPrefix(projectId))) safeRemove(storage, key);
    safeRemove(storage, skipKey(projectId));
  } catch {
    // Storage access can throw (privacy mode); nothing to clear then.
  }
}

/** Remove this session's copy (after a durable save), or every copy and the flag of the project. */
export function clearRecoveryCopies(
  storage: RecoveryStorage | null,
  projectId: string,
  sessionId?: string,
): void {
  if (!storage) return;
  try {
    if (sessionId !== undefined) {
      safeRemove(storage, recoveryKey(projectId, sessionId));
      return;
    }
    for (const key of keysWithPrefix(storage, projectKeyPrefix(projectId))) {
      const text = storage.getItem(key);
      const record = text === null ? null : parseRecord(text, projectId);
      // A newer build's copy survives "discard": this build cannot show what it would delete.
      if (record !== null && typeof record !== "string" && newerBuildFeatures(record)) continue;
      safeRemove(storage, key);
    }
    safeRemove(storage, skipKey(projectId));
  } catch {
    // Storage access can throw (privacy mode); nothing to clear then.
  }
}

export interface RecoveryOffer {
  status: "offer";
  key: string;
  record: RecoveryRecord;
  /** Restored document (read-only view; apply through `buildStore`). */
  document: Document;
  changedLayers: number;
  writtenAt: string;
  /** Builds a store holding the restored state, through the validated command/load path. */
  buildStore(): DocumentStore;
}

export type RecoveryInspection =
  | { status: "none" }
  | RecoveryOffer
  | { status: "corrupt"; reason: string }
  /** A copy written by a newer build; left in storage. */
  | { status: "newer-format"; features: string[] }
  | { status: "skipped"; at: string; reason: RecoverySkipReason };

export interface DurableProjectView {
  projectId: string;
  revision: number;
  document: Document;
  history: DocumentHistorySnapshot | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseRecord(text: string, projectId: string): RecoveryRecord | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return "not valid JSON";
  }
  if (!isRecord(raw) || raw.schema !== RECOVERY_SCHEMA) return "unknown schema";
  if (raw.projectId !== projectId) return "wrong project";
  if (typeof raw.sessionId !== "string" || raw.sessionId.length === 0) return "missing session id";
  if (!isRevision(raw.baseRevision) || !isRevision(raw.baseDocumentRevision) || !isRevision(raw.documentRevision)) {
    return "bad revisions";
  }
  if (typeof raw.writtenAt !== "string" || Number.isNaN(Date.parse(raw.writtenAt))) return "bad timestamp";
  if (typeof raw.appVersion !== "string") return "bad app version";
  if (raw.kind === "document") {
    if (typeof raw.documentJson !== "string" || raw.documentJson.length === 0) return "missing document";
  } else if (raw.kind === "ops") {
    if (!Array.isArray(raw.ops) || raw.ops.length === 0) return "missing ops";
  } else {
    return "unknown kind";
  }
  return raw as unknown as RecoveryRecord;
}

/** The features a copy needs and this build lacks; `null` when this build can judge the copy. */
function newerBuildFeatures(record: RecoveryRecord): string[] | null {
  const declared = Array.isArray(record.requiredFeatures)
    ? record.requiredFeatures.filter((feature): feature is string => typeof feature === "string")
    : [];
  const lacking = listUnsupportedFeatures(declared);
  const refusal = record.kind === "document" ? findNewerFormatDocument([record.documentJson]) : null;
  if (lacking.length === 0 && !refusal) return null;
  return [...new Set([...lacking, ...missingFeatures(refusal?.details)])].sort();
}

function materialize(
  record: RecoveryRecord,
  durable: DurableProjectView,
): { ok: true; document: Document; buildStore: () => DocumentStore } | { ok: false; reason: string } {
  if (record.kind === "document") {
    const parsed = deserializeAndValidateDocument(record.documentJson as string, durable.projectId);
    if (!parsed.ok) return { ok: false, reason: parsed.error.message };
    const document = parsed.value.document;
    if (document.manifest.revision < record.baseDocumentRevision) {
      return { ok: false, reason: "document revision is older than its base" };
    }
    return { ok: true, document, buildStore: () => createFollowingStore({ document }) };
  }
  const build = (): DocumentStore => {
    const store = createFollowingStore({
      document: durable.document,
      ...(durable.history ? { history: durable.history } : {}),
    });
    for (const batch of record.ops as JournalBatchInput[]) {
      const applied = store.applyBatch({
        expected_revision: batch.baseRevision,
        operations: batch.operations,
        ...(batch.idempotencyKey ? { idempotency_key: batch.idempotencyKey } : {}),
      });
      if (!applied.ok) throw new Error(`op log does not apply: ${applied.error.message}`);
    }
    return store;
  };
  try {
    const store = build();
    return { ok: true, document: store.getDocument(), buildStore: build };
  } catch (cause) {
    return { ok: false, reason: cause instanceof Error ? cause.message : String(cause) };
  }
}

/**
 * Look at the copies stored for a project, given its durable state just read from IndexedDB.
 * Copies not newer than the durable revision (another tab or this one saved since) are removed
 * silently. A newer, valid copy is offered; an invalid one is reported as corrupt (the durable
 * version stays untouched). A skip flag is reported only when the durable revision never moved.
 */
export function inspectRecovery(
  storage: RecoveryStorage | null,
  durable: DurableProjectView,
): RecoveryInspection {
  if (!storage) return { status: "none" };
  try {
    let best: RecoveryOffer | null = null;
    let corrupt: string | null = null;
    let newer: string[] | null = null;
    for (const key of keysWithPrefix(storage, projectKeyPrefix(durable.projectId))) {
      const text = storage.getItem(key);
      if (text === null) continue;
      const record = parseRecord(text, durable.projectId);
      if (typeof record === "string") {
        corrupt = record;
        safeRemove(storage, key);
        continue;
      }
      // Checked before any removal: only a newer build may judge or drop this copy.
      const lacking = newerBuildFeatures(record);
      if (lacking) {
        newer = [...new Set([...(newer ?? []), ...lacking])].sort();
        continue;
      }
      if (
        record.baseRevision < durable.revision ||
        (record.baseRevision === durable.revision &&
          record.baseDocumentRevision !== durable.document.manifest.revision)
      ) {
        safeRemove(storage, key);
        continue;
      }
      if (record.baseRevision > durable.revision) {
        corrupt = "copy is based on a revision that does not exist";
        safeRemove(storage, key);
        continue;
      }
      const made = materialize(record, durable);
      if (!made.ok) {
        corrupt = made.reason;
        safeRemove(storage, key);
        continue;
      }
      if (best && Date.parse(best.record.writtenAt) >= Date.parse(record.writtenAt)) {
        safeRemove(storage, key);
        continue;
      }
      if (best) safeRemove(storage, best.key);
      const diff = compareConflictDocuments({
        projectId: durable.projectId,
        localDocument: made.document,
        baseStorageRevision: record.baseRevision,
        durableDocument: durable.document,
        durableStorageRevision: durable.revision,
        durableWriterTabId: "",
        durableUpdatedAt: "",
      });
      best = {
        status: "offer",
        key,
        record,
        document: made.document,
        changedLayers: diff.localOnlyNodes.length + diff.durableOnlyNodes.length + diff.changedNodes.length,
        writtenAt: record.writtenAt,
        buildStore: made.buildStore,
      };
    }
    if (best) return best;
    if (newer) return { status: "newer-format", features: newer };
    if (corrupt !== null) return { status: "corrupt", reason: corrupt };

    const flagText = storage.getItem(skipKey(durable.projectId));
    if (flagText !== null) {
      safeRemove(storage, skipKey(durable.projectId));
      try {
        const flag = JSON.parse(flagText) as Partial<RecoverySkipFlag>;
        if (
          flag.schema === RECOVERY_SCHEMA &&
          isRevision(flag.baseRevision) &&
          flag.baseRevision === durable.revision &&
          typeof flag.at === "string" &&
          (flag.reason === "too-large" || flag.reason === "quota" || flag.reason === "not-serializable")
        ) {
          return { status: "skipped", at: flag.at, reason: flag.reason };
        }
      } catch {
        // An unreadable flag carries no claim worth showing.
      }
    }
    return { status: "none" };
  } catch {
    return { status: "none" };
  }
}
