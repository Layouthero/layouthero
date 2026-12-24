export type K07InteractionKind = "pan" | "zoom" | "drag";

export type K07GateStatus = "PASS" | "OPEN";

export const K07_THRESHOLDS = {
  visibleFrameP95Ms: 16.7,
  drawP95Ms: 12.0,
  commandP95Ms: 100.0,
  /** Owner decision 2026-12-21: gating pair. The 16.7 ms budget itself is unchanged. */
  commitToPaintP95Ms: 16.7,
  /** Share of rAF intervals longer than `missedFrameFactor` x the vsync period. */
  missedFrameRatioMax: 0.05,
  missedFrameFactor: 1.5,
} as const;

export interface LatencySummary {
  n: number;
  min: number;
  mean: number;
  p50: number;
  p95: number;
  max: number;
}

export interface K07MetricCheck {
  metric: "visibleFrameMs" | "commitToPaintMs" | "drawMs" | "commandMs";
  comparator: "<=" | "<";
  thresholdMs: number;
  summary: LatencySummary;
  status: K07GateStatus;
}

export interface K07MissedFrameCheck {
  metric: "missedFrameRatio";
  thresholdRatio: number;
  /** A frame counts as missed when its interval exceeds `factor` x `vsyncPeriodMs`. */
  factor: number;
  vsyncPeriodMs: number;
  intervals: number;
  missed: number;
  ratio: number;
  status: K07GateStatus;
}

export interface K07InteractionEvaluation {
  interaction: K07InteractionKind;
  elementCount: number;
  viewport: { width: number; height: number };
  /** Informational only since 2026-12-21: floored by the vsync period, never gates `status`. */
  visibleFrame: K07MetricCheck;
  /** Gating: input event -> end of the last putImageData of that frame. */
  commitToPaint: K07MetricCheck;
  /** Gating: share of late rAF intervals during the gesture. */
  missedFrame: K07MissedFrameCheck;
  draw: K07MetricCheck;
  command: K07MetricCheck;
  /** PASS only when every check passes, including draw/command (OPEN when those have no samples). */
  status: K07GateStatus;
  /** PASS when the two owner-gating metrics (commitToPaint, missedFrame) pass. Reported next to `status`. */
  gatingStatus: K07GateStatus;
  openReasons: string[];
}

export function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1),
  );
  return sorted[index];
}

export function summarizeLatencySamples(samples: readonly number[]): LatencySummary {
  if (samples.length === 0) {
    return { n: 0, min: 0, mean: 0, p50: 0, p95: 0, max: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    n: sorted.length,
    min: sorted[0],
    mean: sum / sorted.length,
    p50: percentileSorted(sorted, 0.5),
    p95: percentileSorted(sorted, 0.95),
    max: sorted[sorted.length - 1],
  };
}

export function evaluateK07Metric(
  metric: K07MetricCheck["metric"],
  samples: readonly number[],
  thresholdMs: number,
  comparator: "<=" | "<" = "<=",
): K07MetricCheck {
  const summary = summarizeLatencySamples(samples);
  const passes =
    summary.n > 0 &&
    (comparator === "<" ? summary.p95 < thresholdMs : summary.p95 <= thresholdMs);
  return {
    metric,
    comparator,
    thresholdMs,
    summary,
    status: passes ? "PASS" : "OPEN",
  };
}

export function evaluateMissedFrameRatio(
  frameIntervalsMs: readonly number[],
  vsyncPeriodMs: number,
  thresholdRatio: number = K07_THRESHOLDS.missedFrameRatioMax,
  factor: number = K07_THRESHOLDS.missedFrameFactor,
): K07MissedFrameCheck {
  const intervals = frameIntervalsMs.length;
  const missed = frameIntervalsMs.filter((ms) => ms > factor * vsyncPeriodMs).length;
  const ratio = intervals === 0 ? 0 : missed / intervals;
  return {
    metric: "missedFrameRatio",
    thresholdRatio,
    factor,
    vsyncPeriodMs,
    intervals,
    missed,
    ratio,
    status: intervals > 0 && vsyncPeriodMs > 0 && ratio <= thresholdRatio ? "PASS" : "OPEN",
  };
}

export function evaluateK07Interaction(input: {
  interaction: K07InteractionKind;
  elementCount: number;
  viewport: { width: number; height: number };
  visibleFrameMs: readonly number[];
  commitToPaintMs: readonly number[];
  frameIntervalsMs: readonly number[];
  vsyncPeriodMs: number;
  drawMs: readonly number[];
  commandMs: readonly number[];
}): K07InteractionEvaluation {
  const visibleFrame = evaluateK07Metric(
    "visibleFrameMs",
    input.visibleFrameMs,
    K07_THRESHOLDS.visibleFrameP95Ms,
    "<=",
  );
  const commitToPaint = evaluateK07Metric(
    "commitToPaintMs",
    input.commitToPaintMs,
    K07_THRESHOLDS.commitToPaintP95Ms,
    "<=",
  );
  const missedFrame = evaluateMissedFrameRatio(input.frameIntervalsMs, input.vsyncPeriodMs);
  const draw = evaluateK07Metric(
    "drawMs",
    input.drawMs,
    K07_THRESHOLDS.drawP95Ms,
    "<=",
  );
  const command = evaluateK07Metric(
    "commandMs",
    input.commandMs,
    K07_THRESHOLDS.commandP95Ms,
    "<",
  );

  // visibleFrame is reported but does not gate (owner decision 2026-12-21).
  const checks = [commitToPaint, draw, command];
  const openReasons = checks
    .filter((check) => check.status === "OPEN")
    .map(
      (check) =>
        `${check.metric} p95=${check.summary.p95.toFixed(2)}ms (mean=${check.summary.mean.toFixed(2)}ms, p50=${check.summary.p50.toFixed(2)}ms) fails ${check.comparator} ${check.thresholdMs}ms`,
    );
  if (missedFrame.status === "OPEN") {
    openReasons.push(
      `missedFrameRatio=${(missedFrame.ratio * 100).toFixed(1)}% (${missedFrame.missed}/${missedFrame.intervals} intervals > ${missedFrame.factor}x${missedFrame.vsyncPeriodMs.toFixed(2)}ms) fails <= ${(missedFrame.thresholdRatio * 100).toFixed(1)}%`,
    );
  }

  return {
    interaction: input.interaction,
    elementCount: input.elementCount,
    viewport: input.viewport,
    visibleFrame,
    commitToPaint,
    missedFrame,
    draw,
    command,
    status: openReasons.length === 0 ? "PASS" : "OPEN",
    gatingStatus: commitToPaint.status === "PASS" && missedFrame.status === "PASS" ? "PASS" : "OPEN",
    openReasons,
  };
}
