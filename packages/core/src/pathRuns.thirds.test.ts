// A shape, and a plan of the engine, write a straight side with its handles at the thirds. It is a line: its ends
// are corners without handles, and it is written back as it was, so the picture does not move.
import { describe, expect, it } from "vitest";
import { movePoints, pointType, readRuns, writeRuns } from "./pathRuns";
import { shapeOutline } from "./shapes";
import type { CubicCurve } from "./surface";

const types = (curves: CubicCurve[]) => readRuns(curves).flatMap((run) => run.points).map(pointType);

describe("a straight side stored with its handles at the thirds", () => {
  it.each([
    ["a star", { kind: "star", points: 5, ratio: 0.4 }],
    ["a triangle", { kind: "polygon", sides: 3 }],
  ] as const)("%s has only corner points, and its curves come back as they were", (_name, shape) => {
    const curves = shapeOutline(shape, 147, 113);
    expect(types(curves)).toEqual(curves.map(() => "corner"));
    expect(writeRuns(readRuns(curves))).toEqual(curves);
  });

  it("stays at the thirds on the sides a moved point does not touch, and on those it does", () => {
    const curves = shapeOutline({ kind: "polygon", sides: 4 }, 90, 90);
    const moved = writeRuns(movePoints(readRuns(curves), new Set([0]), 9, 6));
    expect(moved[1]).toEqual(curves[1]);
    expect(moved[0]!.c1.x).toBeCloseTo(moved[0]!.p0.x + (moved[0]!.p1.x - moved[0]!.p0.x) / 3, 2);
    expect(moved.map((curve) => curve.c1)).not.toContainEqual(moved[0]!.p0);
    expect(types(moved)).toEqual(["corner", "corner", "corner", "corner"]);
  });

  it("is still read with its handles in a path of one side", () => {
    const line: CubicCurve = { id: "a", p0: { x: 0, y: 0 }, c1: { x: 30, y: 0 }, c2: { x: 60, y: 0 }, p1: { x: 90, y: 0 } };
    expect(types([line])).toEqual(["free", "free"]);
  });
});
