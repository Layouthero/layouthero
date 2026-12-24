// Configurable task cost report — AI04.
// Price tables are explicit configuration, NOT verified real-world prices.
// Cost lines separate input, cached input, output and tools across every
// response and every retry (including failed attempts). Unknown rates are
// marked as unknown (null amount) and are never treated as zero.

export interface PriceRate {
  /** Configured price per 1M input tokens in the table currency; absent means unknown. */
  input_per_million?: number;
  /** Configured price per 1M cached input tokens; absent means unknown. */
  cached_input_per_million?: number;
  /** Configured price per 1M output tokens; absent means unknown. */
  output_per_million?: number;
  /** Configured price per tool call; absent means unknown. */
  tool_call?: number;
}

export interface ModelPriceEntry {
  provider_id: string;
  model: string;
  rates: PriceRate;
}

export interface PriceTable {
  schema: "layouthero.price-table.v1";
  id: string;
  /** Date the configured table takes effect (YYYY-MM-DD). */
  effective_date: string;
  currency: string;
  /** Explicit label: these are configured values, not real-world prices. */
  rate_source: "configuration";
  is_real_world_price: false;
  models: ModelPriceEntry[];
  note: string;
}

export interface CreatePriceTableInput {
  id: string;
  effective_date: string;
  currency: string;
  models: ModelPriceEntry[];
  note?: string;
}

