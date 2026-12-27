// AI18 / X.16: the same frozen request to two saved models, one after the other. What is compared is time,
// cost and what a person decided; nothing here judges quality. The numbers come from the comparison library,
// one plan per model because each model has its own prices (and possibly its own currency).
import { sha256Hex, toJson, type Document, type Operation } from "@layouthero/core";
import { ExplorationBoard, ProposalEngine } from "@layouthero/proposal";
import { compareModels, freezeComparisonPlan, type BackoffWait, type FrozenComparisonPlan, type ModelAttemptRecord, type ModelComparisonMetrics, type TaskUsageCounts, type TaskUsageResponse } from "@layouthero/provider";
import { prepareAiRequest } from "./aiContext.ts";
import { getAiRun } from "./aiMemory.ts";
import { aiModelSettings, priceTableFor } from "./aiModelSettings.ts";
import { runAiProposal, type AiFailure, type AiFailureKind } from "./aiPipeline.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";
import { closeAiRuns, spentByTask } from "./aiRuns.ts";
import { keptTextsNote } from "./AiKeptTexts.tsx";

export interface ComparisonTask {
  command: string;
  frameId: string;
  profiles: readonly [SavedAiProfile, SavedAiProfile];
  attempts: number;
  answerTokens: number;
  timeoutMs: number;
}

export interface ComparisonLimits {
  answerTokens: number;
  contextTokens?: number;
}

/** The lower of the two models' limits applies to both, so neither gets a longer request. */
export function sharedLimits(profiles: readonly SavedAiProfile[], answerTokens: number): ComparisonLimits {
  const settings = profiles.map(aiModelSettings);
  const contexts = settings.flatMap((entry) => entry.contextTokens ?? []);
  return {
    answerTokens: Math.min(answerTokens, ...settings.flatMap((entry) => entry.answerTokens ?? [])),
    ...(contexts.length > 0 ? { contextTokens: Math.min(...contexts) } : {}),
  };
}

export interface FrozenComparison {
  task: ComparisonTask;
  document: Document;
  documentDigest: string;
  limits: ComparisonLimits;
  /** SHA-256 of the request both models get. */
  requestDigest: string;
  plans: readonly FrozenComparisonPlan[];
  board: ExplorationBoard;
}

/** What the result shows. A comparison opened after a reload has no document when the project changed since. */
export interface ComparisonView {
  command: string;
  frameId: string;
  /** Planned attempts per model. */
  attempts: number;
  models: ReadonlyArray<{ id: string; name: string }>;
  plans: readonly FrozenComparisonPlan[];
  revision: number;
  /** Names the document the models saw. */
  documentDigest: string;
  document: Document | null;
  board: ExplorationBoard | null;
}

/** A save changes only the time in the document; the comparison is about everything else in it. */
export const comparedDocumentDigest = (document: Document): Promise<string> => sha256Hex(toJson({ ...document, manifest: { ...document.manifest, updated_at: "" } }));

export const comparisonView = ({ task, plans, document, documentDigest, board }: FrozenComparison): ComparisonView => ({
  command: task.command,
  frameId: task.frameId,
  attempts: task.attempts,
  models: task.profiles.map(({ id, name }) => ({ id, name })),
  plans,
  revision: document.manifest.revision,
  documentDigest,
  document,
  board,
});

type Frozen = { ok: true; value: FrozenComparison } | { ok: false; failure: AiFailure } | { ok: false; different: true };

async function requestDigest(profile: SavedAiProfile, task: ComparisonTask, document: Document, limits: ComparisonLimits) {
  const request = await prepareAiRequest({ profile, brief: task.command, document, selectionIds: [task.frameId], ...limits });
  return { request, digest: await sha256Hex(JSON.stringify([request.system, request.prompt, request.maxOutputTokens ?? null])) };
}

