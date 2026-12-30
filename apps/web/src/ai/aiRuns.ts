// AI05: the journal of one AI task on the real send path. Each stage is stored before the next step starts,
// so after a reload the last confirmed stage is known: not sent, sent with an unknown fate, answered, or a
// proposal waiting for a decision. Attempts of the same task share one record, which is also its bill (AI04).
import * as React from "react";
import { RunJournal, type ResponseReceivedInput, type ResumeOptions } from "@layouthero/task-composer";
import type { TaskUsageCounts, TaskUsageResponse } from "@layouthero/provider";
import { addAiRun, getAiRun, readAiMemory, updateAiRun, useAiMemory, writeAiMemory, type StoredAiRun } from "./aiMemory.ts";
import { bookEstimatedAiTokens } from "./aiBudget.ts";
import { priceTableFor } from "./aiModelSettings.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

/** A larger answer is not kept: it would fill the browser's small storage. */
const MAX_RESPONSE_CHARS = 300_000;
const LOCK_PREFIX = "layouthero-ai-run:";

const live = new Set<string>();
const liveListeners = new Set<() => void>();
const liveChanged = () => {
  for (const listener of [...liveListeners]) listener();
};
const locks = (): LockManager | undefined => (typeof navigator === "undefined" ? undefined : navigator.locks);

/** Marks the run as running in this page, visible to other tabs, until the returned function is called. */
function hold(taskId: string): () => void {
  live.add(taskId);
  liveChanged();
  let release = () => {};
  void locks()
    ?.request(`${LOCK_PREFIX}${taskId}`, () => new Promise<void>((resolve) => (live.has(taskId) ? (release = resolve) : resolve())))
    // The lock goes a moment after the release: who looked in between still saw it held.
    .then(liveChanged, () => undefined);
  return () => {
    live.delete(taskId);
    release();
    liveChanged();
  };
}

async function runningElsewhere(): Promise<Set<string>> {
  const held = (await locks()?.query().catch(() => undefined))?.held ?? [];
  return new Set(held.flatMap(({ name }) => (name?.startsWith(LOCK_PREFIX) ? [name.slice(LOCK_PREFIX.length)] : [])));
}

export interface AiRunTracker {
  taskId: string;
  /** Every attempt so far, this one last. */
  attempts(): TaskUsageResponse[];
  requested(): void;
  answered(answer: Omit<ResponseReceivedInput, "response_id">): void;
  validate(check: NonNullable<ResumeOptions["validate"]>): ReturnType<RunJournal["validateResponse"]>;
  booked(): void;
  failed(kind: string): void;
  /** The run no longer runs in this page. */
  release(): void;
}

export interface TrackAiRunInput extends Omit<StoredAiRun, "journal" | "outcome" | "booked" | "failure"> {
  taskId: string;
  profile: SavedAiProfile;
  maxTokens: number;
  answerReserve: number;
}

/**
 * Starts the journal of a task, or continues the stored one with a new attempt. Null when the fate of the
 * earlier request is unknown and the person has not accepted that it may be charged twice.
 */
export async function trackAiRun({ taskId, profile, maxTokens, answerReserve, ...facts }: TrackAiRunInput, acceptUnknown: boolean): Promise<AiRunTracker | null> {
  const stored = getAiRun(taskId);
  const journal = stored ? RunJournal.fromJSON(JSON.stringify(stored.journal)) : new RunJournal();
  if (stored) {
    // Only an interrupted request is unknown. A failed attempt was seen by the person, who asked again.
    const interrupted = stored.outcome === null && stored.journal.stage === "requested";
    const resumed = await journal.resume(taskId, { accept_unknown: !interrupted || acceptUnknown, retry: () => undefined });
    if (!resumed.ok && !journal.getRun(taskId)!.response) return null;
    updateAiRun(taskId, (run) => ({ ...run, ...facts, outcome: null, failure: undefined, booked: false, journal: journal.getRun(taskId)! }));
  } else {
    journal.startRun({
      run_id: taskId,
      provider_id: profile.id,
      model: profile.model,
      issued_budget: { max_tokens: maxTokens, reserve_output_tokens: answerReserve, max_cost: null, currency: null },
      price_table: priceTableFor(profile),
    });
    addAiRun({ ...facts, journal: journal.getRun(taskId)!, outcome: null, booked: false });
  }
  return tracker(taskId, journal);
}

/** The tracker of a run whose answer is saved: nothing is sent. Null when there is no such answer. */
export function reopenAiRun(taskId: string): { tracker: AiRunTracker; run: StoredAiRun; content: unknown } | null {
  const run = getAiRun(taskId);
  if (!run || run.outcome !== null || !run.journal.response) return null;
  return { tracker: tracker(taskId, RunJournal.fromJSON(JSON.stringify(run.journal))), run, content: run.journal.response.content };
}

