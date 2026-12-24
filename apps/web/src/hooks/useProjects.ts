import * as React from "react";
import type { ArtworkTheme, BriefDocument, Document } from "@layouthero/core";
import {
  MAX_RECOVERY_BUNDLE_BYTES,
  StorageError,
  createCheckpointRepository,
  type DuplicateProjectResult,
  type IndexedDbCheckpointRepository,
  type LoadedProject,
  type ProjectAssetDraft,
  type ProjectFolder,
  type ProjectLibrarySnapshot,
  type DeleteFolderResult,
  type ProjectSummary,
  type RestoreProjectResult,
  type TrashedProjectSummary,
  type UpdateProjectSettingsInput,
} from "../storage/index.ts";
import { MAX_ARCHIVE_FILE_BYTES } from "../storage/assets.ts";
import { forgetAiProject } from "../ai/aiMemory.ts";
import { forgetProjectRecords } from "../projects/forgetProjectRecords.ts";
import { translateNow } from "../i18n/index.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";

export type ProjectsStatus = "idle" | "saving";

/** What an archive import produced: where to open it and what the importer reports (UX01 diagnostics). */
export interface ImportedArchive {
  projectId: string;
  title: string;
  /** First page of the imported document, the Design landing page. Null when the document has no page. */
  pageId: string | null;
  /** Format migration steps applied to an older archive; empty when none. */
  migrations: string[];
  /** The archive brief has a newer schema: kept as is, not interpreted. */
  briefUnsupported: boolean;
}

export interface ProjectsActions {
  summaries: ProjectSummary[];
  trash: TrashedProjectSummary[];
  /** Library metadata (star, folder, last opened) and folders; null until first loaded or when it failed to load. */
  library: ProjectLibrarySnapshot | null;
  loading: boolean;
  /** True once the list has been read. An empty list before that says nothing about the projects. */
  listRead: boolean;
  status: ProjectsStatus;
  error: string | null;
  /** UX03 library actions. They refresh only the library, never the whole list (no reload flash, focus stays). */
  setStarred: (projectId: string, starred: boolean) => Promise<boolean>;
  moveToFolder: (projectId: string, folderId: string | null) => Promise<boolean>;
  createFolder: (name: string) => Promise<ProjectFolder | null>;
  renameFolder: (folderId: string, name: string) => Promise<ProjectFolder | null>;
  deleteFolder: (folderId: string) => Promise<DeleteFolderResult | null>;
  createProject: (
    title: string,
    initialDocument?: Document,
    initialAssets?: readonly ProjectAssetDraft[],
  ) => Promise<string | null>;
  /** Same as createProject, but also returns the first page so callers can open Design on it. */
  createProjectWithPage: (
    title: string,
    initialDocument?: Document,
    initialAssets?: readonly ProjectAssetDraft[],
    initialBrief?: BriefDocument | null,
  ) => Promise<{ projectId: string; pageId: string | null } | null>;
  openProject: (projectId: string) => Promise<LoadedProject | null>;
  renameProject: (projectId: string, expectedRevision: number, title: string) => Promise<boolean>;
  updateProjectSettings: (
    projectId: string,
    expectedRevision: number,
    settings: Pick<UpdateProjectSettingsInput, "title" | "artworkTheme">,
  ) => Promise<LoadedProject | null>;
  duplicateProject: (
    projectId: string,
    expectedRevision: number,
    title?: string,
  ) => Promise<DuplicateProjectResult | null>;
  deleteProject: (projectId: string, expectedRevision: number) => Promise<boolean>;
  moveProjectToTrash: (projectId: string, expectedRevision: number) => Promise<boolean>;
  restoreFromTrash: (
    projectId: string,
    expectedTrashRevision: number,
  ) => Promise<RestoreProjectResult | null>;
  deleteTrashedProject: (projectId: string, expectedTrashRevision: number) => Promise<boolean>;
  restoreCopy: (file: File) => Promise<boolean>;
  importArchive: (file: File) => Promise<ImportedArchive | null>;
  /** Original file bytes preserved when an import was refused as a newer format (RS09). */
  preservedOriginal: { fileName: string; bytes: Uint8Array; message: string } | null;
  clearPreservedOriginal: () => void;
  /** Puts the message away, together with the file that it offers to keep. */
  clearError: () => void;
  exportRecoveryJson: (projectId: string) => Promise<string | null>;
  refresh: () => Promise<void>;
}

function userMessage(error: unknown): string {
  if (error instanceof StorageError) return storageErrorMessage(error);
  return translateNow("projects.err.wystapilNieoczekiwanyBlad");
}

