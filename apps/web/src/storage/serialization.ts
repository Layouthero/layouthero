import {
  FORMAT_VERSION,
  MAX_DOCUMENT_BYTES,
  createId,
  isValidId,
  migrateWithBackup,
  nodeWireByteLength,
  parseDocumentJson,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type DocumentHistoryEntry,
  type DocumentHistorySnapshot,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import {
  DEFAULT_MAX_NAMED_POINTS,
  DOCUMENT_HISTORY_SCHEMA_VERSION,
  MAX_NAMED_POINT_NAME_LENGTH,
  RECOVERY_BUNDLE_TYPE,
  RECOVERY_BUNDLE_VERSION,
  StorageError,
  type CreateProjectInput,
  type NamedPointSnapshot,
  type RecoveryBundleV1,
  type RecoveryCommittedFallback,
  type StorageResult,
  type StoredHistoryEntry,
  type StoredHistoryRecord,
  type StoredNamedPointRecord,
} from "./types.ts";

// A bundle can hold two documents as JSON strings. Escaping their quotes and
// backslashes can double the encoded size. The envelope has its own allowance.
export const MAX_RECOVERY_BUNDLE_BYTES = MAX_DOCUMENT_BYTES * 4 + 4096;

const FORBIDDEN_SECRET_KEYS = new Set<string>([
  "apikey",
  "api_key",
  "secret",
  "clientsecret",
  "client_secret",
  "password",
  "privatekey",
  "private_key",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
  "authorization",
  "bearer",
  "credential",
  "credentials",
  "localstorage",
  "sessionstorage",
  "cookies",
]);

const SECRET_PREFIX_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bghp_[0-9A-Za-z]{20,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
];

/** A brief is stored as JSON as long as it is an object tagged with a schema string (D21). */
export function isStorableBrief(value: unknown): value is { schema: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { schema?: unknown }).schema === "string" &&
    (value as { schema: string }).schema.length > 0
  );
}

export function storageOk<T>(value: T): StorageResult<T> {
  return { ok: true, value };
}

export function storageErr<T>(
  code: StorageError["code"],
  message: string,
  details?: unknown,
  causeError?: unknown
): StorageResult<T> {
  return { ok: false, error: new StorageError(code, message, details, causeError) };
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function generateTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `tab-${crypto.randomUUID()}`;
  }
  return `tab-${createId().value}`;
}

export function assertNoSecretLeakage(
  value: unknown,
  context: string,
  visited = new Set<unknown>()
): StorageError | null {
  // K07 stage 4: the walk keeps the path as a list of segments and builds the `context` string only
  // for the error. It used to concatenate a string per property of every node (about 2 million at
  // 50 000 nodes) on every save.
  return scanForSecrets(value, [context], visited);
}

const ARRAY_SEGMENT = "\u0001";

function pathText(path: readonly string[]): string {
  let text = path[0] ?? "";
  for (let i = 1; i < path.length; i += 1) {
    const segment = path[i]!;
    // Array indices are marked, so a property that is literally named "[0]" still gets its dot.
    text += segment.startsWith(ARRAY_SEGMENT) ? segment.slice(ARRAY_SEGMENT.length) : `.${segment}`;
  }
  return text;
}

function scanForSecrets(value: unknown, path: string[], visited: Set<unknown>): StorageError | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    for (const pattern of SECRET_PREFIX_PATTERNS) {
      if (pattern.test(value)) {
        return new StorageError(
          "SECURITY_VIOLATION",
          `Refused ${pathText(path)}: detected credential-like token string`,
          { context: pathText(path) }
        );
      }
    }
    return null;
  }
  if (typeof value !== "object") {
    return null;
  }
  if (visited.has(value)) {
    return null;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      path.push(`${ARRAY_SEGMENT}[${i}]`);
      const err = scanForSecrets(value[i], path, visited);
      path.pop();
      if (err) return err;
    }
    return null;
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      return new StorageError(
        "SECURITY_VIOLATION",
        `Refused ${pathText(path)}: forbidden credential or store key "${key}"`,
        { context: pathText(path), key }
      );
    }
    path.push(key);
    const err = scanForSecrets(entry, path, visited);
    path.pop();
    if (err) return err;
  }
  return null;
}

