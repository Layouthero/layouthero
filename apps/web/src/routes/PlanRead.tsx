// The read view of Plan and the parts it shares with the edit view. Text only: a change happens in the edit view.
import * as React from "react";
import { Pencil, Plus } from "lucide-react";
import type { BriefDocument, BriefValidationResult } from "@layouthero/core";
import type { DocumentStateCoverage } from "@layouthero/quality";
import { Button } from "../components/Button";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { briefIssueText, briefNumber } from "../i18n/engineMessages.ts";
import { PlanScreens } from "./PlanScreens";
import { PlanStateCoverage } from "./PlanStateCoverage";
import type { FrameRasterResult } from "../play/framePreview.ts";

/** A part that can be filled in from the edit view. */
export type PlanPart = "audience" | "scenarios" | "decisions" | "requirements" | "screens";

/** Nothing was planned yet: the page shows the first step instead of seven empty parts. */
export function isBlankBrief(brief: BriefDocument): boolean {
  return [brief.requirements, brief.audience, brief.scenarios, brief.decisions, brief.screens].every((list) => list.length === 0) && !brief.summary;
}

/** The app writes "owner" and, in the plan of an example, "example"; anything else came with the file and stays as it is. */
export const decisionSource = (t: (key: MessageKey) => string, source: string): string => (source === "owner" ? t("plan.sourceOwner") : source === "example" ? t("plan.sourceExample") : source);

