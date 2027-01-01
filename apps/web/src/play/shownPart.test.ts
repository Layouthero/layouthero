import { describe, expect, it } from "vitest";
import { shownPart, uprightBox } from "./shownPart.ts";

const window = { x: 0, y: 0, width: 200, height: 100 };

describe("the part of a layer that is seen", () => {
  it("is the box itself when nothing cuts it, turned or not", () => {
    const box = { x: 10, y: 10, width: 50, height: 20 };
    expect(shownPart(box, [window])).toBe(box);
    const turned = { x: 60, y: 40, width: 60, height: 20, rotation: 90 };
    expect(shownPart(turned, [window])).toBe(turned);
    expect(shownPart(box, [])).toBe(box);
  });

  it("ends where the frames around it end, the smallest of them all", () => {
    expect(shownPart({ x: 150, y: 10, width: 100, height: 20 }, [window])).toEqual({ x: 150, y: 10, width: 50, height: 20 });
    expect(shownPart({ x: 150, y: 10, width: 100, height: 20 }, [window, { x: 0, y: 0, width: 180, height: 15 }])).toEqual({ x: 150, y: 10, width: 30, height: 5 });
  });

  it("is nothing when no frame shows any of it", () => {
    expect(shownPart({ x: 200, y: 10, width: 100, height: 20 }, [window])).toBeNull();
    expect(shownPart({ x: 10, y: 10, width: 0, height: 20 }, [window])).toBeNull();
  });

  it("measures a turned box, and a turned frame, as they are seen", () => {
    const upright = uprightBox({ x: 60, y: 40, width: 60, height: 20, rotation: 90 });
    expect([upright.x, upright.y, upright.width, upright.height].map((value) => Math.round(value * 1000) / 1000)).toEqual([80, 20, 20, 60]);
    // Upright it would reach past the edge; turned it does not.
    const standing = { x: -10, y: 40, width: 60, height: 20, rotation: 90 };
    expect(shownPart(standing, [window])).toBe(standing);
    // Cut, it is the upright box of what is left. Trigonometry leaves a tiny fraction in the width.
    const cut = shownPart({ x: -30, y: 40, width: 60, height: 20, rotation: 90 }, [window]);
    expect(cut?.x).toBeCloseTo(0);
    expect(cut?.y).toBeCloseTo(20);
    expect(cut?.width).toBeCloseTo(10);
    expect(cut?.height).toBeCloseTo(60);
    // A frame on its side shows what stands inside it.
    expect(shownPart({ x: 90, y: 5, width: 20, height: 90 }, [{ x: 50, y: 40, width: 100, height: 20, rotation: 90 }])).toEqual({ x: 90, y: 5, width: 20, height: 90 });
  });
});
