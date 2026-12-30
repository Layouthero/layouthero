// Explore: several tasks at once (AI12). Each has its own command and frame, all share one token budget.
// The results are combined in the same merge panel as the directions: a field two tasks changed differently
// waits for a decision, and nothing changes the document before that.
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { snapshotView, type BriefDocument, type Document } from "@layouthero/core";
import type { BackoffWait } from "@layouthero/provider";
import { AiBackoffText } from "../ai/AiBackoffText.tsx";
import { AiRequestConflict } from "../ai/AiBriefConflict.tsx";
import { AiSentDecisions } from "../ai/AiDecisions.tsx";
import { AiTaskCost } from "../ai/AiTaskCost.tsx";
import { requestBriefConflict, type AiBriefConflict, type BriefLoader } from "../ai/aiBrief.ts";
import { aiFailureDetail, aiFailureText } from "../ai/aiFailureText.ts";
import { useAiMemory } from "../ai/aiMemory.ts";
import type { AiFailure } from "../ai/aiPipeline.ts";
import type { SavedAiProfile } from "../ai/aiProfiles.ts";
import { closeAiRuns } from "../ai/aiRuns.ts";
import { MAX_TASKS, MIN_TASKS, buildTaskBrief, runAiTasks, taskReservation, type AiTaskInput, type AiTaskStatus, type AiTasksResult } from "../ai/aiTasks.ts";
import type { PreviewAssetLoader, PreviewRendererLoader } from "../ai/explorePreview.ts";
import { AiSendPreview } from "../ai/AiSendPreview.tsx";
import { Button } from "../components/Button";
import type { LocalProject } from "../components/LocalProjectContext";
import { TechnicalDetails } from "../components/TechnicalDetails";
import { useI18n } from "../i18n/index.ts";
import { BranchMerge } from "./ExploreBranchMerge.tsx";

export interface ExploreModeProps {
  project: LocalProject;
  profile: SavedAiProfile;
  document: Document;
  frames: ReadonlyArray<{ id: string; name: string }>;
  brief: BriefDocument | null | undefined;
  loadBrief: BriefLoader;
  /** Saves the document after a change and shows it. */
  onDocumentChange: (next: Document) => void;
  loadRenderer?: PreviewRendererLoader;
  loadAssets?: PreviewAssetLoader;
}

type State =
  | { kind: "idle" }
  | { kind: "conflict"; taskId: string; conflict: AiBriefConflict }
  | { kind: "running"; statuses: Record<string, AiTaskStatus> }
  | { kind: "failed"; failure: AiFailure }
  | { kind: "results"; result: AiTasksResult };

