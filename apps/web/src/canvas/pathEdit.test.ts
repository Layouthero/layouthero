import { describe, expect, it } from "vitest";
import type { CubicCurve } from "@layouthero/core";
import {
  angleReference,
  curvesFromAnchors,
  hitAnchor,
  hitHandle,
  hitSegment,
  insertPoint,
  moveAnchor,
  moveHandle,
  nudgeAnchor,
  pathModel,
  refitBox,
  snapAngle45,
  toLocalCurves,
  isSmoothAnchor,
  toggleAnchorSmooth,
  toggleSmoothInCurves,
} from "./pathEdit.ts";
import { deletePoint } from "./penPath.ts";

const line = (id: string, x0: number, y0: number, x1: number, y1: number): CubicCurve => ({
  id,
  p0: { x: x0, y: y0 },
  c1: { x: x0, y: y0 },
  c2: { x: x1, y: y1 },
  p1: { x: x1, y: y1 },
});

// open path: (0,0) -> (100,0) with a smooth handle pair -> (100,100)
const open: CubicCurve[] = [
  { id: "curve-1", p0: { x: 0, y: 0 }, c1: { x: 0, y: 0 }, c2: { x: 80, y: 0 }, p1: { x: 100, y: 0 } },
  { id: "curve-2", p0: { x: 100, y: 0 }, c1: { x: 120, y: 0 }, c2: { x: 100, y: 100 }, p1: { x: 100, y: 100 } },
];
const closed: CubicCurve[] = [line("a", 0, 0, 100, 0), line("b", 100, 0, 50, 80), line("c", 50, 80, 0, 0)];

describe("pathModel / curvesFromAnchors", () => {
  it("reads anchors with handles, corners as null, shifted by the origin", () => {
    const model = pathModel(open, { x: 10, y: 20 })!;
    expect(model.closed).toBe(false);
    expect(model.anchors).toHaveLength(3);
    expect(model.anchors[0]).toEqual({ x: 10, y: 20, hin: null, hout: null });
    expect(model.anchors[1]).toEqual({ x: 110, y: 20, hin: { x: 90, y: 20 }, hout: { x: 130, y: 20 } });
    expect(model.anchors[2]).toEqual({ x: 110, y: 120, hin: null, hout: null });
  });

  it("round-trips curves exactly, ids kept", () => {
    for (const curves of [open, closed]) {
      const model = pathModel(curves)!;
      expect(curvesFromAnchors(model.anchors, model.closed, model.ids)).toEqual(curves);
    }
  });

  it("closed run: one anchor per curve, wrap-around handles", () => {
    const model = pathModel(closed)!;
    expect(model.closed).toBe(true);
    expect(model.anchors).toHaveLength(3);
  });

  it("refuses broken runs", () => {
    expect(pathModel([line("a", 0, 0, 10, 0), line("b", 50, 50, 60, 60)])).toBeNull();
    expect(pathModel([])).toBeNull();
  });
});

describe("moving", () => {
  it("moveAnchor carries both handles along", () => {
    const model = pathModel(open)!;
    const moved = moveAnchor(model.anchors, 1, { x: 110, y: 30 });
    expect(moved[1]).toEqual({ x: 110, y: 30, hin: { x: 90, y: 30 }, hout: { x: 130, y: 30 } });
    expect(moved[0]).toEqual(model.anchors[0]);
    expect(model.anchors[1]!.x).toBe(100); // input untouched
  });

  it("moveHandle mirrors the opposite handle by default", () => {
    const model = pathModel(open)!;
    const out = moveHandle(model.anchors, 1, "hout", { x: 100, y: 50 }, true);
    expect(out[1]!.hout).toEqual({ x: 100, y: 50 });
    expect(out[1]!.hin).toEqual({ x: 100, y: -50 });
  });

  it("moveHandle without mirror (Alt) leaves the other handle", () => {
    const model = pathModel(open)!;
    const out = moveHandle(model.anchors, 1, "hout", { x: 100, y: 50 }, false);
    expect(out[1]!.hout).toEqual({ x: 100, y: 50 });
    expect(out[1]!.hin).toEqual({ x: 80, y: 0 });
  });

  it("mirroring creates the opposite handle of a corner anchor", () => {
    const model = pathModel(open)!;
    const out = moveHandle(model.anchors, 0, "hout", { x: 10, y: 10 }, true);
    expect(out[0]!.hin).toEqual({ x: -10, y: -10 });
  });

  it("nudge moves one anchor by the step", () => {
    const model = pathModel(open)!;
    expect(nudgeAnchor(model.anchors, 0, 10, -1)[0]).toMatchObject({ x: 10, y: -1 });
  });
});

