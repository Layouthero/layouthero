import { describe, expect, it } from "vitest";
import { draggedRadius, radiiWith, roundingHandles, type Corner } from "./cornerRounding.ts";

const box = { x: 100, y: 100, width: 200, height: 120, rotation: 0 };

describe("the round handles", () => {
  it("stand at the radius of each corner, away from the size handles while it is square, and never past the middle", () => {
    expect(roundingHandles(200, 120, 1, [0, 30, 60, 500]).map(({ x, y }) => [x, y])).toEqual([[14, 14], [170, 30], [140, 60], [60, 60]]);
    expect(roundingHandles(200, 120, 0.5, [40, 0, 0, 0])).toEqual([]);
    expect(roundingHandles(200, 120, 2, [40, 40, 40, 40])[0]).toEqual({ corner: 0, x: 80, y: 80 });
  });

  it("a drag towards the middle rounds each corner, a drag outwards makes it square, and half of the shorter side is the end", () => {
    const start = { x: 0, y: 0 };
    const inwards: Array<[Corner, number, number]> = [[0, 20, 20], [1, -20, 20], [2, -20, -20], [3, 20, -20]];
    for (const [corner, x, y] of inwards) {
      expect(draggedRadius(box, corner, 10, start, { x, y })).toBe(30);
      expect(draggedRadius(box, corner, 10, start, { x: -x, y: -y })).toBe(0);
      expect(draggedRadius(box, corner, 10, start, { x: x * 50, y: y * 50 })).toBe(60);
    }
  });

  it("follows the pointer on a turned layer", () => {
    // Turned by 90°: what goes right on the page goes up inside the layer.
    const at = draggedRadius({ ...box, rotation: 90 }, 0, 10, { x: 200, y: 160 }, { x: 180, y: 180 });
    expect(at).toBe(30);
  });

  it("changes all corners, or one alone", () => {
    expect(radiiWith([1, 2, 3, 4], 2, 9, false)).toEqual([9, 9, 9, 9]);
    expect(radiiWith([1, 2, 3, 4], 2, 9, true)).toEqual([1, 2, 9, 4]);
  });
});
