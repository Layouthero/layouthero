// AI05 — run journal persistence and resume: validate a saved response without
// re-charging; unknown provider state requires a check before retry.
import { describe, expect, it, vi } from "vitest";
import { createPriceTable } from "@layouthero/provider";
import { RunJournal, type ProviderRunState } from "./index";

function configuredTable() {
  return createPriceTable({
    id: "configured-ai05",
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

function budget() {
  return {
    max_tokens: 2000,
    reserve_output_tokens: 500,
    max_cost: 1,
    currency: "CONFIG-UNITS",
  };
}

describe("AI05 — interrupt after response before validation and resume", () => {
  it("persists id, last confirmed stage and budget, then validates without re-charging", async () => {
    const journal = new RunJournal();
    const started = journal.startRun({
      run_id: "run-ai05-1",
      provider_id: "local-1",
      model: "model-a",
      issued_budget: budget(),
      price_table: configuredTable(),
    });
    expect(started.run_id).toBe("run-ai05-1");
    expect(started.last_confirmed_stage).toBe("created");
    expect(started.issued_budget).toEqual(budget());

    journal.markRequested("run-ai05-1", "req-1");
    journal.markResponseReceived("run-ai05-1", {
      response_id: "resp-1",
      ok: true,
      content: { proposals: [{ kind: "UpdateNode", id: { value: "n-1" } }] },
      usage: {
        input_tokens: 1_000_000,
        cached_input_tokens: 200_000,
        output_tokens: 250_000,
        tool_calls: 1,
      },
    });

    const afterResponse = journal.getRun("run-ai05-1")!;
    expect(afterResponse.stage).toBe("response_received");
    expect(afterResponse.last_confirmed_stage).toBe("requested");
    expect(afterResponse.usage).toHaveLength(1);

    journal.interrupt("run-ai05-1", "crash_after_response_before_validation");
    const costBefore = journal.costReport("run-ai05-1")!;
    expect(costBefore.totals).toMatchObject({
      input: 2,
      cached_input: 0.1,
      output: 2,
      tools: 0.25,
    });
    expect(costBefore.totals.total).toBeCloseTo(4.35, 6);

    // Persist the run and reload it in a new journal.
    const serialized = journal.exportRun("run-ai05-1");
    const persisted = JSON.parse(serialized) as Record<string, unknown>;
    expect(persisted["run_id"]).toBe("run-ai05-1");
    expect(persisted["last_confirmed_stage"]).toBe("requested");
    expect(persisted["issued_budget"]).toEqual(budget());
    expect(persisted["stage"]).toBe("response_received");

    const reloaded = RunJournal.fromJSON(serialized);
    const validate = vi.fn(async () => ({ ok: true as const, proposal_id: "prop-ai05" }));
    const retry = vi.fn(async () => undefined);

    const result = await reloaded.resume("run-ai05-1", {
      validate,
      retry,
      checkProviderState: () => "not_received",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.reused_response).toBe(true);
    expect(result.charged_again).toBe(false);
    expect(result.retry_started).toBe(false);
    expect(result.stage).toBe("proposal_created");
    expect(result.last_confirmed_stage).toBe("proposal_created");
    expect(result.validation).toEqual({ ok: true, proposal_id: "prop-ai05" });

    // Validation ran once against the saved response content; no provider retry.
    expect(validate).toHaveBeenCalledTimes(1);
    const savedResponseArg = (validate.mock.calls[0] as unknown[])[0] as {
      response_id: string;
      content: unknown;
    };
    expect(savedResponseArg.response_id).toBe("resp-1");
    expect(savedResponseArg.content).toEqual({
      proposals: [{ kind: "UpdateNode", id: { value: "n-1" } }],
    });
    expect(retry).not.toHaveBeenCalled();

    // Usage and cost were not charged again.
    const finalRecord = reloaded.getRun("run-ai05-1")!;
    expect(finalRecord.usage).toHaveLength(1);
    expect(finalRecord.response?.response_id).toBe("resp-1");
    expect(result.cost_report.totals).toEqual(costBefore.totals);
    expect(result.cost_report.retries).toEqual(costBefore.retries);

    const eventTypes = finalRecord.events.map((event) => event.type);
    expect(eventTypes).toEqual([
      "run_created",
      "budget_issued",
      "request_sent",
      "response_received",
      "interrupted",
      "resumed",
      "validation_started",
      "validated",
      "proposal_created",
    ]);
    expect(finalRecord.events.map((event) => event.seq)).toEqual(
      finalRecord.events.map((_event, index) => index + 1),
    );
  });
});

describe("AI05 — unknown provider state requires a check before retry", () => {
  it("blocks retry without a provider state check and allows it after confirmed not_received", async () => {
    const journal = new RunJournal();
    journal.startRun({
      run_id: "run-ai05-2",
      provider_id: "local-1",
      model: "model-a",
      issued_budget: budget(),
      price_table: configuredTable(),
    });
    journal.markRequested("run-ai05-2", "req-2");
    journal.interrupt("run-ai05-2", "connection_lost_before_response");

    const retry = vi.fn(async () => undefined);

    // No check provided -> unknown state blocks retry.
    const withoutCheck = await journal.resume("run-ai05-2", { retry });
    expect(withoutCheck.ok).toBe(false);
    if (!withoutCheck.ok) {
      expect(withoutCheck.error.code).toBe("PROVIDER_STATE_UNKNOWN");
      expect(withoutCheck.charged_again).toBe(false);
    }
    expect(retry).not.toHaveBeenCalled();

    // Provider check returns unknown -> still blocked.
    const unknownState = await journal.resume("run-ai05-2", {
      retry,
      checkProviderState: async (): Promise<ProviderRunState> => "unknown",
    });
    expect(unknownState.ok).toBe(false);
    if (!unknownState.ok) {
      expect(unknownState.error.code).toBe("PROVIDER_STATE_UNKNOWN");
    }
    expect(retry).not.toHaveBeenCalled();

    // Provider says completed -> must reconcile, no automatic retry.
    const completed = await journal.resume("run-ai05-2", {
      retry,
      checkProviderState: () => "completed",
    });
    expect(completed.ok).toBe(false);
    if (!completed.ok) {
      expect(completed.error.code).toBe("PROVIDER_STATE_COMPLETED");
    }
    expect(retry).not.toHaveBeenCalled();

    // Provider confirms not_received -> retry allowed, no extra usage charged yet.
    const confirmed = await journal.resume("run-ai05-2", {
      retry,
      checkProviderState: async (): Promise<ProviderRunState> => "not_received",
    });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      expect(confirmed.retry_started).toBe(true);
      expect(confirmed.reused_response).toBe(false);
      expect(confirmed.charged_again).toBe(false);
      expect(confirmed.stage).toBe("requested");
    }
    expect(retry).toHaveBeenCalledTimes(1);
    expect(journal.getRun("run-ai05-2")!.usage).toHaveLength(0);

    const types = journal.getEvents("run-ai05-2").map((event) => event.type);
    expect(types).toContain("provider_state_unknown");
    expect(types).toContain("provider_state_checked");
    expect(types).toContain("retry_started");
  });
});

describe("AI05 — a person decides about an unknown request, and a waiting proposal opens again", () => {
  const start = () => {
    const journal = new RunJournal();
    journal.startRun({ run_id: "r", provider_id: "local-1", model: "model-a", issued_budget: budget(), price_table: configuredTable() });
    journal.markRequested("r");
    return journal;
  };

  it("accepting the unknown keeps the lost attempt in the bill with an unknown cost", async () => {
    const journal = start();
    const resumed = await journal.resume("r", { accept_unknown: true, retry: () => undefined });
    expect(resumed).toMatchObject({ ok: true, retry_started: true });
    journal.markRequested("r");
    journal.markResponseReceived("r", { response_id: "a2", ok: true, content: {}, usage: { input_tokens: 1_000_000, output_tokens: 0 } });
    const cost = journal.costReport("r")!;
    expect(cost.responses.map((entry) => [entry.attempt, entry.ok, entry.subtotal])).toEqual([[1, false, null], [2, true, 2]]);
    expect(cost.totals.total).toBeNull();
    expect(journal.getEvents("r").map((event) => event.type)).toContain("resend_accepted");
  });

  it("a proposal nobody decided on opens from its saved answer until the answer is dropped", async () => {
    const journal = start();
    journal.markResponseReceived("r", { response_id: "a1", ok: true, content: { n: 1 } });
    const validate = vi.fn(() => ({ ok: true as const, proposal_id: "p" }));
    await journal.validateResponse("r", validate);
    expect(await journal.resume("r", { validate })).toMatchObject({ ok: true, reused_response: true, charged_again: false });
    expect(journal.getRun("r")!.usage).toHaveLength(1);
    journal.dropResponse("r", "decided");
    expect(await journal.resume("r", { validate })).toMatchObject({ ok: false, error: { code: "RUN_NOT_RESUMABLE" } });
    expect(validate).toHaveBeenCalledTimes(2);
  });
});
