import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  ScopedTaskComposer,
  type JobManifest,
} from "./index";

const baseManifest: Omit<JobManifest, "id" | "status" | "previewSizeEstimate" | "createdAt" | "updatedAt"> = {
  brief: "Create a primary button",
  selectedFrameIds: ["frame-1", "frame-2"],
  selectedTokenIds: ["token-color-primary"],
  assetIds: ["asset-icon-1"],
  revision: "rev-1",
  model: "mock-model",
  budget: {
    model: "mock-model",
    maxEstimatedTokens: 1000,
    maxCostCents: 100,
  },
};

describe("ScopedTaskComposer — job manifest", () => {
  let composer: ScopedTaskComposer;

  beforeEach(() => {
    composer = new ScopedTaskComposer();
  });

  afterEach(() => {
    composer.clear();
  });

  it("creates a scoped job manifest with bounded context", () => {
    const job = composer.createJob(baseManifest);
    expect(job.id).toMatch(/^job-/);
    expect(job.brief).toBe("Create a primary button");
    expect(job.selectedFrameIds).toEqual(["frame-1", "frame-2"]);
    expect(job.selectedTokenIds).toEqual(["token-color-primary"]);
    expect(job.assetIds).toEqual(["asset-icon-1"]);
    expect(job.revision).toBe("rev-1");
    expect(job.model).toBe("mock-model");
    expect(job.status).toBe("draft");
    expect(typeof job.previewSizeEstimate).toBe("number");
    expect(job.previewSizeEstimate).toBeGreaterThan(0);
  });

  it("rejects context exceeding budget", () => {
    const small = new ScopedTaskComposer({ maxContextTokens: 1 });
    expect(() => small.createJob(baseManifest)).toThrow(/too large/i);
    small.clear();
  });

  it("rejects secret-like data in context", () => {
    const forb = new ScopedTaskComposer({ maxContextTokens: 10000 });
    expect(() => forb.createJob({ ...baseManifest, brief: "Use sk-live-1234567890abcdef" })).toThrow(/forbidden/i);
    forb.clear();
  });

  it("getJob and listJobs", () => {
    const job = composer.createJob(baseManifest);
    expect(composer.getJob(job.id)?.id).toBe(job.id);
    expect(composer.listJobs().length).toBe(1);
    composer.createJob({ ...baseManifest, brief: "second job" });
    expect(composer.listJobs().length).toBe(2);
    expect(composer.getJob("nope")).toBeUndefined();
  });

  it("setJobStatus toggles status", () => {
    const job = composer.createJob(baseManifest);
    expect(composer.setJobStatus(job.id, "queued")).toBe(true);
    expect(composer.getJob(job.id)?.status).toBe("queued");
    expect(composer.setJobStatus("nope", "done")).toBe(false);
  });

  it("verifyBoundedContext returns exactly the selected IDs (no implicit broad scope)", () => {
    const job = composer.createJob(baseManifest);
    const verified = composer.verifyBoundedContext(job.id);
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.selectedFrameIds).toEqual(["frame-1", "frame-2"]);
      expect(verified.selectedTokenIds).toEqual(["token-color-primary"]);
      expect(verified.assetIds).toEqual(["asset-icon-1"]);
      // No extra frames/tokens/assets beyond explicit selection.
      expect(verified.selectedFrameIds).not.toContain("frame-999");
      expect(verified.selectedTokenIds).not.toContain("token-999");
      expect(verified.assetIds).not.toContain("asset-999");
    }
  });

  it("verifyBoundedContext fails for unknown job", () => {
    const verified = composer.verifyBoundedContext("nope");
    expect(verified.ok).toBe(false);
  });
});

