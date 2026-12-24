// Parallel directions — AI11.
// Generates independent direction branches from one immutable snapshot with a
// split budget. Reuses ExplorationBoard (C6-02) for branch derivation,
// comparison, approval and selected-field merge. A timeout or generator error
// in one direction never removes or invalidates the other directions.

import type { BriefDocument, Document, Operation } from "@layouthero/core";
import {
  ExplorationBoard,
  type BaseSnapshot,
  type DirectionRequirementLink,
  type ExplorationBranch,
  type ExplorationComparison,
} from "./exploration";

export interface DirectionBudget {
  max_tokens?: number;
  max_cost_cents?: number;
  max_operations?: number;
}

export interface DirectionGeneratorContext {
  direction_id: string;
  base_revision: number;
  base_hash: string;
  /** Identical snapshot copy of the base document for this direction. */
  snapshot: Document;
  /** This direction's share of the total budget. */
  budget: DirectionBudget;
  signal: AbortSignal;
}

export interface GeneratedDirection {
  operations: Operation[];
  name?: string;
  rationale?: string;
  tradeoffs?: string;
  requirements?: DirectionRequirementLink[];
}

export interface ParallelDirectionTask {
  id: string;
  name: string;
  rationale: string;
  tradeoffs: string;
  requirements?: DirectionRequirementLink[];
  generate: (
    context: DirectionGeneratorContext,
  ) => Promise<GeneratedDirection> | GeneratedDirection;
}

export interface ParallelDirectionsOptions {
  brief?: BriefDocument;
  directions: ParallelDirectionTask[];
  total_budget: DirectionBudget;
  /** Per-direction timeout in ms. A timed-out direction is reported as failed. */
  timeout_ms?: number;
  /**
   * Upper bound of directions generated at the same time (default: all at once). The rest wait
   * in order, so a provider is never hit with more simultaneous requests than this.
   */
  max_concurrency?: number;
  /** Caller cancellation. Running directions are aborted; directions not yet started are not started. */
  signal?: AbortSignal;
}

export interface DirectionFailure {
  direction_id: string;
  code: "TIMEOUT" | "CANCELLED" | "GENERATOR_ERROR" | "INVALID_DIRECTION";
  message: string;
}

export interface ParallelBranchSummary {
  direction_id: string;
  branch_id: string;
  name: string;
  base_revision: number;
  base_hash: string;
  content_hash: string;
  operations_count: number;
  added_ids: string[];
  modified_ids: string[];
  removed_ids: string[];
}

export interface ParallelDirectionsResult {
  schema: "layouthero.parallel-directions.v1";
  snapshot: BaseSnapshot;
  budget_total: DirectionBudget;
  budget_split: Array<{ direction_id: string; budget: DirectionBudget }>;
  branches: ParallelBranchSummary[];
  failures: DirectionFailure[];
  board: ExplorationBoard;
  comparison: ExplorationComparison | null;
}

export type ParallelDirectionsOutcome =
  | { ok: true; value: ParallelDirectionsResult }
  | { ok: false; error: { code: string; message: string } };

const BUDGET_KEYS = ["max_tokens", "max_cost_cents", "max_operations"] as const;

function splitBudget(total: DirectionBudget, count: number): DirectionBudget[] {
  const split: DirectionBudget[] = Array.from({ length: count }, () => ({}));
  for (const key of BUDGET_KEYS) {
    const totalValue = total[key];
    if (typeof totalValue !== "number" || !Number.isFinite(totalValue) || totalValue < 0) continue;
    const whole = Math.floor(totalValue);
    const base = Math.floor(whole / count);
    let remainder = whole - base * count;
    for (let i = 0; i < count; i += 1) {
      const share = base + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder -= 1;
      split[i]![key] = share;
    }
  }
  return split;
}

class DirectionTimeoutError extends Error {
  readonly code = "TIMEOUT";
  constructor(timeoutMs: number) {
    super(`Direction timed out after ${timeoutMs}ms.`);
    this.name = "DirectionTimeoutError";
  }
}

class DirectionCancelledError extends Error {
  readonly code = "CANCELLED";
  constructor() {
    super("Direction was cancelled.");
    this.name = "DirectionCancelledError";
  }
}

function summarizeBranch(branch: ExplorationBranch): ParallelBranchSummary {
  return {
    direction_id: branch.id,
    branch_id: branch.id,
    name: branch.name,
    base_revision: branch.base_revision,
    base_hash: branch.base_hash,
    content_hash: branch.content_hash,
    operations_count: branch.operations.length,
    added_ids: branch.diff.added_ids.map((id) => id.value).sort(),
    modified_ids: branch.diff.modified_ids.map((id) => id.value).sort(),
    removed_ids: branch.diff.removed_ids.map((id) => id.value).sort(),
  };
}

/** Rejects on a timeout or on the outer signal, and aborts the work in both cases. */
export async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number | undefined,
  controller: AbortController,
  external?: AbortSignal,
): Promise<T> {
  if (timeoutMs === undefined && !external) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const racers: Array<Promise<T>> = [work];
    if (timeoutMs !== undefined) {
      racers.push(
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new DirectionTimeoutError(timeoutMs));
          }, timeoutMs);
        }),
      );
    }
    if (external) {
      racers.push(
        new Promise<never>((_resolve, reject) => {
          onAbort = () => {
            controller.abort();
            reject(new DirectionCancelledError());
          };
          if (external.aborted) onAbort();
          else external.addEventListener("abort", onAbort, { once: true });
        }),
      );
    }
    return await Promise.race(racers);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (external && onAbort) external.removeEventListener("abort", onAbort);
  }
}

