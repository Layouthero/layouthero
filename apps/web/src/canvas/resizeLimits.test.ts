import { describe, expect, it } from "vitest";
import { computeResizedRect, heldAtLimits, resizedFromCentre, resizeTurnedRect } from "./resizeRect.ts";
import type { SnapHandle } from "./snap.ts";
import { centreOf, turnPoint } from "./turnedBox.ts";
import type { Rect } from "./types.ts";

const start: Rect = { x: 100, y: 50, width: 80, height: 40 };
const limits = { min: [30, 20] as const, max: [100, 60] as const };
const corner = (rect: Rect, rotation: number, fx: number, fy: number) => turnPoint({ x: rect.x + fx * rect.width, y: rect.y + fy * rect.height }, centreOf(rect), rotation);

describe("a handle stops at the smallest and largest size", () => {
  const cases: [SnapHandle, number, number][] = [["nw", 1, 1], ["n", 0, 1], ["ne", 0, 1], ["e", 0, 0], ["se", 0, 0], ["s", 0, 0], ["sw", 1, 0], ["w", 1, 0]];
  for (const [handle, fx, fy] of cases) {
    for (const rotation of [0, 30, 215]) {
      for (const out of [500, -500]) {
        it(`${handle}, turned by ${rotation}, ${out > 0 ? "out" : "in"}: the other side stays`, () => {
          const way = { x: handle.includes("w") ? -out : out, y: handle.includes("n") ? -out : out };
          const drag = turnPoint(way, { x: 0, y: 0 }, rotation);
          const asked = rotation === 0 ? computeResizedRect(start, handle, drag.x, drag.y, false) : resizeTurnedRect(start, rotation, handle, drag.x, drag.y, false, false);
          const rect = heldAtLimits(start, asked, rotation, limits, false);
          expect(rect.width).toBe(/[ew]/.test(handle) ? (out > 0 ? 100 : 30) : 80);
          expect(rect.height).toBe(/[ns]/.test(handle) ? (out > 0 ? 60 : 20) : 40);
          const [was, is] = [corner(start, rotation, fx, fy), corner(rect, rotation, fx, fy)];
          expect(is.x).toBeCloseTo(was.x, 1);
          expect(is.y).toBeCloseTo(was.y, 1);
        });
      }
    }
  }

  it("a drag within the limits is left as it is", () => {
    const asked = computeResizedRect(start, "nw", -10, -5, false);
    expect(heldAtLimits(start, asked, 0, limits, false)).toBe(asked);
  });

  it("with kept proportions both sides stop together", () => {
    const asked = computeResizedRect(start, "nw", -400, -200, true);
    expect(heldAtLimits(start, asked, 0, limits, true)).toEqual({ x: 80, y: 40, width: 100, height: 50 });
  });

  it("from the centre, the centre stays", () => {
    const asked = resizedFromCentre(start, computeResizedRect(start, "se", 300, 300, false));
    expect(heldAtLimits(start, asked, 0, limits, false)).toEqual({ x: 90, y: 40, width: 100, height: 60 });
  });
});