export function createBlankDocument(
  input: CreateProjectInput,
  now: Date = new Date()
): StorageResult<Document> {
  const trimmedTitle = input.title.trim();
  if (trimmedTitle.length === 0) {
    return storageErr("VALIDATION", "Project title cannot be empty");
  }

  let projectId;
  let documentId;
  try {
    projectId = input.projectId ? parseId(input.projectId) : createId();
    documentId = input.documentId ? parseId(input.documentId) : createId();
  } catch (cause) {
    return storageErr(
      "VALIDATION",
      cause instanceof Error ? cause.message : "Invalid project or document id",
      undefined,
      cause
    );
  }

  if (projectId.value === documentId.value) {
    return storageErr("VALIDATION", "projectId and documentId must be distinct");
  }

  if (input.initialDocument) {
    const cloned = structuredClone(input.initialDocument);
    cloned.manifest.title = trimmedTitle;
    cloned.manifest.project_id = projectId;
    if (input.documentId) {
      cloned.manifest.document_id = documentId;
    }
    const valid = validateStrict(cloned);
    if (!valid.ok) {
      return storageErr("VALIDATION", valid.error.message, valid.error.details, valid.error);
    }
    return storageOk(valid.value);
  }

  let pageId = createId();
  while (pageId.value === projectId.value || pageId.value === documentId.value) {
    pageId = createId();
  }
  const iso = now.toISOString();
  const pageName = input.pageName?.trim() || translateNow("page.defaultName", { n: 1 });

  const doc: Document = {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: documentId,
      project_id: projectId,
      title: trimmedTitle,
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: pageId,
          name: pageName,
          nodes: [],
          ordered_root_ids: [],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };

  const valid = validateStrict(doc);
  if (!valid.ok) {
    return storageErr("VALIDATION", valid.error.message, valid.error.details, valid.error);
  }
  return storageOk(valid.value);
}

export function validateAndSerializeDocument(
  document: Document,
  expectedProjectId?: string
): StorageResult<{ document: Document; json: string; byteLength: number }> {
  const secretErr = assertNoSecretLeakage(document, "document");
  if (secretErr) {
    return { ok: false, error: secretErr };
  }

  const validation = validateStrict(document);
  if (!validation.ok) {
    return storageErr(
      "VALIDATION",
      `Document failed strict validation: ${validation.error.message}`,
      { validationCode: validation.error.code, ...(validation.error.details as object | undefined) },
      validation.error
    );
  }

  if (expectedProjectId !== undefined && validation.value.manifest.project_id.value !== expectedProjectId) {
    return storageErr(
      "VALIDATION",
      `Document project_id "${validation.value.manifest.project_id.value}" does not match expected "${expectedProjectId}"`,
      {
        expectedProjectId,
        actualProjectId: validation.value.manifest.project_id.value,
      }
    );
  }

  const json = toJson(validation.value);
  const byteLength = utf8ByteLength(json);
  if (byteLength > MAX_DOCUMENT_BYTES) {
    return storageErr(
      "VALIDATION",
      `Serialized document exceeds MAX_DOCUMENT_BYTES (${byteLength} > ${MAX_DOCUMENT_BYTES})`,
      { byteLength, maxBytes: MAX_DOCUMENT_BYTES }
    );
  }

  return storageOk({
    document: validation.value,
    json,
    byteLength,
  });
}

/**
 * The names of the required features this build lacks, from what a refusal carries: a document refusal
 * holds the list itself, an archive refusal inside its notice. Empty for any other refusal.
 */
export function missingFeatures(details: unknown): string[] {
  const held = details as { unsupportedFeatures?: unknown; newerFormat?: { unsupportedFeatures?: unknown } } | null | undefined;
  const list = held?.newerFormat?.unsupportedFeatures ?? held?.unsupportedFeatures;
  // A name in angle brackets stands for a list that could not be read; it is not a feature.
  return Array.isArray(list) ? list.filter((name): name is string => typeof name === "string" && !name.startsWith("<")) : [];
}

function isNewerFormatError(error: { code: string; details?: unknown }): boolean {
  return (
    error.code === "UNSUPPORTED_VERSION" &&
    (error.details as { newerFormat?: unknown } | undefined)?.newerFormat === true
  );
}

/**
 * The refusal for the first stored document that needs a newer build, or null. Used for history,
 * named points and journal snapshots: they are otherwise ignored when unreadable, and the next
 * commit would overwrite them.
 */
