/** D64: pure path building for the pen tool and the Vector inspector point edits. */
import { describe, expect, it } from "vitest";
import { readRuns, validateSurfaceRaw } from "@layouthero/core";
import { newSolidFill } from "./surfaceEdit.ts";
import {
  addAnchor,
  buildPenPath,
  dragLastHandle,
  hitsFirstAnchor,
  removeLastAnchor,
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
    expect(built.surface.path_box).toEqual({ width: built.geometry.width, height: built.geometry.height });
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
    expect(readRuns(curves)).toMatchObject([{ closed: true }]);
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
