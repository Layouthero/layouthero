/** D64: pure path building for the pen tool and the Vector inspector point edits. */
import { describe, expect, it } from "vitest";
import { validateSurfaceRaw, type CubicCurve } from "@layouthero/core";
import { newSolidFill } from "./surfaceEdit.ts";
import {
  addAnchor,
  buildPenPath,
  canJoinEnds,
  deletePoint,
  dragLastHandle,
  hitsFirstAnchor,
  isClosedRun,
  joinEnds,
  removeLastAnchor,
  runPoints,
  type PenAnchor,
} from "./penPath.ts";

function corners(...points: Array<[number, number]>): PenAnchor[] {
  return points.reduce<PenAnchor[]>((list, [x, y]) => addAnchor(list, { x, y }), []);
}

describe("pen path building", () => {
  it("a click adds a corner anchor without handles", () => {
    const anchors = corners([10, 20]);
    expect(anchors).toEqual([{ x: 10, y: 20, hin: null, hout: null }]);
  });

  it("dragging out of the last anchor sets hout and mirrors hin", () => {
    const anchors = dragLastHandle(corners([0, 0], [100, 50]), { x: 120, y: 70 });
    expect(anchors[1]).toEqual({ x: 100, y: 50, hout: { x: 120, y: 70 }, hin: { x: 80, y: 30 } });
    expect(anchors[0]!.hout).toBeNull();
  });

  it("two corners build one straight cubic in node-local space, open", () => {
    const built = buildPenPath(corners([20, 30], [120, 30]), false);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.closed).toBe(false);
    expect(built.surface.path_open).toBe(true);
    expect(built.surface.curves).toHaveLength(1);
    const curve = built.surface.curves![0]!;
    // box origin is (18, 28): anchors minus the stroke padding of 2
    expect(built.geometry).toEqual({ x: 18, y: 28, width: 104, height: 4 });
    expect(curve.p0).toEqual({ x: 2, y: 2 });
    expect(curve.p1).toEqual({ x: 102, y: 2 });
    expect(curve.c1).toEqual(curve.p0);
    expect(curve.c2).toEqual(curve.p1);
    expect(built.surface.strokes).toHaveLength(1);
    expect(built.surface.strokes![0]!.thickness).toBe(2);
  });

  it("handles shape the segment and grow the box", () => {
    const anchors = dragLastHandle(corners([0, 100], [100, 100]), { x: 150, y: 0 });
    const built = buildPenPath(anchors, false);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const curve = built.surface.curves![0]!;
    // c2 is hin of the second anchor: mirror of (150, 0) about (100, 100) is (50, 200).
    // The segment spans y 100..200 (hout of the LAST anchor only matters for a next segment),
    // so the box is y 98..202 and x -2..102, and the handle sits at local (52, 102).
    expect(built.geometry).toEqual({ x: -2, y: 98, width: 104, height: 104 });
    expect(curve.c2).toEqual({ x: 52, y: 102 });
  });

  it("a closed path adds the closing segment and does not set path_open", () => {
    const built = buildPenPath(corners([0, 0], [100, 0], [50, 80]), true);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.closed).toBe(true);
    expect(built.surface.path_open).toBeUndefined();
    const curves = built.surface.curves!;
    expect(curves).toHaveLength(3);
    expect(curves[2]!.p1).toEqual(curves[0]!.p0);
    expect(isClosedRun(curves)).toBe(true);
    expect(built.surface.fills).toEqual([newSolidFill([])]); // default fill, only for closed paths
  });

  it("an open path keeps stroke only", () => {
    const built = buildPenPath(corners([0, 0], [100, 0], [50, 80]), false);
    expect(built.ok && built.surface.fills).toBeFalsy();
    expect(built.ok && built.surface.strokes).toHaveLength(1);
  });

  it("rejects a path with too few points", () => {
    expect(buildPenPath(corners([0, 0]), false)).toEqual({ ok: false, reason: "tooFewPoints" });
    expect(buildPenPath(corners([0, 0], [5, 5]), true)).toEqual({ ok: false, reason: "tooFewPoints" });
  });

  it("the built surface passes the stored-model validation", () => {
    const built = buildPenPath(corners([0, 0], [100, 0], [50, 80]), true);
    expect(built.ok && validateSurfaceRaw(built.surface, "node pen")).toBeNull();
  });

  it("hitsFirstAnchor needs two anchors and the radius", () => {
    expect(hitsFirstAnchor(corners([0, 0]), { x: 0, y: 0 }, 8)).toBe(false);
    const anchors = corners([0, 0], [50, 50]);
    expect(hitsFirstAnchor(anchors, { x: 5, y: 5 }, 8)).toBe(true);
    expect(hitsFirstAnchor(anchors, { x: 9, y: 9 }, 8)).toBe(false);
  });

  it("removeLastAnchor undoes the last point only", () => {
    expect(removeLastAnchor(corners([0, 0], [1, 1], [2, 2])).map((a) => a.x)).toEqual([0, 1]);
  });
});

