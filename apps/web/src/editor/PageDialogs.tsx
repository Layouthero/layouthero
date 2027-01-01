/** V5-F11: the three windows of the page actions. Each says what is lost before the change, which is one batch. */
import * as React from "react";
import { createPortal } from "react-dom";
import { useStateOf } from "../components/useStateOf.ts";
import type { ApplyResult, CommandResult, Document } from "@layouthero/core";
import { deletePagesCommand, linksLeadingIn, pagesAtStake, planMoveToPage } from "../canvas/pageActions.ts";
import type { CanvasBatch, SceneBox } from "../canvas/types.ts";
import { pluralLayers, useI18n } from "../i18n/index.ts";
import { pageLabel } from "../i18n/shownName.ts";
import { Fieldset } from "../components/Fieldset.tsx";
import { EditorDialog } from "./EditorDialog.tsx";
import { HomeMoves } from "../site/HomeMoves.tsx";
import { homeMoves } from "../site/siteFields.ts";

type Apply = (batch: CanvasBatch) => CommandResult<ApplyResult>;

function Actions({ onClose, confirm, disabled, danger, onConfirm }: {
  onClose: () => void;
  confirm: string;
  disabled?: boolean;
  danger?: boolean;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="lh-editor-dialog-actions">
      <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onClose}>{t("pages.cancel")}</button>
      <button type="button" className={`lh-button lh-button--${danger ? "danger" : "primary"} lh-button--compact`} disabled={disabled} onClick={onConfirm}>{confirm}</button>
    </div>
  );
}

const Failure = ({ message }: { message: string | null }) => (message ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{message}</p> : null);

const Named = ({ intro, names }: { intro: string; names: readonly string[] }) => (
  <>
    <p>{intro}</p>
    <ul className="lh-command-list lh-change-list" aria-label={intro}>
      {names.map((name, index) => <li key={index} dir="auto">{name}</li>)}
    </ul>
  </>
);

