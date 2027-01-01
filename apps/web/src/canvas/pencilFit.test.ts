// V5-F07 "Pencil": what a drawn stroke becomes.
import { describe, expect, it } from "vitest";
import type { CubicCurve, Vec2 } from "@layouthero/core";
import { PENCIL_CLOSE_RADIUS_PX, SMOOTHING_STEPS, fitStroke } from "./pencilFit.ts";
import { PATH_EDIT_LIMIT } from "./pathEdit.ts";

const circle = (radius: number, from: number, to: number, count: number, shake = 0): Vec2[] =>
  Array.from({ length: count }, (_, i) => {
    const a = from + ((to - from) * i) / (count - 1);
    const r = radius + (i % 2 === 0 ? shake : -shake);
    return { x: 200 + r * Math.cos(a), y: 200 + r * Math.sin(a) };
  });

const line = (from: Vec2, to: Vec2, count: number): Vec2[] =>
  Array.from({ length: count }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / (count - 1), y: from.y + ((to.y - from.y) * i) / (count - 1) }));

/** Points along the curves. */
const traced = (curves: readonly CubicCurve[], per = 40): Vec2[] =>
  curves.flatMap((c) =>
    Array.from({ length: per + 1 }, (_, i) => {
      const t = i / per;
      const u = 1 - t;
      const at = (k: "x" | "y") => u * u * u * c.p0[k] + 3 * u * u * t * c.c1[k] + 3 * u * t * t * c.c2[k] + t * t * t * c.p1[k];
      return { x: at("x"), y: at("y") };
    }),
  );

/** The furthest any sample lies from the curves. */
function furthest(samples: readonly Vec2[], curves: readonly CubicCurve[]): number {
  const drawn = traced(curves, 200);
  return Math.max(...samples.map((s) => Math.min(...drawn.map((p) => Math.hypot(p.x - s.x, p.y - s.y)))));
}

const chained = (curves: readonly CubicCurve[]): boolean => curves.every((c, i) => i === 0 || (c.p0.x === curves[i - 1]!.p1.x && c.p0.y === curves[i - 1]!.p1.y));

