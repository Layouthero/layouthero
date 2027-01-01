import { saveFile } from "../support/saveFile.ts";
import { OnboardingHints } from "../components/OnboardingHints";
import { buildProjectsCommands, formatShortcut, type EditorCommand } from "../editor/commands";
import { createKeyDispatcher } from "../editor/keyDispatch.ts";
import { useKeymap } from "../preferences.ts";
import { SidebarSectionsContext } from "../components/shellSlots.ts";
import { LibraryPlaces, LibrarySidebar, PROJECT_DRAG_TYPE, focusLibraryControl, viewHref } from "../projects/LibrarySidebar";
import { MoveToFolderDialog } from "../projects/MoveToFolderDialog";
import { MoveSectionDialog } from "../projects/MoveSectionDialog.tsx";
import {
  ALL_VIEW,
  RECENT_LIMIT,
  folderCounts,
  mergeLibrary,
  parseLayout,
  parseView,
  serializeLayout,
  starredProjects,
  visibleProjects,
  type LibraryProject,
  type ProjectLayout,
  type ProjectView,
} from "../projects/projectLibrary";
import * as React from "react";
import { ArrowUpDown, Check, CopyPlus, Download, Ellipsis, FileArchive, FileOutput, FilePlus2, Folder, FolderInput, LayoutGrid, List, Plus, RotateCcw, Search, Settings, Star, TextCursorInput, Trash2, Upload, X } from "lucide-react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { addOn } from "../extension/addOn.ts";
import { Button } from "../components/Button";
import { Drawer } from "../components/Drawer";
import { StatePanel } from "../components/StatePanel";
import { useProjects } from "../hooks/useProjects";
import { formatWhen } from "../i18n/format.ts";
import { formatDateShort } from "./projects/formatDateShort";
import { ProjectThumbnail } from "../projects/ProjectThumbnail";
import { PROJECT_SORT_OPTIONS, type ProjectSortMode } from "../projects/projectList";
import { projectThumbnailKey, useProjectThumbnails, type ThumbnailRepository } from "../projects/useProjectThumbnails";
import { offerProjectCopies } from "../projects/projectCopies.ts";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { useNearViewport } from "../projects/useNearViewport";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
  type ProjectFolder,
  type TrashedProjectSummary,
} from "../storage/index.ts";
import type { RustRenderer } from "@layouthero/renderer";
import { effectiveArtworkTheme, type ArtworkTheme } from "@layouthero/core";
import { START_FRAME_NAMES, StarterTemplatePicker, type StarterSelection } from "../components/StarterTemplatePicker";
import { documentWithStartFrame, isStartFrame } from "../kits/blankStart.ts";
import { exampleBrief } from "../kits/exampleBrief.ts";
import { getStarterKit, instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits";
import { useStorageCapabilityState } from "../components/StorageCompatibilityBanner.tsx";
import { editingGate } from "../storage/storageCapabilityStore.ts";
import { isTemporaryModeEnabled } from "../storage/temporaryMode.ts";
import { onePiece, useI18n } from "../i18n/index.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Menu, type MenuItem } from "../components/Menu.tsx";
import { TwoLineName } from "../components/TwoLineName.tsx";

export const Projects: React.FC<{
  repository?: IndexedDbCheckpointRepository;
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
}> = ({ repository, loadRenderer }) => {
  const { locale, t } = useI18n();
  const thumbnailRepository = React.useMemo(
    () => repository ?? createCheckpointRepository(),
    [repository],
  );
  const {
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
    openProject,
    renameProject,
    updateProjectSettings,
    duplicateProject,
    moveProjectToTrash,
    restoreFromTrash,
    deleteTrashedProject,
    restoreCopy,
    importArchive,
    preservedOriginal,
    clearPreservedOriginal,
    clearError,
    exportRecoveryJson,
    refresh,
  } = useProjects({ repository: thumbnailRepository });

  const [renameOpen, setRenameOpen] = React.useState<string | null>(null);
  const [renameTitle, setRenameTitle] = React.useState("");
  const [renamePendingId, setRenamePendingId] = React.useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = React.useState<{
    projectId: string;
    expectedRevision: number;
    originalTitle: string;
    originalTheme: ArtworkTheme;
  } | null>(null);
  const [settingsTitle, setSettingsTitle] = React.useState("");
  const [settingsTheme, setSettingsTheme] = React.useState<ArtworkTheme>("light");
  const [settingsPending, setSettingsPending] = React.useState(false);
  const closeSettings = React.useCallback(() => {
    setSettingsOpen(null);
  }, []);
  const [duplicateOpen, setDuplicateOpen] = React.useState<string | null>(null);
  const [duplicateTitle, setDuplicateTitle] = React.useState("");
  const [duplicatePendingId, setDuplicatePendingId] = React.useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = React.useState<string | null>(null);
  const [trashDeleteOpen, setTrashDeleteOpen] = React.useState<string | null>(null);
  // A notice handed over by the "project not found" recovery (restored copy).
  const navigate = useNavigate();
  const handed = useLocation().state as { notice?: unknown; info?: boolean } | null;
  const handedNotice = handed?.notice;
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = React.useState<string | null>(typeof handedNotice === "string" ? handedNotice : null);
  const recoveryInput = React.useRef<HTMLInputElement>(null);
  const archiveInput = React.useRef<HTMLInputElement>(null);
  // Which kind of file was not taken: the message then leads to another one. Every other message has no such way on.
  const [refused, setRefused] = React.useState<"archive" | "copy" | null>(null);
  React.useEffect(() => {
    if (!error) setRefused(null);
  }, [error]);
  // The notice about a project just moved to the bin takes it back, and leads to the bin.
  const [trashedNotice, setTrashedNotice] = React.useState<{ text: string; projectId: string } | null>(null);
  const [exporting, setExporting] = React.useState<string | null>(null);
  const [sortMode, setSortMode] = React.useState<ProjectSortMode>("updated-desc");

  const location = useLocation();
  // UX03: the search text (?q=) and the selected section (?view=) live in the URL, so a view can be linked.
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const requestedView = parseView(searchParams.get("view"));
  // Tiles or rows (?layout=rows); a view of the same list, so search, section and sort are shared.
  const layout = parseLayout(searchParams.get("layout"));
  const setLayout = React.useCallback(
    (next: ProjectLayout) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          const value = serializeLayout(next);
          if (value === null) params.delete("layout");
          else params.set("layout", value);
          return params;
        },
        { state: location.state },
      );
    },
    [setSearchParams, location.state],
  );
  // The box edits a local draft (typing never waits for the router) and mirrors it into ?q= with
  // replace. A link, Back or Forward (anything but our own replace) loads ?q= into the draft.
  const [searchQuery, setSearchDraft] = React.useState(urlQuery);
  const navigationType = useNavigationType();
  // Told apart while rendering: an effect can run after the first letters are typed, and would take them away.
  const [seenLocation, setSeenLocation] = React.useState(location.key);
  if (seenLocation !== location.key) {
    setSeenLocation(location.key);
    if (navigationType !== "REPLACE") setSearchDraft(urlQuery);
  }
  const setSearchQuery = React.useCallback(
    (next: string) => {
      setSearchDraft(next);
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next.length > 0) params.set("q", next);
          else params.delete("q");
          return params;
        },
        { replace: true, state: location.state },
      );
    },
    [setSearchParams, location.state],
  );
  const setView = React.useCallback(
    (next: ProjectView) => {
      setSearchDraft("");
      navigate(viewHref(next, layout), { replace: true });
    },
    [navigate, layout],
  );
  const libraryProjects = React.useMemo(() => mergeLibrary(summaries, library), [summaries, library]);
  const folders = React.useMemo(() => library?.folders ?? [], [library]);
  const counts = React.useMemo(() => folderCounts(libraryProjects, folders), [libraryProjects, folders]);
  // A link to a folder that no longer exists falls back to all projects (once folders are known).
  const view: ProjectView =
    requestedView.kind === "folder" && !loading && !folders.some((folder) => folder.id === requestedView.folderId)
      ? ALL_VIEW
      : requestedView;
  const activeFolder = view.kind === "folder" ? folders.find((folder) => folder.id === view.folderId) ?? null : null;
  const viewTitle =
    view.kind === "recent"
      ? t("projects.library.recent")
      : view.kind === "starred"
        ? t("projects.library.starred")
        : view.kind === "trash"
          ? t("projects.trash.short")
          : activeFolder
            ? onePiece(activeFolder.name)
            : t("nav.allProjects");
  const displayedProjects = React.useMemo(
    () => visibleProjects(libraryProjects, view, searchQuery, sortMode),
    [libraryProjects, searchQuery, sortMode, view.kind, view.kind === "folder" ? view.folderId : null],
  );
  // Thumbnails render lazily: only cards near the viewport are handed to the renderer, one at a time.
  const { near, observe } = useNearViewport();
  const nearProjects = React.useMemo(
    () => displayedProjects.filter((summary) => near.has(summary.projectId)),
    [displayedProjects, near],
  );
  // The bin keeps its projects apart, so their pictures are read from there.
  const binReader = React.useMemo<ThumbnailRepository>(
    () => ({
      open: (projectId) => thumbnailRepository.readTrashedProject(projectId),
      listProjectAssets: async (projectId) => {
        const read = await thumbnailRepository.readTrashedProject(projectId);
        return read.ok ? { ok: true, value: { assets: read.value.assets, rejected: [] } } : read;
      },
    }),
    [thumbnailRepository],
  );
  const nearTrash = React.useMemo(
    () => trash.filter((item) => near.has(item.projectId)).map((item) => ({ ...item, revision: item.storageRevision })),
    [trash, near],
  );
  const thumbnails = useProjectThumbnails({
    repository: view.kind === "trash" ? binReader : thumbnailRepository,
    summaries: view.kind === "trash" ? nearTrash : nearProjects,
    loadRenderer,
  });
  const trimmedQuery = searchQuery.trim();
  const storageGate = editingGate(useStorageCapabilityState());
  const temporaryMode = isTemporaryModeEnabled();

  const summaryFor = (projectId: string) => summaries.find((s) => s.projectId === projectId);
  const trashFor = (projectId: string) => trash.find((item) => item.projectId === projectId);

  // --- UX03 library: stars, folders, moving, announcements -------------------------------------
  const [announcement, setAnnouncement] = React.useState("");
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const [dropFolderId, setDropFolderId] = React.useState<string | null>(null);
  const [movingId, setMovingId] = React.useState<string | null>(null);
  const [movingSectionFrom, setMovingSectionFrom] = React.useState<string | null>(null);
  const [folderToDelete, setFolderToDelete] = React.useState<ProjectFolder | null>(null);
  const libraryBusy = storageGate !== "ready" || status === "saving";
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const sidebarSlots = React.useContext(SidebarSectionsContext);
  const folderName = (folderId: string | null) => folders.find((folder) => folder.id === folderId)?.name ?? null;

  const toggleStar = async (project: LibraryProject) => {
    const next = !project.starred;
    const ok = await setStarred(project.projectId, next);
    if (ok) setAnnouncement(t(next ? "projects.library.starredOn" : "projects.library.starredOff", { title: project.title }));
  };

  const handleMove = async (projectId: string, folderId: string | null) => {
    const project = libraryProjects.find((item) => item.projectId === projectId);
    if (!project) return;
    setMovingId(null);
    if (project.folderId === folderId) return;
    const ok = await moveToFolder(projectId, folderId);
    if (!ok) return;
    const target = folderName(folderId);
    setAnnouncement(
      target === null
        ? t("projects.library.movedOut", { title: project.title })
        : t("projects.library.moved", { title: project.title, folder: target }),
    );
  };

  const handleCreateFolder = async (name: string) => {
    const folder = await createFolder(name);
    if (folder) setAnnouncement(t("projects.library.folderCreated", { name: folder.name }));
    return folder;
  };

  const handleRenameFolder = async (folderId: string, name: string) => {
    const folder = await renameFolder(folderId, name);
    if (folder) setAnnouncement(t("projects.library.folderRenamed", { name: folder.name }));
    return folder;
  };

  const handleDeleteFolderConfirm = async () => {
    const folder = folderToDelete;
    if (!folder) return;
    const count = counts[folder.id] ?? 0;
    setFolderToDelete(null);
    const result = await deleteFolder(folder.id);
    if (!result) return;
    setAnnouncement(t("projects.library.folderDeleted", { name: folder.name, count: result.movedProjects || count }));
    if (view.kind === "folder" && view.folderId === folder.id) setView(ALL_VIEW);
    // The deleted folder's link is gone: send focus to a control that is always there.
    window.setTimeout(() => focusLibraryControl("[data-library-new-folder]"), 0);
  };

  const keymap = useKeymap();
  const commandsRef = React.useRef<EditorCommand[]>([]);
  commandsRef.current = buildProjectsCommands(
    {
      searchProjects: () => {
        const input = searchInputRef.current;
        if (!input) return;
        input.focus();
        input.select();
      },
    },
    keymap,
  );
  const touchOnly = useMediaQuery("(max-width: 520px), (hover: none) and (pointer: coarse)", false);
  const searchShortcut = formatShortcut(commandsRef.current.find((command) => command.id === "search-projects")?.shortcut ?? null);
  React.useEffect(() => {
    const dispatcher = createKeyDispatcher({
      getCommands: () => commandsRef.current,
      applyNudge: () => undefined,
      notify: setAnnouncement,
      only: new Set(["search-projects"]),
    });
    const onKey = (event: KeyboardEvent) => void dispatcher.onKeyDown(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The project menu of the editor asks for a new name here, and goes back to the editor when the form is closed.
  const asked = location.state as { rename?: unknown; returnTo?: unknown } | null;
  const renameReturn = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (typeof asked?.rename !== "string" || !listRead) return;
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    const summary = summaries.find((item) => item.projectId === asked.rename);
    if (!summary) return;
    renameReturn.current = typeof asked.returnTo === "string" ? asked.returnTo : null;
    setRenameOpen(summary.projectId);
    setRenameTitle(summary.title);
  }, [asked, listRead, location.pathname, location.search, navigate, summaries]);
  const closeRename = () => {
    setRenameOpen(null);
    setRenameTitle("");
    const back = renameReturn.current;
    renameReturn.current = null;
    if (back) navigate(back, { replace: true });
  };

  const handleRenameSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const projectId = renameOpen;
    if (!projectId) return;
    const summary = summaryFor(projectId);
    if (!summary) return;
    setRenamePendingId(projectId);
    setNotice(null);
    const ok = await renameProject(projectId, summary.revision, renameTitle);
    if (ok) closeRename();
    setRenamePendingId(null);
  };

  const handleOpenSettings = async (projectId: string) => {
    setNotice(null);
    const loaded = await openProject(projectId);
    if (!loaded) return;
    const theme = effectiveArtworkTheme(loaded.document);
    setSettingsOpen({
      projectId,
      expectedRevision: loaded.revision,
      originalTitle: loaded.title,
      originalTheme: theme,
    });
    setSettingsTitle(loaded.title);
    setSettingsTheme(theme);
  };

  const handleSettingsSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const draft = settingsOpen;
    if (!draft) return;
    const title = settingsTitle.trim();
    if (!title) return;
    setSettingsPending(true);
    setNotice(null);
    const result = await updateProjectSettings(draft.projectId, draft.expectedRevision, {
      ...(title !== draft.originalTitle ? { title } : {}),
      ...(settingsTheme !== draft.originalTheme ? { artworkTheme: settingsTheme } : {}),
    });
    setSettingsPending(false);
    if (result) {
      setSettingsOpen(null);
      setNotice(
        t("projects.notice.settingsSaved", { title: result.title }),
      );
    }
  };

  const handleDuplicateSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const projectId = duplicateOpen;
    if (!projectId) return;
    const summary = summaryFor(projectId);
    if (!summary) return;
    setDuplicatePendingId(projectId);
    setNotice(null);
    const result = await duplicateProject(projectId, summary.revision, duplicateTitle);
    setDuplicatePendingId(null);
    if (result) {
      setDuplicateOpen(null);
      setDuplicateTitle("");
      setNotice(
        result.droppedSiteUrl && result.titleAdjusted
          ? t("projects.notice.copyRenamedNoSiteUrl", { title: result.project.title })
          : result.droppedSiteUrl
            ? t("projects.notice.copyNoSiteUrl", { title: result.project.title })
            : result.titleAdjusted
              ? t("projects.notice.copyRenamed", { title: result.project.title })
              : t("projects.notice.copied", { title: result.project.title }),
      );
    }
  };

  const handleDeleteConfirm = async () => {
    const projectId = deleteOpen;
    if (!projectId) return;
    const summary = summaryFor(projectId);
    if (!summary) return;
    setDeleteOpen(null);
    setNotice(null);
    const ok = await moveProjectToTrash(projectId, summary.revision);
    if (!ok) {
      setDeleteOpen(projectId);
    } else {
      const text = t("projects.notice.trashed", { title: summary.title });
      setNotice(text);
      setTrashedNotice({ text, projectId });
    }
  };

  const handleRestoreFromTrash = async (item: TrashedProjectSummary) => {
    setNotice(null);
    const result = await restoreFromTrash(item.projectId, item.trashRevision);
    if (!result) return;
    setNotice(
      result.titleAdjusted
        ? t("projects.notice.restoredRenamed", { title: result.project.title, original: result.originalTitle })
        : t("projects.notice.restored", { title: result.project.title }),
    );
  };

  const handleTrashDeleteConfirm = async () => {
    const projectId = trashDeleteOpen;
    if (!projectId) return;
    const item = trashFor(projectId);
    if (!item) return;
    setTrashDeleteOpen(null);
    setNotice(null);
    const ok = await deleteTrashedProject(projectId, item.trashRevision);
    if (!ok) {
      setTrashDeleteOpen(projectId);
    } else {
      setNotice(t("projects.notice.purged", { title: item.title }));
    }
  };

  const [importReport, setImportReport] = React.useState<{
    target: string;
    title: string;
    lines: string[];
  } | null>(null);
  const importReportActionRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (importReport) importReportActionRef.current?.focus();
  }, [importReport]);

  /** UX01: import -> diagnostic report where relevant -> Design. A clean import opens Design directly. */
  const handleImportArchive = async (file: File) => {
    setNotice(null);
    setImportReport(null);
    const imported = await importArchive(file);
    setRefused(imported ? null : "archive");
    if (!imported) return;
    const id = encodeURIComponent(imported.projectId);
    const target = imported.pageId ? `/p/${id}/design/${encodeURIComponent(imported.pageId)}` : `/p/${id}/plan`;
    const lines: string[] = [];
    if (imported.migrations.length > 0) {
      lines.push(t("projects.importReport.migrated", { steps: imported.migrations.join(", ") }));
    }
    if (imported.briefUnsupported) lines.push(t("projects.importReport.briefNewer"));
    if (lines.length === 0) {
      navigate(target);
      return;
    }
    setNotice(t("projects.importReport.done", { title: imported.title }));
    setImportReport({ target, title: imported.title, lines });
  };

  /** The picker of files. The message about the file before goes away with the new try. */
  const chooseFile = (kind: "archive" | "copy") => {
    setRefused(null);
    clearError();
    (kind === "archive" ? archiveInput : recoveryInput).current?.click();
  };

  const handleKeepOriginalArchive = () => {
    if (!preservedOriginal) return;
    const buffer = new ArrayBuffer(preservedOriginal.bytes.byteLength);
    new Uint8Array(buffer).set(preservedOriginal.bytes);
    saveFile(preservedOriginal.fileName, new Blob([buffer], { type: "application/octet-stream" }));
    clearPreservedOriginal();
  };

  const handleExport = async (projectId: string) => {
    setExporting(projectId);
    const json = await exportRecoveryJson(projectId);
    setExporting(null);
    if (!json) return;
    saveFile(`layouthero-recovery-${projectId}.json`, new Blob([json], { type: "application/json" }));
  };
  // The storage warning hands out the same copies; it is drawn by the shell.
  const exportNow = React.useRef(handleExport);
  exportNow.current = handleExport;
  React.useEffect(
    () => offerProjectCopies({ projects: summaries.map((summary) => ({ id: summary.projectId, title: summary.title })), download: (id) => void exportNow.current(id) }),
    [summaries],
  );

  const narrow = useMediaQuery("(max-width: 1024px)", false);
  const phone = useMediaQuery("(max-width: 600px)", false);
  // Without projects the two buttons stand in the middle of the page. Until the list is read Import only keeps its
  // place in the header: a menu opened there would close when it moves.
  const showActionsInHeader = loading || summaries.length > 0;
  const createAndImport = (
    <div className="lh-projects-actions">
      {storageGate === "ready" ? (
        <Link
          className="lh-button lh-button--primary lh-button--comfortable"
          to={newProjectHref(layout)}
        >
          <Plus size={14} aria-hidden="true" />
          {t("projects.create")}
        </Link>
      ) : (
        <button
          type="button"
          className="lh-button lh-button--primary lh-button--comfortable"
          disabled
          data-testid="create-project-locked"
        >
          {t("projects.create")}
        </button>
      )}
      <span style={loading && summaries.length === 0 ? { visibility: "hidden" } : undefined}>
        <Menu
          label={t("projects.import")}
          triggerTestId="projects-import"
          disabled={status === "saving"}
          triggerContent={<><Upload size={14} aria-hidden="true" />{t("projects.import")}</>}
          items={[
            { id: "archive", icon: <FileArchive size={15} aria-hidden="true" />, label: t("projects.importArchive"), testId: "projects-import-archive", onSelect: () => chooseFile("archive") },
            { id: "copy", icon: <RotateCcw size={15} aria-hidden="true" />, label: t("projects.restoreCopy"), testId: "projects-import-copy", onSelect: () => chooseFile("copy") },
          ]}
        />
      </span>
    </div>
  );

  const librarySidebar = (
    <LibrarySidebar
      view={view}
      layout={layout}
      folders={folders}
      allCount={libraryProjects.length}
      counts={counts}
      recentCount={Math.min(RECENT_LIMIT, libraryProjects.length)}
      starredCount={starredProjects(libraryProjects).length}
      trashCount={trash.length}
      busy={libraryBusy}
      dropFolderId={dropFolderId}
      onDropFolderChange={setDropFolderId}
      onDropProject={(folderId, projectId) => void handleMove(projectId, folderId)}
      onCreateFolder={handleCreateFolder}
      onRenameFolder={handleRenameFolder}
      onDeleteFolder={setFolderToDelete}
    />
  );
  /** The per-project actions, shared by tiles and rows. */
  const projectMenuItems = (summary: LibraryProject): MenuItem[] => [
    {
      id: "settings",
      icon: <Settings size={15} aria-hidden="true" />,
      label: t("projects.settings"),
      testId: "project-settings-button",
      disabled: status === "saving",
      onSelect: () => void handleOpenSettings(summary.projectId),
    },
    {
      id: "duplicate",
      icon: <CopyPlus size={15} aria-hidden="true" />,
      label: t("projects.duplicate"),
      testId: "duplicate-project-button",
      disabled: status === "saving",
      onSelect: () => {
        setDuplicateOpen(summary.projectId);
        setDuplicateTitle(`${summary.title}${t("projects.copySuffix")}`.slice(0, 128));
      },
    },
    {
      id: "rename",
      icon: <TextCursorInput size={15} aria-hidden="true" />,
      label: t("sections.rename"),
      testId: "rename-project-button",
      disabled: status === "saving",
      onSelect: () => {
        setRenameOpen(summary.projectId);
        setRenameTitle(summary.title);
      },
    },
    {
      id: "move",
      icon: <FolderInput size={15} aria-hidden="true" />,
      label: t("projects.library.moveToFolder"),
      testId: "move-project-button",
      disabled: libraryBusy,
      onSelect: () => setMovingId(summary.projectId),
    },
    {
      id: "move-section",
      icon: <FileOutput size={15} aria-hidden="true" />,
      // A command that cannot be used says what is missing.
      label: t(summaries.length < 2 ? "moveSection.menuNeedsAnother" : "moveSection.menu"),
      testId: "move-section-button",
      disabled: libraryBusy || summaries.length < 2,
      onSelect: () => setMovingSectionFrom(summary.projectId),
    },
    {
      id: "export",
      icon: <Download size={15} aria-hidden="true" />,
      label: exporting === summary.projectId ? t("projects.exporting") : t("projects.exportRecovery"),
      testId: "export-recovery-button",
      disabled: status === "saving" || exporting === summary.projectId,
      onSelect: () => void handleExport(summary.projectId),
    },
    {
      id: "delete",
      icon: <Trash2 size={15} aria-hidden="true" />,
      label: t("projects.moveToTrash"),
      testId: "delete-project-button",
      separatorBefore: true,
      disabled: status === "saving",
      onSelect: () => setDeleteOpen(summary.projectId),
    },
  ];
  const starButton = (summary: LibraryProject) => (
    <button
      type="button"
      className={`lh-button lh-button--ghost lh-button--compact lh-project-tool lh-star${summary.starred ? " lh-star--on" : ""}`}
      aria-pressed={summary.starred}
      aria-label={t("projects.library.starToggle", { title: summary.title })}
      data-testid="project-star"
      disabled={libraryBusy}
      onClick={() => void toggleStar(summary)}
    >
      <Star size={15} aria-hidden="true" fill={summary.starred ? "currentColor" : "none"} />
    </button>
  );
  /** Drag a project (its id only) onto a sidebar folder: the same for a card and a row. */
  const dragProps = (summary: LibraryProject) => ({
    "data-dragging": draggingId === summary.projectId ? ("true" as const) : undefined,
    draggable: !libraryBusy,
    onDragStart: (event: React.DragEvent) => {
      event.dataTransfer.setData(PROJECT_DRAG_TYPE, summary.projectId);
      event.dataTransfer.effectAllowed = "move";
      setDraggingId(summary.projectId);
    },
    onDragEnd: () => {
      setDraggingId(null);
      setDropFolderId(null);
    },
  });
  const inTrash = view.kind === "trash";
  // Only as long as the notice is about it and it is still in the bin.
  const trashedItem = trashedNotice && notice === trashedNotice.text ? trashFor(trashedNotice.projectId) : undefined;
  const hasList = !loading && !inTrash && summaries.length > 0;
  const movingProject = libraryProjects.find((project) => project.projectId === movingId) ?? null;

  /** Everything in the bin, with a way back for each project. Nothing here is deleted on its own. */
  const trashList = trash.length === 0 ? null : (
    <section aria-label={t("projects.trash.title")} data-testid="projects-trash-view">
      <div className="lh-projects-trash-list">
        {trash.map((item) => (
          <article
            key={item.projectId}
            ref={observe(item.projectId)}
            className="lh-trash-item"
            data-testid="trash-item"
            data-project-id={item.projectId}
            data-storage-revision={item.storageRevision}
            data-trash-revision={item.trashRevision}
          >
            <div className="lh-trash-picture">
              <ProjectThumbnail summary={{ ...item, revision: item.storageRevision }} state={thumbnails[projectThumbnailKey({ ...item, revision: item.storageRevision })]} />
            </div>
            <div className="lh-trash-info">
              <h2 data-testid="trash-title">{item.title}</h2>
              <p className="lh-project-meta">
                {t("projects.trash.meta", { date: formatDateShort(item.deletedAt, locale) })}
              </p>
            </div>
            <div className="lh-project-actions">
              <button
                type="button"
                data-testid="restore-trash-button"
                className="lh-button lh-button--ghost lh-button--comfortable"
                onClick={() => void handleRestoreFromTrash(item)}
                disabled={status === "saving"}
              >
                {t("projects.trash.restore")}
              </button>
              <button
                type="button"
                data-testid="delete-trash-button"
                className="lh-button lh-button--danger lh-button--comfortable"
                onClick={() => setTrashDeleteOpen(item.projectId)}
                disabled={status === "saving"}
              >
                {t("projects.trash.deleteForever")}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );

  return (
    <div className="lh-route lh-projects">
      <div className="lh-projects-hero">
        <div className="lh-projects-hero-text">
          <h1 ref={headingRef} tabIndex={-1} data-testid={inTrash ? "projects-view-title" : undefined}>{inTrash ? viewTitle : t("projects.title")}</h1>
          <p>
            {inTrash ? t("projects.trash.hint") : temporaryMode
              ? t("projects.hero.temporary")
              : t("projects.hero.local")}
          </p>
        </div>
        {showActionsInHeader ? createAndImport : null}
        <input ref={recoveryInput} hidden aria-label={t("projects.recoveryFileAria")} type="file" accept=".json,application/json" disabled={status === "saving"}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void restoreCopy(file).then((restored) => setRefused(restored ? null : "copy"));
          }}
        />
        <input ref={archiveInput} hidden aria-label={t("projects.archiveFileAria")} type="file" accept=".lhproj" disabled={status === "saving"}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void handleImportArchive(file);
          }}
        />
      </div>

      {error && (
        <div className="lh-projects-banner lh-banner--error lh-projects-notice" role="alert">
          <span className="lh-notice-text">{error}</span>
          {refused || preservedOriginal ? (
            <span className="lh-notice-actions">
              {preservedOriginal ? (
                <Button variant="ghost" size="compact" onClick={handleKeepOriginalArchive}>
                  {t("projects.keepOriginal", { fileName: preservedOriginal.fileName })}
                </Button>
              ) : null}
              {refused ? (
                <Button variant="ghost" size="compact" data-testid="import-another" onClick={() => chooseFile(refused)}>
                  {t("projects.importAnother")}
                </Button>
              ) : null}
            </span>
          ) : null}
          {/* Without the list the message is the only thing that says why the page is empty, so it stays. */}
          {listRead ? (
            <button
              type="button"
              className="lh-icon-btn"
              aria-label={t("projects.notice.close")}
              data-testid="projects-error-close"
              onClick={() => {
                setRefused(null);
                clearError();
                headingRef.current?.focus({ preventScroll: true });
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
      {notice && (
        <div
          className={handed?.info && notice === handedNotice ? "lh-alert lh-alert--info lh-projects-info lh-projects-notice" : "lh-projects-banner lh-banner--notice lh-projects-notice"}
          role="status"
          data-testid="projects-notice"
        >
          <span className="lh-notice-text">{notice}</span>
          {trashedItem ? (
            <span className="lh-notice-actions">
              <Button variant="ghost" size="compact" data-testid="undo-trash-button" disabled={status === "saving"} onClick={() => void handleRestoreFromTrash(trashedItem)}>
                {t("projects.trash.undo")}
              </Button>
              {inTrash ? null : <Link to={viewHref({ kind: "trash" }, layout)}>{t("projects.trash.open")}</Link>}
            </span>
          ) : null}
          <button
            type="button"
            className="lh-icon-btn"
            aria-label={t("projects.notice.close")}
            onClick={() => {
              setNotice(null);
              // The button goes away with the message, so the keyboard goes on from the name of the page.
              headingRef.current?.focus({ preventScroll: true });
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {importReport && (
        <section
          className="lh-projects-banner lh-banner--notice lh-import-report"
          aria-label={t("projects.importReport.aria")}
          data-testid="import-report"
        >
          <h2 className="lh-section-title">{t("projects.importReport.title", { title: importReport.title })}</h2>
          <ul>
            {importReport.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="lh-projects-actions">
            <Button
              ref={importReportActionRef}
              variant="primary"
              size="comfortable"
              data-testid="import-report-open"
              onClick={() => navigate(importReport.target)}
            >
              {t("projects.importReport.open")}
            </Button>
            <Button variant="ghost" size="comfortable" onClick={() => setImportReport(null)}>
              {t("projects.importReport.stay")}
            </Button>
          </div>
        </section>
      )}

      {narrow && !loading && listRead ? <LibraryPlaces view={view} layout={layout} folders={folders} onManage={sidebarSlots.openDrawer} /> : null}
      <div className="lh-projects-toolbar">
        {/* All projects are what the title of the page says already; a part of them has a name of its own. */}
        {inTrash ? null : <h2 className={hasList && view.kind !== "all" ? undefined : "lh-sr-only"} data-testid="projects-view-title">{viewTitle}</h2>}
        {inTrash && !loading && (listRead || trash.length > 0) ? (
          <p className="lh-projects-count" data-testid={trash.length > 0 ? undefined : "projects-trash-empty"}>
            {trash.length > 0 ? t("projects.count", { total: trash.length }) : t("projects.trash.empty")}
          </p>
        ) : null}
        {hasList ? (
          <>
            <p className="lh-projects-count" role="status" aria-live="polite" data-testid="projects-result-count">
              {trimmedQuery.length > 0
                ? t("projects.countFiltered", { shown: displayedProjects.length, total: summaries.length, query: trimmedQuery })
                : t("projects.count", { total: view.kind === "all" ? summaries.length : displayedProjects.length })}
            </p>
            <div className="lh-projects-tools" role="search" aria-label={t("projects.toolbarAria")}>
              <div className="lh-projects-search">
                <label className="lh-sr-only" htmlFor="projects-search">{t("projects.search")}</label>
                <Search size={14} aria-hidden="true" />
                <input
                  id="projects-search"
                  ref={searchInputRef}
                  type="search"
                  data-testid="projects-search"
                  aria-keyshortcuts={searchShortcut ?? undefined}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && searchQuery.length > 0) {
                      event.preventDefault();
                      setSearchQuery("");
                    }
                  }}
                  placeholder={phone ? t("projects.searchShort") : searchShortcut && !touchOnly ? `${t("projects.search")} (${searchShortcut})` : t("projects.search")}
                  autoComplete="off"
                />
                {searchQuery.length > 0 ? (
                  <button
                    type="button"
                    className="lh-button lh-button--ghost lh-button--compact lh-project-tool"
                    data-testid="projects-search-clear"
                    aria-label={t("projects.clearSearch")}
                    title={t("projects.clearSearch")}
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              {phone ? (
                // The order in force takes a line of its own; here it is a sign that opens the list of orders.
                <Menu
                  label={t("projects.sort")}
                  triggerLabel={`${t("projects.sort")}, ${t(PROJECT_SORT_OPTIONS.find((option) => option.value === sortMode)!.labelKey)}`}
                  triggerTestId="projects-sort-menu"
                  triggerClassName="lh-button lh-button--ghost lh-projects-sort-menu"
                  triggerContent={<ArrowUpDown size={16} aria-hidden="true" />}
                  items={PROJECT_SORT_OPTIONS.map((option) => ({
                    id: option.value,
                    label: t(option.labelKey),
                    icon: option.value === sortMode ? <Check size={16} /> : null,
                    testId: `projects-sort-${option.value}`,
                    onSelect: () => setSortMode(option.value),
                  }))}
                />
              ) : (
              <div className="lh-projects-sort">
                <label className="lh-sr-only" htmlFor="projects-sort">{t("projects.sort")}</label>
                <select
                  id="projects-sort"
                  data-testid="projects-sort"
                  value={sortMode}
                  onChange={(event) => setSortMode(event.target.value as ProjectSortMode)}
                >
                  {PROJECT_SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(option.labelKey)}
                    </option>
                  ))}
                </select>
              </div>
              )}
              <div className="lh-segmented lh-projects-layout" role="group" aria-label={t("projects.layout.aria")} data-testid="projects-layout">
                {(["tiles", "rows"] as const).map((option) => {
                  const name = t(option === "rows" ? "projects.layout.rows" : "projects.layout.tiles");
                  const Icon = option === "rows" ? List : LayoutGrid;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={layout === option}
                      aria-label={name}
                      title={name}
                      data-testid={`projects-layout-${option}`}
                      onClick={() => layout !== option && setLayout(option)}
                    >
                      <Icon size={15} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}
      </div>
      <div className="lh-sr-only" role="status" aria-live="polite" data-testid="projects-announce">{announcement}</div>
      {!loading && sidebarSlots.desktop
        ? createPortal(librarySidebar, sidebarSlots.desktop)
        : null}
      {!loading && sidebarSlots.drawer
        ? createPortal(librarySidebar, sidebarSlots.drawer)
        : null}

      {loading ? (
        <StatePanel kind="loading" headingLevel={2} role="status" title={t("projects.loading")} testId="projects-loading" />
      ) : inTrash && (listRead || trash.length > 0) ? (
        trashList
      ) : summaries.length === 0 && !listRead ? (
        <StatePanel
          kind="error"
          headingLevel={2}
          title={t("projects.unread.title")}
          testId="projects-unread"
          actions={<Button variant="ghost" onClick={() => window.location.reload()}>{t("projects.unread.retry")}</Button>}
        >
          {/* A database of a newer app says so in the message above; nothing can be created in it here. */}
          {error === t("storage.err.newerDatabase") ? null : <><p>{t("projects.unread.body")}</p>{createAndImport}</>}
        </StatePanel>
      ) : summaries.length === 0 ? (
        <div className="lh-empty-state lh-projects-empty">
          <span className="lh-empty-mark lh-empty-mark--drawn" aria-hidden="true"><FilePlus2 size={26} /></span>
          <h2 className="lh-empty-title">{t("projects.empty.title")}</h2>
          <p className="lh-empty-hint">
            {t("projects.empty.hint")}
          </p>
          {createAndImport}
          <p className="lh-empty-hint lh-empty-hint--small">{t("projects.empty.import")}</p>
        </div>
      ) : (
        <>
          {displayedProjects.length === 0 && trimmedQuery.length === 0 && view.kind !== "all" ? (
            <div className="lh-empty-state" data-testid={`projects-empty-${view.kind}`}>
              <h3 className="lh-empty-title">
                {t(
                  view.kind === "starred"
                    ? "projects.library.emptyStarred.title"
                    : view.kind === "folder"
                      ? "projects.library.emptyFolder.title"
                      : "projects.library.emptyRecent.title",
                )}
              </h3>
              <p className="lh-empty-hint">
                {t(
                  view.kind === "starred"
                    ? "projects.library.emptyStarred.hint"
                    : view.kind === "folder"
                      ? "projects.library.emptyFolder.hint"
                      : "projects.library.emptyRecent.hint",
                )}
              </p>
            </div>
          ) : displayedProjects.length === 0 ? (
            <div className="lh-empty-state" data-testid="projects-no-results">
              <h3 className="lh-empty-title">{t("projects.noResults.title")}</h3>
              <p className="lh-empty-hint">{t("projects.noResults", { query: trimmedQuery })}</p>
              <p className="lh-empty-hint">{t("projects.noResults.hint")}</p>
              <button
                type="button"
                className="lh-button lh-button--ghost lh-button--comfortable"
                onClick={() => setSearchQuery("")}
              >
                {t("projects.clearSearch")}
              </button>
            </div>
          ) : layout === "rows" ? (
            <div className="lh-table-wrap lh-projects-rows">
              <table className="lh-table lh-projects-table" aria-label={t("projects.rows.aria")} data-testid="projects-table">
                <thead>
                  <tr>
                    <th scope="col">{t("projects.rows.name")}</th>
                    <th scope="col">{t("projects.rows.folder")}</th>
                    <th scope="col">{t("projects.rows.updated")}</th>
                    <th scope="col">{t("projects.rows.opened")}</th>
                    <th scope="col"><span>{t("projects.rows.star")}</span></th>
                    <th scope="col"><span>{t("projects.rows.actions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {displayedProjects.map((summary) => (
                    <tr
                      key={summary.projectId}
                      ref={observe(summary.projectId)}
                      className="lh-project-row"
                      tabIndex={0}
                      data-testid="project-row"
                      data-project-id={summary.projectId}
                      data-document-id={summary.documentId}
                      data-storage-revision={summary.revision}
                      data-document-revision={summary.documentRevision}
                      data-starred={summary.starred ? "true" : "false"}
                      data-folder-id={summary.folderId ?? undefined}
                      onKeyDown={(event) => {
                        // Enter on the row itself opens; Enter on a control inside it keeps its own meaning.
                        if (event.key === "Enter" && event.target === event.currentTarget) {
                          navigate(`/p/${encodeURIComponent(summary.projectId)}`);
                        }
                      }}
                      {...dragProps(summary)}
                    >
                      <th scope="row" className="lh-project-row-name">
                        <div className="lh-project-row-open">
                          <div className="lh-project-open" onClick={() => navigate(`/p/${encodeURIComponent(summary.projectId)}`)}>
                            <ProjectThumbnail summary={summary} state={thumbnails[projectThumbnailKey(summary)]} />
                          </div>
                          <Link
                            data-testid="open-project-link"
                            data-when={formatWhen(summary.updatedAt, locale)}
                            to={`/p/${encodeURIComponent(summary.projectId)}`}
                          >
                            <span data-testid="project-title">{onePiece(summary.title)}</span>
                          </Link>
                        </div>
                      </th>
                      <td data-testid="project-folder">{folderName(summary.folderId) ?? t("projects.rows.noFolder")}</td>
                      <td>
                        <time dateTime={summary.updatedAt}>{formatWhen(summary.updatedAt, locale)}</time>
                      </td>
                      <td>
                        <time dateTime={summary.lastOpenedAt}>{formatWhen(summary.lastOpenedAt, locale)}</time>
                      </td>
                      <td>{starButton(summary)}</td>
                      <td>
                        <Menu
                          label={t("projects.moreActions", { title: summary.title })}
                          triggerTestId="project-menu-button"
                          triggerClassName="lh-button lh-button--ghost lh-button--compact lh-project-tool"
                          triggerContent={<Ellipsis size={17} aria-hidden="true" />}
                          items={projectMenuItems(summary)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="lh-projects-list">
              {displayedProjects.map((summary) => {
                const thumbnailKey = projectThumbnailKey(summary);
                return (
                  <article
                    key={summary.projectId}
                    ref={observe(summary.projectId)}
                    className="lh-project-card"
                    data-testid="project-card"
                    data-project-id={summary.projectId}
                    data-document-id={summary.documentId}
                    data-storage-revision={summary.revision}
                    data-document-revision={summary.documentRevision}
                    data-thumbnail-key={thumbnailKey}
                    data-starred={summary.starred ? "true" : "false"}
                    data-folder-id={summary.folderId ?? undefined}
                    {...dragProps(summary)}
                  >
                    {/* The picture opens the project too; the keyboard and screen readers have the link below. */}
                    <div className="lh-project-open" onClick={() => navigate(`/p/${encodeURIComponent(summary.projectId)}`)}>
                      <ProjectThumbnail summary={summary} state={thumbnails[thumbnailKey]} />
                    </div>
                    <div className="lh-project-body">
                      <div className="lh-project-info">
                        <h3>
                          <Link data-testid="open-project-link" to={`/p/${encodeURIComponent(summary.projectId)}`} title={summary.title}>
                            <TwoLineName name={summary.title} testId="project-title" />
                          </Link>
                        </h3>
                        <p className="lh-project-meta">
                          <time dateTime={summary.updatedAt}>{t("projects.card.meta", { when: formatWhen(summary.updatedAt, locale) })}</time>
                          {summary.folderId !== null && folderName(summary.folderId) !== null && view.kind !== "folder" ? (
                            <span className="lh-project-folder" data-testid="project-folder" title={t("projects.library.inFolder", { folder: folderName(summary.folderId) ?? "" })}>
                              <Folder size={13} aria-hidden="true" />
                              <span className="lh-sr-only">{t("projects.library.inFolder", { folder: folderName(summary.folderId) ?? "" })}</span>
                              <bdi aria-hidden="true">{folderName(summary.folderId)}</bdi>
                            </span>
                          ) : null}
                        </p>
                      </div>
                      {starButton(summary)}
                      <Menu
                        label={t("projects.moreActions", { title: summary.title })}
                        triggerTestId="project-menu-button"
                        triggerClassName="lh-button lh-button--ghost lh-button--compact lh-project-tool"
                        triggerContent={<Ellipsis size={17} aria-hidden="true" />}
                        items={projectMenuItems(summary)}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {!inTrash && addOn.ProjectList ? <addOn.ProjectList /> : null}

      {inTrash ? null : <OnboardingHints newcomer={summaries.length < 4} onDismiss={() => {}} />}

      <MoveSectionDialog
        repository={thumbnailRepository}
        source={
          movingSectionFrom
            ? { projectId: movingSectionFrom, title: summaryFor(movingSectionFrom)?.title ?? "" }
            : null
        }
        projects={summaries.map((item) => ({ projectId: item.projectId, title: item.title }))}
        onClose={() => setMovingSectionFrom(null)}
        onMoved={({ result, sectionName, sourceTitle, targetTitle }) => {
          setMovingSectionFrom(null);
          setNotice(
            t("moveSection.done", {
              name: sectionName,
              source: sourceTitle,
              target: targetTitle,
              assets: result.copiedAssetHashes.length,
            }),
          );
          void refresh();
        }}
      />

      <MoveToFolderDialog
        project={movingProject}
        folders={folders}
        busy={libraryBusy}
        onClose={() => setMovingId(null)}
        onMove={(projectId, folderId) => void handleMove(projectId, folderId)}
      />

      <ConfirmDialog
        open={folderToDelete !== null}
        onClose={() => setFolderToDelete(null)}
        title={t("projects.library.folderDeleteTitle")}
        tone="danger"
        actions={
          <>
            <button
              data-testid="folder-delete-cancel"
              data-autofocus
              className="lh-button lh-button--ghost lh-button--comfortable"
              onClick={() => setFolderToDelete(null)}
            >
              {t("sections.cancel")}
            </button>
            <button
              data-testid="folder-delete-confirm"
              className="lh-button lh-button--danger lh-button--comfortable"
              onClick={() => void handleDeleteFolderConfirm()}
              disabled={libraryBusy}
            >
              {t("projects.library.folderDeleteConfirm")}
            </button>
          </>
        }
      >
        {folderToDelete !== null && (
          <p data-testid="folder-delete-body">
            {t("projects.library.folderDeleteBody", { name: folderToDelete.name, count: counts[folderToDelete.id] ?? 0 })}
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteOpen !== null}
        onClose={() => setDeleteOpen(null)}
        title={t("projects.moveToTrash")}
        actions={
          <>
            <button
              data-testid="delete-cancel"
              data-autofocus
              className="lh-button lh-button--ghost lh-button--comfortable"
              onClick={() => setDeleteOpen(null)}
              disabled={status === "saving"}
            >
              {t("sections.cancel")}
            </button>
            <button
              data-testid="delete-confirm"
              className="lh-button lh-button--primary lh-button--comfortable"
              onClick={handleDeleteConfirm}
              disabled={status === "saving"}
            >
              {status === "saving" ? t("projects.moving") : t("projects.moveToTrash")}
            </button>
          </>
        }
      >
        {deleteOpen !== null && (
          <p>
            {t("projects.deleteConfirm.before")}{" "}
            <strong>{summaryFor(deleteOpen)?.title ?? ""}</strong>{t("projects.deleteConfirm.after")}
          </p>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={trashDeleteOpen !== null}
        onClose={() => setTrashDeleteOpen(null)}
        title={t("projects.trashDelete.title")}
        tone="danger"
        actions={
          <>
            <button
              data-testid="trash-delete-cancel"
              data-autofocus
              className="lh-button lh-button--ghost lh-button--comfortable"
              onClick={() => setTrashDeleteOpen(null)}
              disabled={status === "saving"}
            >
              {t("sections.cancel")}
            </button>
            <button
              data-testid="trash-delete-confirm"
              className="lh-button lh-button--danger lh-button--comfortable"
              onClick={handleTrashDeleteConfirm}
              disabled={status === "saving"}
            >
              {status === "saving" ? t("projects.deleting") : t("projects.trash.deleteForever")}
            </button>
          </>
        }
      >
        {trashDeleteOpen !== null && (
          <p>
            {t("projects.trashDelete.before")}{" "}
            <strong>{trashFor(trashDeleteOpen)?.title ?? ""}</strong>{t("projects.trashDelete.after")}
          </p>
        )}
      </ConfirmDialog>

      <Drawer
        isOpen={duplicateOpen !== null}
        onClose={() => {
          setDuplicateOpen(null);
          setDuplicateTitle("");
        }}
        title={t("projects.duplicate")}
      >
        {duplicateOpen !== null && (
          <form onSubmit={handleDuplicateSubmit} className="lh-dialog-form">
            <div className="lh-field">
              <label htmlFor="duplicate-dialog-input">{t("projects.copyName")}</label>
              <input
                id="duplicate-dialog-input"
                data-testid="duplicate-dialog-input"
                value={duplicateTitle}
                onChange={(event) => setDuplicateTitle(event.target.value)}
                autoFocus
                required
                maxLength={128}
              />
            </div>
            <p className="lh-project-meta">
              {t("projects.copyNote")}
            </p>
            <div className="lh-form-actions">
              <button
                type="button"
                data-testid="duplicate-dialog-cancel"
                className="lh-button lh-button--ghost lh-button--comfortable"
                onClick={() => {
                  setDuplicateOpen(null);
                  setDuplicateTitle("");
                }}
                disabled={status === "saving" && duplicatePendingId === duplicateOpen}
              >
                {t("sections.cancel")}
              </button>
              <button
                data-testid="duplicate-dialog-save"
                className="lh-button lh-button--primary lh-button--comfortable"
                type="submit"
                disabled={!duplicateTitle.trim() || status === "saving" || duplicatePendingId !== null}
              >
                {duplicatePendingId !== null ? t("projects.duplicating") : t("projects.duplicateAction")}
              </button>
            </div>
          </form>
        )}
      </Drawer>

      <Drawer
        isOpen={settingsOpen !== null}
        onClose={closeSettings}
        title={t("projects.settings")}
      >
        {settingsOpen !== null && (
          <form onSubmit={handleSettingsSubmit} className="lh-dialog-form">
            <div className="lh-field">
              <label htmlFor="project-settings-title">{t("projects.nameLabel")}</label>
              <input
                id="project-settings-title"
                data-testid="project-settings-title"
                data-autofocus
                value={settingsTitle}
                onChange={(event) => setSettingsTitle(event.target.value)}
                autoFocus
                required
                maxLength={128}
                disabled={settingsPending}
              />
            </div>
            <div className="lh-field">
              <label htmlFor="project-settings-theme">{t("projects.artworkTheme")}</label>
              <select
                id="project-settings-theme"
                data-testid="project-settings-theme"
                value={settingsTheme}
                onChange={(event) => setSettingsTheme(event.target.value as ArtworkTheme)}
                disabled={settingsPending}
              >
                <option value="light">{t("projects.theme.light")}</option>
                <option value="dark">{t("projects.theme.dark")}</option>
              </select>
            </div>
            <p className="lh-project-meta">
              {t("projects.artworkThemeNote")}
            </p>
            <div className="lh-form-actions">
              <button
                type="button"
                data-testid="project-settings-cancel"
                className="lh-button lh-button--ghost lh-button--comfortable"
                onClick={closeSettings}
                disabled={settingsPending}
              >
                {t("sections.cancel")}
              </button>
              <button
                data-testid="project-settings-save"
                className="lh-button lh-button--primary lh-button--comfortable"
                type="submit"
                disabled={
                  !settingsTitle.trim() ||
                  (settingsTitle.trim() === settingsOpen.originalTitle &&
                    settingsTheme === settingsOpen.originalTheme) ||
                  settingsPending ||
                  status === "saving"
                }
              >
                {settingsPending ? t("projects.saving") : t("projects.save")}
              </button>
            </div>
          </form>
        )}
      </Drawer>

      <Drawer
        isOpen={renameOpen !== null}
        onClose={closeRename}
        title={t("projects.rename.title")}
      >
        {renameOpen !== null && (
          <form onSubmit={handleRenameSubmit} className="lh-dialog-form">
            <div className="lh-field">
              <label htmlFor="rename-dialog-input">{t("projects.nameLabel")}</label>
              <input
                id="rename-dialog-input"
                data-testid="rename-dialog-input"
                value={renameTitle}
                onChange={(event) => setRenameTitle(event.target.value)}
                autoFocus
                required
                maxLength={128}
              />
            </div>
            <div className="lh-form-actions">
              <button
                type="button"
                data-testid="rename-dialog-cancel"
                className="lh-button lh-button--ghost lh-button--comfortable"
                onClick={closeRename}
                disabled={status === "saving" && renamePendingId === renameOpen}
              >
                {t("sections.cancel")}
              </button>
              <button
                data-testid="rename-dialog-save"
                className="lh-button lh-button--primary lh-button--comfortable"
                type="submit"
                disabled={!renameTitle.trim() || status === "saving" || renamePendingId !== null}
              >
                {renamePendingId !== null ? t("projects.saving") : t("projects.save")}
              </button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
};

const noop = () => undefined;
const noopAsync = async () => null;

/** "New project" keeps the list layout, so leaving the wizard returns to the same view. */
function newProjectHref(layout: ProjectLayout): string {
  const value = serializeLayout(layout);
  return value === null ? "/projects/new" : `/projects/new?layout=${encodeURIComponent(value)}`;
}

/** The name itself, or with the first number that no other project has. */
function freeName(base: string, taken: readonly string[]): string {
  const names = new Set(taken);
  let name = base;
  for (let number = 2; names.has(name); number += 1) name = `${base} ${number}`;
  return name;
}

/** The button says what will be made. */
const CREATE_FRAME = {
  "frame-phone": "projects.new.createPhone",
  "frame-tablet": "projects.new.createTablet",
  "frame-desktop": "projects.new.createDesktop",
} as const;

export const NewProject: React.FC<{ repository?: IndexedDbCheckpointRepository }> = ({
  repository,
}) => {
  const navigate = useNavigate();
  const { locale, t } = useI18n();
  const { createProjectWithPage, createFolder, status, error, summaries, library, trash, loading } = useProjects({ repository });
  const storageGate = editingGate(useStorageCapabilityState());
  // The list layout (?layout=rows) travels through the wizard so Cancel and the sidebar keep it.
  const [wizardParams] = useSearchParams();
  const layout = parseLayout(wizardParams.get("layout"));
  // The wizard shows the same library sections as /projects; choosing one goes back to the list.
  const sidebarSlots = React.useContext(SidebarSectionsContext);
  const libraryProjects = React.useMemo(() => mergeLibrary(summaries, library), [summaries, library]);
  const libraryFolders = React.useMemo(() => library?.folders ?? [], [library]);
  const librarySidebar = (
    <LibrarySidebar
      view={ALL_VIEW}
      layout={layout}
      folders={libraryFolders}
      allCount={libraryProjects.length}
      counts={folderCounts(libraryProjects, libraryFolders)}
      recentCount={Math.min(RECENT_LIMIT, libraryProjects.length)}
      starredCount={starredProjects(libraryProjects).length}
      trashCount={trash.length}
      busy={storageGate !== "ready" || status === "saving"}
      readOnly
      dropFolderId={null}
      onDropFolderChange={noop}
      onDropProject={noop}
      onCreateFolder={createFolder}
      onRenameFolder={noopAsync}
      onDeleteFolder={noop}
    />
  );
  const [starter, setStarter] = React.useState<StarterSelection>("blank");
  // The given name follows the choice until the user writes a name of their own.
  const [written, setWritten] = React.useState<string | null>(null);
  const kitName = starter === "blank" || isStartFrame(starter) ? null : getStarterKit(starter)?.name ?? "";
  const givenName = React.useMemo(
    () => kitName ?? freeName(t("projects.new.title"), summaries.map((summary) => summary.title)),
    [kitName, summaries, t],
  );
  const title = written ?? givenName;
  const nameRef = React.useRef<HTMLInputElement>(null);
  const nameNoteId = React.useId();
  // Said after an attempt to create, not while the user has not yet begun to write.
  const [nameMissing, setNameMissing] = React.useState(false);
  React.useEffect(() => nameRef.current?.focus(), []);
  // The given name is selected, so the first letter typed replaces it.
  React.useEffect(() => {
    if (written === null && document.activeElement === nameRef.current) nameRef.current?.select();
  }, [givenName, written]);

  const handleStarterChange = (next: StarterSelection) => {
    setStarter(next);
    if (written?.trim()) return;
    setWritten(null);
    setNameMissing(false);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setNameMissing(true);
      nameRef.current?.focus();
      return;
    }
    const kit = starter === "blank" || isStartFrame(starter) ? null : starter;
    const initialDocument = kit
      ? instantiateStarterKit(kit, trimmed)
      : isStartFrame(starter)
        ? documentWithStartFrame(trimmed, starter, t(START_FRAME_NAMES[starter]))
        : undefined;
    const initialAssets = kit ? starterKitAssetDrafts(kit) : undefined;
    const initialBrief = kit && initialDocument ? exampleBrief(kit, trimmed, initialDocument, locale) : null;
    const created = await createProjectWithPage(trimmed, initialDocument, initialAssets, initialBrief);
    if (created) {
      // UX01: a new project opens editable Design on its page (Select tool is the Design default).
      // Replace, so Back returns to the project list and not to the finished form.
      const id = encodeURIComponent(created.projectId);
      navigate(
        created.pageId ? `/p/${id}/design/${encodeURIComponent(created.pageId)}` : `/p/${id}/plan`,
        { replace: true },
      );
    }
  };

  const cancel = (
    <Link className="lh-button lh-button--ghost lh-button--comfortable" to={viewHref(ALL_VIEW, layout)}>
      {t("sections.cancel")}
    </Link>
  );
  const create = (
    <Button variant="primary" type="submit" disabled={status === "saving"} title={status === "saving" ? t("projects.new.creatingReason") : undefined}>
      {t(status === "saving" ? "projects.new.creating" : isStartFrame(starter) ? CREATE_FRAME[starter] : starter === "blank" ? "projects.new.createBlank" : "projects.new.createExample")}
    </Button>
  );

  return (
    <div className="lh-route lh-projects lh-new-project">
      <div className="lh-projects-hero">
        <div className="lh-projects-hero-text">
          <h1>{t("projects.new.title")}</h1>
          <p>{t("projects.new.subtitle")}</p>
        </div>
      </div>
      {error && <div className="lh-projects-banner lh-banner--error" role="alert">{error}</div>}
      {!loading && sidebarSlots.desktop ? createPortal(librarySidebar, sidebarSlots.desktop) : null}
      {!loading && sidebarSlots.drawer ? createPortal(librarySidebar, sidebarSlots.drawer) : null}
      <form onSubmit={handleSubmit} className="lh-new-project-form" noValidate>
        <div className="lh-field lh-new-project-name">
          <label htmlFor="project-name">{t("projects.nameLabel")}</label>
          <input
            ref={nameRef}
            id="project-name"
            required
            maxLength={128}
            value={title}
            aria-invalid={nameMissing || undefined}
            aria-describedby={nameNoteId}
            onChange={(event) => {
              setWritten(event.target.value);
              if (event.target.value.trim()) setNameMissing(false);
            }}
          />
          <p id={nameNoteId} className={nameMissing ? "lh-field-error" : "lh-hint"} role={nameMissing ? "alert" : undefined}>
            {t(nameMissing ? "projects.new.nameReason" : "projects.new.nameHint")}
          </p>
        </div>
        <StarterTemplatePicker selected={starter} onSelect={handleStarterChange} />
        <div className="lh-form-actions lh-new-project-actions">{cancel}{create}</div>
      </form>
    </div>
  );
};