function tracker(taskId: string, journal: RunJournal): AiRunTracker {
  const release = hold(taskId);
  const save = (extra: Partial<StoredAiRun> = {}) => {
    const record = journal.getRun(taskId)!;
    if (record.response && JSON.stringify(record.response.content).length > MAX_RESPONSE_CHARS) delete record.response;
    updateAiRun(taskId, (run) => ({ ...run, ...extra, journal: record }));
  };
  return {
    taskId,
    attempts: () => journal.getRun(taskId)!.usage,
    requested() {
      journal.markRequested(taskId);
      save();
    },
    answered(answer) {
      journal.markResponseReceived(taskId, { ...answer, response_id: `${taskId}-${journal.getRun(taskId)!.usage.length + 1}` });
      save();
    },
    async validate(check) {
      const outcome = await journal.validateResponse(taskId, check);
      save();
      return outcome;
    },
    booked: () => void updateAiRun(taskId, (run) => ({ ...run, booked: true })),
    failed(kind) {
      journal.dropResponse(taskId, "failed");
      save({ outcome: "failed", failure: kind });
    },
    release,
  };
}

/** A person applied, rejected or dismissed the result: the saved answer goes, the bill stays. */
export function closeAiRuns(taskIds: readonly string[]): void {
  for (const taskId of taskIds) {
    updateAiRun(taskId, (run) => {
      if (run.outcome !== null) return run;
      const journal = RunJournal.fromJSON(JSON.stringify(run.journal));
      return { ...run, journal: journal.dropResponse(taskId, "decided"), outcome: "decided" };
    });
  }
}

/** What a server's own numbers mean for the bill: cached input is a part of the input, priced separately. */
export function usageCounts(usage: { input_tokens: number; output_tokens: number; cached_input_tokens?: number; tool_calls?: number }): TaskUsageCounts {
  const cached = usage.cached_input_tokens ?? 0;
  return {
    input_tokens: usage.input_tokens - cached,
    ...(usage.cached_input_tokens !== undefined ? { cached_input_tokens: cached } : {}),
    output_tokens: usage.output_tokens,
    ...(usage.tool_calls !== undefined ? { tool_calls: usage.tool_calls } : {}),
  };
}

/** What the journal knows of a finished task. Null: a request went out and its use was not reported. */
export function spentByTask(taskId: string): TaskUsageCounts | null {
  const journal = getAiRun(taskId)?.journal;
  const sent = journal?.events.filter((event) => event.type === "request_sent").length ?? 0;
  if (!journal || sent === 0) return { input_tokens: 0, output_tokens: 0 };
  const known = journal.usage.map((attempt) => attempt.usage);
  if (known.length < sent || known.some((usage) => usage?.input_tokens === undefined || usage.output_tokens === undefined)) return null;
  const sum = (key: "input_tokens" | "cached_input_tokens" | "output_tokens") => known.reduce((total, usage) => total + (usage![key] ?? 0), 0);
  return { input_tokens: sum("input_tokens"), cached_input_tokens: sum("cached_input_tokens"), output_tokens: sum("output_tokens") };
}

export type UnfinishedStage = "not_sent" | "unknown" | "answered" | "answer_lost" | "waiting";

export interface UnfinishedAiRun {
  run: StoredAiRun;
  stage: UnfinishedStage;
}

export function unfinishedStage({ journal }: StoredAiRun): UnfinishedStage {
  if (journal.stage === "created") return "not_sent";
  if (journal.stage === "requested") return "unknown";
  if (!journal.response) return "answer_lost";
  return journal.stage === "proposal_created" ? "waiting" : "answered";
}

/** Runs of this project that nobody finished: not running here or in another tab, and not decided. */
export function useUnfinishedAiRuns(projectId: string): UnfinishedAiRun[] {
  const { runs } = useAiMemory();
  const [running, setRunning] = React.useState<ReadonlySet<string> | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const look = () =>
      void runningElsewhere().then((elsewhere) => {
        if (cancelled) return;
        const busy = new Set([...elsewhere, ...live]);
        setRunning(busy);
        // The server may have worked on an interrupted request, so its input counts once.
        const lost = readAiMemory().runs.filter((run) => run.outcome === null && !run.booked && run.journal.stage === "requested" && !busy.has(run.journal.run_id));
        if (lost.length === 0) return;
        const ids = new Set(lost.map((run) => run.journal.run_id));
        const { runs: all, decisions } = readAiMemory();
        writeAiMemory({ runs: all.map((run) => (ids.has(run.journal.run_id) ? { ...run, booked: true } : run)), decisions });
        bookEstimatedAiTokens(lost.reduce((sum, run) => sum + run.inputEstimate, 0));
      });
    look();
    liveListeners.add(look);
    return () => {
      cancelled = true;
      liveListeners.delete(look);
    };
  }, [runs]);
  return React.useMemo(
    () =>
      running
        ? runs.filter((run) => run.projectId === projectId && run.outcome === null && !running.has(run.journal.run_id)).map((run) => ({ run, stage: unfinishedStage(run) }))
        : [],
    [projectId, running, runs],
  );
}
