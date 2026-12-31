import * as React from "react";
import type { ApplyResult, CommandResult, Document, PreviewResult } from "@layouthero/core";
import type { SceneBox } from "./types.ts";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import {
  findReplaceCommand,
  planFindReplace,
  type FindField,
  type FindScope,
} from "./findReplace.ts";
import { whyLayerStays } from "./selection.ts";
import type { CanvasBatch } from "./types.ts";

export interface FindReplaceDialogProps {
  open: boolean;
  document: Document;
  pageId: string;
  selection: readonly string[];
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onClose: () => void;
  onStatus?: (message: string) => void;
  /** Leads to the window for colors: this one finds words. */
  onReplaceColor?: () => void;
}

export const FindReplaceDialog: React.FC<FindReplaceDialogProps> = ({
  sceneNodes,
  open,
  document,
  pageId,
  selection,
  onCommand,
  onPreview,
  onClose,
  onStatus,
  onReplaceColor,
}) => {
  const { t } = useI18n();
  const baseId = React.useId();
  const [query, setQuery] = React.useState("");
  const [replacement, setReplacement] = React.useState("");
  const [scope, setScope] = React.useState<FindScope>("page");
  const [includeNames, setIncludeNames] = React.useState(true);
  const [includeText, setIncludeText] = React.useState(true);
  // Off as in every other tool: "collection" also finds "Collection".
  const [caseSensitive, setCaseSensitive] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setStatus("");
  }, [open]);

  const fields: FindField[] = [];
  if (includeNames) fields.push("name");
  if (includeText) fields.push("text");

  const plan = React.useMemo(
    () =>
      planFindReplace({
        document,
        pageId,
        query,
        replacement,
        scope,
        selection,
        sceneNodes,
        fields,
        caseSensitive,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document, pageId, query, replacement, scope, selection, sceneNodes, includeNames, includeText, caseSensitive],
  );

  const apply = () => {
    const built = findReplaceCommand({
      document,
      pageId,
      query,
      replacement,
      scope,
      selection,
      sceneNodes,
      fields,
      caseSensitive,
      expectedRevision: plan.revision,
    });
    if (!built.ok) {
      setError(built.message);
      setStatus(built.message);
      onStatus?.(built.message);
      return;
    }
    if (onPreview) {
      const preview = onPreview(built.batch);
      if (!preview.ok) {
        setError(preview.error.message);
        return;
      }
    }
    const result = onCommand(built.batch);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    const message = t(built.recalculated ? "findReplace.msg.recalculated" : "findReplace.msg.replaced", { count: built.replacedCount });
    setError(null);
    setStatus(message);
    onStatus?.(message);
    onClose();
  };

  const row = (match: { nodeName: string; field: FindField; occurrences: number }) => (
    <span className="lh-change-head">
      <b>{layerLabel(match.nodeName)}</b>{" "}
      <span>
        {t(match.field === "name" ? "findReplace.kind.name" : "findReplace.kind.text")}
        {match.occurrences > 1 ? ` · ${match.occurrences}×` : null}
      </span>
    </span>
  );

  return (
    <EditorDialog open={open} title={t("findReplace.title")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("findReplace.title")}</h2>
        <label htmlFor={`${baseId}-query`}>
          {t("findReplace.search")}
          <input
            id={`${baseId}-query`}
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label htmlFor={`${baseId}-replacement`}>
          {t("findReplace.replaceWith")}
          <input
            id={`${baseId}-replacement`}
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
          />
        </label>
        <label htmlFor={`${baseId}-scope`}>
          {t("findReplace.scope")}
          <select
            id={`${baseId}-scope`}
            value={scope}
            onChange={(event) => setScope(event.target.value as FindScope)}
          >
            <option value="page">{t("findReplace.scope.page")}</option>
            <option value="selection">{t("findReplace.scope.selection")}</option>
            <option value="project">{t("findReplace.scope.project")}</option>
          </select>
        </label>
        <div className="lh-editor-dialog-options">
          <label>
            <input
              type="checkbox"
              checked={includeNames}
              onChange={(event) => setIncludeNames(event.target.checked)}
            />
            {t("findReplace.layerNames")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={includeText}
              onChange={(event) => setIncludeText(event.target.checked)}
            />
            {t("findReplace.textContent")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={caseSensitive}
              onChange={(event) => setCaseSensitive(event.target.checked)}
            />
            {t("findReplace.matchCase")}
          </label>
        </div>
        <p role="status">
          {t("findReplace.summary", {
            total: plan.totalOccurrences,
            replaceable: plan.replaceableOccurrences,
            blocked: plan.blockedOccurrences,
          })}
        </p>
        {plan.matches.length > 0 ? (
          <ul className="lh-command-list lh-change-list" aria-label={t("findReplace.replaceable")}>
            {plan.matches.map((match) => (
              <li key={`${match.pageId}-${match.nodeId}-${match.field}`}>
                {row(match)}
                <span className="lh-change-text">
                  <span className="lh-change-before">{match.before}</span>
                  {" → "}
                  <span className="lh-change-after">{match.after}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {plan.blocked.length > 0 ? (
          <ul className="lh-command-list lh-change-list" aria-label={t("findReplace.blockedList")}>
            {plan.blocked.map((match) => (
              <li key={`${match.pageId}-${match.nodeId}-${match.field}`}>
                {row(match)}
                <span className="lh-change-blocked">{whyLayerStays(match.reason)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {onReplaceColor ? (
          <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onReplaceColor}>
            {t("findReplace.replaceColor")}
          </button>
        ) : null}
        {error ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{error}</p> : null}
        {status && !error ? <p role="status" className="lh-inspector-status">{status}</p> : null}
        <div className="lh-editor-dialog-actions">
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            onClick={onClose}
          >
            {t("findReplace.cancel")}
          </button>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--compact"
            disabled={query.length === 0 || plan.replaceableOccurrences === 0}
            onClick={apply}
          >
            {t("findReplace.replaceAll")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
};
