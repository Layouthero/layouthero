import { ruleName } from "../i18n/ruleName.ts";
import * as React from "react";
import { ListChecks } from "lucide-react";
import type { ApplyResult, CommandResult, Document } from "@layouthero/core";
import { issueKey, type QualityIssue } from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../components/Button.tsx";
import type { CanvasBatch } from "../canvas/types.ts";
import { findingText, namesInText } from "../i18n/engineMessages.ts";
import { stateLabel, useI18n } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { FindingFixDialog } from "./FindingFixDialog.tsx";
import { FIXABLE_RULES, issueNodeIds } from "./findingFix.ts";
import type { EditAuditStore } from "./useEditAudit.ts";

/** Findings listed at once; rendering thousands of rows would block the editor. */
export const EDIT_AUDIT_LIST_LIMIT = 100;

/** AI13 / AI14 in the editor: the findings of the last edit, and their safe fixes. */
export const EditAuditPanel: React.FC<{
  store: EditAuditStore;
  document: Document;
  pageId: string;
  onSelect: (ids: string[]) => void;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** Renderer for the pictures of a fix; loaded only when that dialog opens. */
  loadRenderer?: () => Promise<RustRenderer>;
  /** Opens the design-system window at one value. */
  onOpenDesignSystem?: (key: string) => void;
}> = ({ store, document, pageId, onSelect, onCommand, loadRenderer, onOpenDesignSystem }) => {
  const { t, locale } = useI18n();
  const audit = React.useSyncExternalStore(store.subscribe, store.get);
  const [open, setOpen] = React.useState(false);
  const [fixing, setFixing] = React.useState<QualityIssue | null>(null);
  const [applied, setApplied] = React.useState<{ key: string; revision: number } | null>(null);
  // Indexed only while findings are on screen, not after every edit.
  const listed = open || fixing !== null;
  const names = React.useMemo(
    () => new Map(listed ? document.manifest.pages.flatMap((item) => item.nodes.map((node) => [node.id.value, node.name])) : []),
    [document, listed],
  );
  const onThisPage = React.useMemo(
    () => new Set(listed ? document.manifest.pages.find((item) => item.id.value === pageId)?.nodes.map((node) => node.id.value) : []),
    [document, listed, pageId],
  );
  const text = (issue: QualityIssue) =>
    findingText(issue, locale, {
      layer: (id) => layerWord(names.get(id) ?? id),
      readable: (message) => namesInText(message, (id) => (names.has(id) ? layerWord(names.get(id)) : undefined)),
    });
  const { result } = audit;
  // An accepted VALUE_NOT_LINKED finding is settled: neither counted nor listed here.
  const issues = (result?.issues ?? []).filter((issue) => !(issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.accepted));
  const current = result !== null && result.revision === document.manifest.revision && !audit.pending;

  const outcome =
    applied && current && result!.revision === applied.revision
      ? issues.some((issue) => issueKey(issue) === applied.key)
        ? t("audit.fix.stillThere")
        : t("audit.fix.resolved")
      : null;

  const checking = !audit.failed && result !== null && !current ? t("audit.countStale", { count: issues.length }) : undefined;

  return (
    <div className="lh-edit-audit" data-edit-audit={current ? "ready" : "pending"}>
      <Button variant="ghost" size="compact" aria-expanded={open} data-testid="edit-audit-toggle" data-found={issues.length > 0 || undefined} data-checking={checking ? true : undefined} title={checking} onClick={() => setOpen(!open)}>
        <ListChecks size={14} aria-hidden="true" />
        <span>{audit.failed ? t("audit.failed") : !result ? t("audit.checking") : (checking ?? t("audit.count", { count: issues.length }))}</span>
      </Button>
      <span className="lh-sr-only" aria-live="polite">
        {outcome ?? (current ? t("audit.count", { count: issues.length }) : "")}
      </span>
      {outcome ? <p className="lh-inspector-hint" data-testid="edit-audit-outcome">{outcome}</p> : null}
      {open && result ? (
        <>
          {!result.engine ? <p className="lh-inspector-hint">{t("audit.noEngine")}</p> : null}
          <ul className="lh-edit-audit-list">
            {issues.slice(0, EDIT_AUDIT_LIST_LIMIT).map((issue, index) => {
              const ids = issueNodeIds(issue);
              const onPage = ids.filter((id) => onThisPage.has(id));
              return (
                <li key={`${issueKey(issue)}:${index}`} data-rule={issue.ruleId}>
                  <strong>{stateLabel(locale, "review.severity", issue.severity)}</strong>{" "}
                  <span className="lh-finding-title">{ruleName(t, issue.ruleId)}</span>
                  <p className="lh-inspector-hint">{text(issue)}</p>
                  {onPage.length > 0 ? (
                    <Button variant="ghost" size="compact" onClick={() => onSelect(onPage)}>
                      {t("audit.select")}
                    </Button>
                  ) : null}
                  {issue.ruleId === "VALUE_NOT_LINKED" && issue.design && onOpenDesignSystem ? (
                    <Button variant="ghost" size="compact" data-testid="edit-audit-open-design-system" onClick={() => onOpenDesignSystem(issue.design!.key)}>
                      {t("audit.openDesignSystem")}
                    </Button>
                  ) : null}
                  {FIXABLE_RULES.has(issue.ruleId) && result.engine ? (
                    <Button variant="ghost" size="compact" data-testid="edit-audit-fix" disabled={!current} onClick={() => setFixing(issue)}>
                      {t("audit.fix.show")}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {issues.length > EDIT_AUDIT_LIST_LIMIT ? (
            <p className="lh-inspector-hint">
              {t("audit.truncated", { shown: EDIT_AUDIT_LIST_LIMIT, count: issues.length })}
            </p>
          ) : null}
        </>
      ) : null}
      {fixing ? (
        <FindingFixDialog
          issue={fixing}
          document={document}
          loadRenderer={loadRenderer}
          message={text(fixing)}
          onCommand={onCommand}
          onApplied={(revision) => setApplied({ key: issueKey(fixing), revision })}
          onClose={() => setFixing(null)}
        />
      ) : null}
    </div>
  );
};
