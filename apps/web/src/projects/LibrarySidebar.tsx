import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Clock, Ellipsis, Folder, FolderCog, Plus, Star, TextCursorInput, Trash2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { ContextMenu, Menu, type MenuItem } from "../components/Menu.tsx";
import { onePiece, useI18n, type MessageKey } from "../i18n/index.ts";
import { MAX_FOLDER_NAME_LENGTH, checkFolderName, type ProjectFolder } from "../storage/index.ts";
import { serializeLayout, serializeView, type ProjectLayout, type ProjectView } from "./projectLibrary.ts";

/** Custom drag type: a project id only, never project content. */
export const PROJECT_DRAG_TYPE = "application/x-layouthero-project";

/** Link to a section; the chosen layout (?layout=rows) carries over, the search text does not. */
export function viewHref(view: ProjectView, layout: ProjectLayout = "tiles"): string {
  const params = new URLSearchParams();
  const value = serializeView(view);
  if (value !== null) params.set("view", value);
  const layoutValue = serializeLayout(layout);
  if (layoutValue !== null) params.set("layout", layoutValue);
  const query = params.toString();
  return query === "" ? "/projects" : `/projects?${query}`;
}

export interface LibrarySidebarProps {
  view: ProjectView;
  /** Layout kept in section links. Default: tiles. */
  layout?: ProjectLayout;
  folders: readonly ProjectFolder[];
  /** Every project: shown at the first item of the sidebar, which stands outside these sections. */
  allCount: number;
  counts: Readonly<Record<string, number>>;
  recentCount: number;
  starredCount: number;
  trashCount: number;
  busy: boolean;
  /** Folder under the pointer while a project card is being dragged. */
  dropFolderId: string | null;
  onDropFolderChange: (folderId: string | null) => void;
  onDropProject: (folderId: string, projectId: string) => void;
  onCreateFolder: (name: string) => Promise<ProjectFolder | null>;
  onRenameFolder: (folderId: string, name: string) => Promise<ProjectFolder | null>;
  onDeleteFolder: (folder: ProjectFolder) => void;
  /**
   * Sections, folder links and a new folder, but no menu of a folder and no drop targets. Used
   * where there are no project cards to drag (the create wizard).
   */
  readOnly?: boolean;
}

const NAME_ERRORS: Record<"empty" | "too-long" | "taken", MessageKey> = {
  empty: "projects.library.nameEmpty",
  "too-long": "projects.library.nameTooLong",
  taken: "projects.library.nameTaken",
};

function isProjectDrag(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(PROJECT_DRAG_TYPE);
}

/** Focus the first match that is on screen (the desktop sidebar and the drawer both render the sections). */
export function focusLibraryControl(selector: string): void {
  const matches = Array.from(document.querySelectorAll<HTMLElement>(selector));
  (matches.find((element) => element.getClientRects().length > 0) ?? matches[0])?.focus();
}

/**
 * The same places as in the sidebar, in one row above the list. Shown where the sidebar is a drawer: nothing else on
 * the page would say that there are folders, favourites and a bin.
 */
export const LibraryPlaces: React.FC<{ view: ProjectView; layout: ProjectLayout; folders: readonly ProjectFolder[]; onManage?: () => void }> = ({ view, layout, folders, onManage }) => {
  const { t } = useI18n();
  const navigate = useNavigate();
  const place = (target: ProjectView, name: string) => (
    <Link to={viewHref(target, layout)} aria-current={view.kind === target.kind ? "page" : undefined} data-testid={`library-place-${target.kind}`}>
      {name}
    </Link>
  );
  return (
    <nav className="lh-segmented lh-library-places" aria-label={t("projects.library.sectionsAria")} data-testid="library-places">
      {place({ kind: "all" }, t("projects.library.allShort"))}
      {place({ kind: "recent" }, t("projects.library.recent"))}
      {place({ kind: "starred" }, t("projects.library.starred"))}
      <Menu
        label={t("projects.library.folders")}
        triggerClassName={view.kind === "folder" ? "lh-library-place--current" : ""}
        triggerTestId="library-place-folders"
        triggerContent={<>{t("projects.library.folders")}<ChevronDown size={13} aria-hidden="true" /></>}
        items={[
          ...folders.map((folder) => ({
            id: folder.id,
            label: onePiece(folder.name),
            icon: <Folder size={15} aria-hidden="true" />,
            onSelect: () => void navigate(viewHref({ kind: "folder", folderId: folder.id }, layout)),
          })),
          ...(onManage ? [{ id: "manage", label: t("projects.library.manage"), icon: <FolderCog size={15} aria-hidden="true" />, testId: "library-manage", separatorBefore: folders.length > 0, onSelect: onManage }] : []),
        ]}
      />
      {place({ kind: "trash" }, t("projects.trash.short"))}
    </nav>
  );
};

/**
 * Sidebar sections of /projects (UX03): Ostatnie, Ulubione, Kosz and a flat list of folders.
 * Folder name entry and rename happen inline; rename and delete live in the folder's menu
 * (button, right click, Shift+F10 or the Menu key).
 */