describe("pencil fitting", () => {
  it("makes a few curves of an arc, close to the drawn line, from its first to its last sample", () => {
    const samples = circle(100, 0, Math.PI, 200);
    const fitted = fitStroke(samples, { zoom: 1, smoothing: "medium" })!;
    expect(fitted.closed).toBe(false);
    expect(fitted.curves.length).toBeLessThanOrEqual(4);
    expect(chained(fitted.curves)).toBe(true);
    expect(fitted.curves[0]!.p0).toEqual(samples[0]);
    expect(fitted.curves.at(-1)!.p1).toEqual(samples.at(-1));
    expect(furthest(samples, fitted.curves)).toBeLessThan(3);
  });

  it("keeps a corner sharp", () => {
    const samples = [...line({ x: 0, y: 0 }, { x: 100, y: 0 }, 60), ...line({ x: 100, y: 0 }, { x: 100, y: 100 }, 60).slice(1)];
    const fitted = fitStroke(samples, { zoom: 1, smoothing: "medium" })!;
    expect(fitted.curves).toHaveLength(2);
    expect(Math.hypot(fitted.curves[0]!.p1.x - 100, fitted.curves[0]!.p1.y)).toBeLessThan(2);
    expect(furthest(samples, fitted.curves)).toBeLessThan(2);
  });

  it("smooths more at each of the three steps, and loses the small wiggles", () => {
    const samples = circle(150, 0, 1.5 * Math.PI, 300, 1.6);
    const counts = SMOOTHING_STEPS.map((smoothing) => fitStroke(samples, { zoom: 1, smoothing })!.curves.length);
    expect(counts[0]!).toBeGreaterThan(counts[1]!);
    expect(counts[1]!).toBeGreaterThanOrEqual(counts[2]!);
    expect(counts[2]!).toBeLessThanOrEqual(6);
  });

  it("closes a stroke whose ends are within the radius on the screen, whatever the zoom", () => {
    for (const zoom of [0.5, 1, 4]) {
      const end = 2 * Math.PI - (PENCIL_CLOSE_RADIUS_PX - 1) / zoom / 100;
      const closed = fitStroke(circle(100, 0, end, 300), { zoom, smoothing: "medium" })!;
      expect(closed.closed, `zoom ${zoom}`).toBe(true);
      expect(closed.curves.at(-1)!.p1).toEqual(closed.curves[0]!.p0);
      const open = fitStroke(circle(100, 0, 2 * Math.PI - (PENCIL_CLOSE_RADIUS_PX + 3) / zoom / 100, 300), { zoom, smoothing: "medium" })!;
      expect(open.closed, `zoom ${zoom}`).toBe(false);
    }
  });

  it("runs smoothly through the joint of a closed circle", () => {
    const { curves } = fitStroke(circle(100, 0, 2 * Math.PI - 0.02, 300), { zoom: 1, smoothing: "medium" })!;
    const [first, last] = [curves[0]!, curves.at(-1)!];
    const out = { x: first.c1.x - first.p0.x, y: first.c1.y - first.p0.y };
    const into = { x: last.p1.x - last.c2.x, y: last.p1.y - last.c2.y };
    expect((out.x * into.x + out.y * into.y) / (Math.hypot(out.x, out.y) * Math.hypot(into.x, into.y))).toBeGreaterThan(0.99);
  });

  it("draws nothing for a press that hardly moved", () => {
    expect(fitStroke([], { zoom: 1, smoothing: "low" })).toBeNull();
    expect(fitStroke([{ x: 5, y: 5 }], { zoom: 1, smoothing: "low" })).toBeNull();
    expect(fitStroke([{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 5, y: 6 }], { zoom: 1, smoothing: "low" })).toBeNull();
    // A short line is one once it is zoomed in.
    expect(fitStroke([{ x: 0, y: 0 }, { x: 2, y: 0 }], { zoom: 8, smoothing: "low" })?.curves).toHaveLength(1);
  });

  it("makes one straight curve of a straight line, of two points or of many", () => {
    for (const smoothing of SMOOTHING_STEPS) {
      expect(fitStroke([{ x: 10, y: 20 }, { x: 110, y: 20 }], { zoom: 1, smoothing })!.curves).toHaveLength(1);
      const fitted = fitStroke(line({ x: 0, y: 0 }, { x: 200, y: 120 }, 200), { zoom: 1, smoothing })!;
      expect(fitted.curves).toHaveLength(1);
      expect(furthest(line({ x: 0, y: 0 }, { x: 200, y: 120 }, 200), fitted.curves)).toBeLessThan(1);
    }
  });

  it("keeps a full circle of 200 samples in at most eight curves, within the tolerance", () => {
    const samples = circle(100, 0, 2 * Math.PI - 0.02, 200);
    const fitted = fitStroke(samples, { zoom: 1, smoothing: "medium" })!;
    expect(fitted.closed).toBe(true);
    expect(fitted.curves.length).toBeLessThanOrEqual(8);
    expect(furthest(samples, fitted.curves)).toBeLessThan(3);
  });

  it("fits 10,000 samples in under 100 ms", () => {
    const samples = Array.from({ length: 10_000 }, (_, i) => ({ x: i * 0.8, y: 300 + 200 * Math.sin(i / 120) + (i % 3) * 0.4 }));
    const start = performance.now();
    const fitted = fitStroke(samples, { zoom: 1, smoothing: "medium" })!;
    const ms = performance.now() - start;
    console.log(`pencilFit: 10,000 samples in ${ms.toFixed(1)} ms`);
    expect(fitted.curves.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(100);
  });

  it("fits a long stroke of 10,000 samples", () => {
    const samples = Array.from({ length: 10_000 }, (_, i) => ({ x: i * 0.8, y: 300 + 200 * Math.sin(i / 120) + (i % 3) * 0.4 }));
    const fitted = fitStroke(samples, { zoom: 1, smoothing: "medium" })!;
    expect(chained(fitted.curves)).toBe(true);
    expect(fitted.curves.length).toBeLessThan(200);
    expect(fitted.curves.at(-1)!.p1).toEqual(samples.at(-1));
  });

  it("fits harder and never cuts a stroke that would pass the point limit", () => {
    // A zigzag of 6,000 sharp turns.
    const samples = Array.from({ length: 6000 }, (_, i) => ({ x: i * 6, y: i % 2 === 0 ? 0 : 60 }));
    for (const smoothing of SMOOTHING_STEPS) {
      const fitted = fitStroke(samples, { zoom: 1, smoothing })!;
      expect(fitted.curves.length + 1).toBeLessThanOrEqual(PATH_EDIT_LIMIT);
      expect(chained(fitted.curves)).toBe(true);
      expect(fitted.curves[0]!.p0).toEqual(samples[0]);
      expect(fitted.curves.at(-1)!.p1).toEqual(samples.at(-1));
      expect(fitted.curves.every((c) => [c.c1, c.c2].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))).toBe(true);
    }
  });
});