/** Everything that must not change between the attempts is fixed here, before anything is sent. */
export async function freezeComparison(task: ComparisonTask, document: Document): Promise<Frozen> {
  const limits = sharedLimits(task.profiles, task.answerTokens);
  const [first, second] = await Promise.all([requestDigest(task.profiles[0], task, document, limits), requestDigest(task.profiles[1], task, document, limits)]);
  const tooLarge = first.request.tooLarge ?? second.request.tooLarge;
  if (tooLarge) return { ok: false, failure: { kind: "context_too_large", message: "CONTEXT_MINIMUM_EXCEEDS_BUDGET", params: { ...tooLarge } } };
  if (first.digest !== second.digest) return { ok: false, different: true };
  const id = `comparison-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  const frozenAt = new Date().toISOString();
  const plans: FrozenComparisonPlan[] = [];
  for (const profile of task.profiles) {
    const plan = await freezeComparisonPlan({
      plan_id: `${id}-${profile.id}`,
      task_id: id,
      frozen_at: frozenAt,
      // The digest names the request. Its text holds layers of the project and is not part of the plan, which is kept.
      input: { prompt: `sha256:${first.digest}`, context_fingerprint: first.digest, input_tokens: first.request.inputTokens, output_limit_tokens: limits.answerTokens },
      limits: { max_duration_ms: task.timeoutMs, max_attempts_per_model: task.attempts },
      // A local server names its model but not a version of it.
      models: [{ model_id: profile.id, provider_id: profile.id, model: profile.model, version: "unreported" }],
      attempts_per_model: task.attempts,
      price_table: priceTableFor(profile),
    });
    if (!plan.ok) return { ok: false, failure: { kind: "provider_error", message: plan.error.message } };
    plans.push(plan.plan);
  }
  return { ok: true, value: { task, document, documentDigest: await comparedDocumentDigest(document), limits, requestDigest: first.digest, plans, board: new ExplorationBoard(document) } };
}

export interface ComparisonAttempt {
  id: string;
  profileId: string;
  /** From 1, per model. */
  number: number;
  taskId: string;
  durationMs: number;
  /** Null: a request went out and its use was not reported. */
  usage: TaskUsageCounts | null;
  /** The single requests, retries included. */
  requests: TaskUsageResponse[];
  summary: string;
  /** The proposed changes, checked; null when the answer cannot be used. */
  operations: Operation[] | null;
  /** The document with this answer; null when the answer cannot be used. */
  result: Document | null;
  failure: AiFailure | null;
}

/** What a person decided about one answer. Correction minutes are only ever typed in. */
export interface ComparisonVerdict {
  accepted: boolean;
  minutes: number | null;
}

/** An accepted answer counts once the person has said how long it took to correct. */
export const isDecided = (verdict: ComparisonVerdict | undefined): boolean => verdict !== undefined && (!verdict.accepted || verdict.minutes !== null);

export type ComparisonStop = "cancelled" | "request_changed";

export async function runComparison(
  frozen: FrozenComparison,
  options: {
    signal?: AbortSignal;
    onStart?: (profileId: string, number: number) => void;
    onAttempt?: (attempt: ComparisonAttempt) => void;
    onBackoff?: (wait: BackoffWait | null) => void;
  } = {},
): Promise<{ attempts: ComparisonAttempt[]; stopped: ComparisonStop | null }> {
  const { task, document, limits, board } = frozen;
  const attempts: ComparisonAttempt[] = [];
  const engine = new ProposalEngine();
  // The models take turns, one request at a time: two at once on the same computer would slow each other down.
  for (let number = 1; number <= task.attempts; number += 1) {
    for (const profile of task.profiles) {
      if (options.signal?.aborted) return { attempts, stopped: "cancelled" };
      // A decision approved or a limit changed in the meantime would make it another request.
      if ((await requestDigest(profile, task, document, limits)).digest !== frozen.requestDigest) return { attempts, stopped: "request_changed" };
      options.onStart?.(profile.id, number);
      const started = performance.now();
      const run = await runAiProposal({
        profile,
        brief: task.command,
        document,
        selectionIds: [task.frameId],
        engine,
        timeoutMs: task.timeoutMs,
        // The command was checked before the first request.
        acceptBriefConflict: true,
        ...limits,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
      });
      const durationMs = performance.now() - started;
      const id = `${profile.id}-${number}`;
      let result: Document | null = null;
      let failure = run.ok ? null : run.failure;
      if (run.ok) {
        const branch = await board.createBranch({ id, name: id, rationale: run.summary || task.command, tradeoffs: profile.model, operations: run.proposal.operations });
        engine.rejectProposal(run.proposal.id);
        if (branch.ok) result = branch.value.document;
        else failure = { kind: "rejected", message: branch.error.message };
        if (!branch.ok) closeAiRuns([run.taskId]);
      }
      const usage = spentByTask(run.taskId);
      const requests: TaskUsageResponse[] = (getAiRun(run.taskId)?.journal.usage ?? []).map((entry) => ({ ...entry, id: `${id}-${entry.id}` }));
      const attempt: ComparisonAttempt = {
        id,
        profileId: profile.id,
        number,
        taskId: run.taskId,
        durationMs,
        usage,
        requests,
        summary: run.ok ? [run.summary, keptTextsNote(run.keptTexts)].filter(Boolean).join(" ") : "",
        operations: run.ok && result ? run.proposal.operations : null,
        result,
        failure,
      };
      attempts.push(attempt);
      options.onAttempt?.(attempt);
    }
  }
  return { attempts, stopped: options.signal?.aborted ? "cancelled" : null };
}

const LIMIT_KINDS: ReadonlySet<AiFailureKind> = new Set(["timeout", "budget_exceeded", "context_too_large"]);
const REFUSED_KINDS: ReadonlySet<AiFailureKind> = new Set(["invalid_output", "rejected", "empty"]);

function statusOf(attempt: ComparisonAttempt, verdict: ComparisonVerdict | undefined): ModelAttemptRecord["status"] {
  if (attempt.failure) return LIMIT_KINDS.has(attempt.failure.kind) ? "limit_exceeded" : REFUSED_KINDS.has(attempt.failure.kind) ? "rejected" : "unfinished";
  if (!isDecided(verdict)) return "unfinished";
  return verdict!.accepted ? "accepted" : "rejected";
}

/** One row per model. Every planned attempt is in the denominator, also one that failed or never ran. */
export async function comparisonMetrics(frozen: Pick<FrozenComparison, "plans">, attempts: readonly ComparisonAttempt[], verdicts: Readonly<Record<string, ComparisonVerdict>>): Promise<ModelComparisonMetrics[]> {
  const rows: ModelComparisonMetrics[] = [];
  for (const plan of frozen.plans) {
    const model = plan.models[0]!;
    const outcome = await compareModels(
      plan,
      attempts
        .filter((attempt) => attempt.profileId === model.model_id)
        .map((attempt) => {
          const status = statusOf(attempt, verdicts[attempt.id]);
          return {
            attempt_id: attempt.id,
            ...model,
            status,
            duration_ms: attempt.durationMs,
            correction_minutes: status === "accepted" ? verdicts[attempt.id]!.minutes : null,
            usage: attempt.usage,
            ...(attempt.failure ? { error_code: attempt.failure.kind } : {}),
          };
        }),
    );
    if (!outcome.ok) throw new Error(outcome.error.message);
    rows.push(outcome.report.models[0]!);
  }
  return rows;
}
