export type ScreenReaderTargetId = "voiceover-safari" | "nvda-firefox" | "chromium-a11y-tree";

export type ScreenReaderMeasurementStatus = "PASS" | "FAIL" | "NOT_MEASURED";

export interface ScreenReaderPlatformCheck {
  id: ScreenReaderTargetId;
  platform: string;
  browser: string;
  assistiveTech: string;
  status: ScreenReaderMeasurementStatus;
  reason: string;
  spokenSequence?: readonly string[];
}

export interface Go05ReadinessResult {
  gate: "CLOSED" | "OPEN";
  overall: "PASS" | "FAIL" | "NOT_MEASURED";
  automatedChromiumStatus: ScreenReaderMeasurementStatus;
  requiredHumanTargets: readonly ScreenReaderPlatformCheck[];
  openReasons: readonly string[];
}

/**
 * Evaluates GO05 (K10 screen reader) readiness.
 * Negative-test invariant: an unavailable device or screen reader is strictly
 * "NOT_MEASURED" and leaves the GO05 gate OPEN — never a pass.
 */
export function evaluateGo05Readiness(
  checks: readonly ScreenReaderPlatformCheck[],
): Go05ReadinessResult {
  const byId = new Map(checks.map((check) => [check.id, check]));
  const voiceover = byId.get("voiceover-safari") ?? {
    id: "voiceover-safari" as const,
    platform: "macOS/iOS",
    browser: "Safari",
    assistiveTech: "VoiceOver",
    status: "NOT_MEASURED" as const,
    reason: "An Apple device with Safari and VoiceOver is not available in this environment.",
  };
  const nvda = byId.get("nvda-firefox") ?? {
    id: "nvda-firefox" as const,
    platform: "Windows",
    browser: "Firefox",
    assistiveTech: "NVDA",
    status: "NOT_MEASURED" as const,
    reason: "A Windows environment with Firefox and NVDA is not available in this environment.",
  };
  const chromium = byId.get("chromium-a11y-tree");

  const requiredHumanTargets = [voiceover, nvda];
  const openReasons: string[] = [];

  for (const target of requiredHumanTargets) {
    if (target.status !== "PASS") {
      openReasons.push(
        `${target.assistiveTech} (${target.browser} / ${target.platform}): ${target.status} — ${target.reason}`,
      );
    }
  }

  const anyFail =
    requiredHumanTargets.some((item) => item.status === "FAIL") ||
    chromium?.status === "FAIL";
  if (anyFail) {
    return {
      gate: "OPEN",
      overall: "FAIL",
      automatedChromiumStatus: chromium?.status ?? "NOT_MEASURED",
      requiredHumanTargets,
      openReasons,
    };
  }

  if (requiredHumanTargets.some((item) => item.status === "NOT_MEASURED")) {
    return {
      gate: "OPEN",
      overall: "NOT_MEASURED",
      automatedChromiumStatus: chromium?.status ?? "NOT_MEASURED",
      requiredHumanTargets,
      openReasons,
    };
  }

  return {
    gate: "CLOSED",
    overall: "PASS",
    automatedChromiumStatus: chromium?.status ?? "NOT_MEASURED",
    requiredHumanTargets,
    openReasons: [],
  };
}
