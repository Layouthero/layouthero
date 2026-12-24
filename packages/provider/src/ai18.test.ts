// AI18 — model comparison: freeze input parameters, limits, versions and
// attempt count before start; compare time, cost and correction minutes for
// accepted results; rejections, limits, unfinished tasks and unrun planned
// attempts stay in the K02 denominator.
import { describe, expect, it } from "vitest";
import {
  compareModels,
  createPriceTable,
  freezeComparisonPlan,
  type FreezeComparisonPlanInput,
  type ModelAttemptRecord,
} from "./index";

function makePriceTable() {
  return createPriceTable({
    id: "configured-table-ai18",
    effective_date: "2026-12-19",
    currency: "CONFIG-UNITS",
    models: [
      {
        provider_id: "p1",
        model: "model-a",
        rates: { input_per_million: 2, cached_input_per_million: 0.5, output_per_million: 8, tool_call: 0.25 },
      },
      {
        provider_id: "p2",
        model: "model-b",
        rates: { input_per_million: 4, cached_input_per_million: 1, output_per_million: 16, tool_call: 0.5 },
      },
    ],
  });
}

function basePlanInput(overrides: Partial<FreezeComparisonPlanInput> = {}): FreezeComparisonPlanInput {
  return {
    plan_id: "plan-ai18",
    task_id: "brief-landing-page",
    frozen_at: "2026-12-19T10:00:00.000Z",
    input: {
      prompt: "Prepare the layout of a landing page",
      context_fingerprint: "ctx-sha256:demo-ai18",
      input_tokens: 1200,
      output_limit_tokens: 800,
      temperature: 0.2,
      tools: ["read", "propose"],
    },
    limits: {
      max_duration_ms: 30000,
      max_attempts_per_model: 2,
      max_cost_per_attempt: 100,
    },
    models: [
      { model_id: "model-a", provider_id: "p1", model: "model-a", version: "2026-12-01" },
      { model_id: "model-b", provider_id: "p2", model: "model-b", version: "2026-12-10" },
    ],
    attempts_per_model: 2,
    price_table: makePriceTable(),
    ...overrides,
  };
}

