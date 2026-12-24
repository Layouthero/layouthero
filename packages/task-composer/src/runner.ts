// Task runner — M3-04.
// Executes a scoped AI task through a TaskExecutor with streaming events,
// cancel, retry, and no document mutation. The executor produces a TaskResult
// (e.g. a proposal id); the runner never mutates the document directly.

import {
  type TaskConfig,
  type TaskRun,
  type TaskError,
  type TaskEvent,
  type TaskEventType,
  createRunId,
  nowIso,
} from "./types";

const DEFAULT_MAX_RETRIES = 3;
const RETRY_BACKOFF_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function event(type: TaskEventType, data?: Record<string, unknown>): TaskEvent {
  return { type, timestamp: nowIso(), data };
}

export class TaskRunner {
  private runs = new Map<string, TaskRun>();
  private controllers = new Map<string, AbortController>();
  private maxRetries: number;

  constructor(maxRetries: number = DEFAULT_MAX_RETRIES) {
    this.maxRetries = maxRetries;
  }

  /** Execute a task config. Returns the TaskRun. */
  async run(config: TaskConfig): Promise<TaskRun> {
    const runId = createRunId();
    const controller = new AbortController();
    this.controllers.set(runId, controller);

    const run: TaskRun = {
      id: runId,
      taskId: config.id,
      status: "queued",
      startedAt: nowIso(),
      events: [],
    };
    this.runs.set(runId, run);

    this.emit(run, event("queued", { taskId: config.id, model: config.budget.model }));
    run.status = "running";
    this.emit(run, event("started", { taskId: config.id }));

    let lastError: TaskError | undefined = undefined;
    let attempts = 0;

    try {
      while (attempts <= this.maxRetries) {
        if (controller.signal.aborted) {
          run.status = "cancelled";
          this.emit(run, event("cancelled", { taskId: config.id, attempts }));
          return run;
        }

        attempts++;
        try {
          const result = await config.executor({
            context: config.context,
            onEvent: (ev) => this.emit(run, ev),
            signal: controller.signal,
          });

          // A late result after cancel must not overwrite 'cancelled' or emit 'completed'.
          if (controller.signal.aborted || run.status === "cancelled") {
            if (run.status !== "cancelled") {
              run.status = "cancelled";
              run.completedAt = nowIso();
              this.emit(run, event("cancelled", { taskId: config.id, attempts }));
            }
            return run;
          }

          run.status = "done";
          run.result = result;
          run.completedAt = nowIso();
          this.emit(run, event("completed", { taskId: config.id, proposalId: result.proposalId }));
          return run;
        } catch (cause) {
          lastError = this.normalizeError(cause, config.id, attempts);

          if (controller.signal.aborted) {
            run.status = "cancelled";
            this.emit(run, event("cancelled", { taskId: config.id, attempts, error: lastError }));
            return run;
          }

          if (!lastError.retryable || attempts > this.maxRetries) {
            break;
          }

          this.emit(run, event("retry", { taskId: config.id, attempt: attempts, error: lastError }));
          await sleep(RETRY_BACKOFF_MS * attempts);
        }
      }

      run.status = "failed";
      run.error = lastError;
      run.completedAt = nowIso();
      this.emit(run, event("failed", { taskId: config.id, error: lastError }));
      return run;
    } finally {
      this.controllers.delete(runId);
    }
  }

  /** Cancel a running task. Returns true if a run was cancelled. */
  cancel(runId: string): boolean {
    const run = this.runs.get(runId);
    if (!run) return false;
    if (run.status !== "queued" && run.status !== "running") return false;
    const controller = this.controllers.get(runId);
    if (controller) {
      controller.abort();
    }
    run.status = "cancelled";
    run.completedAt = nowIso();
    this.emit(run, event("cancelled", { taskId: run.taskId }));
    return true;
  }

  /** Retry a failed task run. Returns the new TaskRun or undefined if not failed. */
  async retry(runId: string, config: TaskConfig): Promise<TaskRun | undefined> {
    const run = this.runs.get(runId);
    if (!run || run.status !== "failed") return undefined;
    return this.run(config);
  }

  /** Get a task run by id. */
  getRun(runId: string): TaskRun | undefined {
    return this.runs.get(runId);
  }

  /** List all runs. */
  listRuns(): TaskRun[] {
    return Array.from(this.runs.values()).sort(
      (a, b) => b.startedAt.localeCompare(a.startedAt),
    );
  }

  /** List runs for a task. */
  listRunsForTask(taskId: string): TaskRun[] {
    return this.listRuns().filter((r) => r.taskId === taskId);
  }

  private emit(run: TaskRun, ev: TaskEvent): void {
    run.events.push(ev);
  }

  private normalizeError(cause: unknown, taskId: string, attempt: number): TaskError {
    if (cause instanceof Error) {
      const message = cause.message;
      const retryable =
        message.includes("timeout") ||
        message.includes("network") ||
        message.includes("unreachable") ||
        cause.name === "AbortError";
      return {
        code: cause.name === "AbortError" ? "TASK_CANCELLED" : "TASK_FAILED",
        message,
        retryable,
        lastSafeState: `task:${taskId}:attempt:${attempt}`,
      };
    }
    return {
      code: "TASK_FAILED",
      message: String(cause),
      retryable: true,
      lastSafeState: `task:${taskId}:attempt:${attempt}`,
    };
  }

  get size(): number {
    return this.runs.size;
  }

  clear(): void {
    this.runs.clear();
    this.controllers.clear();
  }
}
