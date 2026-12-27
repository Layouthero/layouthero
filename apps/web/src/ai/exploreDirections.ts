// Explore (M6-04 / M6-11.01 / AI11): N design directions from the user's saved AI profile.
// Each direction is one runAiProposal call (same pipeline as Review and the Design dock: consent-bounded
// context, D16 vault key, AI06 reject-all validation, dependency graph) with a different design lens
// added to the brief. The calls run through generateParallelDirections with a bounded pool, a per-direction
// timeout and one caller signal. A failing direction never removes the others. Nothing here touches the
// document: a direction is a branch of an ExplorationBoard (a derived copy) plus an isolated proposal.
import type { KeptText } from "./aiTextGuard.ts";
import type { Document, Operation } from "@layouthero/core";
import {
  ProposalEngine,
  generateParallelDirections,
  type ExplorationBoard,
  type ExplorationBranch,
  type ExplorationComparison,
  type Proposal,
} from "@layouthero/proposal";
import { briefConflictFailure, requestBriefConflict, type BriefLoader } from "./aiBrief.ts";
import { closeAiRuns } from "./aiRuns.ts";
import type { ProviderConnectionLog } from "@layouthero/provider";
import type { BackoffListener, BackoffWait } from "@layouthero/provider";
import type { SavedAiProfile } from "./aiProfiles.ts";
import { AI_REQUEST_TIMEOUT_MS, runAiProposal, type AiContextSummary, type AiFailure, type AiProposalSuccess } from "./aiPipeline.ts";

/** Most simultaneous requests to the model server. The rest wait in order. */
export const EXPLORE_MAX_CONCURRENCY = 3;
export const EXPLORE_MIN_DIRECTIONS = 2;
export const EXPLORE_MAX_DIRECTIONS = 4;
export const EXPLORE_DEFAULT_DIRECTIONS = 3;

/**
 * Design lenses. The `prompt` goes to the model (English, like buildAiPrompt); the label shown to the
 * user is `explore.lens.<n>.name`. A lens only asks for a different emphasis: what comes back is the
 * model's own proposal, validated like any other.
 */
export const EXPLORE_LENSES = [
  { id: "conservative", prompt: "conservative: improve hierarchy and spacing, keep the current colours and layout" },
  { id: "bold", prompt: "bold: stronger contrast, a clear accent colour, larger differences in size" },
  { id: "calm", prompt: "calm: fewer elements, larger spacing, a muted palette" },
  { id: "dense", prompt: "dense: a tighter layout, more content visible at once" },
] as const;

export type ExploreLensId = (typeof EXPLORE_LENSES)[number]["id"];

export function buildDirectionBrief(brief: string, lensIndex: number, count: number): string {
  const lens = EXPLORE_LENSES[lensIndex % EXPLORE_LENSES.length]!;
  return [
    brief.trim(),
    "",
    `Variant ${lensIndex + 1} of ${count}, direction ${lens.prompt}.`,
    "This variant must differ clearly from the others; propose your own set of changes.",
  ].join("\n");
}

export type DirectionFailureKind = AiFailure["kind"];

export interface ExploreDirection {
  id: string;
  lensIndex: number;
  lens: ExploreLensId;
  /** Model's one-line summary of the direction (may be empty). */
  summary: string;
  /** Layers whose new words were left out of the direction. */
  keptTexts: KeptText[];
  branch: ExplorationBranch;
  /** Draft proposal in `engine`; applying it is ONE batch. */
  proposalId: string;
  taskId: string;
  tokens: DirectionTokens;
}

/** Reported by the server, or an estimate of the input. No cost is derived from either. */
export type DirectionTokens = { kind: "reported"; input: number; output: number } | { kind: "estimate"; input: number };

export interface ExploreDirectionFailure {
  id: string;
  lensIndex: number;
  lens: ExploreLensId;
  failure: AiFailure;
  /** A retry joins this task, unless the answer itself could not be used. */
  taskId?: string;
}

export type ExploreDirectionStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface ExploreSuccess {
  ok: true;
  directions: ExploreDirection[];
  failures: ExploreDirectionFailure[];
  comparison: ExplorationComparison | null;
  board: ExplorationBoard;
  engine: ProposalEngine;
  baseRevision: number;
  /** What was sent (identical for every direction). */
  context: AiContextSummary | null;
  provider: { id: string; name: string; endpoint: string; model: string };
  elapsedMs: number;
  /** What was asked for, so that one direction can be retried with the same bias and scope. */
  request: { brief: string; selectionIds: string[]; count: number };
}

export type ExploreResult = ExploreSuccess | { ok: false; failure: AiFailure };

