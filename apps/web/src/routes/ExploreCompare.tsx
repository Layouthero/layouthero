// Explore: one frozen command to two saved models (AI18, X.16). The person decides which answers are usable
// and types the minutes a correction took; the table counts every planned attempt. A recipe keeps the setup.
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { Link } from "react-router-dom";
import { snapshotView } from "@layouthero/core";
import type { BackoffWait, ModelComparisonMetrics } from "@layouthero/provider";
import { AiBackoffText } from "../ai/AiBackoffText.tsx";
import { AiRequestConflict } from "../ai/AiBriefConflict.tsx";
import { AiSentDecisions } from "../ai/AiDecisions.tsx";
import { AiSendPreview } from "../ai/AiSendPreview.tsx";
import { AiCostTable, formatCost } from "../ai/AiTaskCost.tsx";
import { requestBriefConflict, type AiBriefConflict } from "../ai/aiBrief.ts";
import { comparisonMetrics, comparisonView, freezeComparison, isDecided, runComparison, sharedLimits, type ComparisonAttempt, type ComparisonVerdict, type ComparisonView } from "../ai/aiComparison.ts";
import { forgetComparison } from "../ai/aiComparisonRecords.ts";
import { keepComparison, reopenComparison, type ComparisonEnd } from "../ai/aiComparisonStore.ts";
import { aiFailureDetail, aiFailureText } from "../ai/aiFailureText.ts";
import type { AiFailure } from "../ai/aiPipeline.ts";
import { useAiProfiles } from "../ai/aiProfiles.ts";
import { MAX_COMPARISON_ATTEMPTS, MAX_COMPARISON_SECONDS, MAX_RECIPE_COMMAND, MAX_RECIPE_NAME, deleteAiRecipe, saveAiRecipe, useAiRecipes, type AiRecipe } from "../ai/aiRecipes.ts";
import { closeAiRuns } from "../ai/aiRuns.ts";
import { useDirectionPreviews } from "../ai/explorePreview.ts";
import { Button } from "../components/Button";
import { TechnicalDetails } from "../components/TechnicalDetails";
import { onePiece, useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { BranchMerge } from "./ExploreBranchMerge.tsx";
import { PreviewImage, PreviewLeftOut } from "./ExploreMerge.tsx";
import type { ExploreModeProps } from "./ExploreTasks.tsx";

interface Run {
  view: ComparisonView;
  attempts: ComparisonAttempt[];
  /** The attempt that is running; null when the comparison has ended. */
  current: { profileId: string; number: number } | null;
  stopped: ComparisonEnd | null;
}

const clamp = (value: string, max: number) => Math.min(max, Math.max(1, Math.floor(Number(value)) || 1));

export function ExploreCompare({ project, profile, document, frames, brief, loadBrief, onDocumentChange, loadRenderer, loadAssets }: ExploreModeProps): React.ReactElement {
  const { t, locale } = useI18n();
  const { profiles } = useAiProfiles();
  const [command, setCommand] = React.useState("");
  const [frameId, setFrameId] = React.useState(frames[0]?.id ?? "");
  const [chosen, setChosen] = React.useState<[string, string]>(() => [profile.id, profiles.find((entry) => entry.id !== profile.id)?.id ?? ""]);
  const [attempts, setAttempts] = React.useState("1");
  const [answer, setAnswer] = React.useState("2000");
  const [seconds, setSeconds] = React.useState("60");
  const [problem, setProblem] = React.useState<{ failure: AiFailure } | { different: true } | { conflict: AiBriefConflict } | null>(null);
  const [run, setRun] = React.useState<Run | null>(null);
  const [verdicts, setVerdicts] = React.useState<Record<string, ComparisonVerdict>>({});
  const [backoff, setBackoff] = React.useState<BackoffWait | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notKept, setNotKept] = React.useState(false);
  const id = React.useId();
  React.useEffect(() => () => abortRef.current?.abort(), []);

  // The last comparison of the project is kept in this browser, so a reload does not lose it.
  const { projectId } = project.opened;
  React.useEffect(() => {
    let cancelled = false;
    void reopenComparison(projectId, snapshotView(project.commands.getSnapshot())).then((kept) => {
      if (cancelled || !kept || abortRef.current) return;
      setVerdicts(kept.verdicts);
      setRun({ view: kept.view, attempts: kept.attempts, current: null, stopped: kept.stopped });
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, project.commands]);
  React.useEffect(() => {
    // Nothing has been answered yet: the comparison before this one stays until then.
    if (!run || run.attempts.length === 0) return;
    setNotKept(!keepComparison(projectId, { view: run.view, attempts: run.attempts, verdicts, stopped: run.stopped }));
  }, [projectId, run, verdicts]);
  const remove = () => {
    closeAiRuns(run?.attempts.map((attempt) => attempt.taskId) ?? []);
    if (!forgetComparison(projectId)) return setNotKept(true);
    setRun(null);
    setVerdicts({});
  };

  const pair = chosen.flatMap((entry) => profiles.find((saved) => saved.id === entry) ?? []);
  const [first, second] = pair;
  const ready = first && second && first.id !== second.id && command.trim() !== "" && frameId !== "";
  const setup = { attempts: clamp(attempts, MAX_COMPARISON_ATTEMPTS), answerTokens: clamp(answer, Number.MAX_SAFE_INTEGER), timeoutSeconds: clamp(seconds, MAX_COMPARISON_SECONDS) };
  const selectionIds = React.useMemo(() => [frameId], [frameId]);

  const start = async (text: string, acceptConflict = false) => {
    if (abortRef.current || !first || !second) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProblem(null);
    try {
      const snapshot = snapshotView(project.commands.getSnapshot());
      const conflict = acceptConflict ? null : await requestBriefConflict(loadBrief, text, snapshot);
      if (conflict) return setProblem({ conflict });
      const frozen = await freezeComparison({ command: text, frameId, profiles: [first, second], attempts: setup.attempts, answerTokens: setup.answerTokens, timeoutMs: setup.timeoutSeconds * 1000 }, snapshot);
      if (!frozen.ok) return setProblem("failure" in frozen ? { failure: frozen.failure } : { different: true });
      closeAiRuns(run?.attempts.map((attempt) => attempt.taskId) ?? []);
      setVerdicts({});
      setRun({ view: comparisonView(frozen.value), attempts: [], current: null, stopped: null });
      const outcome = await runComparison(frozen.value, {
        signal: controller.signal,
        onStart: (profileId, number) => setRun((previous) => previous && { ...previous, current: { profileId, number } }),
        onAttempt: (attempt) => setRun((previous) => previous && { ...previous, attempts: [...previous.attempts, attempt] }),
        onBackoff: setBackoff,
      });
      setRun((previous) => previous && { ...previous, current: null, stopped: outcome.stopped });
    } finally {
      abortRef.current = null;
      setBackoff(null);
      setBusy(false);
    }
  };

  const decide = (attempt: ComparisonAttempt, change: Partial<ComparisonVerdict>) => {
    setVerdicts((previous) => ({ ...previous, [attempt.id]: { ...(previous[attempt.id] ?? { accepted: true, minutes: null }), ...change } }));
    if (change.accepted === false) closeAiRuns([attempt.taskId]);
  };

  const nameOf = (profileId: string) => run?.view.models.find((entry) => entry.id === profileId)?.name ?? profileId;
  const attemptName = (attempt: { profileId: string; number: number }) => t("compare.attempt", { name: nameOf(attempt.profileId), n: attempt.number });
  const usable = run ? run.attempts.filter((attempt) => attempt.result) : [];
  const pageId = run?.view.document?.manifest.pages.find((page) => page.nodes.some((node) => node.id.value === run.view.frameId))?.id.value ?? null;
  const images = useDirectionPreviews(
    usable.map((attempt) => ({ key: attempt.taskId, document: attempt.result! })),
    pageId,
    { ...(loadRenderer ? { loadRenderer } : {}), ...(loadAssets ? { loadAssets } : {}) },
  );
  const accepted = usable.filter((attempt) => verdicts[attempt.id]?.accepted);

  return (
    <div className="lh-explore-workspace" data-testid="explore-models">
      <section className="lh-review-card" aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`}>{t("compare.title")}</h2>
        <p>{t("compare.intro")}</p>
        {profiles.length < 2 ? (
          <p role="status">
            {t("compare.needTwo")} <Link to="/settings/connections">{t("explore.noProviderLink")}</Link>
          </p>
        ) : null}
        <Recipes
          current={{ command, profileIds: chosen, ...setup }}
          disabled={busy}
          canSave={Boolean(first && second && first.id !== second.id && command.trim())}
          known={(profileId) => profiles.find((entry) => entry.id === profileId)?.name}
          onUse={(recipe) => {
            setCommand(recipe.command);
            setChosen(recipe.profileIds);
            setAttempts(String(recipe.attempts));
            setAnswer(String(recipe.answerTokens));
            setSeconds(String(recipe.timeoutSeconds));
            setProblem(null);
          }}
        />
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-command`}>{t("explore.brief.label")}</label>
          <textarea id={`${id}-command`} className="lh-inspector-input" rows={3} maxLength={MAX_RECIPE_COMMAND} value={command} disabled={busy} onChange={(event) => setCommand(event.currentTarget.value)} />
        </div>
        <div className="lh-explore-fields lh-explore-fields--three">
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-frame`}>{t("compare.frame")}</label>
            <select id={`${id}-frame`} className="lh-inspector-input" value={frameId} disabled={busy} onChange={(event) => setFrameId(event.currentTarget.value)}>
              {frames.map((frame) => (
                <option key={frame.id} value={frame.id}>
                  {onePiece(layerLabel(frame.name))}
                </option>
              ))}
            </select>
          </div>
          {([0, 1] as const).map((index) => (
            <div key={index} className="lh-inspector-field">
              <label htmlFor={`${id}-model-${index}`}>{t("compare.model", { n: index + 1 })}</label>
              <select
                id={`${id}-model-${index}`}
                className="lh-inspector-input"
                value={profiles.some((entry) => entry.id === chosen[index]) ? chosen[index] : ""}
                disabled={busy}
                onChange={(event) => {
                  const { value } = event.currentTarget;
                  setChosen((previous) => (index === 0 ? [value, previous[1]] : [previous[0], value]));
                }}
              >
                <option value="">{t("compare.choose")}</option>
                {profiles.map((entry) => (
                  <option key={entry.id} value={entry.id} disabled={entry.id === chosen[1 - index]}>
                    {entry.name} ({entry.model})
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-attempts`}>{t("compare.attempts")}</label>
            <input id={`${id}-attempts`} className="lh-inspector-input" type="number" min={1} max={MAX_COMPARISON_ATTEMPTS} step={1} value={attempts} disabled={busy} onChange={(event) => setAttempts(event.currentTarget.value)} />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-answer`}>{t("compare.answer")}</label>
            <input id={`${id}-answer`} className="lh-inspector-input" type="number" min={1} step={1} value={answer} disabled={busy} onChange={(event) => setAnswer(event.currentTarget.value)} />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-seconds`}>{t("compare.seconds")}</label>
            <input id={`${id}-seconds`} className="lh-inspector-input" type="number" min={1} max={MAX_COMPARISON_SECONDS} step={1} value={seconds} disabled={busy} onChange={(event) => setSeconds(event.currentTarget.value)} />
          </div>
        </div>
        {ready ? (
          <>
            <AiSendPreview profiles={[first, second]} command={command} asked={command.trim().length > 0} document={document} selectionIds={selectionIds} limits={sharedLimits(pair, setup.answerTokens)} />
            <p className="lh-hint">{t("compare.count", { count: setup.attempts * 2 })}</p>
          </>
        ) : null}
        <div className="lh-editor-actions">
          <Button variant="primary" size="comfortable" disabled={busy || !ready} onClick={() => void start(command)}>
            {t("compare.run")}
          </Button>
          {busy ? (
            <Button variant="ghost" size="comfortable" onClick={() => abortRef.current?.abort()}>
              {t("ai.cancel")}
            </Button>
          ) : null}
        </div>
      </section>

      {problem ? (
        <section role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="compare-problem">
          {"different" in problem ? (
            t("compare.different")
          ) : "conflict" in problem ? (
            <>
              <p>{t("ai.fail.brief_conflict", { title: problem.conflict.requirement.title })}</p>
              <AiRequestConflict
                conflict={problem.conflict}
                disabled={busy}
                onSend={(variant) => {
                  if (variant) setCommand(variant);
                  void start(variant ?? command, true);
                }}
              />
            </>
          ) : (
            aiFailureText(t, problem.failure)
          )}
        </section>
      ) : null}

      {run ? (
        <section className="lh-review-card" aria-label={t("compare.results")} data-testid="compare-results">
          <h2>{t("compare.results")}</h2>
          <blockquote style={{ whiteSpace: "pre-line" }}>{run.view.command}</blockquote>
          {run.current ? (
            <p role="status">
              {t("compare.running", { name: attemptName(run.current), total: run.view.attempts })} {backoff ? <AiBackoffText wait={backoff} /> : null}
            </p>
          ) : null}
          {run.stopped ? <p role="alert">{t(`compare.stopped.${run.stopped}`)}</p> : null}
          {run.view.document ? null : <p role="status">{t("compare.projectChanged", { base: run.view.revision, current: document.manifest.revision })}</p>}
          <div className="lh-explore-grid">
            {run.attempts.map((attempt) => (
              <article key={attempt.id} className="lh-explore-card" data-testid={`compare-${attempt.id}`}>
                <h3>{attemptName(attempt)}</h3>
                <p>{t("compare.time", { seconds: secondsText(locale, attempt.durationMs) })}</p>
                <AiSentDecisions taskId={attempt.taskId} />
                {attempt.failure ? (
                  <div className="lh-inspector-status lh-inspector-status--error" data-failure={attempt.failure.kind}>
                    {aiFailureText(t, attempt.failure)}
                    {aiFailureDetail(attempt.failure) ? <TechnicalDetails text={aiFailureDetail(attempt.failure)!} /> : null}
                  </div>
                ) : (
                  <>
                    {attempt.result ? (
                      <div className="lh-explore-preview">
                        <PreviewImage state={images[attempt.taskId]} alt={t("compare.previewAlt", { name: attemptName(attempt) })} />
                        <PreviewLeftOut state={images[attempt.taskId]} />
                      </div>
                    ) : null}
                    <p>{attempt.summary ? t("explore.card.summary", { summary: attempt.summary }) : t("explore.card.noSummary")}</p>
                    <Decision attempt={attempt} name={attemptName(attempt)} verdict={verdicts[attempt.id]} onChange={(change) => decide(attempt, change)} />
                  </>
                )}
              </article>
            ))}
          </div>
          <Summary run={run} verdicts={verdicts} />
          {!run.current && run.view.board && accepted.length > 0 ? (
            <BranchMerge
              commands={project.commands}
              board={run.view.board}
              branches={accepted.map((attempt) => ({ id: attempt.id, name: attemptName(attempt), document: attempt.result! }))}
              baseRevision={run.view.revision}
              frameId={run.view.frameId}
              document={document}
              brief={brief}
              testId="compare-applied"
              onDocumentChange={onDocumentChange}
              onApplied={() => closeAiRuns(run.attempts.map((attempt) => attempt.taskId))}
              {...(loadRenderer ? { loadRenderer } : {})}
              {...(loadAssets ? { loadAssets } : {})}
            />
          ) : null}
          {notKept ? (
            <p role="alert" className="lh-inspector-status lh-inspector-status--error">
              {t("compare.notKept")}
            </p>
          ) : (
            <p className="lh-hint">{t("compare.kept")}</p>
          )}
          <div className="lh-editor-actions">
            <Button variant="ghost" size="compact" disabled={busy} onClick={remove}>
              {t("compare.forget")}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

const secondsText = (locale: string, ms: number) => (ms / 1000).toLocaleString(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 });

function Decision({ attempt, name, verdict, onChange }: { attempt: ComparisonAttempt; name: string; verdict: ComparisonVerdict | undefined; onChange: (change: Partial<ComparisonVerdict>) => void }): React.ReactElement {
  const { t } = useI18n();
  const id = React.useId();
  return (
    <Fieldset className="lh-explore-merge-set">
      <legend>{t("compare.decision", { name })}</legend>
      {([true, false] as const).map((accepted) => (
        <label key={String(accepted)} className="lh-checkbox-row">
          <input type="radio" name={`${id}-decision-${attempt.id}`} checked={verdict?.accepted === accepted} onChange={() => onChange({ accepted })} />
          <span>{t(accepted ? "compare.accept" : "compare.reject")}</span>
        </label>
      ))}
      {verdict?.accepted ? (
        <div className="lh-inspector-field">
          <label htmlFor={`${id}-minutes`}>{t("compare.minutes")}</label>
          <input
            id={`${id}-minutes`}
            className="lh-inspector-input"
            type="number"
            min={0}
            step="any"
            value={verdict.minutes ?? ""}
            onChange={(event) => {
              const minutes = event.currentTarget.valueAsNumber;
              onChange({ minutes: Number.isFinite(minutes) && minutes >= 0 ? minutes : null });
            }}
          />
          {verdict.minutes === null ? <p className="lh-hint">{t("compare.minutesHint")}</p> : null}
        </div>
      ) : null}
    </Fieldset>
  );
}

function Summary({ run, verdicts }: { run: Run; verdicts: Readonly<Record<string, ComparisonVerdict>> }): React.ReactElement | null {
  const { t, locale } = useI18n();
  const [rows, setRows] = React.useState<ModelComparisonMetrics[]>([]);
  const { view, attempts } = run;
  React.useEffect(() => {
    let cancelled = false;
    void comparisonMetrics(view, attempts, verdicts).then(
      (next) => {
        if (!cancelled) setRows(next);
      },
      // A kept plan that was changed outside the app fails its own check: no table is better than a wrong one.
      () => {
        if (!cancelled) setRows([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [view, attempts, verdicts]);
  const waiting = attempts.filter((attempt) => !attempt.failure && !isDecided(verdicts[attempt.id])).length;
  if (rows.length === 0) return null;
  const time = (ms: number | null) => (ms === null ? "—" : `${secondsText(locale, ms)} s`);
  const currencies = new Set(view.plans.filter((plan) => plan.price_table.models.length > 0).map((plan) => plan.price_table.currency));
  return (
    <>
      <div className="lh-explore-table-wrap">
        <table className="lh-explore-table" data-testid="compare-table">
          <caption>{t("compare.caption", { n: view.attempts })}</caption>
          <thead>
            <tr>
              <th scope="col">{t("compare.column.model")}</th>
              <th scope="col">{t("compare.column.accepted")}</th>
              <th scope="col">{t("compare.column.other")}</th>
              <th scope="col">{t("compare.column.time")}</th>
              <th scope="col">{t("compare.column.totalTime")}</th>
              <th scope="col">{t("compare.column.cost")}</th>
              <th scope="col">{t("compare.column.minutes")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.model_id} data-model={row.model_id}>
                <th scope="row">
                  {view.models.find((entry) => entry.id === row.model_id)?.name} ({row.model})
                </th>
                <td>{t("compare.of", { n: row.accepted_count, all: row.denominator })}</td>
                <td>{t("compare.others", { rejected: row.status_counts.rejected, limit: row.status_counts.limit_exceeded, unfinished: row.status_counts.unfinished })}</td>
                <td>{time(row.average_accepted_duration_ms)}</td>
                <td>{time(row.total_duration_ms)}</td>
                <td>{row.accepted_count === 0 ? "—" : row.cost.cost_per_accepted === null ? t("ai.cost.unknown") : formatCost(locale, row.cost.cost_per_accepted, row.cost.currency)}</td>
                <td>{row.average_accepted_correction_minutes === null ? "—" : row.average_accepted_correction_minutes.toLocaleString(locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {waiting > 0 ? <p role="status">{t("compare.waiting", { count: waiting })}</p> : null}
      {currencies.size > 1 ? <p className="lh-hint">{t("compare.currencies", { list: [...currencies].join(", ") })}</p> : null}
      <p className="lh-hint">{t("compare.version")}</p>
      {view.plans.map((plan) => {
        const model = plan.models[0]!;
        const requests = attempts.filter((attempt) => attempt.profileId === model.model_id).flatMap((attempt) => attempt.requests);
        return requests.length > 0 ? (
          <div key={model.model_id} data-testid={`compare-cost-${model.model_id}`}>
            <h3>{t("compare.costOf", { name: view.models.find((entry) => entry.id === model.model_id)?.name ?? "" })}</h3>
            <AiCostTable attempts={requests} prices={plan.price_table} />
          </div>
        ) : null;
      })}
    </>
  );
}

function Recipes({ current, canSave, disabled, known, onUse }: { current: Omit<AiRecipe, "id" | "name">; canSave: boolean; disabled: boolean; known: (profileId: string) => string | undefined; onUse: (recipe: AiRecipe) => void }): React.ReactElement {
  const { t } = useI18n();
  const recipes = useAiRecipes();
  const [name, setName] = React.useState("");
  const [note, setNote] = React.useState<{ text: string; error: boolean } | null>(null);
  const id = React.useId();
  const save = () => {
    const saved = saveAiRecipe({ name, ...current });
    setNote(saved.ok ? { text: t("compare.recipe.saved", { name: saved.recipe.name }), error: false } : { text: t(`compare.recipe.refused.${saved.reason}`), error: true });
    if (saved.ok) setName("");
  };
  return (
    <details className="lh-technical-details" data-testid="ai-recipes">
      <summary>{t("compare.recipe.summary", { count: recipes.length })}</summary>
      <p className="lh-hint">{t("compare.recipe.hint")}</p>
      <ul>
        {recipes.map((recipe) => (
          <li key={recipe.id} data-recipe={recipe.name}>
            <strong>{recipe.name}</strong> — {recipe.command}
            <br />
            {t("compare.recipe.setup", { models: recipe.profileIds.map((entry) => known(entry) ?? t("compare.recipe.missing")).join(", "), attempts: recipe.attempts, tokens: recipe.answerTokens, seconds: recipe.timeoutSeconds })}
            <div className="lh-editor-actions">
              <Button variant="ghost" size="compact" disabled={disabled} aria-label={t("compare.recipe.useNamed", { name: recipe.name })} onClick={() => onUse(recipe)}>
                {t("compare.recipe.use")}
              </Button>
              <Button variant="ghost" size="compact" aria-label={t("compare.recipe.deleteNamed", { name: recipe.name })} onClick={() => deleteAiRecipe(recipe.id)}>
                {t("compare.recipe.delete")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="lh-inspector-field">
        <label htmlFor={`${id}-name`}>{t("compare.recipe.name")}</label>
        <input id={`${id}-name`} className="lh-inspector-input" maxLength={MAX_RECIPE_NAME} value={name} onChange={(event) => setName(event.currentTarget.value)} />
      </div>
      <Button variant="ghost" size="compact" disabled={!canSave || !name.trim()} onClick={save}>
        {t("compare.recipe.save")}
      </Button>
      {note ? (
        <p role={note.error ? "alert" : "status"} className={note.error ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"}>
          {note.text}
        </p>
      ) : null}
    </details>
  );
}
