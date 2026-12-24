// Scoped task composer — C3-02.
// Job manifests with bounded context: brief constraints, explicit selected
// frames/token IDs, model/budget, revision referenced, preview readable scope,
// cancel/retry, and no broad implicit scope. Never mutates the document.

import {
  type TaskContext,
  type TaskRun,
  type TaskStatus,
  type TaskEvent,
  type TaskBudget,
  createRunId,
  nowIso,
} from "./types";
import { ContextComposer } from "./composer";
import { TaskRunner } from "./runner";
import { RunHistory } from "./history";

export type JobStatus =
  | "draft"
  | "queued"
  | "running"
  | "review"
  | "done"
  | "cancelled"
  | "failed"
  | "denied";

export interface JobManifest {
  id: string;
  brief: string;
  selectedFrameIds: string[];
  selectedTokenIds: string[];
  assetIds: string[];
  revision: string;
  model: string;
  budget: TaskBudget;
  status: JobStatus;
  previewSizeEstimate: number;
  createdAt: string;
  updatedAt: string;
  runId?: string;
}

export interface JobResult {
  runId: string;
  status: TaskStatus;
  proposalId?: string;
  affectedFrameIds: string[];
  changedTokenIds: string[];
  summary: string;
}

export interface ScopedTaskComposerOptions {
  maxContextTokens?: number;
  maxPreviewSizeEstimate?: number;
  maxRetries?: number;
}

/**
 * ScopedTaskComposer composes and runs scoped AI tasks.
 * All context is bounded to explicitly selected frames/tokens/assets — no
 * broad implicit scope is ever included in the outgoing model request.
 */
export class ScopedTaskComposer {
  private composer: ContextComposer;
  private runner: TaskRunner;
  private history: RunHistory;
  private jobs = new Map<string, JobManifest>();

  constructor(options: ScopedTaskComposerOptions = {}) {
    this.composer = new ContextComposer({
      maxContextTokens: options.maxContextTokens,
      maxPreviewSizeEstimate: options.maxPreviewSizeEstimate,
    });
    this.runner = new TaskRunner(options.maxRetries);
    this.history = new RunHistory();
  }

  /** Create a scoped job manifest (bounded context, no mutation). */
  createJob(manifest: Omit<JobManifest, "id" | "status" | "previewSizeEstimate" | "createdAt" | "updatedAt">): JobManifest {
    const id = `job-${crypto.randomUUID?.() ?? createRunId().replace("run-", "")}`;
    const now = nowIso();

    // Validate bounded context through the composer (stale, budget, forbidden).
    this.composer.compose(
      {
        brief: manifest.brief,
        selectedFrameIds: manifest.selectedFrameIds,
        selectedTokenIds: manifest.selectedTokenIds,
        assetIds: manifest.assetIds,
        revision: manifest.revision,
      },
      manifest.revision,
    );

    const job: JobManifest = {
      id,
      brief: manifest.brief,
      selectedFrameIds: [...manifest.selectedFrameIds],
      selectedTokenIds: [...manifest.selectedTokenIds],
      assetIds: [...manifest.assetIds],
      revision: manifest.revision,
      model: manifest.model,
      budget: { ...manifest.budget },
      status: "draft",
      previewSizeEstimate: this.composer.estimateSize({
        brief: manifest.brief,
        selectedFrameIds: manifest.selectedFrameIds,
        selectedTokenIds: manifest.selectedTokenIds,
        assetIds: manifest.assetIds,
        revision: manifest.revision,
      }),
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(id, job);
    return job;
  }

  /** Get a job manifest by id. */
  getJob(id: string): JobManifest | undefined {
    return this.jobs.get(id);
  }

  /** List all jobs, newest first. */
  listJobs(): JobManifest[] {
    return Array.from(this.jobs.values()).sort(
      (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  /** Update job status. */
  setJobStatus(id: string, status: JobStatus): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    job.status = status;
    job.updatedAt = nowIso();
    return true;
  }

  /** Run a scoped job through an executor. Bounded context is enforced before execution. */
  async runJob(
    id: string,
    executor: (input: {
      context: TaskContext;
      onEvent: (event: TaskEvent) => void;
      signal: AbortSignal;
    }) => Promise<{ proposalId?: string; affectedFrameIds: string[]; changedTokenIds: string[]; summary: string }>,
  ): Promise<{ ok: true; result: JobResult } | { ok: false; error: { code: string; message: string } }> {
    const job = this.jobs.get(id);
    if (!job) {
      return { ok: false, error: { code: "JOB_NOT_FOUND", message: `Job "${id}" not found.` } };
    }
    if (job.status !== "draft" && job.status !== "failed") {
      return { ok: false, error: { code: "JOB_NOT_DRAFT", message: `Job "${id}" is not in draft/failed state (${job.status}).` } };
    }

    this.setJobStatus(id, "queued");

    const context: TaskContext = {
      brief: job.brief,
      selectedFrameIds: [...job.selectedFrameIds],
      selectedTokenIds: [...job.selectedTokenIds],
      assetIds: [...job.assetIds],
      revision: job.revision,
      previewSizeEstimate: job.previewSizeEstimate,
    };

    const run = await this.runner.run({
      id: `run-${job.id}`,
      context,
      budget: job.budget,
      executor: async (input) => {
        const result = await executor({
          context: input.context,
          onEvent: input.onEvent,
          signal: input.signal,
        });
        return {
          proposalId: result.proposalId,
          affectedFrameIds: result.affectedFrameIds,
          changedTokenIds: result.changedTokenIds,
          summary: result.summary,
        };
      },
    });

    this.history.record(run, job.budget);

    if (run.status === "done" && run.result) {
      this.setJobStatus(id, "review");
      return {
        ok: true,
        result: {
          runId: run.id,
          status: run.status,
          proposalId: run.result.proposalId,
          affectedFrameIds: run.result.affectedFrameIds,
          changedTokenIds: run.result.changedTokenIds,
          summary: run.result.summary,
        },
      };
    }

    this.setJobStatus(id, run.status === "cancelled" ? "cancelled" : "failed");
    return {
      ok: false,
      error: {
        code: run.status === "cancelled" ? "JOB_CANCELLED" : "JOB_FAILED",
        message: run.error?.message ?? `Job "${id}" did not complete.`,
      },
    };
  }

  /** Cancel a running job. */
  cancelJob(runId: string): boolean {
    return this.runner.cancel(runId);
  }

  /** Get a task run by id. */
  getRun(runId: string): TaskRun | undefined {
    return this.runner.getRun(runId);
  }

  /** Get history entries. */
  getHistory() {
    return this.history.getHistory();
  }

  /** Bounded context verification: returns the exact IDs that would be sent. */
  verifyBoundedContext(id: string): {
    ok: true;
    selectedFrameIds: string[];
    selectedTokenIds: string[];
    assetIds: string[];
  } | { ok: false; error: { code: string; message: string } } {
    const job = this.jobs.get(id);
    if (!job) {
      return { ok: false, error: { code: "JOB_NOT_FOUND", message: `Job "${id}" not found.` } };
    }
    return {
      ok: true,
      selectedFrameIds: [...job.selectedFrameIds],
      selectedTokenIds: [...job.selectedTokenIds],
      assetIds: [...job.assetIds],
    };
  }

  get size(): number {
    return this.jobs.size;
  }

  clear(): void {
    this.jobs.clear();
    this.runner.clear();
    this.history.clear();
  }
}
