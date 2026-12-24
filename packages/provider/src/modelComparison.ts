// Model comparison — AI18.
// Freezes input parameters, limits, model versions, price table and attempt
// count into a digest-bound plan before any run. Compares wall time, AI04 cost
// and human correction minutes for accepted results; rejections, limits,
// unfinished tasks and unrun planned attempts are always included in the
// K02 denominator instead of being dropped.

import type {
  PriceTable,
  TaskCostReport,
  TaskUsageCounts,
  TaskUsageResponse,
} from "./pricing";
import { computeTaskCost } from "./pricing";

export type ModelAttemptStatus = "accepted" | "rejected" | "limit_exceeded" | "unfinished";

export interface ComparisonModelSpec {
  model_id: string;
  provider_id: string;
  model: string;
  version: string;
}

export interface FreezeComparisonPlanInput {
  plan_id: string;
  task_id: string;
  frozen_at: string;
  input: {
    prompt: string;
    context_fingerprint: string;
    input_tokens: number;
    output_limit_tokens?: number;
    temperature?: number;
    tools?: string[];
  };
  limits: {
    max_duration_ms: number;
    max_attempts_per_model: number;
    max_cost_per_attempt?: number;
  };
  models: ComparisonModelSpec[];
  attempts_per_model: number;
  price_table: PriceTable;
}

export interface FrozenComparisonPlan {
  schema: "layouthero.model-comparison-plan.v1";
  plan_id: string;
  task_id: string;
  frozen_at: string;
  input: {
    prompt: string;
    context_fingerprint: string;
    input_tokens: number;
    output_limit_tokens: number | null;
    temperature: number | null;
    tools: string[];
  };
  limits: {
    max_duration_ms: number;
    max_attempts_per_model: number;
    max_cost_per_attempt: number | null;
  };
  models: ComparisonModelSpec[];
  attempts_per_model: number;
  price_table: PriceTable;
  frozen_digest: string;
}

export interface ModelAttemptRecord {
  attempt_id: string;
  model_id: string;
  provider_id: string;
  model: string;
  version: string;
  status: ModelAttemptStatus;
  duration_ms: number;
  /** Human correction minutes for an accepted result; null/absent for non-accepted attempts. */
  correction_minutes?: number | null;
  /** Null when nobody reported what the attempt used: its cost is then unknown, not zero. */
  usage: TaskUsageCounts | null;
  error_code?: string;
  /** Optional blind quality score (0..5), raw K04 input. */
  quality_score?: number;
}

export interface ModelComparisonMetrics {
  model_id: string;
  provider_id: string;
  model: string;
  version: string;
  planned_attempts: number;
  recorded_attempts: number;
  missing_attempts: number;
  denominator: number;
  status_counts: {
    accepted: number;
    rejected: number;
    limit_exceeded: number;
    unfinished: number;
  };
  accepted_count: number;
  acceptance_rate: number;
  total_duration_ms: number;
  average_accepted_duration_ms: number | null;
  median_accepted_duration_ms: number | null;
  total_correction_minutes: number;
  average_accepted_correction_minutes: number | null;
  median_accepted_correction_minutes: number | null;
  cost: {
    report: TaskCostReport;
    total_cost: number | null;
    accepted_cost: number | null;
    cost_per_accepted: number | null;
    currency: string;
  };
  k02_accepted_trials: {
    accepted_trials: number;
    denominator: number;
    acceptance_rate: number;
    acceptance_pct: number;
  };
  k03_time_to_accepted: {
    mean_accepted_ms: number | null;
    median_accepted_ms: number | null;
    non_accepted_attempts: number;
    censored_attempts: number;
  };
  k04_quality: {
    scores: number[];
    mean: number | null;
  };
  k05_repair_burden: {
    accepted_attempts_with_repair: number;
    total_correction_minutes: number;
    mean_correction_minutes: number | null;
    median_correction_minutes: number | null;
  };
  k06_context_spend: {
    price_table_id: string;
    effective_date: string;
    currency: string;
    total_cost: number | null;
    accepted_cost: number | null;
    cost_per_accepted: number | null;
    unknown_rates: number;
    complete: boolean;
  };
  accepted: {
    duration_ms_values: number[];
    correction_minutes_values: number[];
    quality_scores: number[];
  };
}

