import { describe, it, expect } from "vitest";
import { TaskRunner } from "./runner";
import { RunHistory } from "./history";
import { nowIso, type TaskBudget, type TaskContext } from "./types";

const ctx: TaskContext = { brief: "b", selectedFrameIds: [], selectedTokenIds: [], assetIds: [], revision: "1" };
const budget: TaskBudget = { model: "m", maxEstimatedTokens: 1000, maxCostCents: 100 };

describe("D14: late executor result after cancel", () => {
  it("does not overwrite cancelled nor emit completed", async () => {
    const runner = new TaskRunner(0);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Executor ignores the abort signal and resolves late.
    const promise = runner.run({
      id: "t",
      context: ctx,
      budget,
      executor: async () => {
        await gate;
        return { proposalId: "late", affectedFrameIds: [], changedTokenIds: [], summary: "late" };
      },
    });
    await new Promise((r) => setTimeout(r, 5));
    const runId = (runner as any).runs.keys().next().value as string;
    expect(runner.cancel(runId)).toBe(true);
    release();
    const run = await promise;
    expect(run.status).toBe("cancelled");
    expect(run.result).toBeUndefined();
    expect(run.events.some((e) => e.type === "completed")).toBe(false);
    expect(runner.getRun(runId)?.status).toBe("cancelled");
  });
});

describe("D48: history cost", () => {
  const mk = (id: string) => ({
    id, taskId: "t", status: "done" as const, startedAt: nowIso(), completedAt: nowIso(), events: [],
  });
  it("records an explicit actual cost", () => {
    const h = new RunHistory();
    h.record(mk("r1"), { ...budget, actualTokens: 500, actualCostCents: 50 });
    expect(h.getHistory()[0]!.actualCostCents).toBe(50);
  });
  it("derives actual cost from the budget price when no explicit cost is given", () => {
    const h = new RunHistory();
    // price = 100 cents / 1000 tokens = 0.1 c per token; 500 tokens -> 50 cents
    h.record(mk("r2"), { ...budget, actualTokens: 500 });
    expect(h.getHistory()[0]!.actualCostCents).toBe(50);
  });
  it("stays unknown when no price is available", () => {
    const h = new RunHistory();
    h.record(mk("r3"), { model: "m", actualTokens: 500 });
    expect(h.getHistory()[0]!.actualCostCents).toBeUndefined();
  });
});