/** What each task would reserve; null when it cannot be sent. Undefined while it is being worked out. */
function useReservations(profile: SavedAiProfile, document: Document, tasks: readonly AiTaskInput[], answerTokens: number): Record<string, number | null> | undefined {
  const decisions = useAiMemory().decisions.map((decision) => decision.id);
  const key = JSON.stringify([profile.id, profile.model, document.manifest.document_id.value, document.manifest.revision, tasks, answerTokens, decisions]);
  const [state, setState] = React.useState<{ key: string; values: Record<string, number | null> }>();
  React.useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all(tasks.map((task) => taskReservation(profile, document, task, answerTokens))).then((all) => {
        if (!cancelled) setState({ key, values: Object.fromEntries(all.map((value, index) => [tasks[index]!.id, value && value.input + value.output])) });
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `key` captures everything the reservation depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.values : undefined;
}

export function ExploreTasks({ project, profile, document, frames, brief, loadBrief, onDocumentChange, loadRenderer, loadAssets }: ExploreModeProps): React.ReactElement {
  const { t, locale } = useI18n();
  const { commands } = project;
  const counter = React.useRef(MIN_TASKS);
  const [tasks, setTasks] = React.useState<AiTaskInput[]>(() => Array.from({ length: MIN_TASKS }, (_unused, index) => ({ id: `task-${index + 1}`, command: "", frameId: frames[index % Math.max(1, frames.length)]?.id ?? "" })));
  const [budget, setBudget] = React.useState("");
  const [answer, setAnswer] = React.useState("2000");
  const [state, setState] = React.useState<State>({ kind: "idle" });
  const [backoffs, setBackoffs] = React.useState<Record<string, BackoffWait | null>>({});
  const abortRef = React.useRef<AbortController | null>(null);
  const headingId = React.useId();
  const id = React.useId();
  const answerTokens = Math.max(1, Math.floor(Number(answer)) || 1);
  const budgetTokens = Math.floor(Number(budget)) || 0;
  const reservations = useReservations(profile, document, tasks, answerTokens);
  const running = state.kind === "running";
  const number = (value: number) => value.toLocaleString(locale);

  const openTasks = React.useRef<string[]>([]);
  React.useEffect(() => {
    openTasks.current = state.kind === "results" ? state.result.tasks.flatMap((task) => (task.taskId && !task.failure ? [task.taskId] : [])) : [];
  }, [state]);
  React.useEffect(() => () => abortRef.current?.abort(), []);

  const change = (taskId: string, patch: Partial<AiTaskInput>) => setTasks((previous) => previous.map((task) => (task.id === taskId ? { ...task, acceptBriefConflict: false, ...patch } : task)));

  const run = async (chosen: readonly AiTaskInput[] = tasks) => {
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    closeAiRuns(openTasks.current);
    setBackoffs({});
    setState({ kind: "running", statuses: Object.fromEntries(chosen.map((task) => [task.id, "queued" as const])) });
    try {
      const current = snapshotView(commands.getSnapshot());
      // Every command is checked before the first one is sent, so no task is paid for and then stopped.
      for (const task of chosen) {
        const conflict = task.acceptBriefConflict ? null : await requestBriefConflict(loadBrief, task.command, current);
        if (conflict) return setState({ kind: "conflict", taskId: task.id, conflict });
      }
      const outcome = await runAiTasks({
        profile,
        document: current,
        tasks: chosen.map((task) => ({ ...task, acceptBriefConflict: true })),
        budgetTokens,
        answerTokens,
        signal: controller.signal,
        onStatus: (taskId, status) => setState((previous) => (previous.kind === "running" ? { ...previous, statuses: { ...previous.statuses, [taskId]: status } } : previous)),
        onBackoff: (taskId, wait) => setBackoffs((previous) => ({ ...previous, [taskId]: wait })),
      });
      setState(outcome.ok ? { kind: "results", result: outcome.value } : { kind: "failed", failure: outcome.failure });
    } finally {
      abortRef.current = null;
    }
  };

  const frameLabels = new Map(frames.map(({ id, name }) => [id, name]));
  const duplicateNames = new Set(frames.filter((frame) => frames.some((other) => other.id !== frame.id && other.name === frame.name)).map((frame) => frame.name));
  document.manifest.pages.forEach((page, pageIndex, pages) => {
    const pageName = page.name.trim();
    const pageLabel = pageName && pages.filter((other) => other.name.trim() === pageName).length === 1
      ? pageName
      : t("tasks.pagePosition", { position: pageIndex + 1, page: pageName }).trim();
    page.ordered_root_ids.forEach((id, index) => {
      const name = frameLabels.get(id.value);
      if (name !== undefined && duplicateNames.has(name)) {
        frameLabels.set(id.value, t("tasks.framePosition", { name, page: pageLabel, position: index + 1 }));
      }
    });
  });
  const title = (taskId: string) => {
    const index = tasks.findIndex((task) => task.id === taskId);
    return t("tasks.name", { n: index + 1, frame: frameLabels.get(tasks[index]?.frameId ?? "") ?? "" });
  };
  const failureBox = (failure: AiFailure) => (
    <div role={failure.kind === "cancelled" ? "status" : "alert"} data-failure={failure.kind} className="lh-inspector-status lh-inspector-status--error">
      {aiFailureText(t, failure)}
      {aiFailureDetail(failure) ? <TechnicalDetails text={aiFailureDetail(failure)!} /> : null}
    </div>
  );
  const total = reservations && Object.values(reservations).reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const ready = budgetTokens > 0 && tasks.every((task) => task.command.trim() && task.frameId);
  const done = state.kind === "results" ? state.result : null;
  const branches = done ? done.tasks.flatMap((task) => { const branch = task.failure ? undefined : done.report.board.getBranch(task.input.id); return branch ? [{ id: branch.id, name: title(branch.id), document: branch.document }] : []; }) : [];

  return (
    <div className="lh-explore-workspace" data-testid="explore-tasks">
      <section className="lh-review-card" aria-labelledby={headingId}>
        <h2 id={headingId}>{t("tasks.title")}</h2>
        <p>{t("tasks.intro")}</p>
        <div className="lh-explore-tasks">
        {tasks.map((task, index) => (
          <Fieldset key={task.id} className="lh-explore-merge-set" disabled={running} data-testid={`task-${index + 1}`}>
            <legend>{t("tasks.task", { n: index + 1 })}</legend>
            <div className="lh-inspector-field">
              <label htmlFor={`${id}-command-${task.id}`}>{t("tasks.command", { n: index + 1 })}</label>
              <textarea id={`${id}-command-${task.id}`} className="lh-inspector-input" rows={2} value={task.command} onChange={(event) => change(task.id, { command: event.currentTarget.value })} />
            </div>
            <div className="lh-inspector-field">
              <label htmlFor={`${id}-frame-${task.id}`}>{t("tasks.frame", { n: index + 1 })}</label>
              <select id={`${id}-frame-${task.id}`} className="lh-inspector-input" value={task.frameId} onChange={(event) => change(task.id, { frameId: event.currentTarget.value })}>
                {frames.map((frame) => (
                  <option key={frame.id} value={frame.id}>
                    {frameLabels.get(frame.id)}
                  </option>
                ))}
              </select>
            </div>
            {reservations && task.command.trim() ? (
              <p className="lh-hint">{reservations[task.id] === null ? t("tasks.tooLarge") : t("tasks.reserve", { n: number(reservations[task.id] ?? 0) })}</p>
            ) : null}
            {task.command.trim() ? <TaskPreview profile={profile} task={task} document={document} answerTokens={answerTokens} /> : null}
            {tasks.length > MIN_TASKS ? (
              <Button variant="ghost" size="compact" onClick={() => setTasks((previous) => previous.filter((entry) => entry.id !== task.id))}>
                {t("tasks.remove", { n: index + 1 })}
              </Button>
            ) : null}
          </Fieldset>
        ))}
        </div>
        <Button
          className="lh-explore-add-task"
          variant="ghost"
          size="comfortable"
          disabled={running || tasks.length >= MAX_TASKS}
          onClick={() => {
            counter.current += 1;
            const next = `task-${counter.current}`;
            setTasks((previous) => [...previous, { id: next, command: "", frameId: frames[0]?.id ?? "" }]);
          }}
        >
          {t("tasks.add")}
        </Button>
        <div className="lh-explore-fields lh-explore-fields--three">
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-budget`}>{t("tasks.budget")}</label>
            <input id={`${id}-budget`} className="lh-inspector-input" type="number" min={1} step={1} value={budget} disabled={running} onChange={(event) => setBudget(event.currentTarget.value)} />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor={`${id}-answer`}>{t("tasks.answer")}</label>
            <input id={`${id}-answer`} className="lh-inspector-input" type="number" min={1} step={1} value={answer} disabled={running} onChange={(event) => setAnswer(event.currentTarget.value)} />
          </div>
        </div>
        <p className="lh-hint" data-testid="tasks-reserve-total">
          {total === undefined ? "" : t(budgetTokens >= total ? "tasks.fitsAll" : "tasks.fitsPart", { total: number(total), budget: number(budgetTokens) })}
        </p>
        <p className="lh-hint">{t("tasks.budgetHint")}</p>
        <div className="lh-editor-actions">
          <Button variant="primary" size="comfortable" disabled={running || !ready} onClick={() => void run()}>
            {t("tasks.run")}
          </Button>
          {running ? (
            <Button variant="ghost" size="comfortable" onClick={() => abortRef.current?.abort()}>
              {t("ai.cancel")}
            </Button>
          ) : null}
        </div>
      </section>

      {state.kind === "conflict" ? (
        <section className="lh-review-card" role="alert">
          <h3>{title(state.taskId)}</h3>
          <p>{t("ai.fail.brief_conflict", { title: state.conflict.requirement.title })}</p>
          <AiRequestConflict
            conflict={state.conflict}
            disabled={false}
            onSend={(command) => {
              const next = tasks.map((task) => (task.id === state.taskId ? { ...task, ...(command ? { command } : {}), acceptBriefConflict: true } : task));
              setTasks(next);
              void run(next);
            }}
          />
        </section>
      ) : null}
      {state.kind === "running" ? (
        <ul role="status" className="lh-explore-progress" data-testid="tasks-running">
          {tasks.map((task) => (
            <li key={task.id} data-status={state.statuses[task.id]}>
              <strong>{title(task.id)}</strong> · {backoffs[task.id] ? <AiBackoffText wait={backoffs[task.id]!} /> : t(`tasks.status.${state.statuses[task.id] ?? "queued"}`)}
            </li>
          ))}
        </ul>
      ) : null}
      {state.kind === "failed" ? failureBox(state.failure) : null}
      {done ? (
        <section className="lh-review-card" aria-label={t("tasks.results")} data-testid="tasks-results">
          <h2>{t("tasks.results")}</h2>
          <TaskBudget result={done} title={title} />
          {done.tasks.map((task) => (
            <article key={task.input.id} className="lh-explore-card" data-testid={`result-${task.input.id}`}>
              <h3>{title(task.input.id)}</h3>
              <p>{task.input.command}</p>
              {task.failure ? failureBox(task.failure) : <p>{task.summary ? t("explore.card.summary", { summary: task.summary }) : t("explore.card.noSummary")}</p>}
              {task.taskId ? <AiTaskCost taskId={task.taskId} /> : null}
              {task.taskId ? <AiSentDecisions taskId={task.taskId} /> : null}
            </article>
          ))}
          <BranchMerge
            commands={commands}
            board={done.report.board}
            branches={branches}
            selectAll
            baseRevision={done.baseRevision}
            frameId={done.tasks[0]!.input.frameId}
            document={document}
            brief={brief}
            testId="tasks-applied"
            onDocumentChange={onDocumentChange}
            onApplied={() => closeAiRuns(openTasks.current)}
            onUndone={() => setState({ kind: "idle" })}
            {...(loadRenderer ? { loadRenderer } : {})}
            {...(loadAssets ? { loadAssets } : {})}
          />
        </section>
      ) : null}
    </div>
  );
}

function TaskPreview({ profile, task, document, answerTokens }: { profile: SavedAiProfile; task: AiTaskInput; document: Document; answerTokens: number }): React.ReactElement {
  const selectionIds = React.useMemo(() => [task.frameId], [task.frameId]);
  return <AiSendPreview profiles={[profile]} command={buildTaskBrief(task)} asked={task.command.trim().length > 0} document={document} selectionIds={selectionIds} limits={{ answerTokens }} />;
}

/** The budget as it was reserved and settled; what nobody reported stays counted in full. */
function TaskBudget({ result, title }: { result: AiTasksResult; title: (id: string) => string }): React.ReactElement {
  const { t, locale } = useI18n();
  const { limit, approved_total, all_within_limit, entries } = result.report.budget;
  const number = (value: number | null | undefined) => (typeof value === "number" ? value.toLocaleString(locale) : "—");
  return (
    <div className="lh-explore-table-wrap">
      <table className="lh-explore-table" data-testid="tasks-budget">
        <caption>{t("tasks.budgetUsed", { used: number(approved_total), limit: number(limit) })}</caption>
        <thead>
          <tr>
            <th scope="col">{t("tasks.column.task")}</th>
            <th scope="col">{t("tasks.column.reserved")}</th>
            <th scope="col">{t("tasks.column.used")}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.reservation_id} data-budget={entry.status}>
              <th scope="row">{title(entry.agent_id)}</th>
              <td>{number(entry.amount)}</td>
              <td>{entry.status === "rejected" ? t("tasks.notStarted") : typeof entry.actual === "number" ? number(entry.actual) : entry.status === "released" ? "0" : t("tasks.unreported")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {all_within_limit ? null : (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error">
          {t("tasks.overrun")}
        </p>
      )}
    </div>
  );
}
