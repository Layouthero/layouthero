import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  ContextComposer,
  TaskRunner,
  RunHistory,
  createTaskId,
  createRunId,
  nowIso,
  type TaskConfig,
  type TaskContext,
  type TaskBudget,
} from "./index";

const ctx: TaskContext = {
  brief: "Create a primary button",
  selectedFrameIds: ["frame-1", "frame-2"],
  selectedTokenIds: ["token-color-primary"],
  assetIds: ["asset-icon-1"],
  revision: "rev-1",
};

const budget: TaskBudget = {
  model: "mock-model",
  maxEstimatedTokens: 1000,
  maxCostCents: 100,
};

function makeExecutor(): any {
  return async ({ onEvent }: { onEvent: (e: any) => void }) => {
    onEvent({ type: "progress", timestamp: nowIso(), data: { step: 1 } });
    return {
      proposalId: "prop-1",
      affectedFrameIds: ["frame-1"],
      changedTokenIds: [],
      summary: "Mock proposal",
    };
  };
}

describe("ids and timestamps", () => {
  it("createTaskId and createRunId produce non-empty unique ids", () => {
    const a = createTaskId();
    const b = createTaskId();
    expect(a).toMatch(/^task-/);
    expect(b).toMatch(/^task-/);
    expect(a).not.toBe(b);
    const ra = createRunId();
    const rb = createRunId();
    expect(ra).toMatch(/^run-/);
    expect(ra).not.toBe(rb);
  });

  it("nowIso returns an ISO string", () => {
    expect(nowIso()).toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});

describe("ContextComposer", () => {
  let composer: ContextComposer;

  beforeEach(() => {
    composer = new ContextComposer({ maxContextTokens: 500, maxPreviewSizeEstimate: 1000 });
  });

  it("composes a valid TaskContext", () => {
    const context = composer.compose(ctx, "rev-1");
    expect(context.brief).toBe("Create a primary button");
    expect(context.selectedFrameIds).toEqual(["frame-1", "frame-2"]);
    expect(context.selectedTokenIds).toEqual(["token-color-primary"]);
    expect(context.assetIds).toEqual(["asset-icon-1"]);
    expect(context.revision).toBe("rev-1");
    expect(typeof context.previewSizeEstimate).toBe("number");
  });

  it("detects stale selection", () => {
    expect(composer.isStale("rev-1", "rev-2")).toBe(true);
    expect(composer.isStale("rev-1", "rev-1")).toBe(false);
  });

  it("throws on stale revision", () => {
    expect(() => composer.compose(ctx, "rev-2")).toThrow(/stale/i);
  });

  it("detects context too large", () => {
    const small = new ContextComposer({ maxContextTokens: 1, maxPreviewSizeEstimate: 10 });
    expect(() => small.compose(ctx, "rev-1")).toThrow(/too large/i);
  });

  it("detects forbidden data", () => {
    const forb = new ContextComposer({ maxContextTokens: 10000, maxPreviewSizeEstimate: 10000 });
    const badCtx: TaskContext = { ...ctx, brief: "Use sk-live-1234567890abcdef" };
    expect(() => forb.compose(badCtx, "rev-1")).toThrow(/forbidden/i);
  });

  it("excludes excluded data from outgoing context", () => {
    const context = composer.compose(ctx, "rev-1");
    expect(context.selectedFrameIds).not.toContain("frame-999");
    expect(context.brief).not.toContain("sk-");
  });

  it("estimateSize returns a positive number", () => {
    expect(composer.estimateSize(ctx)).toBeGreaterThan(0);
  });
});

describe("TaskRunner", () => {
  let runner: TaskRunner;

  beforeEach(() => {
    runner = new TaskRunner(2);
  });

  afterEach(() => {
    runner.clear();
  });

  it("runs a task to completion", async () => {
    const config: TaskConfig = {
      id: "task-1",
      context: ctx,
      budget,
      executor: makeExecutor(),
    };
    const run = await runner.run(config);
    expect(run.status).toBe("done");
    expect(run.result?.proposalId).toBe("prop-1");
    expect(run.events.some((e) => e.type === "started")).toBe(true);
    expect(run.events.some((e) => e.type === "completed")).toBe(true);
  });

  it("cancels a running task", async () => {
    const config: TaskConfig = {
      id: "task-2",
      context: ctx,
      budget,
      executor: async ({ signal }) => {
        await new Promise<void>((_res, rej) => {
          signal.addEventListener("abort", () => rej(new Error("aborted")), { once: true });
        });
        return { proposalId: "prop-2", affectedFrameIds: [], changedTokenIds: [], summary: "x" };
      },
    };
    const promise = runner.run(config);
    await new Promise((_res) => setTimeout(_res, 10));
    const runId = (runner as any).runs.keys().next().value;
    const cancelled = runner.cancel(runId);
    const run = await promise;
    expect(cancelled).toBe(true);
    expect(run.status).toBe("cancelled");
    expect(runner.getRun(runId)?.status).toBe("cancelled");
  });

  it("fails on non-retryable error", async () => {
    const config: TaskConfig = {
      id: "task-3",
      context: ctx,
      budget,
      executor: async () => {
        throw new Error("invalid prompt");
      },
    };
    const run = await runner.run(config);
    expect(run.status).toBe("failed");
    expect(run.error?.code).toBe("TASK_FAILED");
    expect(run.error?.retryable).toBe(false);
  });

  it("retries on retryable error then succeeds", async () => {
    let attempts = 0;
    const config: TaskConfig = {
      id: "task-4",
      context: ctx,
      budget,
      executor: async () => {
        attempts++;
        if (attempts < 2) throw new Error("network timeout");
        return { proposalId: "prop-3", affectedFrameIds: [], changedTokenIds: [], summary: "x" };
      },
    };
    const run = await runner.run(config);
    expect(run.status).toBe("done");
    expect(attempts).toBe(2);
  });

  it("fails after exhausting retries", async () => {
    const config: TaskConfig = {
      id: "task-5",
      context: ctx,
      budget,
      executor: async () => {
        throw new Error("network timeout");
      },
    };
    const runner2 = new TaskRunner(1);
    const run = await runner2.run(config);
    expect(run.status).toBe("failed");
  });

  it("getRun and listRuns", async () => {
    const config: TaskConfig = {
      id: "task-6",
      context: ctx,
      budget,
      executor: makeExecutor(),
    };
    const run = await runner.run(config);
    expect(runner.getRun(run.id)?.id).toBe(run.id);
    expect(runner.listRuns().length).toBeGreaterThan(0);
    expect(runner.listRunsForTask("task-6").length).toBe(1);
    expect(runner.listRunsForTask("nope").length).toBe(0);
  });
});

describe("RunHistory", () => {
  let history: RunHistory;

  beforeEach(() => {
    history = new RunHistory();
  });

  it("records a run and returns it in history", () => {
    const run = {
      id: "run-1",
      taskId: "task-1",
      status: "done" as const,
      startedAt: nowIso(),
      completedAt: nowIso(),
      events: [],
      result: { proposalId: "p1", affectedFrameIds: [], changedTokenIds: [], summary: "ok" },
    };
    history.record(run, budget);
    const hist = history.getHistory();
    expect(hist.length).toBe(1);
    expect(hist[0].model).toBe("mock-model");
    expect(hist[0].status).toBe("done");
  });

  it("filters by status and model", () => {
    const doneRun = {
      id: "run-done",
      taskId: "task-1",
      status: "done" as const,
      startedAt: nowIso(),
      completedAt: nowIso(),
      events: [],
      result: { proposalId: "p1", affectedFrameIds: [], changedTokenIds: [], summary: "ok" },
    };
    const failedRun = {
      id: "run-fail",
      taskId: "task-1",
      status: "failed" as const,
      startedAt: nowIso(),
      completedAt: nowIso(),
      events: [],
      error: { code: "TASK_FAILED", message: "x", retryable: false },
    };
    history.record(doneRun, { ...budget, model: "model-a" });
    history.record(failedRun, { ...budget, model: "model-b" });
    expect(history.filterByStatus("done").length).toBe(1);
    expect(history.filterByModel("model-a").length).toBe(1);
    expect(history.filterByModel("model-b").length).toBe(1);
  });

  it("getCostsByModel aggregates costs", () => {
    const run = {
      id: "run-cost",
      taskId: "task-1",
      status: "done" as const,
      startedAt: nowIso(),
      completedAt: nowIso(),
      events: [],
      result: { proposalId: "p1", affectedFrameIds: [], changedTokenIds: [], summary: "ok" },
    };
    history.record(run, { ...budget, model: "model-c", actualTokens: 500, actualCostCents: 50 });
    const costs = history.getCostsByModel();
    expect(costs.find((c) => c.model === "model-c")?.runs).toBe(1);
  });

  it("getExceededBudget flags over-budget runs", () => {
    const run = {
      id: "run-over",
      taskId: "task-1",
      status: "done" as const,
      startedAt: nowIso(),
      completedAt: nowIso(),
      events: [],
      result: { proposalId: "p1", affectedFrameIds: [], changedTokenIds: [], summary: "ok" },
    };
    history.record(run, { ...budget, actualTokens: 5000, actualCostCents: 500 });
    const over = history.getExceededBudget();
    expect(over.length).toBe(1);
  });

  it("clear empties history", () => {
    const run = {
      id: "run-clear",
      taskId: "task-1",
      status: "done" as const,
      startedAt: nowIso(),
      completedAt: nowIso(),
      events: [],
      result: { proposalId: "p1", affectedFrameIds: [], changedTokenIds: [], summary: "ok" },
    };
    history.record(run, budget);
    expect(history.size).toBe(1);
    history.clear();
    expect(history.size).toBe(0);
  });
});
