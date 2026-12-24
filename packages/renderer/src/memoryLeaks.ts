export interface ResourceSnapshot {
  cycle: number;
  rssBytes: number;
  heapUsedBytes: number;
  handles: Record<string, number>;
}

/**
 * PF16 memory budget (owner decision 2026-12-21), for 30 open/close cycles of `<Design>` in
 * headless Chromium. Growth, not absolute level: the absolute process-tree RSS is too variable.
 */
export const PF16_BUDGET = {
  cycles: 30,
  /** Process-tree RSS, cycle 1 -> last cycle. */
  maxRssGrowthBytes: 16 * 1024 * 1024,
  /** JS heap after forced GC, steady tail minus post-warmup baseline (`heapGrowthBytes`). */
  maxHeapGrowthBytes: 2 * 1024 * 1024,
  /** Optional absolute cap on the summed PSS of the process tree (not double-counting shared pages). */
  maxPssBytes: 500 * 1000 * 1000,
} as const;

export type Pf16Status = "PASS" | "OPEN";

export interface Pf16BudgetCheck {
  metric: "rssGrowthBytes" | "heapGrowthBytes" | "pssBytes" | "leakOwners";
  value: number | null;
  limit: number | null;
  optional: boolean;
  status: Pf16Status | "NOT_MEASURED";
}

export interface Pf16BudgetResult {
  status: Pf16Status;
  checks: Pf16BudgetCheck[];
  openReasons: string[];
}

export interface HandleGrowthAttribution {
  owner: string;
  startCount: number;
  endCount: number;
  deltaPerCycle: number;
  monotonicNonDecreasing: boolean;
}

export interface LeakAnalysisResult {
  cycles: number;
  steadyHeapBytes: number;
  peakHeapBytes: number;
  steadyRssBytes: number;
  peakRssBytes: number;
  heapGrowthBytes: number;
  rssGrowthBytes: number;
  /** Last snapshot RSS minus first snapshot RSS (the PF16 budget definition). */
  rssFirstToLastBytes: number;
  leakingOwners: HandleGrowthAttribution[];
  leaked: boolean;
}

/**
 * Summarize open/close cycle snapshots, check tail steady-state vs start,
 * and attribute monotonic resource retention to the offending handle owner(s).
 */
