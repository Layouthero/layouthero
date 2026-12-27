// V5-F10 (C004): a search box over pictures of the components; what is chosen goes onto the canvas.
import * as React from "react";
import { Component as ComponentIcon, Search, X } from "lucide-react";
import { componentsInUse, documentInUse, effectiveArtworkTheme, findComponents, type Component, type Document } from "@layouthero/core";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { dragSource } from "./libraryDrag.ts";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import { useComponentPictures } from "./useComponentPictures.ts";
import { useInView } from "./useInView.ts";
import { replaceNeedsConfirm, replaceSummary } from "./replaceWithComponent.ts";
import "./insertComponent.css";

export interface InsertComponentDialogProps {
  open: boolean;
  document: Document;
  onClose: () => void;
  /** Puts one instance on the canvas; the text says why it could not. */
  onInsert: (component: Component) => string | null;
  /** The layers a replacement would take the place of; Alt+Enter replaces them, and Enter does when the dialog was opened for it. */
  replaceNodeIds?: readonly string[] | null | undefined;
  /** Replaces those layers with an instance; the text says why it could not. */
  onReplace?: ((component: Component, confirm: boolean) => string | null) | undefined;
  /** The dialog was opened to replace, not only to insert. */
  replaceTitle?: boolean | undefined;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}

/** The rows drawn with the dialog itself; more than fit a screen. The rest follow at once, so a large library opens as fast as a small one. */
const FIRST_ROWS = 60;

export const InsertComponentDialog: React.FC<InsertComponentDialogProps> = (props) =>
  props.open ? <InsertList {...props} /> : null;

