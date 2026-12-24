import { summarizeLatencySamples, type LatencySummary } from "./k07Budget.ts";

export type ScaleStep = "open" | "select" | "edit" | "save";
export type ScaleHost = "ui" | "cli";
export type ScaleRunStatus = "completed" | "timeout" | "aborted";

export const SCALE_STEPS: readonly ScaleStep[] = ["open", "select", "edit", "save"];

export interface ScaleRunSample {
  scale: number;
  host: ScaleHost;
  runIndex: number;
  status: ScaleRunStatus;
  lastCompletedStep: ScaleStep | null;
  failedStep: ScaleStep | null;
  error?: string;
  stepMs: Partial<Record<ScaleStep, number>>;
  ttfiMs: number | null;
  rssBytes: number | null;
  heapUsedBytes: number | null;
}

export interface ScaleIncompleteDetail {
  runIndex: number;
  status: "timeout" | "aborted";
  lastCompletedStep: ScaleStep | null;
  failedStep: ScaleStep | null;
  error: string;
}

export interface ScaleCellSummary {
  scale: number;
  host: ScaleHost;
  totalRuns: number;
  completedRuns: number;
  incompleteRuns: number;
  timeouts: number;
  aborts: number;
  cellStatus: "completed" | "partial" | "failed";
  steps: Record<ScaleStep, LatencySummary>;
  ttfi: LatencySummary;
  rssBytesMax: number | null;
  heapUsedBytesMax: number | null;
  lastCompletedSteps: Array<ScaleStep | null>;
  incompleteDetails: ScaleIncompleteDetail[];
}

export function aggregateScaleCell(
  scale: number,
  host: ScaleHost,
  runs: readonly ScaleRunSample[],
): ScaleCellSummary {
  const completed = runs.filter((run) => run.status === "completed");
  const incomplete = runs.filter(
    (run): run is ScaleRunSample & { status: "timeout" | "aborted" } =>
      run.status !== "completed",
  );

  const steps = {} as Record<ScaleStep, LatencySummary>;
  for (const step of SCALE_STEPS) {
    // Only completed runs feed step p95/mean; timeouts/aborts are never averaged in.
    const values = completed
      .map((run) => run.stepMs[step])
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    steps[step] = summarizeLatencySamples(values);
  }

  const ttfiValues = completed
    .map((run) => run.ttfiMs)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  const rssValues = runs
    .map((run) => run.rssBytes)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  const heapValues = runs
    .map((run) => run.heapUsedBytes)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  const timeouts = incomplete.filter((run) => run.status === "timeout").length;
  const aborts = incomplete.filter((run) => run.status === "aborted").length;

  const cellStatus: ScaleCellSummary["cellStatus"] =
    completed.length === 0
      ? "failed"
      : incomplete.length > 0
        ? "partial"
        : "completed";

  return {
    scale,
    host,
    totalRuns: runs.length,
    completedRuns: completed.length,
    incompleteRuns: incomplete.length,
    timeouts,
    aborts,
    cellStatus,
    steps,
    ttfi: summarizeLatencySamples(ttfiValues),
    rssBytesMax: rssValues.length > 0 ? Math.max(...rssValues) : null,
    heapUsedBytesMax: heapValues.length > 0 ? Math.max(...heapValues) : null,
    lastCompletedSteps: incomplete.map((run) => run.lastCompletedStep),
    incompleteDetails: incomplete.map((run) => ({
      runIndex: run.runIndex,
      status: run.status,
      lastCompletedStep: run.lastCompletedStep,
      failedStep: run.failedStep,
      error: run.error ?? run.status,
    })),
  };
}
