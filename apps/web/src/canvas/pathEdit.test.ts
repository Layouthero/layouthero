import { describe, expect, it } from "vitest";
import type { CubicCurve } from "@layouthero/core";
import {
  angleReference,
  hitAnchor,
  hitHandle,
  hitSegment,
  refitBox,
  snapAngle45,
  toLocalCurves,
} from "./pathEdit.ts";

const line = (id: string, x0: number, y0: number, x1: number, y1: number): CubicCurve => ({
  id,
  p0: { x: x0, y: y0 },
  c1: { x: x0, y: y0 },
  c2: { x: x1, y: y1 },
  p1: { x: x1, y: y1 },
});

describe("hit testing", () => {
  const anchors = [
    { x: 0, y: 0, hin: null, hout: null },
    { x: 100, y: 0, hin: { x: 80, y: 0 }, hout: { x: 120, y: 0 } },
    { x: 100, y: 100, hin: null, hout: null },
  ];
  it("hitAnchor finds the nearest within the radius", () => {
    expect(hitAnchor(anchors, { x: 103, y: 2 }, 8)).toBe(1);
    expect(hitAnchor(anchors, { x: 50, y: 50 }, 8)).toBe(-1);
    expect(hitAnchor(anchors, { x: 4, y: 4 }, 8)).toBe(0);
  });
  it("hitHandle returns the handle under the point, only when present", () => {
    expect(hitHandle(anchors[1]!, { x: 121, y: 1 }, 8)).toBe("hout");
    expect(hitHandle(anchors[1]!, { x: 79, y: 1 }, 8)).toBe("hin");
    expect(hitHandle(anchors[0]!, { x: 0, y: 0 }, 8)).toBeNull(); // corner: no handles
    expect(hitHandle(anchors[1]!, { x: 100, y: 40 }, 8)).toBeNull();
  });
  it("hitSegment finds the segment and parameter of a click on a straight run", () => {
    const hit = hitSegment([line("a", 0, 0, 100, 0), line("b", 100, 0, 100, 100)], { x: 100, y: 40 }, 6)!;
    expect(hit.segment).toBe(1);
    expect(hit.point.x).toBeCloseTo(100, 1);
    expect(hit.point.y).toBeCloseTo(40, 1); // a straight cubic is not linear in t, so check the point
    expect(hit.t).toBeGreaterThan(0.3);
    expect(hit.t).toBeLessThan(0.6);
    expect(hit.distance).toBeLessThan(0.01);
  });
  it("hitSegment misses beyond the tolerance", () => {
    expect(hitSegment([line("a", 0, 0, 100, 0)], { x: 50, y: 20 }, 6)).toBeNull();
    expect(hitSegment([line("a", 0, 0, 100, 0)], { x: 50, y: 5 }, 6)).not.toBeNull();
  });
});

describe("angle snap", () => {
  it("snaps to the nearest 45 degree ray, keeping the distance", () => {
    const p = snapAngle45({ x: 0, y: 0 }, { x: 100, y: 12 });
    expect(p.y).toBeCloseTo(0, 5);
    expect(p.x).toBeCloseTo(Math.hypot(100, 12), 2); // keeps the distance from the origin
    const d = snapAngle45({ x: 10, y: 10 }, { x: 60, y: 45 });
    expect(Math.abs(d.x - 10)).toBeCloseTo(Math.abs(d.y - 10), 2);
    expect(Math.hypot(d.x - 10, d.y - 10)).toBeCloseTo(Math.hypot(50, 35), 2);
    expect(snapAngle45({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
    expect(snapAngle45({ x: 0, y: 0 }, { x: -3, y: -90 })).toMatchObject({ x: 0, y: -90.05 });
  });
  it("angleReference is the previous anchor, the next for the first of an open path, the last for a closed one", () => {
    const points = (...list: [number, number][]) => list.map(([x, y]) => ({ x, y, hin: null, hout: null }));
    const o = points([0, 0], [100, 0], [100, 100]);
    expect(angleReference(o, 1, false)).toEqual({ x: 0, y: 0 });
    expect(angleReference(o, 0, false)).toEqual({ x: 100, y: 0 });
    const c = points([0, 0], [100, 0], [50, 80]);
    expect(angleReference(c, 0, true)).toEqual({ x: 50, y: 80 });
  });
});

// open path: (0,0) -> (100,0) with a smooth handle pair -> (100,100)
const open: CubicCurve[] = [
  { id: "curve-1", p0: { x: 0, y: 0 }, c1: { x: 0, y: 0 }, c2: { x: 80, y: 0 }, p1: { x: 100, y: 0 } },
  { id: "curve-2", p0: { x: 100, y: 0 }, c1: { x: 120, y: 0 }, c2: { x: 100, y: 100 }, p1: { x: 100, y: 100 } },
];

describe("box refit", () => {
  it("keeps the box when the path stays inside it", () => {
    const box = { x: -2, y: -2, width: 126, height: 106 }; // the path plus the 2 px stroke padding
    expect(refitBox(open, box)).toEqual(box);
    expect(refitBox(open, { x: -50, y: -50, width: 400, height: 400 })).toEqual({ x: -50, y: -50, width: 400, height: 400 });
  });
  it("grows to hold a point moved outside, with stroke padding, and local curves shift", () => {
    const box = { x: -2, y: -2, width: 126, height: 106 };
    // the first point taken to (-20, 5)
    const moved = [{ ...open[0]!, p0: { x: -20, y: 5 }, c1: { x: -20, y: 5 } }, open[1]!];
    const next = refitBox(moved, box);
    expect(next.x).toBe(-22);
    expect(next.width).toBe(146);
    expect(next.y).toBe(-2);
    const local = toLocalCurves(moved, next);
    expect(local[0]!.p0).toEqual({ x: 2, y: 7 });
  });
});