export function findNewerFormatDocument(jsonTexts: readonly unknown[]): StorageError | null {
  for (const text of jsonTexts) {
    // Only documents that declare features can need a newer build; skip parsing the rest.
    if (typeof text !== "string" || !text.includes('"required_features"')) continue;
    const parsed = parseDocumentJson(text);
    if (!parsed.ok && isNewerFormatError(parsed.error)) {
      return new StorageError("UNSUPPORTED_NEWER_FORMAT", parsed.error.message, parsed.error.details);
    }
  }
  return null;
}

export function deserializeAndValidateDocument(
  jsonText: string,
  expectedProjectId?: string
): StorageResult<{ document: Document; migrated: boolean; backup: string | null }> {
  if (typeof jsonText !== "string" || jsonText.length === 0) {
    return storageErr("CORRUPTED_DATA", "Stored document payload is empty or not a string");
  }

  const direct = parseDocumentJson(jsonText);
  if (direct.ok) {
    if (expectedProjectId !== undefined && direct.value.manifest.project_id.value !== expectedProjectId) {
      return storageErr(
        "CORRUPTED_DATA",
        `Stored document project_id "${direct.value.manifest.project_id.value}" mismatches record "${expectedProjectId}"`,
        {
          expectedProjectId,
          actualProjectId: direct.value.manifest.project_id.value,
        }
      );
    }
    return storageOk({
      document: direct.value,
      migrated: false,
      backup: null,
    });
  }

  if (isNewerFormatError(direct.error)) {
    return storageErr(
      "UNSUPPORTED_NEWER_FORMAT",
      direct.error.message,
      direct.error.details,
      direct.error
    );
  }

  if (direct.error.code === "UNSUPPORTED_VERSION") {
    const migrated = migrateWithBackup(jsonText);
    if (migrated.ok) {
      if (
        expectedProjectId !== undefined &&
        migrated.value.document.manifest.project_id.value !== expectedProjectId
      ) {
        return storageErr(
          "CORRUPTED_DATA",
          `Migrated document project_id "${migrated.value.document.manifest.project_id.value}" mismatches record "${expectedProjectId}"`
        );
      }
      return storageOk({
        document: migrated.value.document,
        migrated: migrated.value.migrated,
        backup: migrated.value.backup,
      });
    }
    return storageErr(
      "CORRUPTED_DATA",
      `Stored document migration failed: ${migrated.error.message}`,
      { validationCode: migrated.error.code },
      migrated.error
    );
  }

  return storageErr(
    "CORRUPTED_DATA",
    `Stored document failed strict @layouthero/core validation: ${direct.error.message}`,
    { validationCode: direct.error.code, ...(direct.error.details as object | undefined) },
    direct.error
  );
}

export function buildRecoveryBundle(params: {
  projectId: string;
  activeDocument: Document;
  source: "unsaved" | "committed";
  baseRevision: number | null;
  reason?: string;
  committedFallback: RecoveryCommittedFallback | null;
  exportedAt: string;
  /** Project brief JSON stored next to the document (D21). */
  brief?: unknown;
}): StorageResult<{ bundle: RecoveryBundleV1; json: string; byteLength: number }> {
  if (params.reason !== undefined) {
    const reasonSecretErr = assertNoSecretLeakage(params.reason, "recovery.reason");
    if (reasonSecretErr) {
      return { ok: false, error: reasonSecretErr };
    }
  }

  const activeValidated = validateAndSerializeDocument(params.activeDocument, params.projectId);
  if (!activeValidated.ok) {
    return activeValidated;
  }

  if (params.committedFallback) {
    const fallbackValid = deserializeAndValidateDocument(
      params.committedFallback.documentJson,
      params.projectId
    );
    if (!fallbackValid.ok) {
      return fallbackValid;
    }
  }

  const bundle: RecoveryBundleV1 = {
    bundleType: RECOVERY_BUNDLE_TYPE,
    bundleVersion: RECOVERY_BUNDLE_VERSION,
    exportedAt: params.exportedAt,
    projectId: params.projectId,
    documentId: activeValidated.value.document.manifest.document_id.value,
    reason: params.reason ?? null,
    baseRevision: params.baseRevision,
    activeSnapshot: {
      source: params.source,
      documentJson: activeValidated.value.json,
      documentRevision: activeValidated.value.document.manifest.revision,
    },
    committedFallback: params.committedFallback,
    ...(params.brief !== undefined && params.brief !== null ? { brief: params.brief } : {}),
  };

  const json = JSON.stringify(bundle);
  const byteLength = utf8ByteLength(json);
  if (byteLength > MAX_RECOVERY_BUNDLE_BYTES) {
    return storageErr("VALIDATION", "Recovery bundle exceeds maximum allowed size");
  }

  return storageOk({
    bundle,
    json,
    byteLength,
  });
}