export interface ModelComparisonRow {
  model_id: string;
  acceptance_rate: number;
  accepted_count: number;
  denominator: number;
  mean_accepted_duration_ms: number | null;
  median_accepted_duration_ms: number | null;
  cost_per_accepted: number | null;
  mean_accepted_correction_minutes: number | null;
  median_accepted_correction_minutes: number | null;
}

export interface ModelComparisonReport {
  schema: "layouthero.model-comparison.v1";
  plan_id: string;
  task_id: string;
  frozen_at: string;
  frozen_digest: string;
  frozen_plan: {
    input: FrozenComparisonPlan["input"];
    limits: FrozenComparisonPlan["limits"];
    models: ComparisonModelSpec[];
    attempts_per_model: number;
    price_table: PriceTable;
  };
  models: ModelComparisonMetrics[];
  comparison: {
    by_model: ModelComparisonRow[];
    lowest: {
      mean_accepted_duration_ms: string | null;
      cost_per_accepted: string | null;
      mean_accepted_correction_minutes: string | null;
    };
    notes: string[];
  };
  raw_attempts: ModelAttemptRecord[];
  notes: string[];
}

export type FreezePlanOutcome =
  | { ok: true; plan: FrozenComparisonPlan }
  | { ok: false; error: { code: string; message: string } };