export function analyzeResourceTrend(
  snapshots: readonly ResourceSnapshot[],
  options: {
    maxHeapGrowthBytes?: number;
    maxRssGrowthBytes?: number;
    minWarmupCycles?: number;
  } = {},
): LeakAnalysisResult {
  if (snapshots.length === 0) {
    return {
      cycles: 0,
      steadyHeapBytes: 0,
      peakHeapBytes: 0,
      steadyRssBytes: 0,
      peakRssBytes: 0,
      heapGrowthBytes: 0,
      rssGrowthBytes: 0,
      rssFirstToLastBytes: 0,
      leakingOwners: [],
      leaked: false,
    };
  }

  const maxHeapGrowthBytes = options.maxHeapGrowthBytes ?? PF16_BUDGET.maxHeapGrowthBytes;
  const maxRssGrowthBytes = options.maxRssGrowthBytes ?? PF16_BUDGET.maxRssGrowthBytes;
  const warmupCount = Math.min(
    snapshots.length - 1,
    Math.max(1, options.minWarmupCycles ?? Math.floor(snapshots.length / 5)),
  );
  const steadySlice = snapshots.slice(warmupCount);
  const tailSlice = snapshots.slice(Math.max(0, snapshots.length - 5));

  const steadyHeapBytes =
    tailSlice.reduce((acc, snap) => acc + snap.heapUsedBytes, 0) / tailSlice.length;
  const steadyRssBytes =
    tailSlice.reduce((acc, snap) => acc + snap.rssBytes, 0) / tailSlice.length;
  const peakHeapBytes = Math.max(...snapshots.map((snap) => snap.heapUsedBytes));
  const peakRssBytes = Math.max(...snapshots.map((snap) => snap.rssBytes));

  const baseline = steadySlice[0];
  const last = snapshots[snapshots.length - 1];
  const heapGrowthBytes = steadyHeapBytes - baseline.heapUsedBytes;
  const rssGrowthBytes = steadyRssBytes - baseline.rssBytes;

  const ownerNames = new Set<string>();
  for (const snap of snapshots) {
    for (const key of Object.keys(snap.handles)) {
      ownerNames.add(key);
    }
  }

  const leakingOwners: HandleGrowthAttribution[] = [];
  const spanCycles = Math.max(1, last.cycle - baseline.cycle);

  for (const owner of [...ownerNames].sort()) {
    const startCount = baseline.handles[owner] ?? 0;
    const endCount = last.handles[owner] ?? 0;
    if (endCount <= startCount) {
      continue;
    }

    let monotonicNonDecreasing = true;
    for (let i = warmupCount + 1; i < snapshots.length; i += 1) {
      const prev = snapshots[i - 1].handles[owner] ?? 0;
      const curr = snapshots[i].handles[owner] ?? 0;
      if (curr < prev) {
        monotonicNonDecreasing = false;
        break;
      }
    }

    if (monotonicNonDecreasing || endCount - startCount >= 3) {
      leakingOwners.push({
        owner,
        startCount,
        endCount,
        deltaPerCycle: (endCount - startCount) / spanCycles,
        monotonicNonDecreasing,
      });
    }
  }

  const rssFirstToLastBytes = last.rssBytes - snapshots[0].rssBytes;
  const leaked =
    leakingOwners.length > 0 ||
    heapGrowthBytes > maxHeapGrowthBytes ||
    rssFirstToLastBytes > maxRssGrowthBytes;

  return {
    cycles: snapshots.length,
    steadyHeapBytes,
    peakHeapBytes,
    steadyRssBytes,
    peakRssBytes,
    heapGrowthBytes,
    rssGrowthBytes,
    rssFirstToLastBytes,
    leakingOwners,
    leaked,
  };
}

/**
 * Evaluate the PF16 budget for an analysis. `pssBytes` (summed over the browser process tree at the
 * last cycle) is optional: when absent the PSS check is reported as NOT_MEASURED and does not gate.
 */
export function evaluatePf16Budget(
  analysis: LeakAnalysisResult,
  options: { pssBytes?: number | null } = {},
): Pf16BudgetResult {
  const pss = options.pssBytes ?? null;
  const checks: Pf16BudgetCheck[] = [
    {
      metric: "rssGrowthBytes",
      value: analysis.rssFirstToLastBytes,
      limit: PF16_BUDGET.maxRssGrowthBytes,
      optional: false,
      status: analysis.cycles > 0 && analysis.rssFirstToLastBytes <= PF16_BUDGET.maxRssGrowthBytes ? "PASS" : "OPEN",
    },
    {
      metric: "heapGrowthBytes",
      value: analysis.heapGrowthBytes,
      limit: PF16_BUDGET.maxHeapGrowthBytes,
      optional: false,
      status: analysis.cycles > 0 && analysis.heapGrowthBytes <= PF16_BUDGET.maxHeapGrowthBytes ? "PASS" : "OPEN",
    },
    {
      metric: "leakOwners",
      value: analysis.leakingOwners.length,
      limit: 0,
      optional: false,
      status: analysis.cycles > 0 && analysis.leakingOwners.length === 0 ? "PASS" : "OPEN",
    },
    {
      metric: "pssBytes",
      value: pss,
      limit: PF16_BUDGET.maxPssBytes,
      optional: true,
      status: pss === null ? "NOT_MEASURED" : pss <= PF16_BUDGET.maxPssBytes ? "PASS" : "OPEN",
    },
  ];
  const openReasons = checks
    .filter((check) => check.status === "OPEN")
    .map((check) => `${check.metric}=${check.value} exceeds ${check.limit}`);
  return { status: openReasons.length === 0 ? "PASS" : "OPEN", checks, openReasons };
}
