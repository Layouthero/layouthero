// AI04 — configurable price table task cost report: input/cache/output/tools
// separation across two responses and one failed attempt; unknown rates remain
// unknown and are never zero. Price tables are labeled configuration.
import { describe, expect, it } from "vitest";
import {
  computeTaskCost,
  createPriceTable,
  type TaskUsageResponse,
} from "./index";

function configuredTable() {
  return createPriceTable({
    id: "configured-table-2026-12-19",
    effective_date: "2026-12-19",
    currency: "CONFIG-UNITS",
    models: [
      {
        provider_id: "local-1",
        model: "model-a",
        rates: {
          input_per_million: 2,
          cached_input_per_million: 0.5,
          output_per_million: 8,
          tool_call: 0.25,
        },
      },
    ],
  });
}

describe("AI04 — configurable price table is labeled configuration", () => {
  it("labels the table as configuration, not real-world prices, with an effective date", () => {
    const table = configuredTable();
    expect(table.schema).toBe("layouthero.price-table.v1");
    expect(table.rate_source).toBe("configuration");
    expect(table.is_real_world_price).toBe(false);
    expect(table.effective_date).toBe("2026-12-19");
    expect(table.currency).toBe("CONFIG-UNITS");
    expect(table.note).toContain("not verified real-world prices");

    expect(() =>
      createPriceTable({
        id: "bad-date",
        effective_date: "19-12-2026",
        currency: "CONFIG-UNITS",
        models: [],
      }),
    ).toThrow(/YYYY-MM-DD/);

    expect(() =>
      createPriceTable({
        id: "negative",
        effective_date: "2026-12-19",
        currency: "CONFIG-UNITS",
        models: [
          {
            provider_id: "p",
            model: "m",
            rates: { input_per_million: -1, output_per_million: 1 },
          },
        ],
      }),
    ).toThrow(/non-negative/);
  });
});

describe("AI04 — bill for two responses and one failed attempt", () => {
  it("separates input, cache, output, tools and retries with a dated price table", () => {
    const table = configuredTable();
    const responses: TaskUsageResponse[] = [
      {
        id: "resp-1",
        attempt: 1,
        ok: true,
        model: "model-a",
        provider_id: "local-1",
        usage: {
          input_tokens: 1_000_000,
          cached_input_tokens: 400_000,
          output_tokens: 500_000,
          tool_calls: 2,
        },
      },
      {
        id: "resp-failed",
        attempt: 2,
        ok: false,
        error_code: "REQUEST_TIMEOUT",
        model: "model-a",
        provider_id: "local-1",
        usage: { input_tokens: 500_000 },
      },
      {
        id: "resp-2",
        attempt: 3,
        ok: true,
        model: "model-a",
        provider_id: "local-1",
        usage: {
          input_tokens: 250_000,
          cached_input_tokens: 100_000,
          output_tokens: 100_000,
          tool_calls: 1,
        },
      },
    ];

    const report = computeTaskCost(responses, table);

    expect(report.schema).toBe("layouthero.task-cost-report.v1");
    expect(report.price_table).toMatchObject({
      id: "configured-table-2026-12-19",
      effective_date: "2026-12-19",
      currency: "CONFIG-UNITS",
      rate_source: "configuration",
      is_real_world_price: false,
    });
    expect(report.notes.join(" ")).toContain("configuration");
    expect(report.notes.join(" ")).toContain("not verified real-world prices");

    // Response 1: input 2 + cached 0.2 + output 4 + tools 0.5 = 6.7
    const r1 = report.responses.find((r) => r.response_id === "resp-1")!;
    expect(r1.kind).toBe("response");
    expect(r1.subtotal).toBe(6.7);
    expect(r1.lines.map((l) => [l.kind, l.units, l.rate, l.amount])).toEqual([
      ["input", 1_000_000, 2, 2],
      ["cached_input", 400_000, 0.5, 0.2],
      ["output", 500_000, 8, 4],
      ["tool", 2, 0.25, 0.5],
    ]);

    // Failed attempt: input 500k × 2/1M = 1.0, no output charged.
    const failed = report.responses.find((r) => r.response_id === "resp-failed")!;
    expect(failed.kind).toBe("failed_attempt");
    expect(failed.error_code).toBe("REQUEST_TIMEOUT");
    expect(failed.attempt).toBe(2);
    expect(failed.subtotal).toBe(1);
    expect(failed.lines).toHaveLength(1);
    expect(failed.lines[0]).toMatchObject({
      kind: "input",
      units: 500_000,
      rate: 2,
      amount: 1,
      ok: false,
    });

    // Response 2: input 0.5 + cached 0.05 + output 0.8 + tools 0.25 = 1.6
    const r2 = report.responses.find((r) => r.response_id === "resp-2")!;
    expect(r2.subtotal).toBe(1.6);

    expect(report.retries).toEqual({
      attempts: 3,
      failed_attempts: 1,
      retried_attempts: 1,
      failed_cost: 1,
    });
    expect(report.totals.input).toBe(3.5);
    expect(report.totals.cached_input).toBe(0.25);
    expect(report.totals.output).toBe(4.8);
    expect(report.totals.tools).toBe(0.75);
    expect(report.totals.failed_attempts_cost).toBe(1);
    expect(report.totals.total).toBeCloseTo(9.3, 6);
    expect(report.unknown_rates).toEqual([]);
    expect(report.complete).toBe(true);
  });
});

