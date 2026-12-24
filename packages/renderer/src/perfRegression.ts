/**
 * PF25 — performance regression gate.
 *
 * A candidate is comparable only when the hardware class, browser version and
 * suite id match the frozen limits. A stage over its limit fails and names
 * that stage. A different machine profile is incomparable, not a failure.
 */

export interface PerfIdentity {
  hardwareClass: string;
  browserVersion: string;
  suiteId: string;
}

export interface PerfReport extends PerfIdentity {
  stages: Record<string, number>;
}

export interface PerfLimits extends PerfIdentity {
  stages: Record<string, number>;
}

export type PerfDecision =
  | { verdict: "pass"; stages: string[] }
  | { verdict: "fail"; stage: string; limitMs: number; actualMs: number }
  | { verdict: "incomparable"; reason: string };

export function freezePerfLimits(report: PerfReport, factor = 1.5): PerfLimits {
  const stages: Record<string, number> = {};
  for (const [name, value] of Object.entries(report.stages)) {
    stages[name] = Math.ceil(value * factor * 1000) / 1000;
  }
  return {
    hardwareClass: report.hardwareClass,
    browserVersion: report.browserVersion,
    suiteId: report.suiteId,
    stages,
  };
}

export function comparePerformance(limits: PerfLimits, candidate: PerfReport): PerfDecision {
  if (limits.hardwareClass !== candidate.hardwareClass) {
    return { verdict: "incomparable", reason: "hardware_class" };
  }
  if (limits.browserVersion !== candidate.browserVersion) {
    return { verdict: "incomparable", reason: "browser_version" };
  }
  if (limits.suiteId !== candidate.suiteId) {
    return { verdict: "incomparable", reason: "suite" };
  }
  const names = Object.keys(limits.stages).sort();
  for (const stage of names) {
    const limitMs = limits.stages[stage];
    const actualMs = candidate.stages[stage];
    if (typeof limitMs !== "number" || typeof actualMs !== "number" || !Number.isFinite(actualMs)) {
      return { verdict: "incomparable", reason: `missing_stage:${stage}` };
    }
    if (actualMs > limitMs) {
      return { verdict: "fail", stage, limitMs, actualMs };
    }
  }
  return { verdict: "pass", stages: names };
}
