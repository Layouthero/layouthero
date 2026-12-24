import * as React from "react";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import type { ApplyResult, CommandResult, Document, PreviewResult } from "@layouthero/core";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { planRename, renameLayersCommand, type RenameScope } from "./rename.ts";
import { describeSelectionBlock } from "./selection.ts";
import type { CanvasBatch } from "./types.ts";

export interface BatchRenameDialogProps {
  open: boolean;
  document: Document;
  pageId: string;
  selection: readonly string[];
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onClose: () => void;
  onStatus?: (message: string) => void;
}

export const BatchRenameDialog: React.FC<BatchRenameDialogProps> = ({
  open,
  document,
  pageId,
  selection,
  onCommand,
  onPreview,
  onClose,
  onStatus,
}) => {
  const { t } = useI18n();
  const baseId = React.useId();
  const [pattern, setPattern] = React.useState("Card-{n}");
  const [startIndexText, setStartIndexText] = React.useState("1");
  const [paddingText, setPaddingText] = React.useState("2");
  const [scope, setScope] = React.useState<RenameScope>("selection");
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setStatus("");
    setScope(selection.length > 0 ? "selection" : "page");
  }, [open, selection]);

  const { locale } = useI18n();
  const startIndex = startIndexText.trim() === "" ? 0 : numberDraft(startIndexText, locale);
  const padding = paddingText.trim() === "" ? 0 : numberDraft(paddingText, locale);
  const options = { pattern, startIndex, padding };
  const plan = React.useMemo(
    () =>
      planRename({
        document,
        pageId,
        scope,
        selection,
        options,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document, pageId, scope, selection, pattern, startIndexText, paddingText],
  );
  const page = document.manifest.pages.find((item) => item.id.value === pageId) ?? null;

  const apply = () => {
    const built = renameLayersCommand({
      document,
      pageId,
      scope,
      selection,
      options,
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
    const message = t("batchRename.msg.renamed", { count: built.changedCount, revision: result.value.revision });
    setError(null);
    setStatus(message);
    onStatus?.(message);
    onClose();
  };

  return (
    <EditorDialog open={open} title={t("batchRename.title")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("batchRename.title")}</h2>
        <label htmlFor={`${baseId}-pattern`}>
          <span>
            {t("batchRename.patternPre")}<code>{"{n}"}</code>{t("batchRename.patternMid")}<code>{"{name}"}</code>{t("batchRename.patternPost")}
          </span>
          <input
            id={`${baseId}-pattern`}
            data-autofocus
            value={pattern}
            onChange={(event) => setPattern(event.target.value)}
          />
        </label>
        <div className="lh-editor-dialog-row">
          <label htmlFor={`${baseId}-start`}>
            {t("batchRename.startIndex")}
            <LocaleNumberInput id={`${baseId}-start`} value={startIndexText} onChange={setStartIndexText} />
          </label>
          <label htmlFor={`${baseId}-padding`}>
            {t("batchRename.padding")}
            <LocaleNumberInput id={`${baseId}-padding`} value={paddingText} onChange={setPaddingText} />
          </label>
          <label htmlFor={`${baseId}-scope`}>
            {t("batchRename.scope")}
            <select
              id={`${baseId}-scope`}
              value={scope}
              onChange={(event) => setScope(event.target.value as RenameScope)}
            >
              <option value="selection">{t("batchRename.scope.selection")}</option>
              <option value="page">{t("batchRename.scope.page")}</option>
            </select>
          </label>
        </div>
        {plan.ok ? (
          <>
            <p role="status">
              {t("batchRename.preview", { changed: plan.changedCount, blocked: plan.blockedCount })}
            </p>
            <ul className="lh-command-list lh-change-list" aria-label={t("batchRename.namePreview")}>
              {plan.entries.map((entry) => (
                <li key={entry.id}>
                  <span className="lh-change-before">{entry.before}</span>
                  {" → "}
                  {entry.after === null ? (
                    <span className="lh-change-blocked">
                      {entry.blockedReason
                        ? page
                          ? describeSelectionBlock(page, entry.id, entry.blockedReason)
                          : entry.blockedReason
                        : t("batchRename.blockedWord")}
                    </span>
                  ) : (
                    <span className="lh-change-after">{entry.after}</span>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p role="status">{plan.message}</p>
        )}
        {error ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{error}</p> : null}
        {status && !error ? <p role="status" className="lh-inspector-status">{status}</p> : null}
        <div className="lh-editor-dialog-actions">
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            onClick={onClose}
          >
            {t("batchRename.cancel")}
          </button>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--compact"
            disabled={!plan.ok || plan.changedCount === 0}
            onClick={apply}
          >
            {t("batchRename.apply")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
};