describe("hit testing", () => {
  const anchors = pathModel(open)!.anchors;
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

describe("insertPoint (split)", () => {
  it("splits the curve, keeps the shape, ids stay unique and the first keeps its id", () => {
    const result = insertPoint(open, 0, 0.5)!;
    expect(result.curves).toHaveLength(3);
    expect(new Set(result.curves.map((c) => c.id)).size).toBe(3);
    expect(result.curves[0]!.id).toBe("curve-1");
    expect(result.curves[1]!.p0).toEqual(result.curves[0]!.p1);
    expect(result.curves[2]!.p0).toEqual(result.curves[1]!.p1);
    expect(result.anchorIndex).toBe(1);
    expect(pathModel(result.curves)!.anchors).toHaveLength(4);
  });
  it("rejects t outside the segment and bad indices", () => {
    expect(insertPoint(open, 0, 0)).toBeNull();
    expect(insertPoint(open, 0, 1)).toBeNull();
    expect(insertPoint(open, 5, 0.5)).toBeNull();
  });
  it("split then delete the new point gives the original ends back", () => {
    const result = insertPoint(open, 1, 0.3)!;
    const back = deletePoint(result.curves, result.anchorIndex)!;
    expect(back).toHaveLength(2);
    expect(back[1]!.p1).toEqual(open[1]!.p1);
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
    const o = pathModel(open)!;
    expect(angleReference(o.anchors, 1, false)).toEqual({ x: 0, y: 0 });
    expect(angleReference(o.anchors, 0, false)).toEqual({ x: 100, y: 0 });
    const c = pathModel(closed)!;
    expect(angleReference(c.anchors, 0, true)).toEqual({ x: c.anchors[2]!.x, y: c.anchors[2]!.y });
  });
});

describe("box refit", () => {
  it("keeps the box when the path stays inside it", () => {
    const box = { x: -2, y: -2, width: 126, height: 106 }; // the path plus the 2 px stroke padding
    expect(refitBox(open, box)).toEqual(box);
    expect(refitBox(open, { x: -50, y: -50, width: 400, height: 400 })).toEqual({ x: -50, y: -50, width: 400, height: 400 });
  });
  it("grows to hold a point moved outside, with stroke padding, and local curves shift", () => {
    const box = { x: -2, y: -2, width: 126, height: 106 };
    const moved = curvesFromAnchors(moveAnchor(pathModel(open)!.anchors, 0, { x: -20, y: 5 }), false, ["curve-1", "curve-2"]);
    const next = refitBox(moved, box);
    expect(next.x).toBe(-22);
    expect(next.width).toBe(146);
    expect(next.y).toBe(-2);
    const local = toLocalCurves(moved, next);
    expect(local[0]!.p0).toEqual({ x: 2, y: 7 });
  });
});

describe("toggleAnchorSmooth / toggleSmoothInCurves (corner <-> smooth)", () => {
  const corners = [
    { x: 0, y: 0, hin: null, hout: null },
    { x: 100, y: 0, hin: null, hout: null },
    { x: 100, y: 100, hin: null, hout: null },
  ];
  const R = Math.SQRT1_2;

  it("corner to smooth: symmetric handles along the bisector of arriving and leaving directions, a third of the shorter segment", () => {
    const next = toggleAnchorSmooth(corners, 1, false)!;
    const a = next[1]!;
    const len = 100 / 3;
    expect(a.hout!.x).toBeCloseTo(100 + R * len, 2);
    expect(a.hout!.y).toBeCloseTo(R * len, 2);
    expect(a.hin!.x).toBeCloseTo(100 - R * len, 2);
    expect(a.hin!.y).toBeCloseTo(-R * len, 2);
    // symmetric about the anchor, equal length
    expect(a.hin!.x + a.hout!.x).toBeCloseTo(200, 2);
    expect(a.hin!.y + a.hout!.y).toBeCloseTo(0, 2);
    expect(isSmoothAnchor(a)).toBe(true);
    expect(next[0]).toEqual(corners[0]); // neighbours untouched
    expect(next[2]).toEqual(corners[2]);
  });

  it("uses the shorter neighbouring segment for the handle length", () => {
    const uneven = [corners[0]!, { x: 100, y: 0, hin: null, hout: null }, { x: 100, y: 30, hin: null, hout: null }];
    const a = toggleAnchorSmooth(uneven, 1, false)![1]!;
    expect(Math.hypot(a.hout!.x - 100, a.hout!.y)).toBeCloseTo(10, 2);
    expect(Math.hypot(a.hin!.x - 100, a.hin!.y)).toBeCloseTo(10, 2);
  });

  it("smooth to corner collapses both handles; toggling twice from a corner returns to a corner", () => {
    const smooth = toggleAnchorSmooth(corners, 1, false)!;
    const back = toggleAnchorSmooth(smooth, 1, false)!;
    expect(back[1]).toEqual({ x: 100, y: 0, hin: null, hout: null });
    // a one-handle anchor counts as smooth and collapses too
    const half = [corners[0]!, { x: 100, y: 0, hin: null, hout: { x: 120, y: 0 } }, corners[2]!];
    expect(toggleAnchorSmooth(half, 1, false)![1]).toEqual({ x: 100, y: 0, hin: null, hout: null });
  });

  it("an end anchor of an open path gets one handle toward its only neighbour", () => {
    const first = toggleAnchorSmooth(corners, 0, false)![0]!;
    expect(first.hin).toBeNull();
    expect(first.hout!.x).toBeCloseTo(100 / 3, 2);
    expect(first.hout!.y).toBeCloseTo(0, 2);
    const last = toggleAnchorSmooth(corners, 2, false)![2]!;
    expect(last.hout).toBeNull();
    expect(last.hin).toEqual({ x: 100, y: round3(100 - 100 / 3) });
  });

  it("a closed path wraps to the neighbours across the seam", () => {
    const first = toggleAnchorSmooth(corners, 0, true)![0]!;
    // arriving from (100,100), leaving to (100,0): bisector points to the right/up-left mix; handles are symmetric
    expect(first.hin!.x + first.hout!.x).toBeCloseTo(0, 2);
    expect(first.hin!.y + first.hout!.y).toBeCloseTo(0, 2);
    expect(isSmoothAnchor(first)).toBe(true);
  });

  it("a full reversal has no bisector and falls back to the normal of the leaving direction", () => {
    const cusp = [corners[0]!, { x: 100, y: 0, hin: null, hout: null }, { x: 0, y: 0, hin: null, hout: null }];
    const a = toggleAnchorSmooth(cusp, 1, false)![1]!;
    expect(a.hout!.x).toBeCloseTo(100, 2);
    expect(Math.abs(a.hout!.y)).toBeCloseTo(100 / 3, 2);
    expect(a.hin!.y).toBeCloseTo(-a.hout!.y, 2);
  });

  it("returns null when nothing can change: bad index, one anchor, a neighbour on the anchor", () => {
    expect(toggleAnchorSmooth(corners, 5, false)).toBeNull();
    expect(toggleAnchorSmooth([corners[0]!], 0, false)).toBeNull();
    const same = [corners[0]!, { x: 0, y: 0, hin: null, hout: null }, corners[2]!];
    expect(toggleAnchorSmooth(same, 1, false)).toBeNull();
  });

  it("works on stored curves: ids kept, the toggled anchor's two adjoining curves get the handles, the rest is untouched", () => {
    const path = [line("a", 0, 0, 100, 0), line("b", 100, 0, 100, 100)];
    const out = toggleSmoothInCurves(path, 1)!;
    expect(out.map((c) => c.id)).toEqual(["a", "b"]);
    expect(out[0]!.c2.x).toBeCloseTo(100 - R * (100 / 3), 2);
    expect(out[1]!.c1.x).toBeCloseTo(100 + R * (100 / 3), 2);
    expect(out[0]!.c1).toEqual(path[0]!.c1);
    expect(out[1]!.c2).toEqual(path[1]!.c2);
    // collapsing again restores the straight curves
    expect(toggleSmoothInCurves(out, 1)).toEqual(path);
    // translation invariant: the same path shifted gives shifted handles
    const shifted = toggleSmoothInCurves(path.map((c) => ({ id: c.id, p0: { x: c.p0.x + 50, y: c.p0.y + 7 }, c1: { x: c.c1.x + 50, y: c.c1.y + 7 }, c2: { x: c.c2.x + 50, y: c.c2.y + 7 }, p1: { x: c.p1.x + 50, y: c.p1.y + 7 } })), 1)!;
    expect(shifted[0]!.c2.x).toBeCloseTo(out[0]!.c2.x + 50, 2);
    expect(shifted[0]!.c2.y).toBeCloseTo(out[0]!.c2.y + 7, 2);
    // several runs cannot be toggled
    expect(toggleSmoothInCurves([line("a", 0, 0, 10, 0), line("b", 50, 50, 60, 60)], 0)).toBeNull();
  });
});

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
