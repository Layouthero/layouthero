// D21: the project brief lives in the project (IndexedDB `briefs` store), not in localStorage.
// This module loads it for the Plan route and performs the one-time move from the
// legacy `layouthero.brief.<projectId>` localStorage key.

import { BRIEF_SCHEMA, createEmptyBrief, isBriefDocument, type BriefDocument } from "@layouthero/core";
import type { StorageError, StorageResult, StoredBriefRecord } from "./types.ts";

export const LEGACY_BRIEF_STORAGE_PREFIX = "layouthero.brief.";

export function legacyBriefStorageKey(projectId: string): string {
  return `${LEGACY_BRIEF_STORAGE_PREFIX}${projectId}`;
}

/** The part of a project session the brief needs; satisfied by ProjectStorageSession. */
export interface BriefStorage {
  loadBrief(): Promise<StorageResult<StoredBriefRecord | null>>;
  saveBrief(brief: unknown, expectedRevision?: number | null): Promise<StorageResult<StoredBriefRecord>>;
}

export type BriefLoadNotice =
  /** localStorage held a brief that is not valid JSON or not a brief; the key was kept untouched. */
  | { kind: "legacy-invalid" }
  /** Moving the localStorage brief into the project failed; the key was kept and the error shows as save error. */
  | { kind: "legacy-move-failed"; error: StorageError }
  /** The stored brief has a schema this build does not know. It is kept as is and not editable here. */
  | { kind: "unsupported-schema"; schema: string };

export interface LoadedBrief {
  /** Brief to edit. For an unsupported schema this is an empty placeholder that is never saved. */
  brief: BriefDocument;
  /** Revision of the stored record, `null` when nothing is stored yet. */
  revision: number | null;
  /** True when the stored brief must not be overwritten (newer schema). */
  readOnly: boolean;
  notice: BriefLoadNotice | null;
}

function readLegacy(projectId: string, storage: Storage | null): { raw: string | null } {
  if (!storage) return { raw: null };
  try {
    return { raw: storage.getItem(legacyBriefStorageKey(projectId)) };
  } catch {
    return { raw: null };
  }
}

function loadedFromRecord(
  record: StoredBriefRecord,
  title: string,
  storage?: Storage | null,
  legacyProjectId?: string,
): StorageResult<LoadedBrief> {
  if (storage && legacyProjectId !== undefined) {
    try {
      storage.removeItem(legacyBriefStorageKey(legacyProjectId));
    } catch {
      // A leftover key is ignored once the project holds a brief.
    }
  }
  if (record.briefSchema === BRIEF_SCHEMA && isBriefDocument(record.brief)) {
    return { ok: true, value: { brief: record.brief, revision: record.revision, readOnly: false, notice: null } };
  }
  return {
    ok: true,
    value: {
      brief: createEmptyBrief(title),
      revision: record.revision,
      readOnly: true,
      notice: { kind: "unsupported-schema", schema: record.briefSchema },
    },
  };
}

/**
 * Load the brief of a project. Order: stored brief wins; otherwise a valid legacy
 * localStorage brief is written into the project and its key removed only after the
 * write succeeded; otherwise a new empty brief. An invalid legacy value keeps its key.
 */
export async function loadProjectBrief(
  session: BriefStorage,
  projectId: string,
  title: string,
  storage: Storage | null = typeof window === "undefined" ? null : window.localStorage,
): Promise<StorageResult<LoadedBrief>> {
  const stored = await session.loadBrief();
  if (!stored.ok) return stored;
  if (stored.value) return loadedFromRecord(stored.value, title);

  const legacy = readLegacy(projectId, storage);
  if (legacy.raw === null || legacy.raw === "") {
    return { ok: true, value: { brief: createEmptyBrief(title), revision: null, readOnly: false, notice: null } };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(legacy.raw);
  } catch {
    parsed = undefined;
  }
  if (!isBriefDocument(parsed)) {
    return {
      ok: true,
      value: {
        brief: createEmptyBrief(title),
        revision: null,
        readOnly: false,
        notice: { kind: "legacy-invalid" },
      },
    };
  }
  const written = await session.saveBrief(parsed, null);
  if (!written.ok && (written.error.code === "REVISION_CONFLICT" || written.error.code === "TAB_CONFLICT")) {
    // Another load (a remount, a second tab) moved the same brief first. Its copy is the project's brief now.
    const again = await session.loadBrief();
    if (again.ok && again.value) return loadedFromRecord(again.value, title, storage, projectId);
  }
  if (!written.ok) {
    return {
      ok: true,
      value: {
        brief: parsed,
        revision: null,
        readOnly: false,
        notice: { kind: "legacy-move-failed", error: written.error },
      },
    };
  }
  try {
    storage?.removeItem(legacyBriefStorageKey(projectId));
  } catch {
    // The brief is safely in the project; a leftover key is ignored from now on.
  }
  return { ok: true, value: { brief: parsed, revision: written.value.revision, readOnly: false, notice: null } };
}
