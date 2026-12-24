import { describe, expect, test } from "vitest";
import { K07_THRESHOLDS, evaluateK07Interaction, evaluateMissedFrameRatio } from "./k07Budget.ts";

describe("PF12 K07 interaction budget evaluator", () => {
  test("passes when visibleFrame, draw, and command p95 meet K07 thresholds", () => {
    const result = evaluateK07Interaction({
      interaction: "pan",
      elementCount: 500,
      viewport: { width: 1440, height: 900 },
      visibleFrameMs: Array.from({ length: 40 }, (_, i) => 6 + (i % 5) * 1.2),
      commitToPaintMs: Array.from({ length: 40 }, (_, i) => 2 + (i % 5) * 1.5),
      frameIntervalsMs: Array.from({ length: 40 }, () => 16.7),
      vsyncPeriodMs: 16.67,
      drawMs: Array.from({ length: 40 }, (_, i) => 4 + (i % 5) * 1.0),
      commandMs: Array.from({ length: 40 }, (_, i) => 0.4 + (i % 4) * 0.2),
    });

    expect(result.status).toBe("PASS");
    expect(result.visibleFrame.status).toBe("PASS");
    expect(result.draw.status).toBe("PASS");
    expect(result.command.status).toBe("PASS");
    expect(result.visibleFrame.summary.p95).toBeLessThanOrEqual(
      K07_THRESHOLDS.visibleFrameP95Ms,
    );
    expect(result.commitToPaint.status).toBe("PASS");
    expect(result.missedFrame.status).toBe("PASS");
    expect(result.openReasons).toEqual([]);
  });

  test("visibleFrame (vsync-floored) is informational: it cannot gate on its own", () => {
    const result = evaluateK07Interaction({
      interaction: "pan",
      elementCount: 500,
      viewport: { width: 1440, height: 900 },
      visibleFrameMs: Array.from({ length: 32 }, () => 17.4),
      commitToPaintMs: Array.from({ length: 32 }, () => 0.8),
      frameIntervalsMs: Array.from({ length: 32 }, () => 16.7),
      vsyncPeriodMs: 16.67,
      drawMs: [],
      commandMs: [],
    });
    expect(result.visibleFrame.status).toBe("OPEN");
    expect(result.commitToPaint.status).toBe("PASS");
    expect(result.missedFrame.status).toBe("PASS");
    expect(result.gatingStatus).toBe("PASS");
    expect(result.status).toBe("OPEN");
    // draw/command have no samples (pan does no draw): those stay OPEN exactly as before.
    expect(result.openReasons.some((r) => r.startsWith("visibleFrameMs"))).toBe(false);
  });

  test("missedFrameRatio: late frames above the ratio keep the gate OPEN, jitter does not", () => {
    const vsync = 16.67;
    const jitter = Array.from({ length: 40 }, (_, i) => vsync + (i % 3) * 0.4);
    expect(evaluateMissedFrameRatio(jitter, vsync).status).toBe("PASS");
    const withMisses = [...Array.from({ length: 34 }, () => vsync), ...Array.from({ length: 6 }, () => 40)];
    const check = evaluateMissedFrameRatio(withMisses, vsync);
    expect(check.missed).toBe(6);
    expect(check.ratio).toBeCloseTo(0.15, 5);
    expect(check.status).toBe("OPEN");
    expect(evaluateMissedFrameRatio([], vsync).status).toBe("OPEN");
  });

  test("negative test: unmet p95 keeps status OPEN even when mean and p50 are well within budget", () => {
    // 18 fast samples (~5ms) + 2 tail spikes (42ms) => p50=5ms, mean=8.7ms (<16.7ms),
    // but p95=42ms (>16.7ms) MUST keep gate OPEN.
    const visibleFrameMs = [...Array.from({ length: 18 }, () => 5.0), 42.0, 44.0];
    const drawMs = [...Array.from({ length: 18 }, () => 3.5), 18.0, 21.0];
    const commandMs = Array.from({ length: 20 }, () => 2.0);

    const result = evaluateK07Interaction({
      interaction: "drag",
      elementCount: 500,
      viewport: { width: 1440, height: 900 },
      visibleFrameMs,
      commitToPaintMs: visibleFrameMs,
      frameIntervalsMs: Array.from({ length: 20 }, () => 16.7),
      vsyncPeriodMs: 16.67,
      drawMs,
      commandMs,
    });

    expect(result.visibleFrame.summary.p50).toBeLessThan(10);
    expect(result.visibleFrame.summary.mean).toBeLessThan(
      K07_THRESHOLDS.visibleFrameP95Ms,
    );
    expect(result.visibleFrame.summary.p95).toBeGreaterThan(
      K07_THRESHOLDS.visibleFrameP95Ms,
    );
    expect(result.visibleFrame.status).toBe("OPEN");
    expect(result.commitToPaint.status).toBe("OPEN");
    expect(result.draw.status).toBe("OPEN");
    expect(result.command.status).toBe("PASS");
    expect(result.status).toBe("OPEN");
    expect(result.gatingStatus).toBe("OPEN");
    expect(result.openReasons.length).toBe(2);
  });
});