export type ModelComparisonOutcome =
  | { ok: true; report: ModelComparisonReport }
  | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } };

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function planDigest(plan: Omit<FrozenComparisonPlan, "frozen_digest">): Promise<string> {
  return sha256Hex(JSON.stringify(canonicalize(plan)));
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

async function freezePlan(input: FreezeComparisonPlanInput): Promise<FreezePlanOutcome> {
  if (!input.plan_id.trim() || !input.task_id.trim()) {
    return { ok: false, error: { code: "INVALID_PLAN", message: "plan_id and task_id are required." } };
  }
  if (!input.input.prompt.trim()) {
    return { ok: false, error: { code: "INVALID_PLAN", message: "Frozen input prompt is required." } };
  }
  if (!input.input.context_fingerprint.trim()) {
    return {
      ok: false,
      error: { code: "INVALID_PLAN", message: "Frozen input context_fingerprint is required." },
    };
  }
  if (!Number.isInteger(input.input.input_tokens) || input.input.input_tokens < 0) {
    return { ok: false, error: { code: "INVALID_PLAN", message: "input_tokens must be a non-negative integer." } };
  }
  if (!Number.isInteger(input.attempts_per_model) || input.attempts_per_model < 1) {
    return { ok: false, error: { code: "INVALID_PLAN", message: "attempts_per_model must be at least 1." } };
  }
  if (
    !Number.isInteger(input.limits.max_attempts_per_model) ||
    input.limits.max_attempts_per_model < input.attempts_per_model
  ) {
    return {
      ok: false,
      error: {
        code: "INVALID_PLAN",
        message: "limits.max_attempts_per_model must be an integer >= attempts_per_model.",
      },
    };
  }
  if (!isNonNegativeFinite(input.limits.max_duration_ms)) {
    return { ok: false, error: { code: "INVALID_PLAN", message: "limits.max_duration_ms must be non-negative." } };
  }
  if (!Array.isArray(input.models) || input.models.length === 0) {
    return { ok: false, error: { code: "INVALID_PLAN", message: "At least one model is required." } };
  }
  const seen = new Set<string>();
  for (const model of input.models) {
    if (!model.model_id.trim() || !model.provider_id.trim() || !model.model.trim() || !model.version.trim()) {
      return {
        ok: false,
        error: { code: "INVALID_PLAN", message: "Every model requires model_id, provider_id, model and version." },
      };
    }
    if (seen.has(model.model_id)) {
      return {
        ok: false,
        error: { code: "DUPLICATE_MODEL_ID", message: `Duplicate model_id "${model.model_id}".` },
      };
    }
    seen.add(model.model_id);
  }

  const frozen: Omit<FrozenComparisonPlan, "frozen_digest"> = {
    schema: "layouthero.model-comparison-plan.v1",
    plan_id: input.plan_id,
    task_id: input.task_id,
    frozen_at: input.frozen_at,
    input: {
      prompt: input.input.prompt,
      context_fingerprint: input.input.context_fingerprint,
      input_tokens: input.input.input_tokens,
      output_limit_tokens: input.input.output_limit_tokens ?? null,
      temperature: input.input.temperature ?? null,
      tools: [...(input.input.tools ?? [])],
    },
    limits: {
      max_duration_ms: input.limits.max_duration_ms,
      max_attempts_per_model: input.limits.max_attempts_per_model,
      max_cost_per_attempt: input.limits.max_cost_per_attempt ?? null,
    },
    models: input.models
      .map((model) => ({
        model_id: model.model_id,
        provider_id: model.provider_id,
        model: model.model,
        version: model.version,
      }))
      .sort((a, b) => a.model_id.localeCompare(b.model_id)),
    attempts_per_model: input.attempts_per_model,
    price_table: structuredClone(input.price_table) as PriceTable,
  };
  const digest = await planDigest(frozen);
  return { ok: true, plan: { ...frozen, frozen_digest: digest } };
}

/** Freeze parameters, limits, model versions, price table and attempt count before start. */
export async function freezeComparisonPlan(input: FreezeComparisonPlanInput): Promise<FreezePlanOutcome> {
  return freezePlan(input);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
  return round6(value);
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return round6(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function pickLowest(
  rows: ModelComparisonRow[],
  key: "mean_accepted_duration_ms" | "cost_per_accepted" | "mean_accepted_correction_minutes",
): string | null {
  let bestId: string | null = null;
  let bestValue = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const value = row[key];
    if (value === null) continue;
    if (value < bestValue || (value === bestValue && bestId !== null && row.model_id < bestId)) {
      bestValue = value;
      bestId = row.model_id;
    }
  }
  return bestId;
}

/**
 * Compare frozen model attempts. Rejections, limit hits, unfinished tasks and
 * unrun planned attempts stay in the denominator (K02) and are never dropped.
 */
export async function compareModels(
  plan: FrozenComparisonPlan,
  attempts: ModelAttemptRecord[],
): Promise<ModelComparisonOutcome> {
  if (!plan || plan.schema !== "layouthero.model-comparison-plan.v1") {
    return { ok: false, error: { code: "INVALID_PLAN", message: "Expected a frozen comparison plan." } };
  }
  const { frozen_digest: receivedDigest, ...withoutDigest } = plan;
  const expectedDigest = await planDigest(withoutDigest);
  if (expectedDigest !== receivedDigest) {
    return {
      ok: false,
      error: {
        code: "PLAN_DIGEST_MISMATCH",
        message: "Frozen plan digest does not match its parameters; parameters changed after freeze.",
      },
    };
  }
  const modelById = new Map(plan.models.map((model) => [model.model_id, model]));
  const attemptsByModel = new Map<string, ModelAttemptRecord[]>();
  for (const model of plan.models) attemptsByModel.set(model.model_id, []);

  for (const attempt of attempts) {
    const frozenModel = modelById.get(attempt.model_id);
    if (!frozenModel) {
      return {
        ok: false,
        error: {
          code: "UNKNOWN_MODEL",
          message: `Attempt "${attempt.attempt_id}" references model_id "${attempt.model_id}" not in the frozen plan.`,
        },
      };
    }
    if (
      attempt.provider_id !== frozenModel.provider_id ||
      attempt.model !== frozenModel.model ||
      attempt.version !== frozenModel.version
    ) {
      return {
        ok: false,
        error: {
          code: "ATTEMPT_PLAN_MISMATCH",
          message: `Attempt "${attempt.attempt_id}" does not match frozen ${frozenModel.provider_id}/${frozenModel.model}@${frozenModel.version}.`,
        },
      };
    }
    if (!(["accepted", "rejected", "limit_exceeded", "unfinished"] as const).includes(attempt.status)) {
      return {
        ok: false,
        error: {
          code: "INVALID_ATTEMPT",
          message: `Attempt "${attempt.attempt_id}" has unknown status "${String(attempt.status)}".`,
        },
      };
    }
    if (!isNonNegativeFinite(attempt.duration_ms)) {
      return {
        ok: false,
        error: {
          code: "INVALID_ATTEMPT",
          message: `Attempt "${attempt.attempt_id}" requires a non-negative duration_ms.`,
        },
      };
    }
    if (
      attempt.status === "accepted" &&
      (typeof attempt.correction_minutes !== "number" ||
        !Number.isFinite(attempt.correction_minutes) ||
        attempt.correction_minutes < 0)
    ) {
      return {
        ok: false,
        error: {
          code: "INVALID_ATTEMPT",
          message: `Accepted attempt "${attempt.attempt_id}" requires non-negative correction_minutes.`,
        },
      };
    }
    const list = attemptsByModel.get(attempt.model_id)!;
    list.push(attempt);
    if (list.length > plan.attempts_per_model) {
      return {
        ok: false,
        error: {
          code: "ATTEMPT_COUNT_EXCEEDED",
          message: `Model "${attempt.model_id}" exceeds frozen attempts_per_model (${plan.attempts_per_model}).`,
          details: { model_id: attempt.model_id, attempts_per_model: plan.attempts_per_model },
        },
      };
    }
  }

  const models: ModelComparisonMetrics[] = [];
  for (const frozenModel of plan.models) {
    const records = attemptsByModel.get(frozenModel.model_id)!;
    const statusCounts = { accepted: 0, rejected: 0, limit_exceeded: 0, unfinished: 0 };
    const acceptedDurations: number[] = [];
    const acceptedCorrections: number[] = [];
    const qualityScores: number[] = [];
    let totalDuration = 0;
    for (const record of records) {
      statusCounts[record.status] += 1;
      totalDuration += record.duration_ms;
      if (record.status === "accepted") {
        acceptedDurations.push(record.duration_ms);
        acceptedCorrections.push(record.correction_minutes ?? 0);
        if (typeof record.quality_score === "number" && Number.isFinite(record.quality_score)) {
          qualityScores.push(record.quality_score);
        }
      }
    }
    const missingAttempts = plan.attempts_per_model - records.length;
    // Unrun planned attempts count as unfinished in the denominator.
    statusCounts.unfinished += missingAttempts;
    const denominator = plan.attempts_per_model;
    const acceptedCount = statusCounts.accepted;
    const acceptanceRate = denominator === 0 ? 0 : acceptedCount / denominator;

    const responses: TaskUsageResponse[] = records.map((record, index) => ({
      id: record.attempt_id,
      attempt: index + 1,
      ok: record.status === "accepted",
      ...(record.error_code !== undefined ? { error_code: record.error_code } : {}),
      model: record.model,
      provider_id: record.provider_id,
      ...(record.usage ? { usage: { ...record.usage } } : {}),
    }));
    const costReport = computeTaskCost(responses, plan.price_table);
    const totalCost = costReport.totals.total;
    const acceptedReports = costReport.responses.filter((response) => response.ok);
    const acceptedCost =
      acceptedReports.length === 0
        ? 0
        : acceptedReports.some((response) => response.subtotal === null)
          ? null
          : round6(
              acceptedReports.reduce((sum, response) => sum + (response.subtotal ?? 0), 0),
            );
    const costPerAccepted =
      totalCost === null || acceptedCount === 0 ? null : round6(totalCost / acceptedCount);

    const averageAcceptedDuration = mean(acceptedDurations);
    const medianAcceptedDuration = median(acceptedDurations);
    const totalCorrection = round6(acceptedCorrections.reduce((sum, value) => sum + value, 0));
    const averageCorrection = mean(acceptedCorrections);
    const medianCorrection = median(acceptedCorrections);
    const nonAccepted = denominator - acceptedCount;

    models.push({
      model_id: frozenModel.model_id,
      provider_id: frozenModel.provider_id,
      model: frozenModel.model,
      version: frozenModel.version,
      planned_attempts: plan.attempts_per_model,
      recorded_attempts: records.length,
      missing_attempts: missingAttempts,
      denominator,
      status_counts: statusCounts,
      accepted_count: acceptedCount,
      acceptance_rate: acceptanceRate,
      total_duration_ms: round6(totalDuration),
      average_accepted_duration_ms: averageAcceptedDuration,
      median_accepted_duration_ms: medianAcceptedDuration,
      total_correction_minutes: totalCorrection,
      average_accepted_correction_minutes: averageCorrection,
      median_accepted_correction_minutes: medianCorrection,
      cost: {
        report: costReport,
        total_cost: totalCost,
        accepted_cost: acceptedCost,
        cost_per_accepted: costPerAccepted,
        currency: plan.price_table.currency,
      },
      k02_accepted_trials: {
        accepted_trials: acceptedCount,
        denominator,
        acceptance_rate: acceptanceRate,
        acceptance_pct: round6(acceptanceRate * 100),
      },
      k03_time_to_accepted: {
        mean_accepted_ms: averageAcceptedDuration,
        median_accepted_ms: medianAcceptedDuration,
        non_accepted_attempts: nonAccepted,
        censored_attempts: statusCounts.unfinished,
      },
      k04_quality: {
        scores: [...qualityScores],
        mean: mean(qualityScores),
      },
      k05_repair_burden: {
        accepted_attempts_with_repair: acceptedCorrections.filter((value) => value > 0).length,
        total_correction_minutes: totalCorrection,
        mean_correction_minutes: averageCorrection,
        median_correction_minutes: medianCorrection,
      },
      k06_context_spend: {
        price_table_id: plan.price_table.id,
        effective_date: plan.price_table.effective_date,
        currency: plan.price_table.currency,
        total_cost: totalCost,
        accepted_cost: acceptedCost,
        cost_per_accepted: costPerAccepted,
        unknown_rates: costReport.unknown_rates.length,
        complete: costReport.complete,
      },
      accepted: {
        duration_ms_values: [...acceptedDurations],
        correction_minutes_values: [...acceptedCorrections],
        quality_scores: [...qualityScores],
      },
    });
  }

  const byModel: ModelComparisonRow[] = models.map((metrics) => ({
    model_id: metrics.model_id,
    acceptance_rate: metrics.acceptance_rate,
    accepted_count: metrics.accepted_count,
    denominator: metrics.denominator,
    mean_accepted_duration_ms: metrics.average_accepted_duration_ms,
    median_accepted_duration_ms: metrics.median_accepted_duration_ms,
    cost_per_accepted: metrics.cost.cost_per_accepted,
    mean_accepted_correction_minutes: metrics.average_accepted_correction_minutes,
    median_accepted_correction_minutes: metrics.median_accepted_correction_minutes,
  }));
  const notes = [
    "Plan parameters, limits, model versions, price table and attempt count were frozen before start and verified by frozen_digest.",
    "Rejected, limit_exceeded, unfinished and unrun planned attempts are included in the K02 denominator; acceptance rates and averages never drop them.",
    "Costs come from the configured AI04 price table (configuration, not verified real-world prices); unknown rates are reported as null, never zero.",
    `K02-K06 raw attempts included: ${attempts.length} recorded attempt(s) across ${plan.models.length} model(s).`,
  ];
  return {
    ok: true,
    report: {
      schema: "layouthero.model-comparison.v1",
      plan_id: plan.plan_id,
      task_id: plan.task_id,
      frozen_at: plan.frozen_at,
      frozen_digest: plan.frozen_digest,
      frozen_plan: {
        input: { ...plan.input, tools: [...plan.input.tools] },
        limits: { ...plan.limits },
        models: plan.models.map((model) => ({ ...model })),
        attempts_per_model: plan.attempts_per_model,
        price_table: structuredClone(plan.price_table) as PriceTable,
      },
      models,
      comparison: {
        by_model: byModel,
        lowest: {
          mean_accepted_duration_ms: pickLowest(byModel, "mean_accepted_duration_ms"),
          cost_per_accepted: pickLowest(byModel, "cost_per_accepted"),
          mean_accepted_correction_minutes: pickLowest(byModel, "mean_accepted_correction_minutes"),
        },
        notes: [
          "Time, cost and correction minutes are compared for accepted results; acceptance_rate exposes the full denominator.",
          "lowest values are observed at the frozen configuration only and are not a general speed, cost or quality claim.",
        ],
      },
      raw_attempts: attempts.map((attempt) => ({
        ...attempt,
        usage: attempt.usage ? { ...attempt.usage } : null,
      })),
      notes,
    },
  };
}
