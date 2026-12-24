// P2-B-02: the boxes that Shift and Alt give while a layer is drawn or resized.
import { describe, expect, it } from "vitest";
import { drawnRect, resizedFromCentre, withProportions } from "./resizeRect.ts";

const draft = (x1: number, y1: number, over: { square?: boolean; centred?: boolean } = {}) => ({ x0: 100, y0: 100, x1, y1, square: false, centred: false, ...over });
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("the box of a drag", () => {
  it("goes from the start to the pointer, in every direction", () => {
    expect(drawnRect(draft(160, 130))).toEqual(box(100, 100, 60, 30));
    expect(drawnRect(draft(40, 70))).toEqual(box(40, 70, 60, 30));
    expect(drawnRect(draft(100, 130))).toBeNull();
  });

  it("Shift takes the longer side for both, on the side of the pointer", () => {
    expect(drawnRect(draft(160, 130, { square: true }))).toEqual(box(100, 100, 60, 60));
    expect(drawnRect(draft(80, 40, { square: true }))).toEqual(box(40, 40, 60, 60));
    expect(drawnRect(draft(100, 60, { square: true }))).toEqual(box(100, 60, 40, 40));
  });

  it("Alt puts the centre at the start, also together with Shift", () => {
    expect(drawnRect(draft(130, 110, { centred: true }))).toEqual(box(70, 90, 60, 20));
    expect(drawnRect(draft(70, 90, { centred: true }))).toEqual(box(70, 90, 60, 20));
    expect(drawnRect(draft(130, 110, { square: true, centred: true }))).toEqual(box(70, 70, 60, 60));
  });
});

describe("a resize with Alt", () => {
  const start = box(100, 100, 80, 40);
  it("changes the other side by the same amount", () => {
    expect(resizedFromCentre(start, box(100, 100, 100, 40))).toEqual(box(80, 100, 120, 40));
    expect(resizedFromCentre(start, box(90, 90, 90, 50))).toEqual(box(90, 90, 100, 60));
  });
  it("stops at one pixel in the middle", () => {
    expect(resizedFromCentre(start, box(100, 100, 10, 40))).toEqual(box(139.5, 100, 1, 40));
  });
});

describe("a snapped corner that keeps the proportions", () => {
  const start = box(100, 100, 80, 40);
  const guide = (axis: "x" | "y") => ({ axis, value: 0, from: 0, to: 1 });

  it("takes the height from the width that snapped, and keeps only that guide", () => {
    const kept = withProportions(start, { rect: box(100, 100, 120, 57), guides: [guide("x"), guide("y")] }, "se", false);
    expect(kept.rect).toEqual(box(100, 100, 120, 60));
    expect(kept.guides).toEqual([guide("x")]);
  });

  it("takes the width from the height that snapped", () => {
    expect(withProportions(start, { rect: box(100, 100, 121, 60), guides: [guide("y")] }, "se", false).rect).toEqual(box(100, 100, 120, 60));
  });

  it("leaves the opposite corner where it was", () => {
    expect(withProportions(start, { rect: box(60, 85, 120, 55), guides: [guide("x")] }, "nw", false).rect).toEqual(box(60, 80, 120, 60));
  });

  it("gives whole pixels when the canvas snaps to pixels, and leaves a side handle alone", () => {
    expect(withProportions(start, { rect: box(100, 100, 121, 60), guides: [] }, "se", true).rect).toEqual(box(100, 100, 121, 61));
    const side = { rect: box(100, 100, 121, 40), guides: [guide("x")] };
    expect(withProportions(start, side, "e", true)).toBe(side);
  });
});