/**
 * Generate parallel direction branches from one identical snapshot and split
 * the total budget across directions. All successful branches share the same
 * base revision/hash and have independent branch IDs.
 */
export async function generateParallelDirections(
  base: Document,
  options: ParallelDirectionsOptions,
): Promise<ParallelDirectionsOutcome> {
  if (options.directions.length < 2) {
    return {
      ok: false,
      error: {
        code: "TOO_FEW_DIRECTIONS",
        message: `Parallel directions require at least 2 directions (got ${options.directions.length}).`,
      },
    };
  }
  const seenIds = new Set<string>();
  for (const direction of options.directions) {
    if (!direction.id.trim()) {
      return {
        ok: false,
        error: { code: "INVALID_DIRECTION", message: "Direction id is required." },
      };
    }
    if (seenIds.has(direction.id)) {
      return {
        ok: false,
        error: {
          code: "DUPLICATE_DIRECTION_ID",
          message: `Duplicate direction id "${direction.id}".`,
        },
      };
    }
    seenIds.add(direction.id);
  }

  const board = new ExplorationBoard(structuredClone(base) as Document, {
    ...(options.brief ? { brief: options.brief } : {}),
  });
  const snapshot = await board.getBaseSnapshot();
  const budgets = splitBudget(options.total_budget, options.directions.length);
  const budgetSplit = options.directions.map((direction, index) => ({
    direction_id: direction.id,
    budget: budgets[index]!,
  }));

  type Outcome =
    | { ok: true; branch: ExplorationBranch }
    | { ok: false; failure: DirectionFailure };
  const runDirection = async (index: number): Promise<Outcome> => {
      const direction = options.directions[index]!;
      if (options.signal?.aborted) {
        return {
          ok: false,
          failure: { direction_id: direction.id, code: "CANCELLED", message: "Direction was cancelled before it started." },
        };
      }
      const controller = new AbortController();
      const directionBudget = budgets[index]!;
      const work = (async (): Promise<GeneratedDirection> => {
        const context: DirectionGeneratorContext = {
          direction_id: direction.id,
          base_revision: snapshot.revision,
          base_hash: snapshot.hash,
          snapshot: structuredClone(base) as Document,
          budget: { ...directionBudget },
          signal: controller.signal,
        };
        return await direction.generate(context);
      })();

      try {
        const generated = await withTimeout(work, options.timeout_ms, controller, options.signal);
        if (!generated || !Array.isArray(generated.operations)) {
          return {
            ok: false as const,
            failure: {
              direction_id: direction.id,
              code: "INVALID_DIRECTION" as const,
              message: `Direction "${direction.id}" returned no operations.`,
            },
          };
        }
        const created = await board.createBranch({
          id: direction.id,
          name: generated.name ?? direction.name,
          rationale: generated.rationale ?? direction.rationale,
          tradeoffs: generated.tradeoffs ?? direction.tradeoffs,
          ...(generated.requirements ?? direction.requirements
            ? { requirements: generated.requirements ?? direction.requirements }
            : {}),
          operations: generated.operations,
        });
        if (!created.ok) {
          return {
            ok: false as const,
            failure: {
              direction_id: direction.id,
              code: "INVALID_DIRECTION" as const,
              message: created.error.message,
            },
          };
        }
        return { ok: true as const, branch: created.value };
      } catch (cause) {
        const cancelled =
          cause instanceof DirectionCancelledError ||
          (!(cause instanceof DirectionTimeoutError) && options.signal?.aborted === true);
        const isTimeout =
          !cancelled &&
          (controller.signal.aborted ||
            cause instanceof DirectionTimeoutError ||
            (cause instanceof Error && cause.name === "AbortError"));
        return {
          ok: false as const,
          failure: {
            direction_id: direction.id,
            code: cancelled ? ("CANCELLED" as const) : isTimeout ? ("TIMEOUT" as const) : ("GENERATOR_ERROR" as const),
            message: cause instanceof Error ? cause.message : String(cause),
          },
        };
      }
  };

  const outcomes: Outcome[] = new Array(options.directions.length);
  const limit = Math.max(1, Math.floor(options.max_concurrency ?? options.directions.length) || 1);
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex++;
      if (index >= options.directions.length) return;
      outcomes[index] = await runDirection(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, options.directions.length) }, worker));


  const branches: ParallelBranchSummary[] = [];
  const failures: DirectionFailure[] = [];
  for (const outcome of outcomes) {
    if (outcome.ok) branches.push(summarizeBranch(outcome.branch));
    else failures.push(outcome.failure);
  }

  let comparison: ExplorationComparison | null = null;
  if (branches.length > 0) {
    const compared = await board.compareDirections(branches.map((branch) => branch.branch_id));
    if (compared.ok) comparison = compared.value;
  }

  return {
    ok: true,
    value: {
      schema: "layouthero.parallel-directions.v1",
      snapshot,
      budget_total: { ...options.total_budget },
      budget_split: budgetSplit,
      branches,
      failures,
      board,
      comparison,
    },
  };
}
