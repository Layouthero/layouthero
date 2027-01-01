// V5-F07, A008: where the handles of a shape stand and what a drag or an arrow key makes of its values.
import { describe, expect, it } from "vitest";
import type { LayerShape } from "@layouthero/core";
import { draggedShape, nudgedShape, drawnHandles, shapeHandleSpots, type HandleDrag } from "./shapeHandles.ts";

const size = { width: 200, height: 100 };
const polygon: LayerShape = { kind: "polygon", sides: 5 };
const star: LayerShape = { kind: "star", points: 5, ratio: 0.5 };
const pie: LayerShape = { kind: "arc", start: 0, sweep: 270, inner: 0 };

const spots = (shape: LayerShape | null, inset = 10) => Object.fromEntries(shapeHandleSpots(shape, size, 1, inset).map(({ id, x, y }) => [id, [Math.round(x), Math.round(y)]]));
const drag = (to: [number, number], over: Partial<HandleDrag> = {}): HandleDrag => ({ from: { x: 0, y: 0 }, to: { x: to[0], y: to[1] }, size, zoom: 1, inset: 10, snap: false, ...over });

describe("handles of a shape", () => {
  it("stand inside the box, clear of the resize handles", () => {
    expect(spots(polygon)).toEqual({ sides: [190, 50], radius: [100, 10] });
    // The first inner corner of a five point star, at half the outer radius.
    expect(spots(star)).toEqual({ points: [190, 50], ratio: [129, 30], radius: [100, 10] });
    expect(spots(pie)).toEqual({ sweep: [100, 10], start: [190, 50], inner: [100, 50] });
  });

  it("are one for a plain ellipse, and no start where the ends meet", () => {
    expect(spots(null)).toEqual({ sweep: [190, 50] });
    expect(spots({ kind: "arc", start: 0, sweep: 360, inner: 0.5 })).toEqual({ sweep: [190, 50], inner: [50, 50] });
  });

  it("counts sides and points by eight px up or down, and keeps the limits", () => {
    expect(draggedShape(polygon, "sides", drag([0, -24]))).toEqual({ kind: "polygon", sides: 8 });
    expect(draggedShape(polygon, "sides", drag([0, 400]))).toEqual({ kind: "polygon", sides: 3 });
    expect(draggedShape(star, "points", drag([0, -4000]))).toEqual({ ...star, points: 60 });
  });

  it("reads the radius of the corners from how far down the handle is", () => {
    expect(draggedShape(polygon, "radius", drag([100, 34]))).toEqual({ ...polygon, radius: 24 });
    expect(draggedShape(polygon, "radius", drag([100, 34], { zoom: 2 }))).toEqual({ ...polygon, radius: 12 });
    expect(draggedShape(polygon, "radius", drag([100, 0]))).toEqual({ ...polygon, radius: 0 });
  });

  it("reads the ratio of a star along the first inner corner", () => {
    // Straight out to the outer radius in the direction of that corner.
    const outer = drag([100 + 100 * Math.cos(-0.3 * Math.PI), 50 + 50 * Math.sin(-0.3 * Math.PI)]);
    expect(draggedShape(star, "ratio", outer)).toEqual({ ...star, ratio: 1 });
    expect(draggedShape(star, "ratio", drag([100, 50]))).toEqual({ ...star, ratio: 0.01 });
  });

  it("turns the sweep round the ellipse, stops at a full turn and snaps to 15 degrees", () => {
    expect(draggedShape(pie, "sweep", drag([0, 50]))).toEqual({ ...pie, sweep: 180 });
    expect(draggedShape(pie, "sweep", drag([190, 53]))).toEqual({ ...pie, sweep: 360 });
    expect(draggedShape({ ...pie, sweep: 30 }, "sweep", drag([190, 47]))).toEqual({ ...pie, sweep: 1 });
    expect(draggedShape(pie, "sweep", drag([10, 55], { snap: true }))).toEqual({ ...pie, sweep: 180 });
  });

  it("turns the start and keeps the sweep", () => {
    expect(draggedShape(pie, "start", drag([100, 100]))).toEqual({ ...pie, start: 90 });
    expect(draggedShape(pie, "start", drag([100, 0]))).toEqual({ ...pie, start: -90 });
  });

  it("reads the hole from the distance to the middle", () => {
    expect(draggedShape(pie, "inner", drag([150, 50]))).toEqual({ ...pie, inner: 0.5 });
    expect(draggedShape(pie, "inner", drag([400, 50]))).toEqual({ ...pie, inner: 0.99 });
  });

  it("starts an arc from a plain ellipse", () => {
    expect(draggedShape(null, "sweep", drag([100, 100]))).toEqual({ kind: "arc", start: 0, sweep: 90, inner: 0 });
  });

  it("steps one value by a key, ten times or 15 degrees with Shift", () => {
    expect(nudgedShape(polygon, "sides", 1, false)).toEqual({ ...polygon, sides: 6 });
    expect(nudgedShape(polygon, "radius", 1, true)).toEqual({ ...polygon, radius: 10 });
    expect(nudgedShape(star, "ratio", -1, false)).toEqual({ ...star, ratio: 0.49 });
    expect(nudgedShape(pie, "sweep", 1, true)).toEqual({ ...pie, sweep: 285 });
    expect(nudgedShape(pie, "start", -1, false)).toEqual({ ...pie, start: -1 });
    expect(nudgedShape({ ...pie, sweep: 360, inner: 0.5 }, "sweep", 1, false)).toEqual({ ...pie, sweep: 360, inner: 0.5 });
  });
});

describe("the handles of a very thin arc", () => {
  it.each([
    ["a mouse", 14, 12, 14],
    ["a finger", 26, 22, 30],
  ])("are each reachable with %s", (_name, clear, reach, inset) => {
    for (const size of [{ width: 100, height: 100 }, { width: 220, height: 140 }]) {
      for (const start of [0, 137, -90]) {
        for (const [sweep, inner] of [[1, 0.99], [1, 0], [8, 0.95], [345, 0.99]] as const) {
          const spots = shapeHandleSpots({ kind: "arc", start, sweep, inner }, size, 1, inset);
          const drawn = drawnHandles(spots, size, clear, reach);
          for (const [i, a] of drawn.entries()) {
            expect(a.x >= 0 && a.x <= size.width && a.y >= 0 && a.y <= size.height, a.id).toBe(true);
            for (const b of drawn.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y), [a.id, b.id, start, sweep, inner].join(" ")).toBeGreaterThanOrEqual(reach);
          }
        }
      }
    }
  });
});
