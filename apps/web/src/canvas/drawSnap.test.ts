import { describe, expect, it } from "vitest";
import { drawSnapTargets, snapDrawPoint } from "./drawSnap.tsx";
import type { SnapBox } from "./snap.ts";

const targets: SnapBox[] = [{ id: "box", x: 100, y: 200, width: 80, height: 40 }];
const base = { targets, zoom: 1, pixelSnap: false, shift: false, override: false, origin: null };

describe("snapDrawPoint", () => {
  it("snaps to the canvas snap targets within the threshold, with guides", () => {
    const r = snapDrawPoint({ x: 103, y: 196 }, base);
    expect(r.point).toEqual({ x: 100, y: 200 });
    expect(r.guides.map((g) => g.axis).sort()).toEqual(["x", "y"]);
  });
  it("does not snap farther than the threshold (6 screen px: world px / zoom)", () => {
    expect(snapDrawPoint({ x: 108, y: 207 }, base).point).toEqual({ x: 108, y: 207 });
    expect(snapDrawPoint({ x: 103, y: 196 }, { ...base, zoom: 4 }).point).toEqual({ x: 103, y: 196 });
  });
  it("the Mod override switches guide snapping off", () => {
    const r = snapDrawPoint({ x: 103, y: 196 }, { ...base, override: true });
    expect(r.point).toEqual({ x: 103, y: 196 });
    expect(r.guides).toEqual([]);
  });
  it("Shift constrains to 45 degrees from the origin and wins over guides", () => {
    const r = snapDrawPoint({ x: 103, y: 150 }, { ...base, shift: true, origin: { x: 0, y: 150 } });
    expect(r.point).toEqual({ x: 103, y: 150 });
    const diag = snapDrawPoint({ x: 99, y: 203 }, { ...base, shift: true, origin: { x: 0, y: 100 } });
    expect(diag.point.x - 0).toBeCloseTo(diag.point.y - 100, 2);
    expect(diag.guides).toEqual([]);
  });
  it("Shift without an origin (first point) falls back to normal snapping", () => {
    expect(snapDrawPoint({ x: 103, y: 196 }, { ...base, shift: true }).point).toEqual({ x: 100, y: 200 });
  });
  it("Shift keeps working with the Mod override", () => {
    const r = snapDrawPoint({ x: 50, y: 4 }, { ...base, shift: true, override: true, origin: { x: 0, y: 0 } });
    expect(r.point.y).toBeCloseTo(0, 5);
    expect(r.point.x).toBeCloseTo(Math.hypot(50, 4), 2);
  });
  it("pixel snap rounds to whole pixels when on, not when off", () => {
    expect(snapDrawPoint({ x: 10.4, y: 20.6 }, { ...base, targets: [], pixelSnap: true }).point).toEqual({ x: 10, y: 21 });
    expect(snapDrawPoint({ x: 10.4, y: 20.6 }, { ...base, targets: [] }).point).toEqual({ x: 10.4, y: 20.6 });
  });
});

describe("drawSnapTargets", () => {
  it("is empty when snapping is off or there is no page", () => {
    expect(drawSnapTargets(null, null, true)).toEqual([]);
  });
});