export const LibrarySidebar: React.FC<LibrarySidebarProps> = ({
  view,
  layout = "tiles",
  folders,
  allCount,
  counts,
  recentCount,
  starredCount,
  trashCount,
  busy,
  dropFolderId,
  onDropFolderChange,
  onDropProject,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  readOnly = false,
}) => {
  const { t } = useI18n();
  const [creating, setCreating] = React.useState(false);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ folder: ProjectFolder; x: number; y: number } | null>(null);
  const headingId = React.useId();
  const errorId = React.useId();
  const root = React.useRef<HTMLDivElement>(null);
  const [allPlace, setAllPlace] = React.useState<Element | null>(null);
  React.useLayoutEffect(() => setAllPlace(root.current?.closest("nav")?.querySelector("[data-all-projects-count]") ?? null), []);

  const stopEditing = (focusSelector: string) => {
    setCreating(false);
    setRenamingId(null);
    setDraft("");
    setNameError(null);
    // Wait for the inline field to unmount, then put focus back where the user was.
    window.setTimeout(() => focusLibraryControl(focusSelector), 0);
  };

  const validate = (name: string, ignoreId: string | null): string | null => {
    const checked = checkFolderName(name, folders, ignoreId);
    if (checked.ok) return null;
    return t(NAME_ERRORS[checked.reason], { max: MAX_FOLDER_NAME_LENGTH });
  };

  const submitCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = validate(draft, null);
    if (problem) {
      setNameError(problem);
      return;
    }
    const folder = await onCreateFolder(draft);
    if (folder) stopEditing(`[data-folder-link="${folder.id}"]`);
  };

  const submitRename = async (event: React.FormEvent, folder: ProjectFolder) => {
    event.preventDefault();
    const problem = validate(draft, folder.id);
    if (problem) {
      setNameError(problem);
      return;
    }
    const renamed = await onRenameFolder(folder.id, draft);
    if (renamed) stopEditing(`[data-folder-link="${folder.id}"]`);
  };

  const itemClass = () => "lh-sidebar-item lh-library-item";
  const isCurrent = (candidate: ProjectView) => serializeView(candidate) === serializeView(view);

  const menuItems = (folder: ProjectFolder): MenuItem[] => [
    {
      id: "rename",
      icon: <TextCursorInput size={15} aria-hidden="true" />,
      label: t("projects.library.folderRename"),
      testId: "folder-rename",
      disabled: busy,
      onSelect: () => {
        setCreating(false);
        setRenamingId(folder.id);
        setDraft(folder.name);
        setNameError(null);
      },
    },
    {
      id: "delete",
      icon: <Trash2 size={15} aria-hidden="true" />,
      label: t("projects.library.folderDelete"),
      testId: "folder-delete",
      danger: true,
      separatorBefore: true,
      disabled: busy,
      onSelect: () => onDeleteFolder(folder),
    },
  ];

  const nameField = (
    label: string,
    submitLabel: string,
    onSubmit: (event: React.FormEvent) => void,
    cancelSelector: string,
    testId: string,
  ) => (
    <form className="lh-folder-form" onSubmit={onSubmit} data-testid={testId} noValidate>
      <input
        className="lh-library-input"
        aria-label={label}
        aria-invalid={nameError ? true : undefined}
        aria-describedby={nameError ? errorId : undefined}
        autoFocus
        autoComplete="off"
        maxLength={MAX_FOLDER_NAME_LENGTH + 16}
        value={draft}
        disabled={busy}
        data-testid="folder-name-input"
        onChange={(event) => {
          setDraft(event.target.value);
          setNameError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            stopEditing(cancelSelector);
          }
        }}
      />
      <button type="submit" className="lh-button lh-button--primary lh-button--compact" disabled={busy}>
        {submitLabel}
      </button>
      {nameError ? (
        <p id={errorId} className="lh-library-error" role="alert" data-testid="folder-name-error">
          {nameError}
        </p>
      ) : null}
    </form>
  );

  return (
    <div className="lh-library" data-testid="library-sidebar" ref={root}>
      {/* An element, not a bare number: React drops a bare 0 when the portal is drawn again. */}
      {allPlace ? createPortal(<span>{allCount}</span>, allPlace) : null}
      <ul className="lh-library-list" aria-label={t("projects.library.sectionsAria")}>
        <li>
          <Link
            to={viewHref({ kind: "recent" }, layout)}
            className={itemClass()}
            aria-current={isCurrent({ kind: "recent" }) ? "page" : undefined}
            title={t("projects.library.recentHint")}
            data-testid="library-recent"
          >
            <Clock size={15} aria-hidden="true" />
            <span className="lh-library-name">{t("projects.library.recent")}</span>
            <span className="lh-library-count">{recentCount}</span>
          </Link>
        </li>
        <li>
          <Link
            to={viewHref({ kind: "starred" }, layout)}
            className={itemClass()}
            aria-current={isCurrent({ kind: "starred" }) ? "page" : undefined}
            data-testid="library-starred"
          >
            <Star size={15} aria-hidden="true" />
            <span className="lh-library-name">{t("projects.library.starred")}</span>
            <span className="lh-library-count">{starredCount}</span>
          </Link>
        </li>
        <li>
          <Link
            to={viewHref({ kind: "trash" }, layout)}
            className={itemClass()}
            aria-current={isCurrent({ kind: "trash" }) ? "page" : undefined}
            data-testid="library-trash"
          >
            <Trash2 size={15} aria-hidden="true" />
            <span className="lh-library-name">{t("projects.trash.short")}</span>
            <span className="lh-library-count">{trashCount}</span>
          </Link>
        </li>
      </ul>

      <div className="lh-library-head">
        <h3 className="lh-library-heading" id={headingId}>
          {t("projects.library.folders")}
        </h3>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact lh-project-tool"
          aria-label={t("projects.library.newFolder")}
          title={t("projects.library.newFolder")}
          data-library-new-folder=""
          data-testid="folder-new"
          disabled={busy}
          onClick={() => {
            setRenamingId(null);
            setCreating(true);
            setDraft("");
            setNameError(null);
          }}
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>

      {creating
        ? nameField(
            t("projects.library.newFolderName"),
            t("projects.library.createFolder"),
            (event) => void submitCreate(event),
            "[data-library-new-folder]",
            "folder-create-form",
          )
        : null}

      {folders.length === 0 && !creating ? (
        <p className="lh-folder-empty" data-testid="folders-empty">
          {t("projects.library.noFolders")}
        </p>
      ) : (
        <ul className="lh-library-list" aria-labelledby={headingId} data-testid="folder-list">
          {folders.map((folder) => {
            const folderView: ProjectView = { kind: "folder", folderId: folder.id };
            const current = isCurrent(folderView);
            const dropping = dropFolderId === folder.id;
            return (
              <li
                key={folder.id}
                className={`lh-library-folder${dropping ? " lh-library-folder--drop" : ""}`}
                data-testid="folder-item"
                data-folder-id={folder.id}
                data-drop-active={dropping ? "true" : undefined}
                onDragEnter={readOnly ? undefined : (event) => {
                  if (!isProjectDrag(event)) return;
                  event.preventDefault();
                  onDropFolderChange(folder.id);
                }}
                onDragOver={readOnly ? undefined : (event) => {
                  if (!isProjectDrag(event)) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dropFolderId !== folder.id) onDropFolderChange(folder.id);
                }}
                onDragLeave={readOnly ? undefined : (event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  if (dropFolderId === folder.id) onDropFolderChange(null);
                }}
                onDrop={readOnly ? undefined : (event) => {
                  if (!isProjectDrag(event)) return;
                  event.preventDefault();
                  const projectId = event.dataTransfer.getData(PROJECT_DRAG_TYPE);
                  onDropFolderChange(null);
                  if (projectId) onDropProject(folder.id, projectId);
                }}
                onContextMenu={readOnly ? undefined : (event) => {
                  event.preventDefault();
                  setMenu({ folder, x: event.clientX, y: event.clientY });
                }}
              >
                {renamingId === folder.id ? (
                  nameField(
                    t("projects.library.renameFolderName", { name: folder.name }),
                    t("projects.library.saveFolderName"),
                    (event) => void submitRename(event, folder),
                    `[data-folder-link="${folder.id}"]`,
                    "folder-rename-form",
                  )
                ) : (
                  <>
                    <Link
                      to={viewHref(folderView, layout)}
                      className={itemClass()}
                      aria-current={current ? "page" : undefined}
                      data-folder-link={folder.id}
                      data-testid="folder-link"
                      title={dropping ? t("projects.library.dropHere", { name: folder.name }) : folder.name}
                    >
                      <Folder size={15} aria-hidden="true" />
                      <span className="lh-library-name">{onePiece(folder.name)}</span>
                      <span className="lh-library-count">{counts[folder.id] ?? 0}</span>
                    </Link>
                    {readOnly ? null : (
                    <button
                      type="button"
                      className="lh-button lh-button--ghost lh-button--compact lh-project-tool lh-library-more"
                      aria-haspopup="menu"
                      aria-expanded={menu?.folder.id === folder.id}
                      aria-label={t("projects.library.folderMenu", { name: folder.name })}
                      data-folder-menu={folder.id}
                      data-testid="folder-menu-button"
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        setMenu({ folder, x: rect.left, y: rect.bottom + 4 });
                      }}
                    >
                      <Ellipsis size={17} aria-hidden="true" />
                    </button>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {folders.length > 0 && !readOnly ? <p className="lh-library-hint">{t("projects.library.dragHint")}</p> : null}

      {menu ? (
        <ContextMenu
          label={t("projects.library.folderMenu", { name: menu.folder.name })}
          items={menuItems(menu.folder)}
          anchor={{ x: menu.x, y: menu.y }}
          onClose={(restoreFocus) => {
            const folderId = menu.folder.id;
            setMenu(null);
            if (restoreFocus) window.setTimeout(() => focusLibraryControl(`[data-folder-menu="${folderId}"]`), 0);
          }}
        />
      ) : null}
    </div>
  );
};
