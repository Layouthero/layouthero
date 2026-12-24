import {
  PROJECT_META_RECORD_SCHEMA_VERSION,
  type ProjectFolder,
  type ProjectLibraryMeta,
  type StoredProjectMetaRecord,
} from "./types.ts";

/** UX03 library metadata helpers: pure, shared by the IndexedDB and the temporary repository. */

export const STORE_PROJECT_META = "projectMeta";
export const STORE_FOLDERS = "folders";

export const MAX_FOLDER_NAME_LENGTH = 64;

/**
 * Where the pre-v8 app recorded when a project was last visited: the per-device "last context"
 * preference (`updatedAt` in ms). Duplicated as a string so the storage layer does not import the
 * editor; a test pins it to LAST_CONTEXT_STORAGE_KEY.
 */
export const LEGACY_LAST_CONTEXT_KEY = "layouthero:last-context-v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads the legacy last-visit time of every project from localStorage. Never throws. */
export function readLegacyLastOpened(
  storage: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage,
): Map<string, string> {
  const result = new Map<string, string>();
  if (!storage) return result;
  try {
    const raw = storage.getItem(LEGACY_LAST_CONTEXT_KEY);
    if (!raw) return result;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return result;
    for (const [projectId, value] of Object.entries(parsed)) {
      if (!isRecord(value)) continue;
      const at = value.updatedAt;
      if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) continue;
      const date = new Date(at);
      if (Number.isNaN(date.getTime())) continue;
      result.set(projectId, date.toISOString());
    }
  } catch {
    // Unavailable or corrupt storage: fall back to updatedAt.
  }
  return result;
}

/** The v8 default for one existing project: not starred, no folder, last visit from old data or updatedAt. */
export function initialMetaRecord(
  project: { projectId: string; updatedAt: string },
  legacyLastOpened: ReadonlyMap<string, string>,
): StoredProjectMetaRecord {
  return {
    schemaVersion: PROJECT_META_RECORD_SCHEMA_VERSION,
    projectId: project.projectId,
    starred: false,
    folderId: null,
    lastOpenedAt: legacyLastOpened.get(project.projectId) ?? project.updatedAt,
  };
}

export function isValidMetaRecord(raw: unknown): raw is StoredProjectMetaRecord {
  if (!isRecord(raw)) return false;
  return (
    raw.schemaVersion === PROJECT_META_RECORD_SCHEMA_VERSION &&
    typeof raw.projectId === "string" &&
    typeof raw.starred === "boolean" &&
    (raw.folderId === null || typeof raw.folderId === "string") &&
    typeof raw.lastOpenedAt === "string"
  );
}

export function isValidFolderRecord(raw: unknown): raw is ProjectFolder {
  if (!isRecord(raw)) return false;
  return (
    typeof raw.id === "string" &&
    typeof raw.name === "string" &&
    typeof raw.createdAt === "string" &&
    typeof raw.order === "number" &&
    Number.isFinite(raw.order)
  );
}

/**
 * Library fields of a project. A missing or unreadable row, and a row pointing at a folder that no
 * longer exists, resolve to the defaults so a project is never hidden by bad metadata.
 */
export function resolveProjectMeta(
  project: { projectId: string; updatedAt: string },
  row: StoredProjectMetaRecord | undefined,
  folderIds: ReadonlySet<string>,
): ProjectLibraryMeta {
  if (!row) return { starred: false, folderId: null, lastOpenedAt: project.updatedAt };
  return {
    starred: row.starred,
    folderId: row.folderId !== null && folderIds.has(row.folderId) ? row.folderId : null,
    lastOpenedAt: row.lastOpenedAt,
  };
}

export type FolderNameCheck =
  | { ok: true; name: string }
  | { ok: false; reason: "empty" | "too-long" | "taken" };

export function normalizeFolderName(name: string): string {
  return name.normalize("NFKC").toLowerCase().trim();
}

/** Trimmed, 1..64 characters, unique among the other folders (case-insensitive). */
export function checkFolderName(
  raw: string,
  folders: readonly ProjectFolder[],
  ignoreId: string | null = null,
): FolderNameCheck {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length === 0) return { ok: false, reason: "empty" };
  if (name.length > MAX_FOLDER_NAME_LENGTH) return { ok: false, reason: "too-long" };
  const key = normalizeFolderName(name);
  if (folders.some((folder) => folder.id !== ignoreId && normalizeFolderName(folder.name) === key)) {
    return { ok: false, reason: "taken" };
  }
  return { ok: true, name };
}

export function sortFolders(folders: readonly ProjectFolder[]): ProjectFolder[] {
  return [...folders].sort(
    (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function nextFolderOrder(folders: readonly ProjectFolder[]): number {
  return folders.reduce((max, folder) => Math.max(max, folder.order), -1) + 1;
}
