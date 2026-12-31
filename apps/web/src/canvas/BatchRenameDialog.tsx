import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import {
  MAX_RENAME_PATTERN,
  planRenames,
  renameIssue,
  renameRule,
  type ApplyResult,
  type CommandResult,
  type Document,
  type Page,
  type RenameEntry,
  type RenameRule,
} from "@layouthero/core";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerLabel, pageLabel } from "../i18n/shownName.ts";
import { GrowingList } from "./GrowingList.tsx";
import { renamePages, renameSources, type RenameScope } from "./rename.ts";
import { useRegexNames, type RegexRunner } from "./renameRegex.ts";
import { selectionBlock, whyLayerStays } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";
import type { CanvasBatch } from "./types.ts";

export interface BatchRenameDialogProps {
  open: boolean;
  document: Document;
  pageId: string;
  selection: readonly string[];
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onClose: () => void;
  onStatus?: (message: string) => void;
  /** How a regular expression is run; the worker, unless a test says otherwise. */
  runRegex?: RegexRunner;
}

type Mode = RenameRule["kind"];
type Case = Extract<RenameRule, { kind: "case" }>["to"];

export const BatchRenameDialog: React.FC<BatchRenameDialogProps> = ({
  sceneNodes,
  open,
  document,
  pageId,
  selection,
  onCommand,
  onClose,
  onStatus,
  runRegex,
}) => {
  const { t, locale } = useI18n();
  const baseId = React.useId();
  const [mode, setMode] = React.useState<Mode>("number");
  const [pattern, setPattern] = React.useState("Card-{n}");
  const [startIndexText, setStartIndexText] = React.useState("1");
  const [paddingText, setPaddingText] = React.useState("2");
  const [find, setFind] = React.useState("");
  const [replacement, setReplacement] = React.useState("");
  const [regex, setRegex] = React.useState(false);
  const [matchCase, setMatchCase] = React.useState(false);
  const [letterCase, setLetterCase] = React.useState<Case>("title");
  // The scope and the page are those of the moment the window opened. A change of the selection or of the page under
  // it, as when someone else deletes them, must not give the rule more layers to work on.
  const [scope, setScope] = useStateOf<RenameScope>(open, selection.length > 0 ? "selection" : "page");
  const [openedPage] = useStateOf(open, pageId);
  const [error, setError] = useStateOf<string | null>(open, null);
  const rule = React.useMemo<RenameRule>(() => {
    if (mode === "replace") return { kind: "replace", find, replace: replacement, regex, matchCase };
    if (mode === "case") return { kind: "case", to: letterCase };
    const whole = (text: string) => (text.trim() === "" ? 0 : (numberDraft(text, locale) ?? Number.NaN));
    return { kind: "number", pattern, start: whole(startIndexText), padding: whole(paddingText) };
  }, [mode, find, replacement, regex, matchCase, letterCase, pattern, startIndexText, paddingText, locale]);

  const issue = renameIssue(rule);
  const pages = React.useMemo(() => (open ? renamePages(document, openedPage, scope, selection) : []), [open, document, openedPage, scope, selection]);
  const regexRule = open && issue === null && rule.kind === "replace" && rule.regex ? rule : null;
  const sources = React.useMemo(() => (regexRule ? renameSources(document, pages) : []), [regexRule !== null, document, pages]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useRegexNames(regexRule, sources, runRegex);
  const answered = regexRule && found.state === "done" ? found.name : null;
  const plan = React.useMemo(() => {
    if (!open || issue !== null || (regexRule && !answered)) return null;
    return planRenames(document, { pages, name: answered ?? renameRule(rule) });
  }, [open, issue, regexRule, answered, document, pages, rule]);

  const pageById = React.useMemo(() => new Map(document.manifest.pages.map((page) => [page.id.value, page])), [document]);
  const nothingChosen = scope === "selection" && selection.length === 0;

  const why = (entry: RenameEntry): string => {
    if (entry.left === "empty") return t("batchRename.leftEmpty");
    if (entry.left === "too_long") return t("batchRename.leftTooLong");
    if (entry.left === "empty_match") return t("batchRename.leftEmptyMatch");
    const page = pageById.get(entry.pageId) as Page;
    const block = selectionBlock(shownPage(document, page, sceneNodes), entry.nodeId);
    return block.ok ? t("batchRename.blockedWord") : whyLayerStays(block.reason);
  };

  const apply = () => {
    if (!plan || plan.changed === 0) return;
    const batch: CanvasBatch = { expected_revision: document.manifest.revision, operations: plan.operations };
    // No preview run first: the window is the preview, and a batch that cannot be applied changes nothing. A run of
    // its own doubled the time the page stands still.
    const result = onCommand(batch);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setError(null);
    onStatus?.(t("batchRename.msg.renamed", { count: plan.changed }));
    onClose();
  };

  const said = (): string => {
    if (issue !== null) {
      if (issue === "empty" && mode === "replace") return t("batchRename.issue.nothingToFind");
      return t(`batchRename.issue.${issue}`, { max: MAX_RENAME_PATTERN });
    }
    if (nothingChosen) return t("batchRename.issue.noLayers");
    if (!plan) return t(found.state === "slow" ? "batchRename.tooSlow" : found.state === "failed" ? "batchRename.failed" : "batchRename.running");
    if (plan.entries.length === 0) return t("batchRename.unchanged");
    return t("batchRename.preview", { changed: plan.changed, blocked: plan.left });
  };

  return (
    <EditorDialog open={open} title={t("batchRename.title")} onClose={onClose} className="lh-editor-dialog--long">
      <div className="lh-command-palette">
        <h2>{t("batchRename.title")}</h2>
        <label htmlFor={`${baseId}-mode`}>
          {t("batchRename.mode")}
          <select id={`${baseId}-mode`} value={mode} onChange={(event) => setMode(event.target.value as Mode)}>
            <option value="number">{t("batchRename.mode.number")}</option>
            <option value="replace">{t("batchRename.mode.replace")}</option>
            <option value="case">{t("batchRename.mode.case")}</option>
          </select>
        </label>
        {mode === "number" ? (
          <>
            <label htmlFor={`${baseId}-pattern`}>
              <span>
                {t("batchRename.patternPre")}<code>{"{n}"}</code>{t("batchRename.patternMid")}<code>{"{name}"}</code>{t("batchRename.patternPost")}
              </span>
              <input id={`${baseId}-pattern`} data-autofocus value={pattern} onChange={(event) => setPattern(event.target.value)} />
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
            </div>
          </>
        ) : null}
        {mode === "replace" ? (
          <>
            <label htmlFor={`${baseId}-find`}>
              {t("batchRename.find")}
              <input id={`${baseId}-find`} value={find} onChange={(event) => setFind(event.target.value)} />
            </label>
            <label htmlFor={`${baseId}-replace`}>
              {t("batchRename.replaceWith")}
              <input id={`${baseId}-replace`} value={replacement} onChange={(event) => setReplacement(event.target.value)} />
            </label>
            <div className="lh-editor-dialog-options">
              <label>
                <input type="checkbox" checked={regex} onChange={(event) => setRegex(event.target.checked)} />
                {t("batchRename.regex")}
              </label>
              <label>
                <input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} />
                {t("batchRename.matchCase")}
              </label>
            </div>
          </>
        ) : null}
        {mode === "case" ? (
          <label htmlFor={`${baseId}-case`}>
            {t("batchRename.case")}
            <select id={`${baseId}-case`} value={letterCase} onChange={(event) => setLetterCase(event.target.value as Case)}>
              <option value="title">{t("batchRename.case.title")}</option>
              <option value="upper">{t("batchRename.case.upper")}</option>
              <option value="lower">{t("batchRename.case.lower")}</option>
            </select>
          </label>
        ) : null}
        <label htmlFor={`${baseId}-scope`}>
          {t("batchRename.scope")}
          <select id={`${baseId}-scope`} value={scope} onChange={(event) => setScope(event.target.value as RenameScope)}>
            <option value="selection">{t("batchRename.scope.selection")}</option>
            <option value="page">{t("batchRename.scope.page")}</option>
            <option value="file">{t("batchRename.scope.file")}</option>
          </select>
        </label>
        <p role="status">{said()}</p>
        {plan && plan.entries.length > 0 ? (
          <GrowingList
            key={`${JSON.stringify(rule)} ${scope}`}
            items={plan.entries}
            label={t("batchRename.namePreview")}
            more={(count) => t("batchRename.more", { count })}
            render={(entry) => (
              <li key={`${entry.pageId}-${entry.nodeId}`}>
                {scope === "file" ? <span className="lh-change-head">{pageLabel(entry.pageName)}</span> : null}
                <span className="lh-change-before">{layerLabel(entry.before)}</span>
                {" → "}
                {entry.left ? <span className="lh-change-blocked">{why(entry)}</span> : <span className="lh-change-after">{entry.after}</span>}
              </li>
            )}
          />
        ) : null}
        {error ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{error}</p> : null}
        <div className="lh-editor-dialog-actions">
          <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onClose}>
            {t("batchRename.cancel")}
          </button>
          <button type="button" className="lh-button lh-button--primary lh-button--compact" disabled={!plan || plan.changed === 0} onClick={apply}>
            {t("batchRename.apply")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
};