export function useProjects({
  repository,
}: { repository?: IndexedDbCheckpointRepository } = {}): ProjectsActions {
  const repo = React.useMemo<IndexedDbCheckpointRepository>(
    () => repository ?? createCheckpointRepository(),
    [repository],
  );

  const [summaries, setSummaries] = React.useState<ProjectSummary[]>([]);
  const [trash, setTrash] = React.useState<TrashedProjectSummary[]>([]);
  const [library, setLibrary] = React.useState<ProjectLibrarySnapshot | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [listRead, setListRead] = React.useState(false);
  const [status, setStatus] = React.useState<ProjectsStatus>("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [preservedOriginal, setPreservedOriginal] = React.useState<{
    fileName: string;
    bytes: Uint8Array;
    message: string;
  } | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, trashRes] = await Promise.all([repo.listProjects(), repo.listTrash()]);
      if (!res.ok) {
        throw res.error;
      }
      if (!trashRes.ok) {
        throw trashRes.error;
      }
      setSummaries(res.value);
      setListRead(true);
      setTrash(trashRes.value);
      // The library is organisation only: if it cannot be read the projects stay listed with the
      // defaults (no star, no folder), and the failure is reported in the same banner.
      const libraryRes = await repo.listLibrary();
      if (libraryRes.ok) setLibrary(libraryRes.value);
      else {
        setLibrary(null);
        setError(userMessage(libraryRes.error));
      }
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setLoading(false);
    }
  }, [repo]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const reloadLibrary = React.useCallback(async () => {
    const res = await repo.listLibrary();
    if (res.ok) setLibrary(res.value);
    else setError(userMessage(res.error));
  }, [repo]);

  /** Runs a library write; on success refreshes the library, on failure shows the storage message. */
  const libraryWrite = React.useCallback(
    async <T,>(write: () => Promise<{ ok: true; value: T } | { ok: false; error: StorageError }>): Promise<T | null> => {
      setError(null);
      try {
        const res = await write();
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        await reloadLibrary();
        return res.value;
      } catch (err) {
        setError(userMessage(err));
        return null;
      }
    },
    [reloadLibrary],
  );

  const setStarred = React.useCallback(
    async (projectId: string, starred: boolean) =>
      (await libraryWrite(() => repo.setProjectStarred(projectId, starred))) !== null,
    [repo, libraryWrite],
  );
  const moveToFolder = React.useCallback(
    async (projectId: string, folderId: string | null) =>
      (await libraryWrite(() => repo.setProjectFolder(projectId, folderId))) !== null,
    [repo, libraryWrite],
  );
  const createFolder = React.useCallback(
    (name: string) => libraryWrite(() => repo.createFolder(name)),
    [repo, libraryWrite],
  );
  const renameFolder = React.useCallback(
    (folderId: string, name: string) => libraryWrite(() => repo.renameFolder(folderId, name)),
    [repo, libraryWrite],
  );
  const deleteFolder = React.useCallback(
    (folderId: string) => libraryWrite(() => repo.deleteFolder(folderId)),
    [repo, libraryWrite],
  );

  const createProjectWithPage = React.useCallback(
    async (
      title: string,
      initialDocument?: Document,
      initialAssets?: readonly ProjectAssetDraft[],
      initialBrief?: BriefDocument | null,
    ): Promise<{ projectId: string; pageId: string | null } | null> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.createProject({ title, initialDocument, initialAssets, ...(initialBrief ? { initialBrief } : {}) });
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        await load();
        return {
          projectId: res.value.projectId,
          pageId: res.value.document.manifest.pages[0]?.id.value ?? null,
        };
      } catch (err) {
        setError(userMessage(err));
        return null;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const createProject = React.useCallback(
    async (
      title: string,
      initialDocument?: Document,
      initialAssets?: readonly ProjectAssetDraft[],
    ): Promise<string | null> =>
      (await createProjectWithPage(title, initialDocument, initialAssets))?.projectId ?? null,
    [createProjectWithPage],
  );

  const openProject = React.useCallback(
    async (projectId: string): Promise<LoadedProject | null> => {
      setError(null);
      try {
        const res = await repo.open(projectId);
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        return res.value;
      } catch (err) {
        setError(userMessage(err));
        return null;
      }
    },
    [repo],
  );

  const renameProject = React.useCallback(
    async (projectId: string, expectedRevision: number, title: string): Promise<boolean> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.renameProject({ projectId, expectedRevision, title });
        if (!res.ok) {
          setError(userMessage(res.error));
          return false;
        }
        await load();
        return true;
      } catch (err) {
        setError(userMessage(err));
        return false;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const updateProjectSettings = React.useCallback(
    async (
      projectId: string,
      expectedRevision: number,
      settings: { title?: string; artworkTheme?: ArtworkTheme },
    ): Promise<LoadedProject | null> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.updateProjectSettings({
          projectId,
          expectedRevision,
          ...(settings.title !== undefined ? { title: settings.title } : {}),
          ...(settings.artworkTheme !== undefined
            ? { artworkTheme: settings.artworkTheme }
            : {}),
        });
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        await load();
        return res.value;
      } catch (err) {
        setError(userMessage(err));
        return null;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const duplicateProject = React.useCallback(
    async (
      projectId: string,
      expectedRevision: number,
      title?: string,
    ): Promise<DuplicateProjectResult | null> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.duplicateProject({
          projectId,
          expectedRevision,
          ...(title !== undefined ? { newTitle: title } : {}),
        });
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        await load();
        return res.value;
      } catch (err) {
        setError(userMessage(err));
        return null;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const deleteProject = React.useCallback(
    async (projectId: string, expectedRevision: number): Promise<boolean> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.deleteProject({ projectId, expectedRevision });
        if (!res.ok) {
          setError(userMessage(res.error));
          return false;
        }
        forgetAiProject(projectId);
        forgetProjectRecords(projectId);
        await load();
        return true;
      } catch (err) {
        setError(userMessage(err));
        return false;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const moveProjectToTrash = React.useCallback(
    async (projectId: string, expectedRevision: number): Promise<boolean> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.moveProjectToTrash({ projectId, expectedRevision });
        if (!res.ok) {
          setError(userMessage(res.error));
          return false;
        }
        await load();
        return true;
      } catch (err) {
        setError(userMessage(err));
        return false;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const restoreFromTrash = React.useCallback(
    async (
      projectId: string,
      expectedTrashRevision: number,
    ): Promise<RestoreProjectResult | null> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.restoreProjectFromTrash({
          projectId,
          expectedTrashRevision,
        });
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        await load();
        return res.value;
      } catch (err) {
        setError(userMessage(err));
        return null;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const deleteTrashedProject = React.useCallback(
    async (projectId: string, expectedTrashRevision: number): Promise<boolean> => {
      setStatus("saving");
      setError(null);
      try {
        const res = await repo.deleteTrashedProject({ projectId, expectedTrashRevision });
        if (!res.ok) {
          setError(userMessage(res.error));
          return false;
        }
        forgetAiProject(projectId);
        forgetProjectRecords(projectId);
        await load();
        return true;
      } catch (err) {
        setError(userMessage(err));
        return false;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const clearPreservedOriginal = React.useCallback(() => {
    setPreservedOriginal(null);
  }, []);

  const clearError = React.useCallback(() => {
    setError(null);
    setPreservedOriginal(null);
  }, []);

  const restoreCopy = React.useCallback(async (file: File): Promise<boolean> => {
    setStatus("saving");
    setError(null);
    setPreservedOriginal(null);
    try {
      if (file.size > MAX_RECOVERY_BUNDLE_BYTES) {
        setError(translateNow("projects.err.plikKopiiJestZaDuzy"));
        return false;
      }
      const result = await repo.importRecovery({
        bundleOrJson: await file.text(),
        mode: "save_as_new",
        newProjectId: crypto.randomUUID(),
        newDocumentId: crypto.randomUUID(),
      });
      if (!result.ok) throw result.error;
      await load();
      return true;
    } catch (err) {
      setError(translateNow("projects.err.nieUdaloSieOdtworzycKopii") + userMessage(err));
      return false;
    } finally {
      setStatus("idle");
    }
  }, [repo, load]);

  const importArchive = React.useCallback(
    async (file: File): Promise<ImportedArchive | null> => {
      setStatus("saving");
      setError(null);
      setPreservedOriginal(null);
      try {
        if (file.size > MAX_ARCHIVE_FILE_BYTES) {
          setError(translateNow("projects.err.plikArchiwumLhprojJestZa"));
          return null;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const result = await repo.importProjectArchive({ bytes });
        if (!result.ok) {
          const message = result.error.code === "VALIDATION" ? translateNow("projects.err.notAProject", { file: file.name }) : userMessage(result.error);
          if (result.error.code === "UNSUPPORTED_NEWER_FORMAT") {
            setPreservedOriginal({
              fileName: file.name || "archive.lhproj",
              bytes,
              message,
            });
          }
          setError(message);
          return null;
        }
        await load();
        return {
          projectId: result.value.projectId,
          title: result.value.title,
          pageId: result.value.document.manifest.pages[0]?.id.value ?? null,
          migrations: result.value.archiveMigrations ?? [],
          briefUnsupported: result.value.briefImport?.supported === false,
        };
      } catch (err) {
        setError(userMessage(err));
        return null;
      } finally {
        setStatus("idle");
      }
    },
    [repo, load],
  );

  const exportRecoveryJson = React.useCallback(
    async (projectId: string): Promise<string | null> => {
      setError(null);
      try {
        const res = await repo.exportBackup({ projectId });
        if (!res.ok) {
          setError(userMessage(res.error));
          return null;
        }
        return res.value.json;
      } catch (err) {
        setError(userMessage(err));
        return null;
      }
    },
    [repo],
  );

  return {
    summaries,
    trash,
    library,
    loading,
    listRead,
    status,
    error,
    setStarred,
    moveToFolder,
    createFolder,
    renameFolder,
    deleteFolder,
    createProject,
    createProjectWithPage,
    openProject,
    renameProject,
    updateProjectSettings,
    duplicateProject,
    deleteProject,
    moveProjectToTrash,
    restoreFromTrash,
    deleteTrashedProject,
    restoreCopy,
    importArchive,
    preservedOriginal,
    clearPreservedOriginal,
    clearError,
    exportRecoveryJson,
    refresh: load,
  };
}

export { type LoadedProject };
