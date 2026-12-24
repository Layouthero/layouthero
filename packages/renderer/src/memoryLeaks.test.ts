import { describe, expect, test } from "vitest";
import {
  PF16_BUDGET,
  analyzeResourceTrend,
  evaluatePf16Budget,
  type ResourceSnapshot,
} from "./memoryLeaks.ts";

describe("PF16 resource leak detector", () => {
  test("passes when active handles and heap remain flat across 30 open/close cycles", () => {
    const snapshots: ResourceSnapshot[] = Array.from({ length: 30 }, (_, index) => ({
      cycle: index + 1,
      rssBytes: 210 * 1024 * 1024 + (index % 3) * 256 * 1024,
      heapUsedBytes: 28 * 1024 * 1024 + (index % 2) * 128 * 1024,
      handles: {
        "assetLayers.imageCache": 0,
        "renderer.wasmSession": 0,
        "storage.projectSession": 0,
        "documentStore.listeners": 0,
      },
    }));

    const analysis = analyzeResourceTrend(snapshots);
    expect(analysis.cycles).toBe(30);
    expect(analysis.leaked).toBe(false);
    expect(analysis.leakingOwners).toEqual([]);
  });

  test("negative test: attributes rising trend directly to the retained object owner", () => {
    const snapshots: ResourceSnapshot[] = Array.from({ length: 30 }, (_, index) => ({
      cycle: index + 1,
      rssBytes: 210 * 1024 * 1024 + index * 1024 * 1024,
      heapUsedBytes: 30 * 1024 * 1024 + index * 512 * 1024,
      handles: {
        "assetLayers.imageCache": index + 1,
        "renderer.wasmSession": 0,
        "storage.projectSession": 0,
      },
    }));

    const analysis = analyzeResourceTrend(snapshots);
    expect(analysis.leaked).toBe(true);
    expect(analysis.leakingOwners.length).toBe(1);
    expect(analysis.leakingOwners[0]).toMatchObject({
      owner: "assetLayers.imageCache",
      monotonicNonDecreasing: true,
    });
    expect(analysis.leakingOwners[0].deltaPerCycle).toBeCloseTo(1, 5);
  });

  const flat = (rssAt: (i: number) => number, heapAt: (i: number) => number): ResourceSnapshot[] =>
    Array.from({ length: 30 }, (_, index) => ({
      cycle: index + 1,
      rssBytes: rssAt(index),
      heapUsedBytes: heapAt(index),
      handles: { "assetLayers.imageCache.entries": 0 },
    }));
  const MiB = 1024 * 1024;

  test("PF16 budget constants are the owner-approved values", () => {
    expect(PF16_BUDGET.maxRssGrowthBytes).toBe(16 * MiB);
    expect(PF16_BUDGET.maxHeapGrowthBytes).toBe(2 * MiB);
    expect(PF16_BUDGET.maxPssBytes).toBe(500_000_000);
  });

  test("PF16 budget: PASS inside RSS 16 MiB / heap 2 MiB, PSS NOT_MEASURED does not gate", () => {
    const analysis = analyzeResourceTrend(
      flat((i) => 1000 * MiB + Math.min(i, 10) * MiB, (i) => 5 * MiB + (i % 2) * 64 * 1024),
    );
    const budget = evaluatePf16Budget(analysis);
    expect(analysis.rssFirstToLastBytes).toBe(10 * MiB);
    expect(budget.status).toBe("PASS");
    expect(budget.checks.find((c) => c.metric === "pssBytes")?.status).toBe("NOT_MEASURED");
  });

  test("PF16 budget negative: RSS growth above 16 MiB is OPEN and marks the analysis leaked", () => {
    const analysis = analyzeResourceTrend(flat((i) => 1000 * MiB + i * MiB, () => 5 * MiB));
    expect(analysis.rssFirstToLastBytes).toBe(29 * MiB);
    expect(analysis.leaked).toBe(true);
    const budget = evaluatePf16Budget(analysis);
    expect(budget.status).toBe("OPEN");
    expect(budget.openReasons[0]).toMatch(/^rssGrowthBytes=/);
  });

  test("PF16 budget negative: heap growth above 2 MiB is OPEN; PSS above 500 MB is OPEN when measured", () => {
    const heap = analyzeResourceTrend(flat(() => 1000 * MiB, (i) => 5 * MiB + i * 128 * 1024));
    expect(heap.heapGrowthBytes).toBeGreaterThan(PF16_BUDGET.maxHeapGrowthBytes);
    expect(evaluatePf16Budget(heap).checks.find((c) => c.metric === "heapGrowthBytes")?.status).toBe("OPEN");

    const flatAnalysis = analyzeResourceTrend(flat(() => 1000 * MiB, () => 5 * MiB));
    expect(evaluatePf16Budget(flatAnalysis, { pssBytes: 499_000_000 }).status).toBe("PASS");
    const over = evaluatePf16Budget(flatAnalysis, { pssBytes: 501_000_000 });
    expect(over.status).toBe("OPEN");
    expect(over.openReasons[0]).toMatch(/^pssBytes=/);
  });
});
