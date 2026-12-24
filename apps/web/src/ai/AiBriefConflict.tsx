// AI10: the brief requirement a request or a result goes against, with a variant that keeps it. Nothing is
// sent or applied until the person has chosen.
import * as React from "react";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import type { AiBriefConflict, AiBriefVerdict } from "./aiBrief.ts";

export function AiRequestConflict({ conflict, disabled, onSend }: { conflict: AiBriefConflict; disabled: boolean; onSend: (command?: string) => void }): React.ReactElement {
  const { t } = useI18n();
  const { requirement, decisionIds, remaining } = conflict;
  const variant = [remaining, t("ai.brief.keep", { title: requirement.title, acceptance: requirement.acceptance })].filter(Boolean).join("\n");
  return (
    <div data-testid="ai-brief-request">
      <p>
        <strong>{requirement.title}</strong> ({requirement.id}) — {requirement.acceptance}
      </p>
      {decisionIds.length > 0 ? <p className="lh-hint">{t("ai.brief.decisions", { ids: decisionIds.join(", ") })}</p> : null}
      <p>{t("ai.brief.variant")}</p>
      <blockquote style={{ whiteSpace: "pre-line" }}>{variant}</blockquote>
      <div className="lh-editor-actions">
        <Button variant="primary" size="compact" disabled={disabled} onClick={() => onSend(variant)}>
          {t("ai.brief.sendVariant")}
        </Button>
        <Button variant="ghost" size="compact" disabled={disabled} onClick={() => onSend()}>
          {t("ai.brief.sendAnyway")}
        </Button>
      </div>
    </div>
  );
}

/** With a merge there is no variant to offer: the person unticks changes themselves. */
export function AiResultConflicts({ verdict, onVariant }: { verdict: AiBriefVerdict; onVariant?: () => void }): React.ReactElement | null {
  const { t } = useI18n();
  const { conflicts, accepted, compliant, setAccepted } = verdict;
  if (conflicts.length === 0) return null;
  return (
    <div role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="ai-brief-result">
      <p>{t("ai.brief.result")}</p>
      <ul>
        {conflicts.map(({ kind, subject, requirement, width }) => (
          <li key={`${requirement.id}|${kind}|${subject}`} data-requirement={requirement.id} data-kind={kind}>
            <strong>{requirement.title}</strong> ({requirement.id}): {t(`ai.brief.kind.${kind}`, { subject })}
            {width ? <> {t("ai.brief.width", { width })}</> : null}
          </li>
        ))}
      </ul>
      {onVariant && compliant ? (
        <Button variant="primary" size="compact" onClick={onVariant}>
          {t("ai.brief.useVariant")}
        </Button>
      ) : (
        <p>{t(onVariant ? "ai.brief.noVariant" : "ai.brief.mergeHint")}</p>
      )}
      <label className="lh-checkbox-row">
        <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.currentTarget.checked)} />
        <span>{t("ai.brief.accept")}</span>
      </label>
    </div>
  );
}
