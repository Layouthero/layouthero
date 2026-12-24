import { describe, expect, test } from "vitest";
import { aggregateScaleCell, type ScaleRunSample } from "./scaleMatrix.ts";

describe("PF13 editor scale matrix", () => {
  test("aggregates open, select, edit, save, TTFI and memory across completed runs", () => {
    const runs: ScaleRunSample[] = [
      {
        scale: 500,
        host: "ui",
        runIndex: 0,
        status: "completed",
        lastCompletedStep: "save",
        failedStep: null,
        stepMs: { open: 40, select: 5, edit: 12, save: 18 },
        ttfiMs: 42,
        rssBytes: 120 * 1024 * 1024,
        heapUsedBytes: 24 * 1024 * 1024,
      },
      {
        scale: 500,
        host: "ui",
        runIndex: 1,
        status: "completed",
        lastCompletedStep: "save",
        failedStep: null,
        stepMs: { open: 46, select: 7, edit: 14, save: 20 },
        ttfiMs: 48,
        rssBytes: 124 * 1024 * 1024,
        heapUsedBytes: 26 * 1024 * 1024,
      },
    ];

    const summary = aggregateScaleCell(500, "ui", runs);
    expect(summary.cellStatus).toBe("completed");
    expect(summary.completedRuns).toBe(2);
    expect(summary.incompleteRuns).toBe(0);
    expect(summary.steps.open.p95).toBe(46);
    expect(summary.ttfi.p95).toBe(48);
    expect(summary.heapUsedBytesMax).toBe(26 * 1024 * 1024);
  });

  test("negative test: excludes timed-out or aborted runs from completed p95 and records lastCompletedStep", () => {
    const runs: ScaleRunSample[] = [
      {
        scale: 50000,
        host: "ui",
        runIndex: 0,
        status: "completed",
        lastCompletedStep: "save",
        failedStep: null,
        stepMs: { open: 900, select: 40, edit: 65, save: 180 },
        ttfiMs: 920,
        rssBytes: 380 * 1024 * 1024,
        heapUsedBytes: 110 * 1024 * 1024,
      },
      {
        scale: 50000,
        host: "ui",
        runIndex: 1,
        status: "timeout",
        lastCompletedStep: "select",
        failedStep: "edit",
        error: "timeout after 15000ms during edit",
        stepMs: { open: 950, select: 55, edit: 15000 },
        ttfiMs: 970,
        rssBytes: 420 * 1024 * 1024,
        heapUsedBytes: 145 * 1024 * 1024,
      },
    ];

    const summary = aggregateScaleCell(50000, "ui", runs);
    expect(summary.cellStatus).toBe("partial");
    expect(summary.completedRuns).toBe(1);
    expect(summary.incompleteRuns).toBe(1);
    expect(summary.timeouts).toBe(1);
    // Completed open/select/edit stats ignore the timed-out run completely.
    expect(summary.steps.open.n).toBe(1);
    expect(summary.steps.open.p95).toBe(900);
    expect(summary.steps.edit.n).toBe(1);
    expect(summary.steps.edit.p95).toBe(65);
    expect(summary.lastCompletedSteps).toEqual(["select"]);
    expect(summary.incompleteDetails[0]).toMatchObject({
      runIndex: 1,
      status: "timeout",
      lastCompletedStep: "select",
      failedStep: "edit",
    });
  });
});
