// Run history — M3-04.
// Tracks per-run usage, model, estimate/actual status and budget.
// Estimates are not presented as invoices; unknown costs are marked unknown.

import {
  type TaskRun,
  type TaskBudget,
  type TaskStatus,
  type HistoryEntry,
} from "./types";

function costCents(tokens?: number, pricePer1k?: number): number | undefined {
  if (tokens === undefined || pricePer1k === undefined) return undefined;
  return Math.ceil((tokens / 1000) * pricePer1k);
}

export class RunHistory {
  private entries = new Map<string, HistoryEntry>();
  private runs = new Map<string, TaskRun>();
  private budgets = new Map<string, TaskBudget>();

  /** Record a completed run with its budget. */
  record(run: TaskRun, budget: TaskBudget): void {
    this.runs.set(run.id, run);
    this.budgets.set(run.id, budget);

    // Price per 1k tokens implied by the budget (maxCostCents over maxEstimatedTokens), if any.
    const pricePer1k =
      budget.maxCostCents !== undefined && budget.maxEstimatedTokens
        ? (budget.maxCostCents / budget.maxEstimatedTokens) * 1000
        : undefined;
    const actualCostCents = budget.actualCostCents ?? costCents(budget.actualTokens, pricePer1k);
    const estimatedCostCents = costCents(budget.maxEstimatedTokens, pricePer1k);

    this.entries.set(run.id, {
      runId: run.id,
      taskId: run.taskId,
      model: budget.model,
      status: run.status,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      estimatedTokens: budget.maxEstimatedTokens,
      actualTokens: budget.actualTokens,
      estimatedCostCents,
      actualCostCents,
    });
  }

  /** Get all history entries, newest first. */
  getHistory(): HistoryEntry[] {
    return Array.from(this.entries.values()).sort(
      (a, b) => b.startedAt.localeCompare(a.startedAt),
    );
  }

  /** Get entries for a specific task. */
  getHistoryForTask(taskId: string): HistoryEntry[] {
    return this.getHistory().filter((e) => e.taskId === taskId);
  }

  /** Filter entries by status. */
  filterByStatus(status: TaskStatus): HistoryEntry[] {
    return this.getHistory().filter((e) => e.status === status);
  }

  /** Filter entries by model. */
  filterByModel(model: string): HistoryEntry[] {
    return this.getHistory().filter((e) => e.model === model);
  }

  /** Get entries where actual or estimated cost exceeds the budget. */
  getExceededBudget(): HistoryEntry[] {
    return this.getHistory().filter((e) => {
      const budget = this.budgets.get(e.runId);
      if (!budget) return false;
      if (budget.maxCostCents !== undefined && e.actualCostCents !== undefined) {
        return e.actualCostCents > budget.maxCostCents;
      }
      if (budget.maxEstimatedTokens !== undefined && e.actualTokens !== undefined) {
        return e.actualTokens > budget.maxEstimatedTokens;
      }
      return false;
    });
  }

  /** Get cost summary per model. */
  getCostsByModel(): Array<{ model: string; runs: number; estimatedCostCents?: number; actualCostCents?: number }> {
    const byModel = new Map<string, { runs: number; est: number[]; act: number[] }>();
    for (const e of this.getHistory()) {
      if (!byModel.has(e.model)) {
        byModel.set(e.model, { runs: 0, est: [], act: [] });
      }
      const m = byModel.get(e.model)!;
      m.runs++;
      if (e.estimatedCostCents !== undefined) m.est.push(e.estimatedCostCents);
      if (e.actualCostCents !== undefined) m.act.push(e.actualCostCents);
    }
    return Array.from(byModel.entries()).map(([model, m]) => ({
      model,
      runs: m.runs,
      estimatedCostCents: m.est.length > 0 ? m.est.reduce((a, b) => a + b, 0) : undefined,
      actualCostCents: m.act.length > 0 ? m.act.reduce((a, b) => a + b, 0) : undefined,
    }));
  }

  /** Get a run by id. */
  getRun(runId: string): TaskRun | undefined {
    return this.runs.get(runId);
  }

  /** Get the budget for a run. */
  getBudget(runId: string): TaskBudget | undefined {
    return this.budgets.get(runId);
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.runs.clear();
    this.budgets.clear();
  }
}
