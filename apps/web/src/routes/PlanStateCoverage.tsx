import * as React from "react";
import { Link } from "react-router-dom";
import type { DocumentStateCoverage } from "@layouthero/quality";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";

/**
 * State coverage per screen/frame (M6-03.01). Computed from the real document by
 * `evaluateDocumentStateCoverage`: a state is covered only when the document holds evidence for it
 * (the screen's frame for the default state, a layer named after the state for the others).
 */
export const PlanStateCoverage: React.FC<{
  coverage: DocumentStateCoverage | null;
  /** Declares (or replaces) the exception for an uncovered state. Never marks the state covered. */
  onDeclareException?: (stateId: string, reason: string) => void;
  onRemoveException?: (stateId: string) => void;
  /** M6-02.02: creates the frame of an uncovered state of a screen that has a frame. */
  onCreateStateFrame?: (screenId: string, stateId: string) => void;
  /** Design path of the layer that is the evidence, or null. */
  openPathOf?: (nodeId: string) => string | null;
}> = ({ coverage, onDeclareException, onRemoveException, onCreateStateFrame, openPathOf }) => {
  const { t } = useI18n();
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  return (
    <section className="lh-plan-card" aria-labelledby="brief-coverage-heading" data-testid="plan-state-coverage">
      <h2 id="brief-coverage-heading">{t("plan.coverage.title")}</h2>
      {!coverage ? (
        <p className="lh-hint" data-testid="plan-state-coverage-noproject">
          {t("plan.coverage.noProject")}
        </p>
      ) : (
        <>
          <p data-testid="plan-state-coverage-summary" role="status">
            {t("plan.coverage.summary", {
              covered: coverage.report.states.requiredCovered,
              total: coverage.report.states.requiredTotal,
              criticalCovered: coverage.report.states.criticalCovered,
              criticalTotal: coverage.report.states.criticalTotal,
            })}
          </p>
          {coverage.exceptions.length > 0 ? (
            <p data-testid="plan-state-coverage-exceptions" role="status">
              {t("plan.coverage.exceptionSummary", { count: coverage.exceptions.length })}
            </p>
          ) : null}
          {coverage.frames.map((entry) => {
            const headingId = `plan-coverage-${entry.screenId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
            return (
              <div
                key={entry.screenId}
                className="lh-coverage-screen"
                data-testid={`plan-coverage-screen-${entry.screenId}`}
                data-frame-exists={entry.frameExists ? "true" : "false"}
                role="group"
                aria-labelledby={headingId}
              >
                <h3 id={headingId}>{entry.screenName}</h3>
                <p className="lh-brief-trace">
                  {/* The name of the frame says something only when it is not the name of the screen. */}
                  {!entry.frameExists
                    ? `${t("plan.coverage.noFrame")} `
                    : entry.frameName && entry.frameName !== entry.screenName
                      ? `${t("plan.coverage.frame", { frame: layerLabel(entry.frameName) })} `
                      : ""}
                  {t("plan.coverage.screenRequired", { covered: entry.requiredCovered, total: entry.requiredTotal })}
                </p>
                <ul className="lh-coverage-list">
                  {entry.states.map((state) => (
                    <li
                      key={state.stateId}
                      className={`lh-coverage-state lh-coverage-state--${state.covered ? "covered" : "missing"}`}
                      data-testid={`plan-coverage-state-${state.stateId}`}
                      data-covered={state.covered ? "true" : "false"}
                    >
                      <span>{state.stateName}</span>
                      <span className="lh-scope-status">
                        {state.covered ? t("plan.coverage.covered") : t("plan.coverage.missing")}
                      </span>
                      <span className="lh-coverage-evidence">
                        {state.critical
                          ? t("plan.coverage.critical")
                          : state.required
                            ? t("plan.coverage.required")
                            : t("plan.coverage.optional")}
                        {state.evidence
                          ? `. ${t(
                              state.evidence.kind === "frame" ? "plan.coverage.evidenceFrame" : "plan.coverage.evidenceLayer",
                              { name: layerLabel(state.evidence.name) },
                            )}`
                          : ""}
                      </span>
                      {state.evidence && openPathOf?.(state.evidence.nodeId) ? (
                        <Link
                          to={openPathOf(state.evidence.nodeId)!}
                          data-testid={`plan-coverage-open-${state.stateId}`}
                          aria-label={t("plan.coverage.openAria", { state: state.stateName })}
                        >
                          {t("plan.openInDesign")}
                        </Link>
                      ) : null}
                      {!state.covered && entry.frameExists && onCreateStateFrame ? (
                        <button
                          type="button"
                          className="lh-button lh-button--ghost lh-button--compact"
                          data-testid={`plan-coverage-create-${state.stateId}`}
                          aria-label={t("plan.createStateFrameAria", { state: state.stateName, screen: entry.screenName })}
                          onClick={() => onCreateStateFrame(entry.screenId, state.stateId)}
                        >
                          {t("plan.createStateFrame")}
                        </button>
                      ) : null}
                      {state.exception ? (
                        <span className="lh-coverage-evidence" data-testid={`plan-coverage-exception-${state.stateId}`}>
                          <strong className="lh-scope-status">{t("plan.coverage.exception")}</strong>{" "}
                          {t("plan.coverage.exceptionDetail", {
                            reason: state.exception.reason,
                            author: state.exception.author,
                            revision: state.exception.revision,
                          })}
                          {onRemoveException ? (
                            <>
                              {" "}
                              <button
                                type="button"
                                className="lh-button lh-button--ghost lh-button--compact"
                                data-testid={`plan-coverage-exception-remove-${state.stateId}`}
                                aria-label={t("plan.coverage.exceptionRemoveAria", { state: state.stateName })}
                                onClick={() => onRemoveException(state.stateId)}
                              >
                                {t("plan.coverage.exceptionRemove")}
                              </button>
                            </>
                          ) : null}
                        </span>
                      ) : !state.covered && onDeclareException ? (
                        <details className="lh-coverage-exception">
                        <summary>
                          {t("plan.coverage.notNeeded")}
                          <span className="lh-sr-only"> {state.stateName}</span>
                        </summary>
                        <form
                          className="lh-coverage-exception-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const reason = (drafts[state.stateId] ?? "").trim();
                            if (!reason) return;
                            onDeclareException(state.stateId, reason);
                            setDrafts((current) => ({ ...current, [state.stateId]: "" }));
                          }}
                        >
                          <input
                            type="text"
                            className="lh-inspector-input"
                            placeholder={t("plan.coverage.reason")}
                            value={drafts[state.stateId] ?? ""}
                            data-testid={`plan-coverage-exception-reason-${state.stateId}`}
                            aria-label={t("plan.coverage.exceptionReasonLabel", { state: state.stateName })}
                            onChange={(event) => setDrafts((current) => ({ ...current, [state.stateId]: event.target.value }))}
                          />
                          <button type="submit" className="lh-button lh-button--ghost lh-button--compact" data-testid={`plan-coverage-exception-add-${state.stateId}`}>
                            {t("plan.coverage.exceptionAdd")}
                          </button>
                        </form>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <details>
            <summary>{t("plan.coverage.how")}</summary>
            <p>{t("plan.coverage.body")}</p>
          </details>
        </>
      )}
    </section>
  );
};