/** What is still missing in the plan. The counts of the check are one step further. */
export function PlanIssues({ brief, validation, testId }: { brief: BriefDocument; validation: BriefValidationResult; testId: string }): React.ReactElement {
  const { t, locale } = useI18n();
  const { counts, coverage, issues, ok } = validation;
  const criticalStates = brief.screens.reduce((sum, screen) => sum + screen.states.filter((state) => state.critical).length, 0);
  return (
    <div className="lh-brief-issues" data-testid={testId} role={ok ? "status" : "alert"} data-ok={ok ? "true" : "false"}>
      {ok ? (
        <p>{t("plan.graphOk")}</p>
      ) : (
        <>
          <p>
            <strong>{t("plan.todo", { count: issues.length })}</strong>
          </p>
          <ul data-testid={`${testId.replace(/s$/, "")}-list`}>
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.entityId ?? "graph"}-${index}`} data-code={issue.code}>
                {briefIssueText(issue, locale)}
              </li>
            ))}
          </ul>
        </>
      )}
      <details>
        <summary>{t("plan.numbers")}</summary>
        {ok ? null : (
          <p>
            {t("plan.graphIssues", {
              total: issues.length,
              orphans: counts.orphans,
              cycles: counts.cycles,
              dangling: counts.danglingTransitions,
              mismatches: counts.traceabilityMismatches,
              missingFrames: counts.missingFrames,
            })}
          </p>
        )}
        <p>
          {t("plan.coverage", {
            mappedPairs: coverage.mappedCriticalPairs,
            totalPairs: coverage.totalCriticalPairs,
            pct: coverage.criticalCoveragePct,
            mappedRequirements: coverage.mappedRequirements,
            totalRequirements: coverage.totalRequirements,
            criticalStates,
            criticalActions: brief.actions.filter((action) => action.critical).length,
          })}
        </p>
      </details>
    </div>
  );
}

/** A part without entries: its name, what belongs there and, where possible, the way to add it. */
export function PlanEmptyPart({ headingId, title, hint, example, testId, add }: { headingId: string; title: string; hint: string; example?: string; testId?: string; add?: { label: string; onClick: () => void } | undefined }): React.ReactElement {
  const { t } = useI18n();
  return (
    <section className="lh-plan-empty" aria-labelledby={headingId} data-testid={testId}>
      <div>
        <h2 id={headingId}>{title}</h2>
        <p>{hint}</p>
        {example ? <p className="lh-plan-for-example">{example}</p> : null}
      </div>
      {add ? (
        <Button variant="ghost" size="comfortable" aria-label={add.label} onClick={add.onClick}>
          {t("plan.add")}
        </Button>
      ) : null}
    </section>
  );
}

/** The name of a part with its entries, and the two ways to change it: a new entry, or the ones that are there. */
function PartHead({ headingId, title, add, onEdit }: { headingId: string; title: string; add?: { label: string; onClick: () => void } | undefined; onEdit?: (() => void) | undefined }): React.ReactElement {
  const { t } = useI18n();
  const edit = t("plan.correct", { part: title });
  return (
    <div className="lh-plan-card-head">
      <h2 id={headingId}>{title}</h2>
      {onEdit ? (
        <Button variant="ghost" size="compact" aria-label={edit} title={edit} onClick={onEdit}>
          <Pencil size={14} aria-hidden="true" />
          <span>{t("plan.correctShort")}</span>
        </Button>
      ) : null}
      {add ? (
        <Button variant="ghost" size="compact" aria-label={add.label} title={add.label} onClick={add.onClick}>
          <Plus size={15} aria-hidden="true" />
          <span>{t("plan.add")}</span>
        </Button>
      ) : null}
    </div>
  );
}

interface PlanReadViewProps {
  brief: BriefDocument;
  frames: { id: string; name: string }[];
  validation: BriefValidationResult;
  stateCoverage: DocumentStateCoverage | null;
  isStarter: boolean;
  openPathOf: (nodeId: string) => string | null;
  /** A small picture of a frame, for the list of screens. */
  draw: (frameId: string) => Promise<FrameRasterResult>;
  /** Opens the edit view at a part. Absent for a brief that can only be read. */
  onAdd: ((part: PlanPart) => void) | undefined;
  /** Opens the edit view at the entries of a part. */
  onEdit: ((headingId: string) => void) | undefined;
  /** Writes the first requirement of an empty plan. Absent for a brief that can only be read. */
  onFirstRequirement: ((title: string) => void) | undefined;
}

function PlanFirstStep({ onAdd, onFirstRequirement }: { onAdd: (part: PlanPart) => void; onFirstRequirement: (title: string) => void }): React.ReactElement {
  const { t } = useI18n();
  const [title, setTitle] = React.useState("");
  const [missing, setMissing] = React.useState(false);
  const inputId = React.useId();
  const field = React.useRef<HTMLInputElement>(null);
  const parts = [
    { id: "audience", title: t("plan.audience"), hint: t("plan.hint.audience"), example: t("plan.example.audience"), add: t("plan.addAudience") },
    { id: "scenarios", title: t("plan.scenarios"), hint: t("plan.hint.scenarios"), example: t("plan.example.scenarios"), add: t("plan.addScenario") },
    { id: "decisions", title: t("plan.decisionMemory"), hint: t("plan.hint.decisions"), example: t("plan.example.decisions"), add: t("plan.addDecisionAction") },
  ] as const;
  return (
    <div className="lh-plan-columns lh-plan-columns--first" data-testid="plan-first-step">
      <section className="lh-plan-card lh-plan-first" aria-labelledby="brief-traceability-heading">
        <div>
          <h2 id="brief-traceability-heading">{t("plan.first.title")}</h2>
          <p>{t("plan.first.body")}</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) return onFirstRequirement(title.trim());
              setMissing(true);
              field.current?.focus();
            }}
          >
            <div className="lh-inspector-field">
              <label htmlFor={inputId}>{t("plan.first.label")}</label>
              <input
                ref={field}
                id={inputId}
                className="lh-inspector-input"
                data-testid="plan-first-title"
                placeholder={t("plan.first.example")}
                value={title}
                aria-invalid={missing || undefined}
                aria-describedby={missing ? `${inputId}-missing` : undefined}
                onChange={(event) => {
                  setTitle(event.currentTarget.value);
                  setMissing(false);
                }}
              />
              {missing ? (
                <p id={`${inputId}-missing`} role="alert" className="lh-field-error">
                  {t("plan.first.missing")}
                </p>
              ) : null}
            </div>
            <Button variant="primary" type="submit" data-testid="plan-first-add">
              {t("plan.addRequirementAction")}
            </Button>
          </form>
        </div>
        {/* What the first line grows into; one press writes it into the field above, and nothing is saved yet. */}
        <div className="lh-plan-example" data-testid="plan-example">
          <h3>{t("plan.example.title")}</h3>
          <dl>
            <dt>{t("plan.first.label")}</dt>
            <dd>{t("plan.example.requirement")}</dd>
            <dt>{t("plan.example.acceptanceLabel")}</dt>
            <dd>{t("plan.example.acceptance")}</dd>
            <dt>{t("plan.example.screenLabel")}</dt>
            <dd>{t("plan.example.screen")}</dd>
          </dl>
          <Button
            variant="ghost"
            data-testid="plan-example-use"
            onClick={() => {
              setTitle(t("plan.example.requirement"));
              setMissing(false);
              field.current?.focus();
            }}
          >
            {t("plan.example.use")}
          </Button>
        </div>
      </section>
      <div className="lh-plan-column">
        {/* A screen always comes from a requirement, so its button leads to the field above. */}
        <PlanEmptyPart headingId="brief-inventory-heading" title={t("plan.screenInventory")} hint={t("plan.hint.screens")} example={t("plan.example.screens")} add={{ label: t("plan.addScreen"), onClick: () => field.current?.focus() }} />
        {parts.map((part) => (
          <PlanEmptyPart key={part.id} headingId={`brief-${part.id}-heading`} title={part.title} hint={part.hint} example={part.example} add={{ label: part.add, onClick: () => onAdd(part.id) }} />
        ))}
      </div>
    </div>
  );
}

export function PlanReadView({ brief, frames, validation, stateCoverage, isStarter, openPathOf, draw, onAdd, onEdit, onFirstRequirement }: PlanReadViewProps): React.ReactElement {
  const { t } = useI18n();
  const personaName = (id: string) => brief.audience.find((entry) => entry.id === id)?.name ?? id;
  const add = (part: PlanPart, label: string) => onAdd && { label, onClick: () => onAdd(part) };
  const head = (headingId: string, title: string, more: ReturnType<typeof add>) => <PartHead headingId={headingId} title={title} add={more} onEdit={onEdit && (() => onEdit(headingId))} />;
  if (isBlankBrief(brief)) {
    // A brief this version cannot read is empty here but not in the project, so there is nothing to start.
    return <div data-testid="plan-read">{onAdd && onFirstRequirement ? <PlanFirstStep onAdd={onAdd} onFirstRequirement={onFirstRequirement} /> : null}</div>;
  }
  return (
    <div className="lh-plan-columns lh-plan-read" data-testid="plan-read">
      <div className="lh-plan-column">
        <section className="lh-plan-card" aria-labelledby="brief-product-heading">
          <PartHead headingId="brief-product-heading" title={t("plan.productBrief")} onEdit={onEdit && (() => onEdit("brief-summary"))} />
          {brief.summary ? <p>{brief.summary}</p> : null}
          {isStarter ? (
            <p className="lh-hint" role="status" data-testid="plan-read-starter">
              {t("plan.read.starterHint")}
            </p>
          ) : null}
          <PlanIssues brief={brief} validation={validation} testId="plan-read-issues" />
        </section>

        {brief.requirements.length === 0 ? (
          <PlanEmptyPart headingId="brief-traceability-heading" title={t("plan.traceability")} hint={t("plan.hint.requirements")} add={add("requirements", t("plan.addRequirement"))} />
        ) : (
          <section className="lh-plan-card" aria-labelledby="brief-traceability-heading">
            {head("brief-traceability-heading", t("plan.traceability"), add("requirements", t("plan.addRequirement")))}
            <ul className="lh-read-list" data-testid="plan-read-requirements">
              {brief.requirements.map((requirement) => {
                const screens = brief.screens.filter((screen) => requirement.screenIds.includes(screen.id)).map((screen) => screen.name);
                const actions = brief.actions.filter((action) => requirement.actionIds.includes(action.id)).map((action) => action.action);
                // Only what is there: a row of "none, 0, none, none" says nothing.
                const trace = [
                  screens.length > 0 ? t("plan.read.screens", { screens: screens.join(", ") }) : t("plan.read.noScreen"),
                  actions.length > 0 ? t("plan.read.actions", { actions: actions.join(", ") }) : "",
                  requirement.evidenceIds.length > 0 ? t("plan.read.evidence", { evidence: requirement.evidenceIds.join(", ") }) : "",
                ].filter(Boolean);
                return (
                  <li key={requirement.id} data-requirement-id={requirement.id}>
                    <div className="lh-plan-row">
                      <strong>{requirement.title}</strong>
                      <code>{briefNumber(requirement.id)}</code>
                      <span className="lh-brief-badge">{t(`plan.priority.${requirement.priority}`)}</span>
                      {requirement.reviewNeeded ? <span className="lh-brief-badge lh-brief-badge--review">{t("plan.reviewNeeded")}</span> : null}
                    </div>
                    {requirement.acceptance.trim() ? <p>{requirement.acceptance}</p> : <p className="lh-plan-missing">{t("plan.read.noAcceptance")}</p>}
                    <p className="lh-brief-trace">{trace.join(" · ")}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {brief.screens.length === 0 ? (
          <PlanEmptyPart headingId="brief-inventory-heading" title={t("plan.screenInventory")} hint={t("plan.hint.screens")} testId="plan-no-screens" add={add("screens", t("plan.addScreen"))} />
        ) : (
          <section className="lh-plan-card" aria-labelledby="brief-inventory-heading">
            {head("brief-inventory-heading", t("plan.screenInventory"), add("screens", t("plan.addScreen")))}
            <PlanScreens brief={brief} frames={frames} openPathOf={openPathOf} withStates={!stateCoverage} draw={draw} />
          </section>
        )}
      </div>

      <div className="lh-plan-column">
        {/* The states head the second column, so the two are of about one height and are read in the order of the list. */}
        {brief.screens.length === 0 ? null : <PlanStateCoverage coverage={stateCoverage} openPathOf={openPathOf} />}
        {brief.audience.length === 0 ? (
          <PlanEmptyPart headingId="brief-audience-heading" title={t("plan.audience")} hint={t("plan.hint.audience")} add={add("audience", t("plan.addAudience"))} />
        ) : (
          <section className="lh-plan-card" aria-labelledby="brief-audience-heading">
            {head("brief-audience-heading", t("plan.audience"), add("audience", t("plan.addAudience")))}
            <ul className="lh-read-list" data-testid="plan-read-audience">
              {brief.audience.map((entry) => (
                <li key={entry.id}>
                  <div className="lh-plan-row">
                    <strong>{entry.name}</strong>
                    {entry.assumption ? <span className="lh-brief-badge">{t("plan.read.assumption")}</span> : null}
                  </div>
                  {entry.jobs ? <p>{entry.jobs}</p> : null}
                </li>
              ))}
            </ul>
          </section>
        )}

        {brief.scenarios.length === 0 ? (
          <PlanEmptyPart headingId="brief-scenarios-heading" title={t("plan.scenarios")} hint={t("plan.hint.scenarios")} add={add("scenarios", t("plan.addScenario"))} />
        ) : (
          <section className="lh-plan-card" aria-labelledby="brief-scenarios-heading">
            {head("brief-scenarios-heading", t("plan.scenarios"), add("scenarios", t("plan.addScenario")))}
            <ul className="lh-read-list" data-testid="plan-read-scenarios">
              {brief.scenarios.map((entry) => (
                <li key={entry.id}>
                  <div className="lh-plan-row">
                    <strong>{entry.title}</strong>
                    {entry.assumption ? <span className="lh-brief-badge">{t("plan.read.assumption")}</span> : null}
                  </div>
                  <p>{personaName(entry.personaId)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {brief.decisions.length === 0 ? (
          <PlanEmptyPart headingId="brief-decisions-heading" title={t("plan.decisionMemory")} hint={t("plan.hint.decisions")} add={add("decisions", t("plan.addDecisionAction"))} />
        ) : (
          <section className="lh-plan-card" aria-labelledby="brief-decisions-heading">
            {head("brief-decisions-heading", t("plan.decisionMemory"), add("decisions", t("plan.addDecisionAction")))}
            <ul className="lh-read-list" data-testid="plan-read-decisions">
              {brief.decisions.map((decision) => (
                <li key={decision.id} data-decision-status={decision.status}>
                  <div className="lh-plan-row">
                    <strong>{decision.decision}</strong>
                    <code>{briefNumber(decision.id)}</code>
                    <span className="lh-brief-badge">{decision.status === "accepted" ? t("plan.decisionActive") : t("plan.decisionSuperseded")}</span>
                  </div>
                  <p>
                    {t("plan.decisionMeta", { rationale: decision.rationale })}
                  </p>
                  <p>
                    {t("plan.decisionFrom", { source: decisionSource(t, decision.source) })}
                    {decision.supersededBy ? t("plan.supersededBy", { id: briefNumber(decision.supersededBy) }) : ""}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
