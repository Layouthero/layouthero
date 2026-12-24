import { describe, expect, test } from "vitest";
import { evaluateK12Budget, type K12BudgetDocument } from "./k12Budget.ts";

const SAMPLE_BUDGET: K12BudgetDocument = {
  schemaVersion: "1.0.0",
  budgetVersion: "k12-v1",
  profiles: {
    "desktop-i5-7400-4c-24g-linux-x64": {
      hardwareClass: "desktop-i5-7400-4c-24g-linux-x64",
      cpu: "Intel Core i5-7400",
      ramMb: 23403,
      nodeVersion: "v22.23.5",
      limits: {
        coldStartMs: 2500,
        warmStartMs: 900,
        steadyRssBytes: 450 * 1024 * 1024,
        peakRssBytes: 600 * 1024 * 1024,
        steadyHeapBytes: 120 * 1024 * 1024,
        exportPngMs: 1200,
      },
    },
    "incomplete-class": {
      hardwareClass: "incomplete-class",
      cpu: "unknown",
      ramMb: 8192,
      nodeVersion: "v22.23.5",
      limits: {
        coldStartMs: 2500,
        warmStartMs: null,
      },
    },
  },
};

describe("PF15 K12 versioned limits", () => {
  test("passes when all measurements fit the matching hardware class limits", () => {
    const result = evaluateK12Budget(
      SAMPLE_BUDGET,
      "desktop-i5-7400-4c-24g-linux-x64",
      {
        coldStartMs: 1400,
        warmStartMs: 420,
        steadyRssBytes: 310 * 1024 * 1024,
        peakRssBytes: 410 * 1024 * 1024,
        steadyHeapBytes: 52 * 1024 * 1024,
        exportPngMs: 380,
      },
    );

    expect(result.rated).toBe(true);
    expect(result.overall).toBe("pass");
    expect(result.metrics.coldStartMs.rating).toBe("pass");
    expect(result.metrics.exportPngMs.rating).toBe("pass");
  });

  test("negative test: unknown hardware class or missing limit stays unassessed (never pass/fail)", () => {
    const missingClass = evaluateK12Budget(SAMPLE_BUDGET, "laptop-m9-unseen", {
      coldStartMs: 500,
      warmStartMs: 150,
    });
    expect(missingClass.rated).toBe(false);
    expect(missingClass.overall).toBe("unassessed");
    expect(missingClass.reason).toBe("missing_hardware_class");
    expect(missingClass.metrics.coldStartMs.rating).toBe("unassessed");

    const missingLimit = evaluateK12Budget(SAMPLE_BUDGET, "incomplete-class", {
      coldStartMs: 500,
      warmStartMs: 200,
      steadyRssBytes: 100 * 1024 * 1024,
      peakRssBytes: 120 * 1024 * 1024,
      steadyHeapBytes: 30 * 1024 * 1024,
      exportPngMs: 150,
    });
    expect(missingLimit.rated).toBe(false);
    expect(missingLimit.overall).toBe("unassessed");
    expect(missingLimit.reason).toBe("missing_limit");
    expect(missingLimit.metrics.warmStartMs.rating).toBe("unassessed");

    const missingMeasurement = evaluateK12Budget(
      SAMPLE_BUDGET,
      "desktop-i5-7400-4c-24g-linux-x64",
      { coldStartMs: 400 },
    );
    expect(missingMeasurement.rated).toBe(false);
    expect(missingMeasurement.overall).toBe("unassessed");
    expect(missingMeasurement.reason).toBe("missing_measurement");
    expect(missingMeasurement.metrics.warmStartMs.rating).toBe("unassessed");
    expect(missingMeasurement.metrics.coldStartMs.rating).toBe("pass");
  });
});
