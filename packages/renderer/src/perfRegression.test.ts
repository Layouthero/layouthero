import { describe, expect, test } from "vitest";
import { comparePerformance, freezePerfLimits, type PerfReport } from "./perfRegression.ts";

const base: PerfReport = {
  hardwareClass: "desktop-i5-7400-4c-24g-linux-x64",
  browserVersion: "Chromium/160",
  suiteId: "pf25-digest-v1",
  stages: { digest: 4, json: 6 },
};

describe("PF25 performance regression", () => {
  test("a slowed stage fails the frozen limit and names that stage", () => {
    const limits = freezePerfLimits(base, 1.5);
    expect(limits.stages.digest).toBe(6);
    expect(limits.stages.json).toBe(9);
    const slowed: PerfReport = {
      ...base,
      stages: { digest: 4.2, json: 40 },
    };
    expect(comparePerformance(limits, slowed)).toEqual({
      verdict: "fail",
      stage: "json",
      limitMs: 9,
      actualMs: 40,
    });
  });

  test("a different machine profile is incomparable rather than a failure", () => {
    const limits = freezePerfLimits(base);
    const otherMachine: PerfReport = {
      ...base,
      hardwareClass: "unregistered-laptop-x",
      stages: { digest: 100, json: 100 },
    };
    expect(comparePerformance(limits, otherMachine)).toEqual({
      verdict: "incomparable",
      reason: "hardware_class",
    });
    const otherBrowser: PerfReport = { ...base, browserVersion: "Safari/18" };
    expect(comparePerformance(limits, otherBrowser).verdict).toBe("incomparable");
  });
});