function assertNonNegativeRate(label: string, value: number | undefined): void {
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Price table rate ${label} must be a finite non-negative number.`);
  }
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().startsWith(value);
}

/** Create a labeled configuration price table (never a real price source). */
export function createPriceTable(input: CreatePriceTableInput): PriceTable {
  if (!input.id || input.id.trim().length === 0) {
    throw new Error("Price table requires an id.");
  }
  if (!isValidIsoDate(input.effective_date)) {
    throw new Error(`Price table effective_date must be YYYY-MM-DD (got "${input.effective_date}").`);
  }
  if (!input.currency || input.currency.trim().length === 0) {
    throw new Error("Price table requires a currency label.");
  }
  for (const entry of input.models) {
    assertNonNegativeRate(`${entry.provider_id}/${entry.model}/input_per_million`, entry.rates.input_per_million);
    assertNonNegativeRate(`${entry.provider_id}/${entry.model}/cached_input_per_million`, entry.rates.cached_input_per_million);
    assertNonNegativeRate(`${entry.provider_id}/${entry.model}/output_per_million`, entry.rates.output_per_million);
    assertNonNegativeRate(`${entry.provider_id}/${entry.model}/tool_call`, entry.rates.tool_call);
  }
  return {
    schema: "layouthero.price-table.v1",
    id: input.id,
    effective_date: input.effective_date,
    currency: input.currency,
    rate_source: "configuration",
    is_real_world_price: false,
    models: input.models.map((entry) => ({
      provider_id: entry.provider_id,
      model: entry.model,
      rates: {
        ...(entry.rates.input_per_million !== undefined ? { input_per_million: entry.rates.input_per_million } : {}),
        ...(entry.rates.cached_input_per_million !== undefined
          ? { cached_input_per_million: entry.rates.cached_input_per_million }
          : {}),
        ...(entry.rates.output_per_million !== undefined ? { output_per_million: entry.rates.output_per_million } : {}),
        ...(entry.rates.tool_call !== undefined ? { tool_call: entry.rates.tool_call } : {}),
      },
    })),
    note: input.note ?? "Configured price table for local reporting; not verified real-world prices.",
  };
}

export interface TaskUsageCounts {
  input_tokens?: number;
  cached_input_tokens?: number;
  output_tokens?: number;
  tool_calls?: number;
}

export interface TaskUsageResponse {
  /** Stable response identifier. */
  id: string;
  /** 1-based attempt number; defaults to array position + 1. */
  attempt?: number;
  ok: boolean;
  error_code?: string;
  model: string;
  provider_id: string;
  usage?: TaskUsageCounts;
}

export type CostLineKind = "input" | "cached_input" | "output" | "tool";

export interface TaskCostLine {
  response_id: string;
  attempt: number;
  ok: boolean;
  kind: CostLineKind;
  /** Null: the provider reported no usage for this attempt. */
  units: number | null;
  rate: number | "unknown";
  amount: number | null;
  status: "priced" | "unknown_rate" | "unknown_usage";
}

export interface TaskCostResponseReport {
  response_id: string;
  attempt: number;
  ok: boolean;
  error_code?: string;
  kind: "response" | "failed_attempt";
  model: string;
  provider_id: string;
  lines: TaskCostLine[];
  subtotal: number | null;
  /** Lines without an amount: a missing rate or missing usage. */
  unknown_rates: number;
}

export interface UnknownRateEntry {
  response_id: string;
  attempt: number;
  kind: CostLineKind;
  model: string;
  provider_id: string;
  reason: string;
}

export interface TaskCostReport {
  schema: "layouthero.task-cost-report.v1";
  price_table: {
    id: string;
    effective_date: string;
    currency: string;
    rate_source: "configuration";
    is_real_world_price: false;
    note: string;
  };
  responses: TaskCostResponseReport[];
  retries: {
    attempts: number;
    failed_attempts: number;
    retried_attempts: number;
    failed_cost: number | null;
  };
  totals: {
    input: number | null;
    cached_input: number | null;
    output: number | null;
    tools: number | null;
    failed_attempts_cost: number | null;
    total: number | null;
  };
  unknown_rates: UnknownRateEntry[];
  complete: boolean;
  notes: string[];
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function nonNegativeUnits(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function sumOrNull(values: Array<number | null>): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return round6(total);
}

/**
 * Compute a task cost report from configured price tables.
 * Unknown model/provider/rate entries are reported explicitly and never zero.
 */
export function computeTaskCost(
  responses: TaskUsageResponse[],
  priceTable: PriceTable,
): TaskCostReport {
  const unknownRates: UnknownRateEntry[] = [];
  const responseReports: TaskCostResponseReport[] = [];

  const makeLine = (
    response: TaskUsageResponse,
    responseId: string,
    attempt: number,
    kind: CostLineKind,
    units: number,
    rate: number | undefined,
    rateReason: string,
  ): TaskCostLine => {
    if (rate === undefined) {
      unknownRates.push({
        response_id: responseId,
        attempt,
        kind,
        model: response.model,
        provider_id: response.provider_id,
        reason: rateReason,
      });
      return {
        response_id: responseId,
        attempt,
        ok: response.ok,
        kind,
        units,
        rate: "unknown",
        amount: null,
        status: "unknown_rate",
      };
    }
    const amount =
      kind === "tool" ? round6(units * rate) : round6((units / 1_000_000) * rate);
    return {
      response_id: responseId,
      attempt,
      ok: response.ok,
      kind,
      units,
      rate,
      amount,
      status: "priced",
    };
  };

  responses.forEach((response, index) => {
    const attempt = response.attempt ?? index + 1;
    const entry = priceTable.models.find(
      (model) => model.provider_id === response.provider_id && model.model === response.model,
    );
    const usage = response.usage ?? {};
    const lines: TaskCostLine[] = [];
    // Nobody reported what this attempt used, so its cost is unknown, not zero.
    if (response.usage === undefined) {
      for (const kind of ["input", "cached_input", "output", "tool"] as const) {
        const { rate, ...line } = makeLine(response, response.id, attempt, kind, 0, undefined, "usage_not_reported");
        lines.push({ ...line, rate, units: null, status: "unknown_usage" });
      }
    }

    const pushKind = (
      kind: CostLineKind,
      units: number,
      rate: number | undefined,
      rateReason: string,
    ): void => {
      if (units <= 0) return;
      if (!entry) {
        lines.push(makeLine(response, response.id, attempt, kind, units, undefined, "model_not_in_price_table"));
        return;
      }
      lines.push(
        makeLine(
          response,
          response.id,
          attempt,
          kind,
          units,
          rate,
          rate !== undefined ? "" : rateReason,
        ),
      );
    };

    pushKind(
      "input",
      nonNegativeUnits(usage.input_tokens),
      entry?.rates.input_per_million,
      "input_rate_not_configured",
    );
    pushKind(
      "cached_input",
      nonNegativeUnits(usage.cached_input_tokens),
      entry?.rates.cached_input_per_million,
      "cached_input_rate_not_configured",
    );
    pushKind(
      "output",
      nonNegativeUnits(usage.output_tokens),
      entry?.rates.output_per_million,
      "output_rate_not_configured",
    );
    pushKind(
      "tool",
      nonNegativeUnits(usage.tool_calls),
      entry?.rates.tool_call,
      "tool_rate_not_configured",
    );

    const unknownCount = lines.filter((line) => line.amount === null).length;
    const subtotal =
      unknownCount > 0 ? null : round6(lines.reduce((sum, line) => sum + (line.amount ?? 0), 0));

    responseReports.push({
      response_id: response.id,
      attempt,
      ok: response.ok,
      ...(response.error_code !== undefined ? { error_code: response.error_code } : {}),
      kind: response.ok ? "response" : "failed_attempt",
      model: response.model,
      provider_id: response.provider_id,
      lines,
      subtotal,
      unknown_rates: unknownCount,
    });
  });

  const allLines = responseReports.flatMap((report) => report.lines);
  const totalsByKind = (kind: CostLineKind): number | null => {
    const lines = allLines.filter((line) => line.kind === kind);
    if (lines.length === 0) return 0;
    return sumOrNull(lines.map((line) => line.amount));
  };
  const failedReports = responseReports.filter((report) => report.kind === "failed_attempt");
  const failedCost =
    failedReports.length === 0
      ? 0
      : sumOrNull(failedReports.map((report) => report.subtotal));
  const failedAttempts = failedReports.length;
  const retriedAttempts = responseReports.filter(
    (report) =>
      !report.ok &&
      responseReports.some((other) => other.attempt > report.attempt && other.ok),
  ).length;

  const totals = {
    input: totalsByKind("input"),
    cached_input: totalsByKind("cached_input"),
    output: totalsByKind("output"),
    tools: totalsByKind("tool"),
    failed_attempts_cost: failedCost,
    total:
      unknownRates.length > 0
        ? null
        : sumOrNull(responseReports.map((report) => report.subtotal)),
  };

  const notes = [
    `Rates come from configured price table "${priceTable.id}" effective ${priceTable.effective_date} (${priceTable.currency}); they are configuration, not verified real-world prices.`,
  ];
  if (unknownRates.length > 0) {
    notes.push("Unknown rates are marked explicitly as unknown; they are never treated as zero.");
  }

  return {
    schema: "layouthero.task-cost-report.v1",
    price_table: {
      id: priceTable.id,
      effective_date: priceTable.effective_date,
      currency: priceTable.currency,
      rate_source: "configuration",
      is_real_world_price: false,
      note: priceTable.note,
    },
    responses: responseReports,
    retries: {
      attempts: responseReports.length,
      failed_attempts: failedAttempts,
      retried_attempts: retriedAttempts,
      failed_cost: failedCost,
    },
    totals,
    unknown_rates: unknownRates,
    complete: unknownRates.length === 0,
    notes,
  };
}