describe("AI18 — frozen model comparison", () => {
  it("freezes parameters before start and compares time, cost and correction minutes for accepted results", async () => {
    const input = basePlanInput();
    const frozen = await freezeComparisonPlan(input);
    expect(frozen.ok).toBe(true);
    if (!frozen.ok) throw new Error(frozen.error.message);
    const plan = frozen.plan;
    expect(plan.schema).toBe("layouthero.model-comparison-plan.v1");
    expect(plan.frozen_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(plan.input).toEqual({
      prompt: "Prepare the layout of a landing page",
      context_fingerprint: "ctx-sha256:demo-ai18",
      input_tokens: 1200,
      output_limit_tokens: 800,
      temperature: 0.2,
      tools: ["read", "propose"],
    });
    expect(plan.limits).toEqual({ max_duration_ms: 30000, max_attempts_per_model: 2, max_cost_per_attempt: 100 });
    expect(plan.models).toEqual([
      { model_id: "model-a", provider_id: "p1", model: "model-a", version: "2026-12-01" },
      { model_id: "model-b", provider_id: "p2", model: "model-b", version: "2026-12-10" },
    ]);
    expect(plan.attempts_per_model).toBe(2);

    // Mutating the original input after freeze does not change the frozen plan.
    input.input.prompt = "Zmieniony prompt";
    input.limits.max_duration_ms = 999999;
    input.models[0]!.version = "mutated";
    input.price_table.models[0]!.rates.input_per_million = 999;
    expect(plan.input.prompt).toBe("Prepare the layout of a landing page");
    expect(plan.limits.max_duration_ms).toBe(30000);
    expect(plan.models[0]!.version).toBe("2026-12-01");
    expect(plan.price_table.models[0]!.rates.input_per_million).toBe(2);

    const attempts: ModelAttemptRecord[] = [
      {
        attempt_id: "a1",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "accepted",
        duration_ms: 1200,
        correction_minutes: 2,
        usage: { input_tokens: 1_000_000, cached_input_tokens: 0, output_tokens: 500_000, tool_calls: 2 },
        quality_score: 4.5,
      },
      {
        attempt_id: "a2",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "accepted",
        duration_ms: 1800,
        correction_minutes: 4,
        usage: { input_tokens: 500_000, cached_input_tokens: 200_000, output_tokens: 250_000, tool_calls: 1 },
        quality_score: 4.0,
      },
      {
        attempt_id: "b1",
        model_id: "model-b",
        provider_id: "p2",
        model: "model-b",
        version: "2026-12-10",
        status: "accepted",
        duration_ms: 900,
        correction_minutes: 1,
        usage: { input_tokens: 1_000_000, output_tokens: 250_000, tool_calls: 1 },
        quality_score: 4.2,
      },
      {
        attempt_id: "b2",
        model_id: "model-b",
        provider_id: "p2",
        model: "model-b",
        version: "2026-12-10",
        status: "accepted",
        duration_ms: 700,
        correction_minutes: 2,
        usage: { input_tokens: 500_000, cached_input_tokens: 200_000, output_tokens: 125_000, tool_calls: 1 },
        quality_score: 3.8,
      },
    ];

    const compared = await compareModels(plan, attempts);
    expect(compared.ok).toBe(true);
    if (!compared.ok) throw new Error(compared.error.message);
    const report = compared.report;
    expect(report.schema).toBe("layouthero.model-comparison.v1");
    expect(report.plan_id).toBe("plan-ai18");
    expect(report.frozen_digest).toBe(plan.frozen_digest);
    expect(report.frozen_plan.attempts_per_model).toBe(2);
    expect(report.raw_attempts).toHaveLength(4);

    const a = report.models.find((entry) => entry.model_id === "model-a")!;
    expect(a.version).toBe("2026-12-01");
    expect(a.planned_attempts).toBe(2);
    expect(a.recorded_attempts).toBe(2);
    expect(a.missing_attempts).toBe(0);
    expect(a.denominator).toBe(2);
    expect(a.status_counts).toEqual({ accepted: 2, rejected: 0, limit_exceeded: 0, unfinished: 0 });
    expect(a.accepted_count).toBe(2);
    expect(a.acceptance_rate).toBe(1);
    expect(a.k02_accepted_trials).toEqual({ accepted_trials: 2, denominator: 2, acceptance_rate: 1, acceptance_pct: 100 });
    expect(a.total_duration_ms).toBe(3000);
    expect(a.average_accepted_duration_ms).toBe(1500);
    expect(a.median_accepted_duration_ms).toBe(1500);
    expect(a.average_accepted_correction_minutes).toBe(3);
    expect(a.median_accepted_correction_minutes).toBe(3);
    expect(a.total_correction_minutes).toBe(6);
    expect(a.cost.total_cost).toBe(9.85);
    expect(a.cost.accepted_cost).toBe(9.85);
    expect(a.cost.cost_per_accepted).toBe(4.925);
    expect(a.cost.currency).toBe("CONFIG-UNITS");
    expect(a.k04_quality).toEqual({ scores: [4.5, 4.0], mean: 4.25 });
    expect(a.k05_repair_burden).toEqual({
      accepted_attempts_with_repair: 2,
      total_correction_minutes: 6,
      mean_correction_minutes: 3,
      median_correction_minutes: 3,
    });
    expect(a.k06_context_spend).toMatchObject({
      price_table_id: "configured-table-ai18",
      effective_date: "2026-12-19",
      currency: "CONFIG-UNITS",
      total_cost: 9.85,
      accepted_cost: 9.85,
      cost_per_accepted: 4.925,
      unknown_rates: 0,
      complete: true,
    });
    expect(a.accepted.duration_ms_values).toEqual([1200, 1800]);
    expect(a.accepted.correction_minutes_values).toEqual([2, 4]);

    const b = report.models.find((entry) => entry.model_id === "model-b")!;
    expect(b.average_accepted_duration_ms).toBe(800);
    expect(b.median_accepted_duration_ms).toBe(800);
    expect(b.average_accepted_correction_minutes).toBe(1.5);
    expect(b.median_accepted_correction_minutes).toBe(1.5);
    expect(b.cost.total_cost).toBe(13.2);
    expect(b.cost.cost_per_accepted).toBe(6.6);
    expect(b.k04_quality.mean).toBe(4);
    expect(b.acceptance_rate).toBe(1);

    expect(report.comparison.by_model).toHaveLength(2);
    expect(report.comparison.by_model.find((row) => row.model_id === "model-a")).toMatchObject({
      mean_accepted_duration_ms: 1500,
      cost_per_accepted: 4.925,
      mean_accepted_correction_minutes: 3,
    });
    expect(report.comparison.by_model.find((row) => row.model_id === "model-b")).toMatchObject({
      mean_accepted_duration_ms: 800,
      cost_per_accepted: 6.6,
      mean_accepted_correction_minutes: 1.5,
    });
    expect(report.comparison.lowest).toEqual({
      mean_accepted_duration_ms: "model-b",
      cost_per_accepted: "model-a",
      mean_accepted_correction_minutes: "model-b",
    });
    expect(report.notes.join(" ")).toContain("frozen before start");
  });

  it("includes rejections, limit hits, unfinished tasks and unrun attempts in the denominator", async () => {
    const input = basePlanInput({
      plan_id: "plan-ai18-negative",
      attempts_per_model: 4,
      limits: { max_duration_ms: 30000, max_attempts_per_model: 4, max_cost_per_attempt: 100 },
      price_table: createPriceTable({
        id: "configured-table-ai18-unit",
        effective_date: "2026-12-19",
        currency: "CONFIG-UNITS",
        models: [
          { provider_id: "p1", model: "model-a", rates: { input_per_million: 1, output_per_million: 1, tool_call: 1 } },
          { provider_id: "p2", model: "model-b", rates: { input_per_million: 1, output_per_million: 1, tool_call: 1 } },
        ],
      }),
    });
    const frozen = await freezeComparisonPlan(input);
    if (!frozen.ok) throw new Error(frozen.error.message);
    const attempts: ModelAttemptRecord[] = [
      {
        attempt_id: "a1",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "accepted",
        duration_ms: 1000,
        correction_minutes: 2,
        usage: { input_tokens: 1_000_000 },
        quality_score: 4,
      },
      {
        attempt_id: "a2",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "rejected",
        duration_ms: 500,
        usage: { input_tokens: 500_000 },
        error_code: "HUMAN_REJECTED",
      },
      {
        attempt_id: "a3",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "limit_exceeded",
        duration_ms: 2000,
        usage: {},
        error_code: "MAX_COST_EXCEEDED",
      },
      {
        attempt_id: "a4",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "unfinished",
        duration_ms: 4000,
        usage: { input_tokens: 250_000 },
        error_code: "TIMEOUT",
      },
      {
        attempt_id: "b1",
        model_id: "model-b",
        provider_id: "p2",
        model: "model-b",
        version: "2026-12-10",
        status: "accepted",
        duration_ms: 800,
        correction_minutes: 1,
        usage: { input_tokens: 1_000_000 },
      },
      {
        attempt_id: "b2",
        model_id: "model-b",
        provider_id: "p2",
        model: "model-b",
        version: "2026-12-10",
        status: "rejected",
        duration_ms: 600,
        usage: { input_tokens: 500_000 },
        error_code: "HUMAN_REJECTED",
      },
    ];
    const compared = await compareModels(frozen.plan, attempts);
    expect(compared.ok).toBe(true);
    if (!compared.ok) throw new Error(compared.error.message);
    const report = compared.report;
    expect(report.raw_attempts).toHaveLength(6);

    const a = report.models.find((entry) => entry.model_id === "model-a")!;
    expect(a.denominator).toBe(4);
    expect(a.accepted_count).toBe(1);
    expect(a.acceptance_rate).toBe(0.25);
    expect(a.acceptance_rate).not.toBe(1);
    expect(a.status_counts).toEqual({ accepted: 1, rejected: 1, limit_exceeded: 1, unfinished: 1 });
    expect(a.k02_accepted_trials).toEqual({
      accepted_trials: 1,
      denominator: 4,
      acceptance_rate: 0.25,
      acceptance_pct: 25,
    });
    expect(a.k03_time_to_accepted).toEqual({
      mean_accepted_ms: 1000,
      median_accepted_ms: 1000,
      non_accepted_attempts: 3,
      censored_attempts: 1,
    });
    // Only the accepted attempt is averaged for time/correction, while its
    // cost per accepted includes all actual observable failed/limit/unfinished spend.
    expect(a.average_accepted_duration_ms).toBe(1000);
    expect(a.average_accepted_correction_minutes).toBe(2);
    expect(a.cost.total_cost).toBe(1.75);
    expect(a.cost.accepted_cost).toBe(1);
    expect(a.cost.cost_per_accepted).toBe(1.75);
    expect(a.k06_context_spend.total_cost).toBe(1.75);
    expect(a.k06_context_spend.cost_per_accepted).toBe(1.75);

    const b = report.models.find((entry) => entry.model_id === "model-b")!;
    expect(b.planned_attempts).toBe(4);
    expect(b.recorded_attempts).toBe(2);
    expect(b.missing_attempts).toBe(2);
    expect(b.denominator).toBe(4);
    expect(b.accepted_count).toBe(1);
    expect(b.acceptance_rate).toBe(0.25);
    expect(b.status_counts).toEqual({ accepted: 1, rejected: 1, limit_exceeded: 0, unfinished: 2 });
    expect(b.k03_time_to_accepted.non_accepted_attempts).toBe(3);
    expect(b.k03_time_to_accepted.censored_attempts).toBe(2);
    expect(b.total_duration_ms).toBe(1400);
    expect(b.cost.total_cost).toBe(1.5);
    expect(b.cost.cost_per_accepted).toBe(1.5);
    expect(report.comparison.by_model.map((row) => [row.model_id, row.accepted_count, row.denominator])).toEqual([
      ["model-a", 1, 4],
      ["model-b", 1, 4],
    ]);
    expect(report.notes.join(" ")).toContain("Rejected, limit_exceeded, unfinished and unrun planned attempts");
  });

  it("rejects changed frozen plans, mismatched model versions and attempts beyond the frozen count", async () => {
    const frozen = await freezeComparisonPlan(basePlanInput({ attempts_per_model: 1 }));
    if (!frozen.ok) throw new Error(frozen.error.message);
    const tampered = structuredClone(frozen.plan);
    tampered.input.temperature = 0.9;
    const tamperedResult = await compareModels(tampered, []);
    expect(tamperedResult.ok).toBe(false);
    if (tamperedResult.ok) throw new Error("expected digest mismatch");
    expect(tamperedResult.error.code).toBe("PLAN_DIGEST_MISMATCH");

    const wrongVersion = await compareModels(frozen.plan, [
      {
        attempt_id: "x1",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-02",
        status: "accepted",
        duration_ms: 100,
        correction_minutes: 0,
        usage: { input_tokens: 1000 },
      },
    ]);
    expect(wrongVersion.ok).toBe(false);
    if (wrongVersion.ok) throw new Error("expected version mismatch");
    expect(wrongVersion.error.code).toBe("ATTEMPT_PLAN_MISMATCH");

    const tooMany = await compareModels(frozen.plan, [
      {
        attempt_id: "x1",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "accepted",
        duration_ms: 100,
        correction_minutes: 0,
        usage: { input_tokens: 1000 },
      },
      {
        attempt_id: "x2",
        model_id: "model-a",
        provider_id: "p1",
        model: "model-a",
        version: "2026-12-01",
        status: "accepted",
        duration_ms: 100,
        correction_minutes: 0,
        usage: { input_tokens: 1000 },
      },
    ]);
    expect(tooMany.ok).toBe(false);
    if (tooMany.ok) throw new Error("expected attempt count error");
    expect(tooMany.error.code).toBe("ATTEMPT_COUNT_EXCEEDED");
  });

  it("keeps the cost of an attempt with unreported use unknown instead of zero", async () => {
    const input = basePlanInput();
    const frozen = await freezeComparisonPlan({ ...input, models: [input.models[0]!], attempts_per_model: 1 });
    if (!frozen.ok) throw new Error(frozen.error.message);
    const outcome = await compareModels(frozen.plan, [
      { attempt_id: "a", model_id: "model-a", provider_id: "p1", model: "model-a", version: "2026-12-01", status: "limit_exceeded", duration_ms: 100, usage: null },
    ]);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.report.models[0]!.cost.total_cost).toBeNull();
    expect(outcome.report.models[0]!.status_counts.limit_exceeded).toBe(1);
  });
});
