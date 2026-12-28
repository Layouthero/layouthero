import * as React from "react";
import type { NoticeLevel } from "./useEditorSession.ts";
import { ArrowDown, ArrowUp, Ellipsis, FileText, Pencil, Plus, Trash } from "lucide-react";
import type { ApplyResult, CommandResult, Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { Menu } from "../components/Menu.tsx";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { useI18n } from "../i18n/index.ts";
import {
  MAX_PAGE_NAME_LENGTH,
  createPageCommand,
  deletePageCommand,
  renamePageCommand,
  reorderPageCommand,
  validatePageName,
} from "../canvas/pageCommand.ts";

export interface PageBarProps {
  document: Document;
  activePageId: string;
  canEdit: boolean;
  onSelectPage: (pageId: string) => void;
  onApply: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onNotify?: (message: string, level?: NoticeLevel) => void;
}

export const PageBar: React.FC<PageBarProps> = ({
  document,
  activePageId,
  canEdit,
  onSelectPage,
  onApply,
  onNotify,
}) => {
  const { t } = useI18n();
  // Four targets for a finger are wider than the panel: there the commands of the open page are a menu in its row.
  const touch = useMediaQuery("(pointer: coarse)", false);
  const pages = document.manifest.pages;
  const activeIndex = pages.findIndex((page) => page.id.value === activePageId);
  const activePage = activeIndex >= 0 ? pages[activeIndex]! : null;
  const [renaming, setRenaming] = React.useState(false);
  const [draftName, setDraftName] = React.useState(activePage?.name ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const inputId = React.useId();
  const errorId = React.useId();

  React.useEffect(() => {
    setRenaming(false);
    setDraftName(activePage?.name ?? "");
    setError(null);
  }, [activePageId, activePage?.name]);

  React.useEffect(() => {
    if (!renaming) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [renaming]);

  const reportError = (message: string) => {
    setError(message);
    onNotify?.(message, "error");
  };

  const handleCreate = () => {
    if (!canEdit) return;
    setError(null);
    setNotice(null);
    const built = createPageCommand({ document });
    if (!built.ok) {
      reportError(built.message);
      return;
    }
    const result = onApply(built.batch);
    if (!result.ok) {
      reportError(result.error.message);
      return;
    }
    onSelectPage(built.pageId);
  };

  const handleReorder = (delta: -1 | 1) => {
    if (!canEdit || !activePage || activeIndex < 0) return;
    const nextIndex = activeIndex + delta;
    if (nextIndex < 0 || nextIndex >= pages.length) return;
    setError(null);
    setNotice(null);
    const built = reorderPageCommand({
      document,
      pageId: activePage.id.value,
      newIndex: nextIndex,
    });
    if (!built.ok) {
      reportError(built.message);
      return;
    }
    if (built.batch.operations.length === 0) return;
    const result = onApply(built.batch);
    if (!result.ok) {
      reportError(result.error.message);
      return;
    }
    onSelectPage(activePage.id.value);
    const msg = t("pagebar.moved", { name: activePage.name, position: nextIndex + 1 });
    setNotice(msg);
    onNotify?.(msg);
  };

  const handleDelete = () => {
    if (!canEdit || !activePage) return;
    setError(null);
    setNotice(null);
    const built = deletePageCommand({ document, pageId: activePage.id.value });
    if (!built.ok) {
      reportError(built.message);
      return;
    }
    const result = onApply(built.batch);
    if (!result.ok) {
      reportError(result.error.message);
      return;
    }
    onSelectPage(built.nextActivePageId);
    const msg = built.replacedWithSafeEmptyPage
      ? t("pagebar.deletedLast")
      : t("pagebar.deleted", { name: activePage.name });
    setNotice(msg);
    onNotify?.(msg);
  };

  const startRename = () => {
    if (!canEdit || !activePage) return;
    setDraftName(activePage.name);
    setError(null);
    setRenaming(true);
  };

  const cancelRename = () => {
    setRenaming(false);
    setDraftName(activePage?.name ?? "");
    setError(null);
  };

  const submitRename = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEdit || !activePage) return;
    const validated = validatePageName(draftName);
    if (!validated.ok) {
      reportError(validated.message);
      return;
    }
    if (validated.name === activePage.name) {
      cancelRename();
      return;
    }
    const built = renamePageCommand({
      document,
      pageId: activePage.id.value,
      name: validated.name,
    });
    if (!built.ok) {
      reportError(built.message);
      return;
    }
    const result = onApply(built.batch);
    if (!result.ok) {
      reportError(result.error.message);
      return;
    }
    setRenaming(false);
    setError(null);
  };

  const icon = { size: 15, "aria-hidden": true } as const;
  const iconLabel = (text: string, glyph: React.ReactNode) => (
    <>
      {glyph}
      <span className="lh-sr-only">{text}</span>
    </>
  );

  // Forma stage 5: pages are a list inside the left panel (heading + add, rows, actions of the active page).
  return (
    <section className="lh-page-bar" aria-label={t("pagebar.ariaBar")}>
      <div className="lh-page-bar-head">
        <h2 className="lh-page-bar-label">{t("pagebar.label")}</h2>
        {touch ? null : <div className="lh-page-actions" role="group" aria-label={t("pagebar.actionsAria")}>
          {renaming ? null : (
            <Button
              type="button"
              variant="ghost"
              size="compact"
              className="lh-page-icon-btn"
              disabled={!canEdit || !activePage}
              title={t("sections.rename")}
              onClick={startRename}
            >
              {iconLabel(t("sections.rename"), <Pencil {...icon} />)}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className="lh-page-icon-btn"
            disabled={!canEdit || !activePage || activeIndex <= 0}
            aria-label={t("pagebar.moveLeftLabel")}
            aria-keyshortcuts="Alt+ArrowUp"
            title={t("pagebar.moveLeftTitle")}
            onClick={() => handleReorder(-1)}
          >
            <ArrowUp {...icon} />
            <span className="lh-sr-only">{t("pagebar.moveLeft")}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className="lh-page-icon-btn"
            disabled={!canEdit || !activePage || activeIndex < 0 || activeIndex >= pages.length - 1}
            aria-label={t("pagebar.moveRightLabel")}
            aria-keyshortcuts="Alt+ArrowDown"
            title={t("pagebar.moveRightTitle")}
            onClick={() => handleReorder(1)}
          >
            <ArrowDown {...icon} />
            <span className="lh-sr-only">{t("pagebar.moveRight")}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="compact"
            className="lh-page-icon-btn lh-page-icon-btn--danger"
            disabled={!canEdit || !activePage}
            aria-label={t("pagebar.deleteLabel")}
            title={
              pages.length <= 1
                ? t("pagebar.deleteLastTitle")
                : t("pagebar.deleteActiveTitle")
            }
            onClick={handleDelete}
          >
            <Trash {...icon} />
            <span className="lh-sr-only">{t("pagebar.deleteLabel")}</span>
          </Button>
        </div>}
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="lh-page-icon-btn"
          disabled={!canEdit}
          title={t("pagebar.newPage")}
          onClick={handleCreate}
        >
          {iconLabel(t("pagebar.newPage"), <Plus {...icon} />)}
        </Button>
      </div>
      <div
        className="lh-page-tabs"
        role="group"
        aria-label={t("pagebar.switch")}
        onKeyDown={(event) => {
          if (!event.altKey) return;
          const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
          if (!back && event.key !== "ArrowDown" && event.key !== "ArrowRight") return;
          event.preventDefault();
          handleReorder(back ? -1 : 1);
        }}
      >
        {pages.map((page) => {
          const active = page.id.value === activePageId;
          const row = (
            <Button
              key={page.id.value}
              type="button"
              variant="ghost"
              size="compact"
              className={`lh-page-tab ${active ? "lh-page-tab--active" : ""}`}
              aria-current={active ? "page" : undefined}
              title={page.name}
              onClick={() => onSelectPage(page.id.value)}
            >
              <FileText {...icon} />
              <span className="lh-page-tab-name" dir="auto">{page.name}</span>
            </Button>
          );
          if (!active || !touch) return row;
          return (
            <div key={page.id.value} className="lh-page-row">
              {row}
              <Menu
                overWindow
                label={t("pagebar.actionsAria")}
                triggerClassName="lh-button lh-button--ghost lh-button--compact lh-page-icon-btn"
                triggerContent={<Ellipsis {...icon} />}
                disabled={!canEdit}
                items={[
                  { id: "rename", label: t("sections.rename"), icon: <Pencil {...icon} />, onSelect: startRename },
                  { id: "up", label: t("pagebar.moveLeftLabel"), icon: <ArrowUp {...icon} />, disabled: activeIndex <= 0, onSelect: () => handleReorder(-1) },
                  { id: "down", label: t("pagebar.moveRightLabel"), icon: <ArrowDown {...icon} />, disabled: activeIndex >= pages.length - 1, onSelect: () => handleReorder(1) },
                  { id: "delete", label: t("pagebar.deleteLabel"), icon: <Trash {...icon} />, danger: true, separatorBefore: true, onSelect: handleDelete },
                ]}
              />
            </div>
          );
        })}
      </div>
      {renaming && activePage ? (
        <form
          className="lh-page-rename"
          onSubmit={submitRename}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancelRename();
            }
          }}
        >
          <label className="lh-sr-only" htmlFor={inputId}>
            {t("pagebar.nameLabel")}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            value={draftName}
            maxLength={MAX_PAGE_NAME_LENGTH}
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setDraftName(event.target.value);
              if (error) setError(null);
            }}
          />
          <Button type="submit" variant="primary" size="compact" disabled={!canEdit}>
            {t("pagebar.saveName")}
          </Button>
          <Button type="button" variant="ghost" size="compact" onClick={cancelRename}>
            {t("sections.cancel")}
          </Button>
        </form>
      ) : null}
      {error ? (
        <p id={errorId} className="lh-page-error" role="alert">
          {error}
        </p>
      ) : notice ? (
        <p className="lh-page-notice" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
};
