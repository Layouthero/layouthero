import { describe, expect, it } from "vitest";
import { closeUpOf, nextZoomStep } from "./camera.ts";

const walk = (from: number, direction: "in" | "out", steps: number) => Array.from({ length: steps }).reduce<number[]>((all) => [...all, nextZoomStep(all.at(-1)!, direction)], [from]).slice(1);

describe("the steps of the zoom", () => {
  it("from any zoom the next step is a round number, and 100 % is one of them", () => {
    expect(walk(0.62, "in", 5)).toEqual([2 / 3, 0.8, 1, 1.25, 1.5]);
    expect(walk(1.37, "out", 4)).toEqual([1.25, 1, 0.8, 2 / 3]);
  });

  it("passes 25, 50, 100, 200 and 400 % on the way in and on the way out", () => {
    for (const all of [walk(0.1, "in", 20), walk(8, "out", 20)]) expect(all).toEqual(expect.arrayContaining([0.25, 0.5, 1, 2, 4]));
  });

  it("a zoom that is a step already goes to the next one, also after rounding of the camera", () => {
    expect(nextZoomStep(1.0000001, "in")).toBe(1.25);
    expect(nextZoomStep(0.9999999, "out")).toBe(0.8);
  });
});

describe("the part of the page over an open panel", () => {
  const page = { x: 0, y: 0, width: 1280, height: 1080 };
  const least = { width: 560, height: 220 };

  it("shows a small layer with something around it, and does not leave the page for that", () => {
    expect(closeUpOf({ x: 400, y: 500, width: 200, height: 20 }, page, least)).toEqual({ x: 220, y: 400, width: 560, height: 220 });
    expect(closeUpOf({ x: 10, y: 1050, width: 200, height: 20 }, page, least)).toEqual({ x: 0, y: 860, width: 560, height: 220 });
  });

  it("shows a large layer as a whole, and a layer of a small page in the middle", () => {
    expect(closeUpOf(page, page, least)).toEqual(page);
    expect(closeUpOf({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 }, least)).toEqual({ x: -230, y: -60, width: 560, height: 220 });
  });
});