export interface ExploreDirectionsInput {
  profile: SavedAiProfile | null;
  brief: string;
  document: Document;
  /** Frame ids that are the context; empty: every non-private root (see contextFrameIds). */
  selectionIds: readonly string[];
  count?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxConcurrency?: number;
  log?: ProviderConnectionLog;
  actorId?: string;
  /** AI10: checked once, before any direction is sent. */
  loadBrief?: BriefLoader;
  acceptBriefConflict?: boolean;
  onDirectionStatus?: (directionId: string, status: ExploreDirectionStatus) => void;
  /** 429/503 wait of one direction; null when it ends. */
  onDirectionBackoff?: (directionId: string, wait: BackoffWait | null) => void;
}

export function directionId(index: number): string {
  return `direction-${index + 1}`;
}

function clampCount(count: number | undefined): number {
  const wanted = Math.floor(count ?? EXPLORE_DEFAULT_DIRECTIONS);
  return Math.min(EXPLORE_MAX_DIRECTIONS, Math.max(EXPLORE_MIN_DIRECTIONS, Number.isFinite(wanted) ? wanted : EXPLORE_DEFAULT_DIRECTIONS));
}

function directionTokens(result: AiProposalSuccess): DirectionTokens {
  return result.usage
    ? { kind: "reported", input: result.usage.input_tokens, output: result.usage.output_tokens }
    : { kind: "estimate", input: result.inputTokensEstimate };
}

/**
 * The board requires both fields. Without a model summary they carry the requested lens,
 * which the UI never presents as model output (it shows `summary` from the proposal).
 */
function branchText(index: number, summary: string): { rationale: string; tradeoffs: string } {
  const lens = EXPLORE_LENSES[index % EXPLORE_LENSES.length]!;
  return { rationale: summary || `Requested direction: ${lens.prompt}`, tradeoffs: lens.prompt };
}

