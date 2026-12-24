export type K12MetricName =
  | "coldStartMs"
  | "warmStartMs"
  | "steadyRssBytes"
  | "peakRssBytes"
  | "steadyHeapBytes"
  | "exportPngMs";

export const K12_METRIC_NAMES: readonly K12MetricName[] = [
  "coldStartMs",
  "warmStartMs",
  "steadyRssBytes",
  "peakRssBytes",
  "steadyHeapBytes",
  "exportPngMs",
];

export type K12LimitSpec = Partial<Record<K12MetricName, number | null>>;

export type K12Measurements = Partial<Record<K12MetricName, number | null>>;

export interface K12HardwareBudgetProfile {
  hardwareClass: string;
  cpu: string;
  ramMb: number;
  nodeVersion: string;
  browserVersion?: string;
  limits: K12LimitSpec;
}

export interface K12BudgetDocument {
  schemaVersion: string;
  budgetVersion: string;
  profiles: Record<string, K12HardwareBudgetProfile>;
}

export type K12MetricRating = "pass" | "fail" | "unassessed";
export type K12OverallRating = "pass" | "fail" | "unassessed";

export interface K12MetricEvaluation {
  metric: K12MetricName;
  limit: number | null;
  measured: number | null;
  rating: K12MetricRating;
  reason?: string;
}

export interface K12BudgetEvaluation {
  budgetVersion: string;
  hardwareClass: string;
  overall: K12OverallRating;
  rated: boolean;
  reason?: string;
  metrics: Record<K12MetricName, K12MetricEvaluation>;
}

function unassessedMetrics(
  measurements: K12Measurements,
  reason: string,
): Record<K12MetricName, K12MetricEvaluation> {
  const out = {} as Record<K12MetricName, K12MetricEvaluation>;
  for (const metric of K12_METRIC_NAMES) {
    const rawMeasured = measurements[metric];
    out[metric] = {
      metric,
      limit: null,
      measured:
        typeof rawMeasured === "number" && Number.isFinite(rawMeasured)
          ? rawMeasured
          : null,
      rating: "unassessed",
      reason,
    };
  }
  return out;
}

export function evaluateK12Budget(
  budget: K12BudgetDocument,
  hardwareClass: string | null | undefined,
  measurements: K12Measurements,
): K12BudgetEvaluation {
  const classKey = (hardwareClass ?? "").trim();
  const profile = classKey ? budget.profiles[classKey] : undefined;
  if (!profile) {
    const reason = "missing_hardware_class";
    return {
      budgetVersion: budget.budgetVersion,
      hardwareClass: classKey || "<none>",
      overall: "unassessed",
      rated: false,
      reason,
      metrics: unassessedMetrics(measurements, reason),
    };
  }

  const metrics = {} as Record<K12MetricName, K12MetricEvaluation>;
  let hasFail = false;
  let hasPass = false;
  let hasMissingLimit = false;
  let hasUnassessed = false;

  for (const metric of K12_METRIC_NAMES) {
    const rawLimit = profile.limits[metric];
    const rawMeasured = measurements[metric];
    const limit =
      typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0
        ? rawLimit
        : null;
    const measured =
      typeof rawMeasured === "number" && Number.isFinite(rawMeasured)
        ? rawMeasured
        : null;

    if (limit === null) {
      hasMissingLimit = true;
      hasUnassessed = true;
      metrics[metric] = {
        metric,
        limit: null,
        measured,
        rating: "unassessed",
        reason: "missing_limit",
      };
    } else if (measured === null) {
      hasUnassessed = true;
      metrics[metric] = {
        metric,
        limit,
        measured: null,
        rating: "unassessed",
        reason: "missing_measurement",
      };
    } else if (measured <= limit) {
      hasPass = true;
      metrics[metric] = {
        metric,
        limit,
        measured,
        rating: "pass",
      };
    } else {
      hasFail = true;
      metrics[metric] = {
        metric,
        limit,
        measured,
        rating: "fail",
      };
    }
  }

  if (hasFail) {
    return {
      budgetVersion: budget.budgetVersion,
      hardwareClass: classKey,
      overall: "fail",
      rated: true,
      metrics,
    };
  }

  if (!hasPass || hasMissingLimit || hasUnassessed) {
    return {
      budgetVersion: budget.budgetVersion,
      hardwareClass: classKey,
      overall: "unassessed",
      rated: false,
      reason: hasMissingLimit ? "missing_limit" : "missing_measurement",
      metrics,
    };
  }

  return {
    budgetVersion: budget.budgetVersion,
    hardwareClass: classKey,
    overall: "pass",
    rated: true,
    metrics,
  };
}
