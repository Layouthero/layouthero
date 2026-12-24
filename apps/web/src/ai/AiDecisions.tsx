// AI09: approve, see, replace and delete the decisions the AI is asked to respect. Collapsed in the assistant.
import * as React from "react";
import { currentAcceptedDecisions, type BriefDocument, type Document } from "@layouthero/core";
import type { IndexedDecision } from "@layouthero/task-composer";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { AiProjectMemory } from "./AiProjectMemory.tsx";
import { privateLayerIds } from "./aiContext.ts";
import { MAX_DECISION_CHARS, approveDecision, deleteDecision, type ApproveDecisionInput } from "./aiDecisions.ts";
import { useAiMemory } from "./aiMemory.ts";

export interface AiDecisionsProps {
  document: Document;
  selection: readonly string[];
  brief: BriefDocument | null;
}

export function AiDecisions({ document, selection, brief }: AiDecisionsProps): React.ReactElement {
  const { t } = useI18n();
  const projectId = document.manifest.project_id.value;
  const decisions = useAiMemory().decisions.filter((decision) => decision.scope.project_id === projectId);
  const [text, setText] = React.useState("");
  const [rationale, setRationale] = React.useState("");
  const [limited, setLimited] = React.useState(false);
  const [replacing, setReplacing] = React.useState<IndexedDecision | null>(null);
  const [note, setNote] = React.useState<{ text: string; error: boolean } | null>(null);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const id = React.useId();
  const layers = React.useMemo(() => {
    const hidden = new Set(privateLayerIds(document));
    return selection.filter((entry) => !hidden.has(entry));
  }, [document, selection]);
  const names = React.useMemo(() => new Map(document.manifest.pages.flatMap((page) => page.nodes.map((node) => [node.id.value, node.name] as const))), [document]);
  const accepted = brief ? currentAcceptedDecisions(brief) : [];
  const inForce = new Set(decisions.map((decision) => decision.id));
  const offered = accepted.filter((decision) => !inForce.has(decision.id));
  const outdated = (decision: IndexedDecision) => decision.source === "brief" && brief !== null && !accepted.some((entry) => entry.id === decision.id && entry.decision.trim() === decision.decision);

  const approve = (input: Omit<ApproveDecisionInput, "document">) => {
    const result = approveDecision({ document, ...input });
    setNote(result.ok ? { text: t("ai.decisions.approved"), error: false } : { text: t(`ai.decisions.refused.${result.reason}`), error: true });
    if (!result.ok) return;
    setText("");
    setRationale("");
    setReplacing(null);
    setLimited(false);
  };

  return (
    <details className="lh-technical-details" data-testid="ai-decisions">
      <summary>{t("ai.decisions.summary", { count: decisions.length })}</summary>
      <p className="lh-hint">{t("ai.decisions.hint")}</p>
      {decisions.length > 0 ? (
        <ul>
          {decisions.map((decision) => (
            <li key={decision.id} data-decision={decision.id}>
              <p>
                <strong>{decision.decision}</strong>
                {decision.rationale ? <> — {decision.rationale}</> : null}
                <br />
                <span className="lh-hint">
                  {decision.id} · {decision.scope.node_ids ? t("ai.decisions.layers", { names: decision.scope.node_ids.map((entry) => names.get(entry) ?? entry).join(", ") }) : t("ai.decisions.project")}
                </span>
              </p>
              {outdated(decision) ? <p className="lh-hint">{t("ai.decisions.outdated")}</p> : null}
              <div className="lh-editor-actions">
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("ai.decisions.replaceNamed", { text: decision.decision })}
                  onClick={() => {
                    setReplacing(decision);
                    setText(decision.decision);
                    setRationale(decision.rationale);
                    textRef.current?.focus();
                  }}
                >
                  {t("ai.decisions.replace")}
                </Button>
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("ai.decisions.deleteNamed", { text: decision.decision })}
                  onClick={() => {
                    deleteDecision(projectId, decision.id);
                    setReplacing((current) => (current?.id === decision.id ? null : current));
                    setNote({ text: t("ai.decisions.deleted"), error: false });
                  }}
                >
                  {t("ai.decisions.delete")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {offered.length > 0 ? (
        <>
          <h4>{t("ai.decisions.fromBrief")}</h4>
          <ul>
            {offered.map((decision) => (
              <li key={decision.id}>
                {decision.decision}{" "}
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("ai.decisions.takeNamed", { text: decision.decision })}
                  onClick={() =>
                    approve({
                      text: decision.decision.trim(),
                      rationale: decision.rationale,
                      briefDecisionId: decision.id,
                      requirementIds: brief!.requirements.filter((entry) => entry.decisionIds.includes(decision.id)).map((entry) => entry.id),
                    })
                  }
                >
                  {t("ai.decisions.take")}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <form
        aria-label={t("ai.decisions.form")}
        onSubmit={(event) => {
          event.preventDefault();
          const keep = replacing?.scope.node_ids ?? [];
          approve({ text: text.trim(), rationale: rationale.trim(), nodeIds: limited ? layers : keep, ...(replacing ? { replaces: replacing.id } : {}) });
        }}
      >
        {replacing ? (
          <p className="lh-hint">
            {t("ai.decisions.replacing", { text: replacing.decision })}{" "}
            <Button type="button" variant="ghost" size="compact" onClick={() => setReplacing(null)}>
              {t("ai.cancel")}
            </Button>
          </p>
        ) : null}
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-text`}>{t("ai.decisions.text")}</label>
          <textarea id={`${id}-text`} ref={textRef} className="lh-inspector-input" rows={2} maxLength={MAX_DECISION_CHARS} value={text} onChange={(event) => setText(event.currentTarget.value)} />
        </div>
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-why`}>{t("ai.decisions.rationale")}</label>
          <input id={`${id}-why`} className="lh-inspector-input" maxLength={MAX_DECISION_CHARS} value={rationale} onChange={(event) => setRationale(event.currentTarget.value)} />
        </div>
        <label className="lh-checkbox-row">
          <input type="checkbox" checked={limited} disabled={layers.length === 0} onChange={(event) => setLimited(event.currentTarget.checked)} />
          <span>{t("ai.decisions.limit", { count: layers.length })}</span>
        </label>
        <Button type="submit" variant="ghost" size="compact" disabled={text.trim().length === 0 || (limited && layers.length === 0)}>
          {t(replacing ? "ai.decisions.approveReplace" : "ai.decisions.approve")}
        </Button>
      </form>
      {note ? (
        <p role={note.error ? "alert" : "status"} className={note.error ? "lh-inspector-status lh-inspector-status--error" : "lh-hint"}>
          {note.text}
        </p>
      ) : null}
      <h4>{t("ai.memory.title")}</h4>
      <AiProjectMemory projectId={projectId} name={document.manifest.title} />
    </details>
  );
}

/**
 * The decisions the task was asked to respect. It says what was sent, not that the model kept to it. One that
 * was replaced or deleted since is counted, never cited.
 */
export function AiSentDecisions({ taskId }: { taskId: string }): React.ReactElement | null {
  const { t } = useI18n();
  const { runs, decisions } = useAiMemory();
  const run = runs.find((entry) => entry.journal.run_id === taskId);
  if (!run || run.decisionIds.length === 0) return null;
  const cited = decisions.filter((decision) => decision.scope.project_id === run.projectId && run.decisionIds.includes(decision.id));
  const gone = run.decisionIds.length - cited.length;
  return (
    <div data-testid="ai-sent-decisions">
      {cited.length > 0 ? <p className="lh-hint">{t("ai.decisions.sent")}</p> : null}
      <ul>
        {cited.map((decision) => (
          <li key={decision.id}>
            {decision.decision} <span className="lh-hint">({decision.id})</span>
          </li>
        ))}
        {gone > 0 ? <li className="lh-hint">{t("ai.decisions.gone", { count: gone })}</li> : null}
      </ul>
    </div>
  );
}