export function parseRecoveryBundle(
  bundleOrJson: RecoveryBundleV1 | string
): StorageResult<{
  bundle: RecoveryBundleV1;
  activeDocument: Document;
  migrated: boolean;
  migrationBackup: string | null;
  committedFallbackDocument: Document | null;
  /** Brief carried by the bundle (D21); undefined for bundles without one. */
  brief: unknown;
}> {
  let raw: unknown;
  if (typeof bundleOrJson === "string") {
    if (utf8ByteLength(bundleOrJson) > MAX_RECOVERY_BUNDLE_BYTES) {
      return storageErr("VALIDATION", "Recovery bundle exceeds maximum allowed size");
    }
    try {
      raw = JSON.parse(bundleOrJson);
    } catch (cause) {
      return storageErr(
        "VALIDATION",
        `Malformed recovery bundle JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
        undefined,
        cause
      );
    }
  } else {
    raw = bundleOrJson;
  }

  const secretErr = assertNoSecretLeakage(raw, "recoveryBundle");
  if (secretErr) {
    return { ok: false, error: secretErr };
  }

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return storageErr("VALIDATION", "Recovery bundle must be a JSON object");
  }

  const obj = raw as Record<string, unknown>;
  if (obj.bundleType !== RECOVERY_BUNDLE_TYPE) {
    return storageErr("VALIDATION", `Invalid recovery bundleType: "${String(obj.bundleType)}"`);
  }
  if (obj.bundleVersion !== RECOVERY_BUNDLE_VERSION) {
    return storageErr(
      "VALIDATION",
      `Unsupported recovery bundleVersion: "${String(obj.bundleVersion)}"`
    );
  }
  if (typeof obj.projectId !== "string" || obj.projectId.length === 0) {
    return storageErr("VALIDATION", "Recovery bundle missing valid projectId");
  }
  if (typeof obj.documentId !== "string" || obj.documentId.length === 0) {
    return storageErr("VALIDATION", "Recovery bundle missing valid documentId");
  }
  if (typeof obj.exportedAt !== "string" || obj.exportedAt.length === 0) {
    return storageErr("VALIDATION", "Recovery bundle missing exportedAt");
  }

  const active = obj.activeSnapshot as Record<string, unknown> | undefined;
  if (
    !active ||
    typeof active !== "object" ||
    (active.source !== "unsaved" && active.source !== "committed") ||
    typeof active.documentJson !== "string"
  ) {
    return storageErr("VALIDATION", "Recovery bundle missing valid activeSnapshot");
  }

  const decodedActive = deserializeAndValidateDocument(active.documentJson, obj.projectId);
  if (!decodedActive.ok) {
    return decodedActive;
  }

  const activeSecret = assertNoSecretLeakage(decodedActive.value.document, "activeSnapshot.document");
  if (activeSecret) return { ok: false, error: activeSecret };

  let committedFallbackDocument: Document | null = null;
  if (obj.committedFallback !== null && obj.committedFallback !== undefined) {
    const fallback = obj.committedFallback as Record<string, unknown>;
    if (typeof fallback !== "object" || typeof fallback.documentJson !== "string") {
      return storageErr("VALIDATION", "Recovery bundle has invalid committedFallback");
    }
    const decodedFallback = deserializeAndValidateDocument(fallback.documentJson, obj.projectId);
    if (!decodedFallback.ok) {
      return decodedFallback;
    }
    const fallbackSecret = assertNoSecretLeakage(decodedFallback.value.document, "committedFallback.document");
    if (fallbackSecret) return { ok: false, error: fallbackSecret };

    committedFallbackDocument = decodedFallback.value.document;
  }

  if (obj.brief !== undefined && obj.brief !== null && !isStorableBrief(obj.brief)) {
    return storageErr("VALIDATION", "Recovery bundle has an invalid brief");
  }

  return storageOk({
    bundle: obj as unknown as RecoveryBundleV1,
    brief: obj.brief === null ? undefined : obj.brief,
    activeDocument: decodedActive.value.document,
    migrated: decodedActive.value.migrated,
    migrationBackup: decodedActive.value.backup,
    committedFallbackDocument,
  });
}

export interface SerializedHistoryPayload {
  past: StoredHistoryEntry[];
  future: StoredHistoryEntry[];
  namedPoints: StoredNamedPointRecord[];
}

export interface CompactHistoryInput {
  payload: SerializedHistoryPayload | null;
  projectId: string;
  storageRevision: number;
  updatedAt: string;
  maxBytes: number;
}

/** Build the exact record shape used for both storage and byte measurement. */
export function buildStoredHistoryRecord(
  projectId: string,
  storageRevision: number,
  payload: SerializedHistoryPayload,
  updatedAt: string,
): StoredHistoryRecord {
  return {
    historyKey: projectId,
    schemaVersion: DOCUMENT_HISTORY_SCHEMA_VERSION,
    projectId,
    storageRevision,
    past: payload.past,
    future: payload.future,
    namedPoints: payload.namedPoints,
    updatedAt,
  };
}

/**
 * Keep every retained named point, then retain the newest past entries and
 * finally the newest future entries that fit in the explicit UTF-8 JSON byte
 * budget. If protected named points alone exceed the budget, fail explicitly
 * instead of silently dropping a pinned point.
 */
export function compactHistoryPayload(input: CompactHistoryInput): StorageResult<SerializedHistoryPayload | null> {
  if (!Number.isInteger(input.maxBytes) || input.maxBytes < 0) {
    return storageErr("VALIDATION", "History byte limit must be a non-negative integer");
  }
  if (input.payload === null) return storageOk(null);

  const { projectId, storageRevision, updatedAt, maxBytes } = input;
  const namedPoints = input.payload.namedPoints;
  const bytesFor = (
    past: StoredHistoryEntry[],
    future: StoredHistoryEntry[],
    points: StoredNamedPointRecord[],
  ): number =>
    utf8ByteLength(
      JSON.stringify(buildStoredHistoryRecord(projectId, storageRevision, { past, future, namedPoints: points }, updatedAt)),
    );

  const protectedBytes = bytesFor([], [], namedPoints);
  if (namedPoints.length > 0 && protectedBytes > maxBytes) {
    return storageErr(
      "QUOTA_EXCEEDED",
      `History record for project "${projectId}" needs ${protectedBytes} bytes for protected named points, exceeding maxHistoryBytes (${maxBytes})`,
      {
        projectId,
        reason: "HISTORY_PROTECTED_BYTES",
        maxHistoryBytes: maxBytes,
        protectedBytes,
        protectedNamedPoints: namedPoints.length,
        pastEntries: input.payload.past.length,
        futureEntries: input.payload.future.length,
      },
    );
  }

  let past = input.payload.past.slice();
  while (past.length > 0 && bytesFor(past, [], namedPoints) > maxBytes) {
    past = past.slice(1);
  }
  let future = input.payload.future.slice();
  while (future.length > 0 && bytesFor(past, future, namedPoints) > maxBytes) {
    future = future.slice(1);
  }

  if (past.length === 0 && future.length === 0 && namedPoints.length === 0) {
    return storageOk(null);
  }
  return storageOk({ past, future, namedPoints });
}

/**
 * True when the JSON of `document` is certainly larger than `budget`. The document JSON contains the
 * JSON of every page node, so their sizes are a lower bound; counting stops once it passes the budget.
 */
function documentExceedsBytes(document: Document, budget: number): boolean {
  let bytes = 0;
  for (const page of document.manifest?.pages ?? []) {
    for (const node of page.nodes ?? []) {
      bytes += nodeWireByteLength(node);
      if (bytes > budget) return true;
    }
  }
  return false;
}

/**
 * `maxBytes` is the budget that {@link compactHistoryPayload} applies afterwards. Entries are encoded
 * from the newest, and the first one that cannot fit ends the stack: compaction would drop it and
 * everything older, so validating and serializing those documents (each as large as the project) is
 * wasted work. Their metadata is still checked.
 */
export function serializeDocumentHistory(
  history: DocumentHistorySnapshot | null | undefined,
  projectId: string,
  maxEntries: number,
  namedPoints?: readonly NamedPointSnapshot[] | null,
  maxNamedPoints: number = DEFAULT_MAX_NAMED_POINTS,
  maxBytes: number = Number.POSITIVE_INFINITY,
): StorageResult<SerializedHistoryPayload | null> {
  if (typeof history === "object" && history !== null && !Array.isArray(history)) {
    if (!Array.isArray(history.past) || !Array.isArray(history.future)) {
      return storageErr("VALIDATION", "Document history must contain past and future arrays");
    }
  } else if (history !== null && history !== undefined) {
    return storageErr("VALIDATION", "Document history must be an object");
  }
  if (!Number.isInteger(maxEntries) || maxEntries < 0) {
    return storageErr("VALIDATION", "History entry limit must be a non-negative integer");
  }
  if (!Number.isInteger(maxNamedPoints) || maxNamedPoints < 0) {
    return storageErr("VALIDATION", "Named point limit must be a non-negative integer");
  }
  const rawPast = history === null || history === undefined || maxEntries === 0 ? [] : history.past;
  const rawFuture = history === null || history === undefined || maxEntries === 0 ? [] : history.future;

  const encode = (
    rawEntries: unknown[],
    stack: "past" | "future",
  ): StorageResult<StoredHistoryEntry[]> => {
    const retained = rawEntries.slice(-maxEntries);
    const encoded: StoredHistoryEntry[] = [];
    let remainingBytes = maxBytes;
    let full = false;
    for (const raw of retained.reverse()) {
      if (!raw || typeof raw !== "object") {
        return storageErr("VALIDATION", `Invalid ${stack} history entry`);
      }
      const entry = raw as Partial<DocumentHistoryEntry>;
      if (
        !Number.isSafeInteger(entry.target_revision) ||
        (entry.target_revision ?? 0) < 1 ||
        !Array.isArray(entry.changed_ids) ||
        !entry.document ||
        typeof entry.document !== "object" ||
        (entry.idempotency_key !== undefined && typeof entry.idempotency_key !== "string")
      ) {
        return storageErr("VALIDATION", `Invalid ${stack} history entry metadata`);
      }
      if (entry.idempotency_key !== undefined) {
        const keySecret = assertNoSecretLeakage(entry.idempotency_key, "history.idempotencyKey");
        if (keySecret) return { ok: false, error: keySecret };
      }
      const changedIds = [];
      for (const id of entry.changed_ids) {
        if (!id || typeof id.value !== "string" || !isValidId(id.value)) {
          return storageErr("VALIDATION", `Invalid ${stack} history changed id`);
        }
        changedIds.push({ value: id.value });
      }
      if (full || (Number.isFinite(remainingBytes) && documentExceedsBytes(entry.document, remainingBytes))) {
        full = true;
        continue;
      }
      const serialized = validateAndSerializeDocument(entry.document, projectId);
      if (!serialized.ok) {
        return storageErr(
          "VALIDATION",
          `Invalid ${stack} history document: ${serialized.error.message}`,
          serialized.error.details,
          serialized.error,
        );
      }
      if (serialized.value.document.manifest.revision !== entry.target_revision) {
        return storageErr(
          "VALIDATION",
          `History entry revision ${serialized.value.document.manifest.revision} does not match target ${entry.target_revision}`,
        );
      }
      remainingBytes -= serialized.value.byteLength;
      if (remainingBytes < 0) {
        full = true;
        continue;
      }
      encoded.push({
        targetRevision: entry.target_revision,
        changedIds,
        documentJson: serialized.value.json,
        idempotencyKey: entry.idempotency_key ?? null,
      });
    }
    return storageOk(encoded.reverse());
  };

  const past = encode(rawPast, "past");
  if (!past.ok) return past;
  const future = encode(rawFuture, "future");
  if (!future.ok) return future;

  const rawNamedPoints = namedPoints ?? [];
  if (!Array.isArray(rawNamedPoints)) {
    return storageErr("VALIDATION", "Named points must be an array");
  }
  const encodedNamedPoints: StoredNamedPointRecord[] = [];
  for (const raw of rawNamedPoints) {
    if (!raw || typeof raw !== "object") {
      return storageErr("VALIDATION", "Invalid named point");
    }
    const point = raw as Partial<NamedPointSnapshot>;
    if (typeof point.id !== "string" || point.id.length === 0 || point.id.length > 128) {
      return storageErr("VALIDATION", "Named point id must be a non-empty string up to 128 characters");
    }
    const pointIdSecret = assertNoSecretLeakage(point.id, "namedPoint.id");
    if (pointIdSecret) return { ok: false, error: pointIdSecret };
    if (typeof point.name !== "string") {
      return storageErr("VALIDATION", "Named point name must be a string");
    }
    const name = point.name.trim();
    if (name.length === 0 || name.length > MAX_NAMED_POINT_NAME_LENGTH) {
      return storageErr(
        "VALIDATION",
        `Named point name must contain 1-${MAX_NAMED_POINT_NAME_LENGTH} characters`,
      );
    }
    const nameSecret = assertNoSecretLeakage(name, "namedPoint.name");
    if (nameSecret) return { ok: false, error: nameSecret };
    if (!Number.isSafeInteger(point.revision) || (point.revision ?? 0) < 1) {
      return storageErr("VALIDATION", "Named point revision must be a positive integer");
    }
    if (typeof point.createdAt !== "string" || point.createdAt.length === 0) {
      return storageErr("VALIDATION", "Named point createdAt must be a non-empty string");
    }
    if (!point.document || typeof point.document !== "object") {
      return storageErr("VALIDATION", "Named point must contain a document snapshot");
    }
    const serialized = validateAndSerializeDocument(point.document, projectId);
    if (!serialized.ok) {
      return storageErr(
        "VALIDATION",
        `Invalid named point document: ${serialized.error.message}`,
        serialized.error.details,
        serialized.error,
      );
    }
    if (serialized.value.document.manifest.revision !== point.revision) {
      return storageErr(
        "VALIDATION",
        `Named point revision ${point.revision} does not match document revision ${serialized.value.document.manifest.revision}`,
      );
    }
    encodedNamedPoints.push({
      pointId: point.id,
      name,
      revision: point.revision,
      documentJson: serialized.value.json,
      createdAt: point.createdAt,
    });
  }
  encodedNamedPoints.sort((a, b) => a.revision - b.revision);
  for (let i = 1; i < encodedNamedPoints.length; i += 1) {
    const previous = encodedNamedPoints[i - 1]!;
    const current = encodedNamedPoints[i]!;
    if (previous.revision === current.revision || previous.pointId === current.pointId) {
      return storageErr("VALIDATION", "Named points must have unique ids and revisions");
    }
  }
  const retainedNamedPoints = maxNamedPoints === 0 ? [] : encodedNamedPoints.slice(-maxNamedPoints);

  if (past.value.length === 0 && future.value.length === 0 && retainedNamedPoints.length === 0) {
    return storageOk(null);
  }
  return storageOk({
    past: past.value,
    future: future.value,
    namedPoints: retainedNamedPoints,
  });
}

function isStoredHistoryEntry(raw: unknown): raw is StoredHistoryEntry {
  if (!raw || typeof raw !== "object") return false;
  const entry = raw as Partial<StoredHistoryEntry>;
  return (
    typeof entry.targetRevision === "number" &&
    Number.isSafeInteger(entry.targetRevision) &&
    entry.targetRevision >= 1 &&
    typeof entry.documentJson === "string" &&
    (entry.idempotencyKey === null || typeof entry.idempotencyKey === "string") &&
    Array.isArray(entry.changedIds) &&
    entry.changedIds.every((id) => id && typeof id.value === "string" && isValidId(id.value))
  );
}

function isStoredNamedPointRecord(raw: unknown): raw is StoredNamedPointRecord {
  if (!raw || typeof raw !== "object") return false;
  const point = raw as Partial<StoredNamedPointRecord>;
  if (typeof point.pointId !== "string" || point.pointId.length === 0 || point.pointId.length > 128) {
    return false;
  }
  if (typeof point.name !== "string") return false;
  const name = point.name.trim();
  if (name.length === 0 || name.length > MAX_NAMED_POINT_NAME_LENGTH) return false;
  if (!Number.isSafeInteger(point.revision) || (point.revision ?? 0) < 1) return false;
  if (typeof point.createdAt !== "string" || point.createdAt.length === 0) return false;
  return typeof point.documentJson === "string";
}

function isStoredHistoryRecord(raw: unknown): raw is StoredHistoryRecord {
  if (!raw || typeof raw !== "object") return false;
  const record = raw as Partial<StoredHistoryRecord>;
  return (
    record.schemaVersion === DOCUMENT_HISTORY_SCHEMA_VERSION &&
    typeof record.historyKey === "string" &&
    typeof record.projectId === "string" &&
    typeof record.storageRevision === "number" &&
    Number.isSafeInteger(record.storageRevision) &&
    record.storageRevision >= 1 &&
    typeof record.updatedAt === "string" &&
    Array.isArray(record.past) &&
    record.past.every(isStoredHistoryEntry) &&
    Array.isArray(record.future) &&
    record.future.every(isStoredHistoryEntry) &&
    (record.namedPoints === undefined ||
      (Array.isArray(record.namedPoints) && record.namedPoints.every(isStoredNamedPointRecord)))
  );
}

export interface DeserializedHistoryRecord {
  history: DocumentHistorySnapshot;
  namedPoints: NamedPointSnapshot[];
}

/**
 * Decode saved history and named points only when the record version and cursor
 * match the stored document. Missing, corrupt, future-version, or mismatched
 * records are ignored so the document still opens safely.
 */
export function deserializeHistoryRecord(
  raw: unknown,
  projectId: string,
  storageRevision: number,
  maxEntries: number,
  maxNamedPoints: number = DEFAULT_MAX_NAMED_POINTS,
): DeserializedHistoryRecord | null {
  if (!isStoredHistoryRecord(raw)) return null;
  if (
    raw.historyKey !== raw.projectId ||
    raw.projectId !== projectId ||
    raw.storageRevision !== storageRevision
  ) {
    return null;
  }
  const limit = Number.isInteger(maxEntries) && maxEntries >= 0 ? maxEntries : 0;
  const pointLimit = Number.isInteger(maxNamedPoints) && maxNamedPoints >= 0 ? maxNamedPoints : 0;
  if (limit === 0 && pointLimit === 0) return null;

  const decode = (entries: StoredHistoryEntry[]): DocumentHistoryEntry[] | null => {
    const decodedEntries: DocumentHistoryEntry[] = [];
    const retained = limit === 0 ? [] : entries.slice(-limit);
    for (const entry of retained) {
      const decoded = deserializeAndValidateDocument(entry.documentJson, projectId);
      if (!decoded.ok) return null;
      const document = decoded.value.document;
      if (document.manifest.revision !== entry.targetRevision) return null;
      decodedEntries.push({
        document,
        target_revision: entry.targetRevision,
        changed_ids: entry.changedIds.map((id) => ({ value: id.value })),
        ...(entry.idempotencyKey !== null ? { idempotency_key: entry.idempotencyKey } : {}),
      });
    }
    return decodedEntries;
  };

  const past = decode(raw.past);
  if (!past) return null;
  const future = decode(raw.future);
  if (!future) return null;

  const decodedPoints: NamedPointSnapshot[] = [];
  const rawPoints = raw.namedPoints ?? [];
  const retainedPoints = pointLimit === 0 ? [] : rawPoints.slice(-pointLimit);
  for (const point of retainedPoints) {
    const decoded = deserializeAndValidateDocument(point.documentJson, projectId);
    if (!decoded.ok) return null;
    const document = decoded.value.document;
    if (document.manifest.revision !== point.revision) return null;
    decodedPoints.push({
      id: point.pointId,
      name: point.name.trim(),
      revision: point.revision,
      document,
      createdAt: point.createdAt,
    });
  }

  return { history: { past, future }, namedPoints: decodedPoints };
}

export function deserializeDocumentHistory(
  raw: unknown,
  projectId: string,
  storageRevision: number,
  maxEntries: number,
  maxNamedPoints: number = DEFAULT_MAX_NAMED_POINTS,
): DocumentHistorySnapshot | null {
  return deserializeHistoryRecord(
    raw,
    projectId,
    storageRevision,
    maxEntries,
    maxNamedPoints,
  )?.history ?? null;
}
