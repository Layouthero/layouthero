import * as React from "react";
import { Folder, FolderMinus } from "lucide-react";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import type { ProjectFolder } from "../storage/index.ts";

export interface MoveToFolderDialogProps {
  /** Project being moved; null closes the dialog. */
  project: { projectId: string; title: string; folderId: string | null } | null;
  folders: readonly ProjectFolder[];
  busy: boolean;
  onClose: () => void;
  /** Target folder id, or null for "Bez folderu". */
  onMove: (projectId: string, folderId: string | null) => void;
}

/**
 * Keyboard alternative to dragging a card onto a folder (UX03): a list of targets that moves with
 * the arrow keys; Enter moves the project, Esc cancels. Mouse and touch can click a row.
 */
export const MoveToFolderDialog: React.FC<MoveToFolderDialogProps> = ({ project, folders, busy, onClose, onMove }) => {
  const { t } = useI18n();
  const targets = React.useMemo<Array<{ id: string | null; label: string }>>(
    () => [{ id: null, label: t("projects.library.noFolder") }, ...folders.map((folder) => ({ id: folder.id, label: folder.name }))],
    [folders, t],
  );
  const [active, setActive] = React.useState(0);
  const listId = React.useId();
  const projectId = project?.projectId ?? null;
  const currentFolderId = project?.folderId ?? null;

  React.useEffect(() => {
    if (projectId === null) return;
    // Start on the folder the project is in now, so Enter without moving is a no-op.
    const index = targets.findIndex((target) => target.id === currentFolderId);
    setActive(index >= 0 ? index : 0);
    // Only when the dialog opens for another project, not when folders refresh underneath it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const confirm = (index: number) => {
    if (!project) return;
    const target = targets[index];
    if (!target || busy) return;
    onMove(project.projectId, target.id);
  };

  return (
    <ConfirmDialog
      open={project !== null}
      onClose={onClose}
      title={t("projects.library.moveTitle")}
      actions={
        <>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--comfortable"
            data-testid="move-cancel"
            onClick={onClose}
          >
            {t("sections.cancel")}
          </button>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--comfortable"
            data-testid="move-confirm"
            disabled={busy}
            onClick={() => confirm(active)}
          >
            {t("projects.library.moveConfirm")}
          </button>
        </>
      }
    >
      {project ? (
        <>
          <p>{t("projects.library.moveHint", { title: project.title })}</p>
          <div
            className="lh-move-list"
            role="listbox"
            tabIndex={0}
            data-autofocus
            data-testid="move-list"
            aria-label={t("projects.library.moveListAria")}
            aria-activedescendant={`${listId}-${active}`}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((index) => Math.min(index + 1, targets.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((index) => Math.max(index - 1, 0));
              } else if (event.key === "Home") {
                event.preventDefault();
                setActive(0);
              } else if (event.key === "End") {
                event.preventDefault();
                setActive(targets.length - 1);
              } else if (event.key === "Enter") {
                event.preventDefault();
                confirm(active);
              }
            }}
          >
            {targets.map((target, index) => (
              <div
                key={target.id ?? "none"}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={`lh-move-option${index === active ? " lh-move-option--active" : ""}`}
                data-testid="move-option"
                onClick={() => setActive(index)}
                onDoubleClick={() => confirm(index)}
              >
                {target.id === null ? <FolderMinus size={16} aria-hidden="true" /> : <Folder size={16} aria-hidden="true" />}
                <span>{target.label}</span>
                {target.id === currentFolderId ? (
                  <span className="lh-move-current">({t("projects.library.moveCurrent")})</span>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </ConfirmDialog>
  );
};
