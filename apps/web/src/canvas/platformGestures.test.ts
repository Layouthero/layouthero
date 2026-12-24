import { describe, expect, it } from "vitest";
import { browserZoomShortcut, resolvePlatformWheel } from "./platformGestures.ts";

describe("PF24 platform gestures", () => {
  it("zooms once when a wheel and a gesturechange share a timestamp", () => {
    const wheel = resolvePlatformWheel(
      { platform: "linux", source: "wheel", deltaX: 0, deltaY: -80, ctrlKey: true, metaKey: false, timeMs: 50 },
      null,
    );
    expect(wheel.kind).toBe("pinch");
    if (wheel.kind !== "pinch") return;
    expect(wheel.factor).toBeGreaterThan(1);
    const again = resolvePlatformWheel(
      { platform: "linux", source: "gesturechange", deltaX: 0, deltaY: -80, ctrlKey: true, metaKey: false, timeMs: 50 },
      wheel.stamp,
    );
    expect(again.kind).toBe("ignore-duplicate");
    const pan = resolvePlatformWheel(
      { platform: "macos", source: "wheel", deltaX: 12, deltaY: 4, ctrlKey: false, metaKey: false, timeMs: 80 },
      wheel.stamp,
    );
    expect(pan).toMatchObject({ kind: "pan", dx: 12, dy: 4 });
  });

  it("leaves browser zoom shortcuts alone", () => {
    expect(browserZoomShortcut("+", true, false)).toBe(true);
    expect(browserZoomShortcut("-", false, true)).toBe(true);
    expect(browserZoomShortcut("0", true, false)).toBe(true);
    expect(browserZoomShortcut("+", false, false)).toBe(false);
    expect(browserZoomShortcut("ArrowLeft", true, false)).toBe(false);
  });
});
