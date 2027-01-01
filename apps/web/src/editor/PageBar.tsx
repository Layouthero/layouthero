import * as React from "react";
import type { NoticeLevel } from "./useEditorSession.ts";
import { ArrowDown, ArrowUp, Check, CopyPlus, Ellipsis, FileText, House, ListChecks, Pencil, Plus, Settings2, Trash } from "lucide-react";
import { type ApplyResult, type CommandResult, type Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { HomeMoves } from "../site/HomeMoves.tsx";
import { homeMoves } from "../site/siteFields.ts";
import { Menu } from "../components/Menu.tsx";
import { formatShortcut } from "./commands.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { useI18n } from "../i18n/index.ts";
import { pageLabel } from "../i18n/shownName.ts";
import {
  MAX_PAGE_NAME_LENGTH,
  createPageCommand,
  deletePageCommand,
  renamePageCommand,
  reorderPageCommand,
  validatePageName,
} from "../canvas/pageCommand.ts";
import { linksLeadingIn } from "../canvas/pageActions.ts";

export interface PageBarProps {
  document: Document;
  activePageId: string;
  canEdit: boolean;
  onSelectPage: (pageId: string) => void;
  onApply: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onNotify?: (message: string, level?: NoticeLevel) => void;
  onDuplicate?: (pageId: string) => void;
  /** Opens the window that deletes pages, with these checked. */
  onDeletePages?: (pageIds: string[]) => void;
  /** Opens "Page settings" of a page. */
  onPageSettings?: (pageId: string) => void;
}

export const PageBar: React.FC<PageBarProps> = ({
  document,
  activePageId,
  canEdit,
  onSelectPage,
  onApply,
  onNotify,
  onDuplicate,
  onDeletePages,
  onPageSettings,
}) => {
  const { t } = useI18n();
  const pages = document.manifest.pages;
  const activeIndex = pages.findIndex((page) => page.id.value === activePageId);
  const activePage = activeIndex >= 0 ? pages[activeIndex]! : null;
  const [renaming, setRenaming] = React.useState(false);
  const [draftName, setDraftName] = React.useState(activePage?.name ?? "");
  const [error, setError] = React.useState<string | null>(null);
  // A change of the home page of a site with file names, waiting for a yes.
  const [asked, setAsked] = React.useState<{ to: number; focus: "row" | "menu"; said: "pagebar.moved" | "pagebar.madeHome" } | { to: null; focus: "row" | "menu" } | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  // Several pages can be marked, to be deleted together. The mark is apart from the page that is open.
  const [marked, setMarked] = React.useState<ReadonlySet<string>>(new Set());
  const anchor = React.useRef<string | null>(null);
  const rows = React.useRef(new Map<string, HTMLButtonElement>());
  const chosen = pages.map((page) => page.id.value).filter((id) => marked.has(id));
  const toggleMark = (id: string, withActive: boolean) => {
    anchor.current = id;
    setMarked((before) => {
      // A first Ctrl and click adds to the page that is open, as in a list of files.
      const next = new Set(before.size === 0 && withActive ? [activePageId] : before);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  const markRange = (from: string, to: string) => {
    anchor.current = from;
    const ids = pages.map((page) => page.id.value);
    const [a, b] = [ids.indexOf(from), ids.indexOf(to)];
    setMarked(new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)));
  };
  // A command of the open page moves or removes its row: the focus goes back to what stands there afterwards.
  const refocus = React.useRef<"row" | "menu" | null>(null);
  React.useEffect(() => {
    const where = refocus.current;
    const row = rows.current.get(activePageId);
    if (!where || !row) return;
    refocus.current = null;
    (where === "menu" ? row.parentElement?.querySelector<HTMLElement>("[aria-haspopup=menu]") : row)?.focus();
  }, [document, activePageId]);
  const inputId = React.useId();
  const errorId = React.useId();
  const homeId = React.useId();

  React.useEffect(() => {
    setRenaming(false);
    setDraftName(activePage?.name ?? "");
    setError(null);
    setAsked(null);
  }, [activePageId, activePage?.name]);

  React.useEffect(() => {
    if (!renaming) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [renaming]);

  const reportError = (message: string) => {
    // Said once: beside the name that is typed, else where the editor says everything.
    if (renaming || !onNotify) setError(message);
    else onNotify(message, "error");
  };

  const handleCreate = () => {
    if (!canEdit) return;
    setError(null);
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

  /** The pages as they would stand with the open one at `to`, or gone when `to` is null. */
  const pagesAfter = (to: number | null) => {
    const after = pages.filter((page) => page.id.value !== activePageId);
    if (to !== null && activePage) after.splice(to, 0, activePage);
    return after;
  };
  const askedMoves = asked ? homeMoves(document, pagesAfter(asked.to)) : [];

  const moveTo = (nextIndex: number, focus: "row" | "menu", said: "pagebar.moved" | "pagebar.madeHome" = "pagebar.moved", agreed = false) => {
    if (!canEdit || !activePage || activeIndex < 0) return;
    if (nextIndex < 0 || nextIndex >= pages.length) return;
    if (!agreed && homeMoves(document, pagesAfter(nextIndex)).length > 0) return setAsked({ to: nextIndex, focus, said });
    setError(null);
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
    refocus.current = focus;
    const result = onApply(built.batch);
    if (!result.ok) {
      refocus.current = null;
      reportError(result.error.message);
      return;
    }
    onSelectPage(activePage.id.value);
    const msg = t(said, { name: activePage.name, position: nextIndex + 1 });
    onNotify?.(msg);
  };

  const handleReorder = (delta: -1 | 1, focus: "row" | "menu") => moveTo(activeIndex + delta, focus);

  const handleDelete = (focus: "row" | "menu", agreed = false) => {
    if (!canEdit || !activePage) return;
    if (onDeletePages && chosen.length > 0) return onDeletePages(chosen);
    // Where links lead here the window says how many before anything goes.
    const pointing = linksLeadingIn(document, [activePage.id.value]);
    if (onDeletePages && pointing > 0) return onDeletePages([activePage.id.value]);
    if (!agreed && homeMoves(document, pagesAfter(null)).length > 0) return setAsked({ to: null, focus });
    setError(null);
    const built = deletePageCommand({ document, pageId: activePage.id.value });
    if (!built.ok) {
      reportError(built.message);
      return;
    }
    refocus.current = focus;
    const result = onApply(built.batch);
    if (!result.ok) {
      refocus.current = null;
      reportError(result.error.message);
      return;
    }
    onSelectPage(built.nextActivePageId);
    // The links stay and are marked broken; undo heals them. Say how many point there.
    const msg = built.replacedWithSafeEmptyPage
      ? t("pagebar.deletedLast")
      : t("pagebar.deleted", { name: activePage.name });
    onNotify?.(pointing > 0 ? `${msg} ${t("link.deletedCount", { count: pointing })}` : msg);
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

  // Forma stage 5: pages are a list inside the left panel (heading + add, rows). The commands of the open page are one
  // menu at the end of its row, always in sight.
  return (
    <section className="lh-page-bar" aria-label={t("pagebar.ariaBar")}>
      <div className="lh-page-bar-head">
        <h2 className="lh-page-bar-label">{t("pagebar.label")}</h2>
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
          const from = [...rows.current].find(([, element]) => element === event.target)?.[0];
          if (from !== undefined && onDeletePages) {
            if (event.key === " ") {
              event.preventDefault();
              return toggleMark(from, false);
            }
            if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
              event.preventDefault();
              const to = pages[pages.findIndex((page) => page.id.value === from) + (event.key === "ArrowUp" ? -1 : 1)]?.id.value;
              if (to === undefined) return;
              rows.current.get(to)?.focus();
              return markRange(marked.size > 0 ? (anchor.current ?? from) : from, to);
            }
            if (event.key === "Escape" && marked.size > 0) {
              event.preventDefault();
              event.stopPropagation();
              return setMarked(new Set());
            }
          }
          // The keys the menu names. They stop here: on the canvas the same keys act on the selected layers.
          if (from !== undefined && !event.altKey && !event.shiftKey) {
            const command = event.ctrlKey || event.metaKey;
            const act =
              !command && event.key === "F2" && from === activePageId
                ? startRename
                : command && event.key.toLowerCase() === "d" && onDuplicate
                  ? () => onDuplicate(from)
                  : !command && (event.key === "Delete" || event.key === "Backspace")
                    ? () => (chosen.length === 0 && from !== activePageId ? onDeletePages?.([from]) : handleDelete("row"))
                    : null;
            if (act) {
              event.preventDefault();
              event.stopPropagation();
              if (canEdit) act();
              return;
            }
          }
          if (!event.altKey) return;
          const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
          if (!back && event.key !== "ArrowDown" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          handleReorder(back ? -1 : 1, "row");
        }}
        onKeyUp={(event) => {
          if (event.key === " " && onDeletePages) event.preventDefault();
        }}
      >
        {pages.map((page, index) => {
          // The first page is the home page of the website.
          const home = index === 0;
          const active = page.id.value === activePageId;
          const isMarked = marked.has(page.id.value);
          const row = (
            <Button
              ref={(element: HTMLButtonElement | null) => {
                if (element) rows.current.set(page.id.value, element);
                else rows.current.delete(page.id.value);
              }}
              type="button"
              variant="ghost"
              size="compact"
              className={`lh-page-tab ${active ? "lh-page-tab--active" : ""} ${isMarked ? "lh-page-tab--marked" : ""}`}
              aria-current={active ? "page" : undefined}
              title={pageLabel(page.name)}
              // Said after the name: the row is still found by the page's name.
              aria-describedby={home ? homeId : undefined}
              onClick={(event) => {
                if (onDeletePages && (event.ctrlKey || event.metaKey)) return toggleMark(page.id.value, true);
                if (onDeletePages && event.shiftKey) return markRange(anchor.current ?? activePageId, page.id.value);
                anchor.current = page.id.value;
                setMarked(new Set());
                onSelectPage(page.id.value);
              }}
            >
              {isMarked ? <Check {...icon} /> : home ? <House {...icon} data-home-mark /> : <FileText {...icon} />}
              <span className="lh-page-tab-name" dir="auto">{pageLabel(page.name)}</span>
              {isMarked ? <span className="lh-sr-only">, {t("pagebar.chosenMark")}</span> : null}
            </Button>
          );
          // Every row has the same wrapper, so a row stays the same element, and keeps the focus, when it becomes the open one.
          return (
            <div key={page.id.value} className={active ? "lh-page-row" : "lh-page-slot"}>
              {row}
              {home ? <span id={homeId} hidden>{t("pagebar.homeMark")}</span> : null}
              {active ? (
                <Menu
                  label={t("pagebar.actionsAria")}
                  triggerClassName="lh-button lh-button--ghost lh-button--compact lh-page-icon-btn"
                  triggerContent={<Ellipsis {...icon} />}
                  disabled={!canEdit}
                  overWindow
                  items={[
                    { id: "rename", label: t("sections.rename"), icon: <Pencil {...icon} />, shortcut: formatShortcut("F2"), onSelect: startRename },
                    { id: "up", label: t("pagebar.moveLeftLabel"), icon: <ArrowUp {...icon} />, shortcut: formatShortcut("Alt+ArrowUp"), disabled: activeIndex <= 0, onSelect: () => handleReorder(-1, "menu") },
                    { id: "down", label: t("pagebar.moveRightLabel"), icon: <ArrowDown {...icon} />, shortcut: formatShortcut("Alt+ArrowDown"), disabled: activeIndex >= pages.length - 1, onSelect: () => handleReorder(1, "menu") },
                    ...(onPageSettings ? [{ id: "settings", label: t("pageSettings.title"), icon: <Settings2 {...icon} />, onSelect: () => onPageSettings(page.id.value) }] : []),
                    ...(home ? [] : [{ id: "home", label: t("pagebar.setHome"), icon: <House {...icon} />, onSelect: () => moveTo(0, "menu", "pagebar.madeHome") }]),
                    ...(onDuplicate ? [{ id: "duplicate", label: t("command.duplicatePage"), icon: <CopyPlus {...icon} />, shortcut: formatShortcut("Mod+D"), onSelect: () => onDuplicate(page.id.value) }] : []),
                    ...(onDeletePages ? [{ id: "delete-pages", label: t("command.deletePages"), icon: <ListChecks {...icon} />, separatorBefore: true, onSelect: () => onDeletePages(chosen.length > 0 ? chosen : [page.id.value]) }] : []),
                    { id: "delete", label: t("pagebar.deleteLabel"), icon: <Trash {...icon} />, shortcut: formatShortcut("Delete"), danger: true, separatorBefore: !onDeletePages, onSelect: () => handleDelete("menu") },
                  ]}
                />
              ) : null}
            </div>
          );
        })}
      </div>
      {onDeletePages && chosen.length > 0 ? (
        <div className="lh-page-chosen">
          <p role="status">{t("pagebar.chosen", { count: chosen.length })}</p>
          <Button type="button" variant="danger" size="compact" disabled={!canEdit} onClick={() => onDeletePages(chosen)}>
            {t("command.deletePages")}
          </Button>
          <Button type="button" variant="ghost" size="compact" onClick={() => setMarked(new Set())}>
            {t("pagebar.clearChosen")}
          </Button>
        </div>
      ) : null}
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
      <ConfirmDialog
        open={asked !== null}
        onClose={() => setAsked(null)}
        title={t(asked?.to === null ? "homeMoves.delete.title" : "homeMoves.title")}
        tone={asked?.to === null ? "danger" : "default"}
        actions={
          <>
            <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" data-autofocus="" onClick={() => setAsked(null)}>{t("sections.cancel")}</button>
            <button
              type="button"
              className={`lh-button lh-button--${asked?.to === null ? "danger" : "primary"} lh-button--comfortable`}
              onClick={() => {
                if (!asked) return;
                setAsked(null);
                if (asked.to === null) handleDelete(asked.focus, true);
                else moveTo(asked.to, asked.focus, asked.said, true);
              }}
            >
              {t(asked?.to === null ? "pagebar.deleteLabel" : "homeMoves.confirm")}
            </button>
          </>
        }
      >
        <HomeMoves moves={askedMoves} />
      </ConfirmDialog>
      {error ? (
        <p id={errorId} className="lh-page-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
};