describe("AI04 — unknown rate is explicit and never zero", () => {
  it("marks unconfigured cached/tool rates as unknown with null amount", () => {
    const table = createPriceTable({
      id: "partial-table",
      effective_date: "2026-12-19",
      currency: "CONFIG-UNITS",
      models: [
        {
          provider_id: "local-1",
          model: "model-a",
          rates: { input_per_million: 2, output_per_million: 8 },
        },
      ],
    });
    const report = computeTaskCost(
      [
        {
          id: "resp-partial",
          attempt: 1,
          ok: true,
          model: "model-a",
          provider_id: "local-1",
          usage: { input_tokens: 1_000_000, cached_input_tokens: 1_000, tool_calls: 1 },
        },
      ],
      table,
    );

    const response = report.responses[0]!;
    const cachedLine = response.lines.find((line) => line.kind === "cached_input")!;
    const toolLine = response.lines.find((line) => line.kind === "tool")!;
    expect(cachedLine).toMatchObject({ rate: "unknown", amount: null, status: "unknown_rate" });
    expect(toolLine).toMatchObject({ rate: "unknown", amount: null, status: "unknown_rate" });
    expect(cachedLine.amount).not.toBe(0);
    expect(toolLine.amount).not.toBe(0);

    expect(response.subtotal).toBeNull();
    expect(report.totals.input).toBe(2);
    expect(report.totals.cached_input).toBeNull();
    expect(report.totals.tools).toBeNull();
    expect(report.totals.total).toBeNull();
    expect(report.complete).toBe(false);
    expect(report.unknown_rates.map((entry) => [entry.kind, entry.reason])).toEqual([
      ["cached_input", "cached_input_rate_not_configured"],
      ["tool", "tool_rate_not_configured"],
    ]);
    expect(report.notes.join(" ")).toContain("never treated as zero");
  });

  it("marks every line unknown when the model is not in the configured price table", () => {
    const table = configuredTable();
    const report = computeTaskCost(
      [
        {
          id: "resp-unknown-model",
          attempt: 1,
          ok: true,
          model: "model-not-listed",
          provider_id: "local-1",
          usage: { input_tokens: 100_000, output_tokens: 50_000 },
        },
      ],
      table,
    );
    expect(report.complete).toBe(false);
    expect(report.totals.total).toBeNull();
    expect(report.unknown_rates).toHaveLength(2);
    expect(report.unknown_rates.every((entry) => entry.reason === "model_not_in_price_table")).toBe(
      true,
    );
    for (const line of report.responses[0]!.lines) {
      expect(line.status).toBe("unknown_rate");
      expect(line.rate).toBe("unknown");
      expect(line.amount).toBeNull();
      expect(line.amount).not.toBe(0);
    }
  });
});

describe("AI04 — a missing usage is unknown, not free", () => {
  it("keeps the amount of an attempt without reported usage unknown", () => {
    const report = computeTaskCost(
      [
        { id: "lost", ok: false, error_code: "REQUEST_TIMEOUT", provider_id: "local-1", model: "model-a" },
        { id: "good", ok: true, provider_id: "local-1", model: "model-a", usage: { input_tokens: 1_000_000, output_tokens: 0 } },
      ],
      configuredTable(),
    );
    expect(report.responses.map((response) => response.subtotal)).toEqual([null, 2]);
    expect(report.totals).toMatchObject({ input: null, output: null, failed_attempts_cost: null, total: null });
    expect(report.unknown_rates.every((entry) => entry.reason === "usage_not_reported")).toBe(true);
    expect(report.responses[0]!.lines.every((line) => line.units === null && line.amount === null)).toBe(true);
  });

  it("accepts a table that knows only one rate and reports the other as unknown", () => {
    const table = createPriceTable({ id: "partial", effective_date: "2026-12-19", currency: "TEST", models: [{ provider_id: "p", model: "m", rates: { input_per_million: 2 } }] });
    const report = computeTaskCost([{ id: "a", ok: true, provider_id: "p", model: "m", usage: { input_tokens: 1_000_000, output_tokens: 1 } }], table);
    expect(report.totals).toMatchObject({ input: 2, output: null, total: null });
  });
});