export async function generateExploreDirections(input: ExploreDirectionsInput): Promise<ExploreResult> {
  const { profile, document } = input;
  if (!profile) {
    return { ok: false, failure: { kind: "no_profile", message: "No local AI profile is configured." } };
  }
  if (!input.brief.trim()) {
    return { ok: false, failure: { kind: "invalid_output", message: "Empty brief." } };
  }
  const conflict = input.acceptBriefConflict ? null : await requestBriefConflict(input.loadBrief, input.brief, document);
  if (conflict) return { ok: false, failure: briefConflictFailure(conflict) };
  const count = clampCount(input.count);
  const timeoutMs = input.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;
  const engine = new ProposalEngine();
  const started = performance.now();
  const failures = new Map<string, { failure: AiFailure; taskId: string }>();
  const proposals = new Map<string, { proposal: Proposal; summary: string; keptTexts: KeptText[]; tokens: DirectionTokens; taskId: string }>();
  const contextRef: { value: AiContextSummary | null } = { value: null };

  const tasks = Array.from({ length: count }, (_unused, index) => {
    const id = directionId(index);
    return {
      id,
      name: id,
      rationale: "",
      tradeoffs: "",
      generate: async (ctx: { signal: AbortSignal; snapshot: Document }) => {
        input.onDirectionStatus?.(id, "running");
        const result = await runAiProposal({
          profile,
          brief: buildDirectionBrief(input.brief, index, count),
          document: ctx.snapshot,
          selectionIds: input.selectionIds,
          engine,
          signal: ctx.signal,
          timeoutMs,
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.log ? { log: input.log } : {}),
          onBackoff: (wait) => input.onDirectionBackoff?.(id, wait),
        });
        if (!result.ok) {
          failures.set(id, { failure: result.failure, taskId: result.taskId });
          throw Object.assign(new Error(result.failure.message), { aiFailure: result.failure });
        }
        contextRef.value ??= result.context;
        proposals.set(id, { proposal: result.proposal, summary: result.summary, keptTexts: result.keptTexts, tokens: directionTokens(result), taskId: result.taskId });
        return {
          operations: result.proposal.operations,
          ...branchText(index, result.summary),
        };
      },
    };
  });
  for (const task of tasks) input.onDirectionStatus?.(task.id, "queued");

  const outcome = await generateParallelDirections(document, {
    directions: tasks,
    total_budget: {},
    timeout_ms: timeoutMs,
    max_concurrency: Math.max(1, input.maxConcurrency ?? EXPLORE_MAX_CONCURRENCY),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  if (!outcome.ok) {
    return { ok: false, failure: { kind: "provider_error", message: outcome.error.message } };
  }
  const value = outcome.value;
  const directions: ExploreDirection[] = [];
  const failed: ExploreDirectionFailure[] = [];
  const lensOf = (index: number) => EXPLORE_LENSES[index % EXPLORE_LENSES.length]!.id;

  for (let index = 0; index < count; index += 1) {
    const id = directionId(index);
    const branch = value.board.getBranch(id);
    const produced = proposals.get(id);
    if (branch && produced) {
      directions.push({
        id,
        lensIndex: index,
        lens: lensOf(index),
        summary: produced.summary,
        keptTexts: produced.keptTexts,
        branch,
        proposalId: produced.proposal.id,
        taskId: produced.taskId,
        tokens: produced.tokens,
      });
      input.onDirectionStatus?.(id, "done");
      continue;
    }
    // The board refused it, so there is nothing left to decide.
    if (produced) closeAiRuns([produced.taskId]);
    const reported = value.failures.find((entry) => entry.direction_id === id);
    let failure: AiFailure;
    if (reported?.code === "CANCELLED") failure = { kind: "cancelled", message: reported.message };
    else if (reported?.code === "TIMEOUT") failure = { kind: "timeout", message: reported.message };
    else if (reported?.code === "INVALID_DIRECTION") {
      // The model's operations passed AI06 but do not apply to the document (for example a missing target).
      failure = { kind: "rejected", message: reported.message };
    } else failure = failures.get(id)?.failure ?? { kind: "provider_error", message: reported?.message ?? "Direction was not produced." };
    const taskId = failures.get(id)?.taskId;
    failed.push({ id, lensIndex: index, lens: lensOf(index), failure, ...(taskId ? { taskId } : {}) });
    input.onDirectionStatus?.(id, failure.kind === "cancelled" ? "cancelled" : "failed");
  }

  // One aborted run is a cancellation, not a list of errors.
  if (input.signal?.aborted && directions.length === 0) {
    return { ok: false, failure: { kind: "cancelled", message: "Cancelled." } };
  }

  return {
    ok: true,
    directions,
    failures: failed,
    comparison: value.comparison,
    board: value.board,
    engine,
    baseRevision: value.snapshot.revision,
    context: contextRef.value,
    provider: { id: profile.id, name: profile.name, endpoint: profile.endpoint, model: profile.model },
    elapsedMs: Math.round(performance.now() - started),
    request: { brief: input.brief, selectionIds: [...input.selectionIds], count },
  };
}

export type RetryResult =
  | { ok: true; direction: ExploreDirection; comparison: ExplorationComparison | null; context: AiContextSummary }
  | { ok: false; failure: AiFailure; taskId?: string };

/**
 * Generate one direction of an earlier run again: same lens, brief, scope and base document. Other
 * directions are not touched. The caller checks that the live document is still at the base revision.
 */
export async function retryExploreDirection(input: {
  run: ExploreSuccess;
  index: number;
  profile: SavedAiProfile;
  signal?: AbortSignal;
  timeoutMs?: number;
  onBackoff?: BackoffListener;
}): Promise<RetryResult> {
  const { run, index } = input;
  const id = directionId(index);
  const { brief, selectionIds, count } = run.request;
  const timeoutMs = input.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onAbort);
  if (input.signal?.aborted) controller.abort();
  try {
    const earlier = run.failures.find((entry) => entry.id === id)?.taskId;
    const result = await runAiProposal({
      profile: input.profile,
      ...(earlier ? { taskId: earlier } : {}),
      brief: buildDirectionBrief(brief, index, count),
      document: run.board.getBaseDocument(),
      selectionIds,
      engine: run.engine,
      signal: controller.signal,
      timeoutMs,
      ...(input.onBackoff ? { onBackoff: input.onBackoff } : {}),
    });
    if (!result.ok) {
      return { ok: false, failure: timedOut ? { kind: "timeout", message: `No answer within ${timeoutMs}ms.` } : result.failure, taskId: result.taskId };
    }
    const branch = await run.board.createBranch({
      id,
      name: id,
      ...branchText(index, result.summary),
      operations: result.proposal.operations,
    });
    if (!branch.ok) closeAiRuns([result.taskId]);
    if (!branch.ok) return { ok: false, failure: { kind: "rejected", message: branch.error.message } };
    const comparison = await run.board.compareDirections();
    return {
      ok: true,
      direction: {
        id,
        lensIndex: index,
        lens: EXPLORE_LENSES[index % EXPLORE_LENSES.length]!.id,
        summary: result.summary,
        keptTexts: result.keptTexts,
        branch: branch.value,
        proposalId: result.proposal.id,
        taskId: result.taskId,
        tokens: directionTokens(result),
      },
      comparison: comparison.ok ? comparison.value : null,
      context: result.context,
    };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
  }
}

/** The same direction with only some of its operations: a new branch, proposal and comparison under the same id. */
export async function narrowExploreDirection(run: ExploreSuccess, direction: ExploreDirection, operations: Operation[]): Promise<{ direction: ExploreDirection; comparison: ExplorationComparison | null } | null> {
  const proposal = run.engine.createProposal(run.board.getBaseDocument(), operations, run.engine.getProposal(direction.proposalId)!.context);
  if (!proposal.ok) return null;
  const branch = await run.board.editBranch(direction.id, operations, { replace: true });
  if (!branch.ok) return null;
  run.engine.rejectProposal(direction.proposalId);
  const comparison = await run.board.compareDirections();
  return { direction: { ...direction, branch: branch.value, proposalId: proposal.value.id }, comparison: comparison.ok ? comparison.value : null };
}