function open(...points: Array<[number, number]>): CubicCurve[] {
  const built = buildPenPath(corners(...points), false);
  if (!built.ok) throw new Error("bad fixture");
  return built.surface.curves!;
}

describe("vector inspector point edits", () => {
  it("joinEnds closes an open run with a straight cubic", () => {
    const curves = open([0, 0], [100, 0], [100, 100]);
    expect(canJoinEnds(curves)).toBe(true);
    const joined = joinEnds(curves)!;
    expect(joined).toHaveLength(3);
    expect(isClosedRun(joined)).toBe(true);
    expect(new Set(joined.map((c) => c.id)).size).toBe(3);
    expect(canJoinEnds(joined)).toBe(false);
  });

  it("joinEnds refuses a closed run and a broken run", () => {
    expect(joinEnds(joinEnds(open([0, 0], [100, 0], [100, 100]))!)).toBeNull();
    const broken = [...open([0, 0], [10, 0]), ...open([50, 50], [60, 60])];
    expect(canJoinEnds(broken)).toBe(false);
    expect(joinEnds(broken)).toBeNull();
    expect(joinEnds([])).toBeNull();
  });

  it("runPoints lists anchors once, also for a closed run", () => {
    const curves = open([0, 0], [100, 0], [100, 100]);
    expect(runPoints(curves)).toHaveLength(3);
    expect(runPoints(joinEnds(curves)!)).toHaveLength(3);
  });

  it("deletePoint merges the neighbours of an inner point and keeps the outer handles", () => {
    const anchors = dragLastHandle(dragLastHandle(corners([0, 0], [50, 0]), { x: 60, y: 10 }), { x: 60, y: 10 });
    const curves = buildPenPath([...anchors, ...corners([100, 100])], false);
    if (!curves.ok) throw new Error("fixture");
    const list = curves.surface.curves!;
    const after = deletePoint(list, 1)!;
    expect(after).toHaveLength(1);
    expect(after[0]!.p0).toEqual(list[0]!.p0);
    expect(after[0]!.c1).toEqual(list[0]!.c1);
    expect(after[0]!.c2).toEqual(list[1]!.c2);
    expect(after[0]!.p1).toEqual(list[1]!.p1);
  });

  it("deletePoint drops an end point of an open run", () => {
    const curves = open([0, 0], [10, 0], [20, 0]);
    expect(deletePoint(curves, 0)!.map((c) => c.p0.x)).toEqual([12]);
    expect(deletePoint(curves, 2)!.map((c) => c.p1.x)).toEqual([12]);
  });

  it("deletePoint on a closed run keeps it closed, also for the start point", () => {
    const closed = joinEnds(open([0, 0], [100, 0], [100, 100], [0, 100]))!;
    expect(runPoints(closed)).toHaveLength(4);
    for (const index of [0, 1, 3]) {
      const next = deletePoint(closed, index)!;
      expect(isClosedRun(next), `index ${index}`).toBe(true);
      expect(runPoints(next)).toHaveLength(3);
    }
  });

  it("deletePoint refuses to leave a degenerate path", () => {
    expect(deletePoint(open([0, 0], [10, 0]), 0)).toBeNull();
    const triangle = joinEnds(open([0, 0], [100, 0], [50, 80]))!;
    expect(deletePoint(triangle, 0)).toBeNull();
    expect(deletePoint(open([0, 0], [10, 0], [20, 0]), 5)).toBeNull();
  });
});
