import {
  DocumentStore,
  MAX_DOCUMENT_BYTES,
  canonicalJson,
  sha256Hex,
  toJson,
  validateStrict,
  type Document,
  type Operation,
} from "@layouthero/core";
import {
  assertNoSecretLeakage,
  deserializeAndValidateDocument,
  storageErr,
  storageOk,
  utf8ByteLength,
} from "./serialization.ts";
import {
  DOCUMENT_JOURNAL_SCHEMA_VERSION,
  type JournalBatchInput,
  type StorageResult,
  type StoredJournalEntry,
  type StoredJournalRecord,
} from "./types.ts";

const CHECKSUM_PATTERN = /^[0-9a-f]{64}$/;

export interface JournalReplayResult {
  record: StoredJournalRecord;
  baseDocument: Document;
  document: Document;
  states: Document[];
  validEntries: number;
  discardedEntries: number;
  corruptTail: boolean;
  reason: string | null;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function parseOperationsJson(operationsJson: string): StorageResult<Operation[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(operationsJson);
  } catch (cause) {
    return storageErr(
      "CORRUPTED_DATA",
      `Journal operations are not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
      undefined,
      cause,
    );
  }
  if (!Array.isArray(parsed)) {
    return storageErr("CORRUPTED_DATA", "Journal operations must be an array");
  }
  if (canonicalJson(parsed) !== operationsJson) {
    return storageErr("CORRUPTED_DATA", "Journal operations are not canonical JSON");
  }
  const secretErr = assertNoSecretLeakage(parsed, "journal.operations");
  if (secretErr) return { ok: false, error: secretErr };
  return storageOk(parsed as Operation[]);
}

export async function computeJournalEntryChecksum(params: {
  projectId: string;
  order: number;
  baseRevision: number;
  resultRevision: number;
  storageRevision: number;
  operations: Operation[];
  idempotencyKey: string | null;
  updatedAt: string;
}): Promise<string> {
  return sha256Hex(
    canonicalJson({
      projectId: params.projectId,
      order: params.order,
      baseRevision: params.baseRevision,
      resultRevision: params.resultRevision,
      storageRevision: params.storageRevision,
      operations: params.operations,
      idempotencyKey: params.idempotencyKey,
      updatedAt: params.updatedAt,
    }),
  );
}

export async function buildJournalEntry(params: {
  projectId: string;
  order: number;
  baseRevision: number;
  storageRevision: number;
  batch: JournalBatchInput;
}): Promise<StorageResult<StoredJournalEntry>> {
  const { projectId, order, baseRevision, storageRevision, batch } = params;
  if (!isPositiveSafeInteger(order)) {
    return storageErr("VALIDATION", "Journal order must be a positive integer");
  }
  if (!isPositiveSafeInteger(baseRevision)) {
    return storageErr("VALIDATION", "Journal base revision must be a positive integer");
  }
  if (!isPositiveSafeInteger(storageRevision)) {
    return storageErr("VALIDATION", "Journal storage revision must be a positive integer");
  }
  if (!Array.isArray(batch.operations)) {
    return storageErr("VALIDATION", "Journal batch operations must be an array");
  }
  const idempotencyKey = batch.idempotencyKey ?? null;
  if (idempotencyKey !== null && !isNonEmptyString(idempotencyKey)) {
    return storageErr("VALIDATION", "Journal idempotency key must be null or a non-empty string");
  }
  if (!isNonEmptyString(batch.updatedAt)) {
    return storageErr("VALIDATION", "Journal updatedAt must be a non-empty string");
  }
  const secretErr = assertNoSecretLeakage(batch.operations, "journal.operations");
  if (secretErr) return { ok: false, error: secretErr };
  const operationsJson = canonicalJson(batch.operations);
  if (utf8ByteLength(operationsJson) > MAX_DOCUMENT_BYTES) {
    return storageErr("VALIDATION", "Journal batch operations exceed MAX_DOCUMENT_BYTES");
  }
  const resultRevision = baseRevision + 1;
  const checksum = await computeJournalEntryChecksum({
    projectId,
    order,
    baseRevision,
    resultRevision,
    storageRevision,
    operations: batch.operations,
    idempotencyKey,
    updatedAt: batch.updatedAt,
  });
  return storageOk({
    order,
    baseRevision,
    resultRevision,
    storageRevision,
    operationsJson,
    idempotencyKey,
    updatedAt: batch.updatedAt,
    checksum,
  });
}

function isStoredJournalRecordShape(raw: unknown): raw is StoredJournalRecord {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const record = raw as Partial<StoredJournalRecord>;
  return (
    record.schemaVersion === DOCUMENT_JOURNAL_SCHEMA_VERSION &&
    isNonEmptyString(record.journalKey) &&
    isNonEmptyString(record.projectId) &&
    isPositiveSafeInteger(record.storageRevision) &&
    isPositiveSafeInteger(record.baseStorageRevision) &&
    isPositiveSafeInteger(record.baseDocumentRevision) &&
    isNonEmptyString(record.baseDocumentJson) &&
    Array.isArray(record.entries) &&
    isNonEmptyString(record.updatedAt)
  );
}

function isStoredJournalEntryShape(raw: unknown): raw is StoredJournalEntry {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const entry = raw as Partial<StoredJournalEntry>;
  return (
    isPositiveSafeInteger(entry.order) &&
    isPositiveSafeInteger(entry.baseRevision) &&
    isPositiveSafeInteger(entry.resultRevision) &&
    isPositiveSafeInteger(entry.storageRevision) &&
    isNonEmptyString(entry.operationsJson) &&
    (entry.idempotencyKey === null || isNonEmptyString(entry.idempotencyKey)) &&
    isNonEmptyString(entry.updatedAt) &&
    typeof entry.checksum === "string" &&
    CHECKSUM_PATTERN.test(entry.checksum)
  );
}

/**
 * Verify and replay a journal from its base snapshot. The first invalid entry
 * and everything after it is isolated as a corrupt tail; the valid prefix is
 * still returned as the last consistent state.
 */
export async function replayJournalRecord(
  raw: unknown,
  projectId: string,
): Promise<StorageResult<JournalReplayResult>> {
  if (!isStoredJournalRecordShape(raw)) {
    return storageErr("CORRUPTED_DATA", "Stored journal record has invalid metadata");
  }
  if (raw.journalKey !== projectId || raw.projectId !== projectId) {
    return storageErr("CORRUPTED_DATA", "Stored journal record belongs to another project");
  }
  const baseDecoded = deserializeAndValidateDocument(raw.baseDocumentJson, projectId);
  if (!baseDecoded.ok) {
    return storageErr(
      "CORRUPTED_DATA",
      `Stored journal base snapshot is invalid: ${baseDecoded.error.message}`,
      baseDecoded.error.details,
      baseDecoded.error,
    );
  }
  const baseDocument = baseDecoded.value.document;
  if (baseDocument.manifest.revision !== raw.baseDocumentRevision) {
    return storageErr("CORRUPTED_DATA", "Stored journal base revision does not match its snapshot");
  }
  if (toJson(baseDocument) !== raw.baseDocumentJson) {
    return storageErr("CORRUPTED_DATA", "Stored journal base snapshot is not canonical");
  }

  let currentDocument = baseDocument;
  const states: Document[] = [];
  let previousOrder: number | null = null;
  let previousStorageRevision = raw.baseStorageRevision;
  const seenIdempotencyKeys = new Set<string>();
  let discardedEntries = 0;
  let reason: string | null = null;

  for (let index = 0; index < raw.entries.length; index += 1) {
    const entry = raw.entries[index];
    const failTail = (message: string) => {
      discardedEntries = raw.entries.length - index;
      reason = message;
      return storageOk({
        record: raw,
        baseDocument,
        document: currentDocument,
        states,
        validEntries: index,
        discardedEntries,
        corruptTail: true,
        reason,
      });
    };

    if (!isStoredJournalEntryShape(entry)) {
      return failTail(`Journal entry ${index + 1} has invalid metadata`);
    }
    if (previousOrder !== null && entry.order !== previousOrder + 1) {
      return failTail(`Journal entry ${index + 1} has non-contiguous order ${entry.order}`);
    }
    if (entry.baseRevision !== currentDocument.manifest.revision) {
      return failTail(
        `Journal entry ${entry.order} base revision ${entry.baseRevision} does not match ${currentDocument.manifest.revision}`,
      );
    }
    if (entry.resultRevision !== entry.baseRevision + 1) {
      return failTail(`Journal entry ${entry.order} result revision is not base + 1`);
    }
    if (
      entry.storageRevision < raw.baseStorageRevision ||
      entry.storageRevision < previousStorageRevision ||
      entry.storageRevision > raw.storageRevision
    ) {
      return failTail(`Journal entry ${entry.order} storage revision is out of range`);
    }
    if (entry.idempotencyKey !== null) {
      if (seenIdempotencyKeys.has(entry.idempotencyKey)) {
        return failTail(`Journal entry ${entry.order} repeats an idempotency key`);
      }
      seenIdempotencyKeys.add(entry.idempotencyKey);
    }

    const parsedOperations = parseOperationsJson(entry.operationsJson);
    if (!parsedOperations.ok) {
      return failTail(`Journal entry ${entry.order} operations are invalid: ${parsedOperations.error.message}`);
    }
    const expectedChecksum = await computeJournalEntryChecksum({
      projectId,
      order: entry.order,
      baseRevision: entry.baseRevision,
      resultRevision: entry.resultRevision,
      storageRevision: entry.storageRevision,
      operations: parsedOperations.value,
      idempotencyKey: entry.idempotencyKey,
      updatedAt: entry.updatedAt,
    });
    if (expectedChecksum !== entry.checksum) {
      return failTail(`Journal entry ${entry.order} checksum mismatch`);
    }

    const store = new DocumentStore({ document: currentDocument });
    const applied = store.applyBatch({
      expected_revision: entry.baseRevision,
      operations: parsedOperations.value,
      ...(entry.idempotencyKey !== null ? { idempotency_key: entry.idempotencyKey } : {}),
    });
    if (!applied.ok) {
      return failTail(`Journal entry ${entry.order} cannot replay: ${applied.error.message}`);
    }
    if (applied.value.revision !== entry.resultRevision) {
      return failTail(`Journal entry ${entry.order} replayed to revision ${applied.value.revision}`);
    }
    const nextDocument = store.cloneDocument();
    nextDocument.manifest.updated_at = entry.updatedAt;
    const validated = validateStrict(nextDocument);
    if (!validated.ok) {
      return failTail(`Journal entry ${entry.order} produced an invalid document: ${validated.error.message}`);
    }
    currentDocument = validated.value;
    states.push(currentDocument);
    previousOrder = entry.order;
    previousStorageRevision = entry.storageRevision;
  }

  return storageOk({
    record: raw,
    baseDocument,
    document: currentDocument,
    states,
    validEntries: raw.entries.length,
    discardedEntries,
    corruptTail: false,
    reason,
  });
}