export function DeletePagesDialog({ open, document, activePageId, onApply, onClose, onDone }: {
  /** The pages that start checked; null when the window is closed. */
  open: readonly string[] | null;
  document: Document;
  activePageId: string;
  onApply: Apply;
  onClose: () => void;
  onDone: (nextActivePageId: string, message: string) => void;
}) {
  const { t, tCount } = useI18n();
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(new Set(open ?? []));
  const [error, setError] = React.useState<string | null>(null);
  // The ticks are right in the first frame the window opens: adjusting the state during the render that
  // receives `open`, not in an effect after it, so a quick press cannot delete the wrong set.
  const [seenOpen, setSeenOpen] = React.useState(open);
  if (seenOpen !== open) {
    setSeenOpen(open);
    setChosen(new Set(open ?? []));
    setError(null);
  }
  if (!open) return null;
  const pages = pagesAtStake(document);
  const marked = pages.filter((page) => chosen.has(page.id));
  const incoming = linksLeadingIn(document, marked.map((page) => page.id));
  const moves = homeMoves(document, document.manifest.pages.filter((page) => !chosen.has(page.id.value)));
  const toggle = (id: string) => setChosen((before) => {
    const next = new Set(before);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const confirm = () => {
    const built = deletePagesCommand({ document, pageIds: marked.map((page) => page.id), activePageId });
    if (!built.ok) return setError(built.message);
    const result = onApply(built.batch);
    if (!result.ok) return setError(result.error.message);
    onDone(built.nextActivePageId, t("pages.delete.done", { count: built.count }));
  };
  return createPortal(
    <EditorDialog open title={t("pages.delete.title")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("pages.delete.title")}</h2>
        <Fieldset className="lh-page-choices">
          <legend>{t("pages.delete.choose")}</legend>
          {pages.map((page, index) => (
            <label key={page.id} className="lh-page-choice">
              <input type="checkbox" data-autofocus={index === 0 ? true : undefined} checked={chosen.has(page.id)} onChange={() => toggle(page.id)} />
              <span>
                <b dir="auto">{pageLabel(page.name)}</b>
                <span className="lh-page-choice-facts">{`${pluralLayers(page.layers)} · ${t("pages.delete.links", { count: page.links })}`}</span>
                {page.components.length > 0 ? <span className="lh-page-choice-facts">{t("pages.delete.components", { names: page.components.join(", ") })}</span> : null}
              </span>
            </label>
          ))}
        </Fieldset>
        <HomeMoves moves={moves} />
        {incoming > 0 ? <p role="status" data-testid="pages-delete-incoming">{tCount("pages.delete.incoming", incoming)}</p> : null}
        {marked.length === pages.length ? <p role="status">{t("pages.delete.all")}</p> : null}
        <Failure message={error} />
        <Actions onClose={onClose} danger confirm={t("pages.delete.confirm", { count: marked.length })} disabled={marked.length === 0} onConfirm={confirm} />
      </div>
    </EditorDialog>,
    window.document.body,
  );
}

export function DuplicatePageDialog({ broken, onClose, onConfirm }: {
  /** The links that the copy does not take; null when the window is closed. */
  broken: readonly string[] | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  if (!broken) return null;
  return createPortal(
    <EditorDialog open title={t("command.duplicatePage")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("command.duplicatePage")}</h2>
        <Named intro={t("pages.duplicate.broken")} names={broken} />
        <Actions onClose={onClose} confirm={t("pages.duplicate.confirm")} onConfirm={onConfirm} />
      </div>
    </EditorDialog>,
    window.document.body,
  );
}

export function MoveToPageDialog({ open, document, pageId, sceneNodes, onCommand, onClose, onDone }: {
  /** The layers to move; null when the window is closed. */
  open: readonly string[] | null;
  document: Document;
  pageId: string;
  sceneNodes: readonly SceneBox[] | null;
  onCommand: Apply;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const targetId = React.useId();
  const others = document.manifest.pages.filter((page) => page.id.value !== pageId);
  const [chosen, setChosen] = useStateOf<string | null>(open, null);
  const [error, setError] = useStateOf<string | null>(open, null);
  if (!open) return null;
  const target = others.find((page) => page.id.value === chosen) ?? others[0];
  const plan = target ? planMoveToPage({ document, pageId, ids: open, targetPageId: target.id.value, sceneNodes }) : null;
  const confirm = () => {
    if (!plan?.ok || !target) return;
    const result = onCommand(plan.batch);
    if (!result.ok) return setError(result.error.message);
    onDone(t("movepage.done", { name: target.name, layers: pluralLayers(plan.count) }));
  };
  return (
    <EditorDialog open title={t("movepage.title")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("movepage.title")}</h2>
        {target ? (
          <label htmlFor={targetId}>
            {t("movepage.target")}
            <select id={targetId} className="lh-page-target" data-autofocus value={target.id.value} onChange={(event) => { setChosen(event.target.value); setError(null); }}>
              {others.map((page) => <option key={page.id.value} value={page.id.value}>{pageLabel(page.name)}</option>)}
            </select>
          </label>
        ) : <p>{t("movepage.onlyPage")}</p>}
        {plan?.ok ? (
          <>
            {plan.removedLinks.length > 0 ? <Named intro={t("movepage.links")} names={plan.removedLinks} /> : null}
            {plan.leftSections.length > 0 ? <p>{t("movepage.sections", { names: plan.leftSections.join(", ") })}</p> : null}
            {plan.leftSources.length > 0 ? <Named intro={t("movepage.sources")} names={plan.leftSources.map((left) => t("movepage.sourceName", left))} /> : null}
            {plan.leftWaiting.length > 0 ? <Named intro={t("movepage.sourcesWait")} names={plan.leftWaiting.map((left) => t("movepage.sourceName", left))} /> : null}
            {plan.modes.length > 0 ? <Named intro={t("movepage.modes")} names={plan.modes} /> : null}
            {plan.uncovered.length > 0 ? <Named intro={t("movepage.uncovered")} names={plan.uncovered} /> : null}
            {plan.startScreen ? <p>{t(plan.startScreen === "follows" ? "movepage.startFollows" : "movepage.startDropped")}</p> : null}
          </>
        ) : null}
        <Failure message={error ?? (plan && !plan.ok ? plan.message : null)} />
        <Actions
          onClose={onClose}
          confirm={plan?.ok && plan.removedLinks.length > 0 ? t("movepage.confirmRemove", { count: plan.removedLinks.length }) : t("movepage.confirm")}
          disabled={!plan?.ok}
          onConfirm={confirm}
        />
      </div>
    </EditorDialog>
  );
}