const InsertList: React.FC<InsertComponentDialogProps> = ({ document, onClose, onInsert, onReplace, replaceNodeIds, replaceTitle, loadRenderer, assetUrls }) => {
  const { t, tCount } = useI18n();
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [confirming, setConfirming] = React.useState<Component | null>(null);
  const confirmRef = React.useRef<HTMLButtonElement | null>(null);
  const canReplace = Boolean(onReplace && replaceNodeIds && replaceNodeIds.length > 0);
  /** Opened to replace: a plain choice replaces, by hand, by finger and by key, and nothing here inserts. */
  const replacing = canReplace && replaceTitle === true;
  const replaceLostText = () => {
    if (!replaceNodeIds) return "";
    const summary = replaceSummary(document, replaceNodeIds);
    return t("replace.lost", {
      layers: tCount("replace.lost.layers", summary.layers),
      texts: tCount("replace.lost.texts", summary.texts),
      links: tCount("replace.lost.links", summary.links),
      incoming: summary.incoming > 0 ? tCount("replace.lost.incoming", summary.incoming) : "",
    });
  };
  React.useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  /** After an arrow up or down, left and right move among the results and not in the text. */
  const [walking, setWalking] = React.useState(false);
  const [said, setSaid] = React.useState<{ text: string; fault: boolean; times: number } | null>(null);
  const listId = React.useId();
  const list = React.useRef<HTMLUListElement>(null);

  const components = componentsInUse(document);
  const shown = findComponents(components, query).map((found) => found.component);
  const bounded = shown.length === 0 ? 0 : Math.min(active, shown.length - 1);
  const chosen = shown[bounded];
  const [allRows, setAllRows] = React.useState(false);
  React.useEffect(() => React.startTransition(() => setAllRows(true)), []);
  const rows = allRows || bounded >= FIRST_ROWS ? shown : shown.slice(0, FIRST_ROWS);
  const optionId = (component: Component) => `${listId}-${component.id.value}`;
  const chosenId = chosen ? optionId(chosen) : undefined;

  const { seen, watch } = useInView();
  const pictures = useComponentPictures({ document: documentInUse(document), loadRenderer, assetUrls, wanted: seen });

  React.useEffect(() => {
    if (chosenId) globalThis.document.getElementById(chosenId)?.scrollIntoView?.({ block: "nearest" });
  }, [chosenId]);

  const insert = (component: Component | undefined, keep: boolean) => {
    if (!component) return;
    const fault = onInsert(component);
    if (fault === null && !keep) {
      onClose();
      return;
    }
    setSaid((before) => ({ text: fault ?? t("complib.msg.inserted", { name: component.name }), fault: fault !== null, times: (before?.times ?? 0) + 1 }));
  };

  const doReplace = (component: Component, confirm: boolean) => {
    if (!onReplace || !replaceNodeIds) return;
    const fault = onReplace(component, confirm);
    setConfirming(null);
    if (fault === null) {
      onClose();
      return;
    }
    setSaid((before) => ({ text: fault, fault: true, times: (before?.times ?? 0) + 1 }));
  };

  const replace = (component: Component | undefined) => {
    if (!component || !onReplace || !replaceNodeIds) return;
    if (replaceNeedsConfirm(document, replaceNodeIds)) {
      setConfirming(component);
      return;
    }
    doReplace(component, false);
  };

  const columns = () => (list.current ? getComputedStyle(list.current).gridTemplateColumns.split(" ").filter(Boolean).length : 0) || 1;
  const move = (by: number) => shown.length > 0 && setActive((((bounded + by) % shown.length) + shown.length) % shown.length);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const field = event.target instanceof HTMLInputElement ? event.target : null;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setWalking(true);
      move(event.key === "ArrowDown" ? columns() : -columns());
    } else if ((event.key === "Home" || event.key === "End") && field && walking) {
      // Walking the list: Home and End go to its ends; otherwise they move the text cursor.
      event.preventDefault();
      if (shown.length > 0) setActive(event.key === "Home" ? 0 : shown.length - 1);
    } else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && field) {
      const right = event.key === "ArrowRight";
      if (!walking && field.selectionStart !== (right ? field.value.length : 0)) return;
      event.preventDefault();
      move(right ? 1 : -1);
    } else if (event.key === "Enter" && field) {
      // On a button, Enter presses that button.
      event.preventDefault();
      if (replacing || (event.altKey && canReplace)) replace(chosen);
      else insert(chosen, event.shiftKey);
    }
  };

  const theme = effectiveArtworkTheme(document);
  const title = replacing ? t("replace.title") : t("insert.title");
  return (
    <EditorDialog open title={title} onClose={onClose} onKeyDown={onKeyDown} className="lh-editor-dialog--insert">
      <div className="lh-insert">
        <div className="lh-insert-head">
          <h2>{title}</h2>
          <button type="button" className="lh-insert-close" onClick={onClose}>
            <X size={16} aria-hidden="true" />
            <span className="lh-sr-only">{t("insert.close")}</span>
          </button>
        </div>
        <div className="lh-insert-search">
          <Search size={16} aria-hidden="true" />
          <input
            data-autofocus
            role="searchbox"
            aria-label={t("insert.search")}
            placeholder={t("insert.search")}
            aria-controls={listId}
            aria-describedby={`${listId}-count`}
            aria-activedescendant={chosenId}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              setWalking(false);
            }}
          />
        </div>
        <span id={`${listId}-count`} aria-live="polite" className="lh-sr-only">{tCount("insert.results", shown.length)}</span>
        {shown.length === 0 ? (
          <p className="lh-insert-empty">{components.length === 0 ? t("insert.empty") : t("insert.none", { query: query.trim() })}</p>
        ) : (
          <ul id={listId} ref={list} className="lh-insert-list" role="listbox" aria-label={title}>
            {rows.map((component, index) => {
              const id = component.id.value;
              const picture = pictures[id];
              const describedBy = component.description ? `${optionId(component)}-about` : undefined;
              return (
                <li
                  key={id}
                  ref={watch(id)}
                  data-component={id}
                  id={optionId(component)}
                  role="option"
                  aria-label={component.deprecation ? `${component.name} (${t("complib.deprecated")})` : component.name}
                  aria-describedby={describedBy}
                  aria-selected={index === bounded}
                  className="lh-insert-option"
                  onClick={(event) => (replacing || (event.altKey && canReplace) ? replace(component) : insert(component, event.shiftKey))}
                  onMouseMove={() => setActive(index)}
                  {...(replacing ? {} : dragSource({ componentId: id }))}
                >
                  <span className="lh-component-picture" data-ground={theme}>
                    {picture ? <img src={picture.src} width={picture.width} height={picture.height} alt="" draggable={false} /> : <ComponentIcon size={20} aria-hidden="true" />}
                  </span>
                  <span className="lh-component-name">
                    {component.name}
                    {component.group ? <em className="lh-component-group-badge">{component.group}</em> : null}
                    {component.deprecation ? <em className="lh-component-group-badge">{t("complib.deprecated")}</em> : null}
                  </span>
                  {component.description ? (
                    <span id={describedBy} className="lh-insert-about">
                      {component.description}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {confirming && replaceNodeIds ? (
          <div className="lh-insert-confirm" data-testid="replace-confirm" role="alertdialog" aria-label={t("replace.title")}>
            <p>{t("replace.confirm")}</p>
            <p>{replaceLostText()}</p>
            <div className="lh-insert-confirm-actions">
              <button type="button" ref={confirmRef} data-testid="replace-confirm-go" onClick={() => doReplace(confirming, true)}>{t("replace.confirmGo")}</button>
              <button type="button" onClick={() => setConfirming(null)}>{t("insert.close")}</button>
            </div>
          </div>
        ) : null}
        {said?.fault ? (
          <p key={said.times} role="alert" className="lh-insert-fault">
            {said.text}
          </p>
        ) : null}
        <p className="lh-insert-foot">
          {/* Always there, so that a screen reader hears what arrives in it. */}
          <span role="status">{said && !said.fault ? said.text : ""}</span>
          <span className="lh-insert-keys">{replacing ? t("replace.keysOnly") : canReplace ? t("replace.keys") : t("insert.keys")}</span>
        </p>
      </div>
    </EditorDialog>
  );
};
