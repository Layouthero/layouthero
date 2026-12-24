import { describe, expect, it } from "vitest";
import { overlayWidthPx } from "./OverlayLayer.tsx";
import { playScale } from "./usePlayView.ts";

describe("the size of the played frame (P1-B-12)", () => {
  const space = { width: 1120, height: 788 };

  it("fits the whole frame and never enlarges it", () => {
    expect(playScale({ width: 390, height: 844 }, space, null)).toEqual({ size: "fit", scale: 756 / 844 });
    expect(playScale({ width: 200, height: 100 }, space, null)).toEqual({ size: "fit", scale: 1 });
    expect(playScale({ width: 200, height: 100 }, space, "width").scale).toBe(1);
  });

  it("a frame that would be too small to read fits the width instead, unless the person chose", () => {
    const tall = { width: 1440, height: 4000 };
    expect(playScale(tall, space, null)).toEqual({ size: "width", scale: 1088 / 1440 });
    expect(playScale(tall, space, "fit")).toEqual({ size: "fit", scale: 756 / 4000 });
    expect(playScale(tall, space, "actual")).toEqual({ size: "actual", scale: 1 });
  });

  it("an overlay has the scale of the screen and stays inside the visible window", () => {
    const base = { width: 390, height: 4000 };
    expect(overlayWidthPx({ width: 300, height: 400 }, base, { scale: 0.5, width: 500, height: 700 })).toBeCloseTo(150);
    expect(overlayWidthPx({ width: 300, height: 1400 }, base, { scale: 1, width: 500, height: 700 })).toBeCloseTo(150);
  });
});