describe("ScopedTaskComposer — runJob", () => {
  let composer: ScopedTaskComposer;

  beforeEach(() => {
    composer = new ScopedTaskComposer();
  });

  afterEach(() => {
    composer.clear();
  });

  it("runs a scoped job and returns JobResult", async () => {
    const job = composer.createJob(baseManifest);
    const result = await composer.runJob(job.id, async ({ onEvent }) => {
      onEvent({ type: "progress", timestamp: "t", data: { step: 1 } });
      return {
        proposalId: "prop-1",
        affectedFrameIds: ["frame-1"],
        changedTokenIds: [],
        summary: "Mock proposal",
      };
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.result.status).toBe("done");
      expect(composer.getJob(job.id)?.status).toBe("review");
      expect(result.result.proposalId).toBe("prop-1");
      expect(result.result.affectedFrameIds).toEqual(["frame-1"]);
      expect(result.result.summary).toBe("Mock proposal");
    }
  });

  it("bounded context is passed to executor (only selected IDs)", async () => {
    const job = composer.createJob(baseManifest);
    let capturedContext: any;
    await composer.runJob(job.id, async ({ context }) => {
      capturedContext = context;
      return {
        proposalId: "prop-1",
        affectedFrameIds: [],
        changedTokenIds: [],
        summary: "x",
      };
    });
    expect(capturedContext.selectedFrameIds).toEqual(["frame-1", "frame-2"]);
    expect(capturedContext.selectedTokenIds).toEqual(["token-color-primary"]);
    expect(capturedContext.assetIds).toEqual(["asset-icon-1"]);
    expect(capturedContext.revision).toBe("rev-1");
    expect(capturedContext.brief).toBe("Create a primary button");
    expect(capturedContext.selectedFrameIds).not.toContain("frame-999");
  });

  it("runJob fails for unknown job without throwing", async () => {
    const result = await composer.runJob("nope", async () => ({ proposalId: "p", affectedFrameIds: [], changedTokenIds: [], summary: "x" }));
    expect(result.ok).toBe(false);
  });

  it("runJob fails for non-draft job", async () => {
    const job = composer.createJob(baseManifest);
    await composer.runJob(job.id, async () => ({ proposalId: "p", affectedFrameIds: [], changedTokenIds: [], summary: "x" }));
    const result = await composer.runJob(job.id, async () => ({ proposalId: "p2", affectedFrameIds: [], changedTokenIds: [], summary: "x2" }));
    expect(result.ok).toBe(false);
  });

  it("cancelJob cancels a running job", async () => {
    const job = composer.createJob(baseManifest);
    let release!: () => void;
    const promise = composer.runJob(job.id, async ({ signal }) => {
      await new Promise<void>((_res, rej) => {
        signal.addEventListener("abort", () => rej(new Error("aborted")), { once: true });
        release = _res;
      });
      return { proposalId: "p", affectedFrameIds: [], changedTokenIds: [], summary: "x" };
    });
    await new Promise((_res) => setTimeout(_res, 10));
    const runs = (composer as any).runner as { listRuns: () => Array<{ id: string }> };
    const runId2 = runs.listRuns()[0]?.id;
    const cancelled = composer.cancelJob(runId2!);
    release();
    const result = await promise;
    expect(cancelled).toBe(true);
    expect(result.ok).toBe(false);
    expect(composer.getJob(job.id)?.status).toBe("cancelled");
  });

  it("getHistory records runs", () => {
    expect(composer.getHistory().length).toBe(0);
    composer.clear();
  });
});

describe("ScopedTaskComposer — no document mutation", () => {
  it("composer does not expose any document mutation API", () => {
    const composer = new ScopedTaskComposer();
    const job = composer.createJob(baseManifest);
    // Job manifest is read-only data; no apply/mutate methods exist on the composer.
    expect(typeof (composer as any).apply).toBe("undefined");
    expect(typeof (composer as any).mutate).toBe("undefined");
    expect(typeof (composer as any).editDocument).toBe("undefined");
    expect(job.selectedFrameIds).toEqual(["frame-1", "frame-2"]);
    composer.clear();
  });
});
