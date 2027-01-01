// V5-F07 "Edit any path": the operations on the points of a path. The Rust core reads the same cases.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/path-runs-cases.json";
import {
  PATH_BREAK_GAP,
  addPoint,
  bendSegment,
  breakAt,
  closeGaps,
  curvesInBox,
  deletePoints,
  deleteSegment,
  isEndPoint,
  joinEnds,
  movePoints,
  nearestEnds,
  openInPoints,
  pathPointAt,
  pointCount,
  pointType,
  pointsInLasso,
  pointsInRect,
  readRuns,
  refitPath,
  segmentsOf,
  withHandle,
  withPointType,
  writeRuns,
  type CubicCurve,
  type PathRun,
} from "./index";

const shape = (runs: readonly PathRun[]) => runs.map((run) => ({ curves: segmentsOf(run), closed: run.closed }));
const square = () => cases.runs[0]!.curves as CubicCurve[];
const line = (id: string, x0: number, y0: number, x1: number, y1: number): CubicCurve => ({ id, p0: { x: x0, y: y0 }, c1: { x: x0, y: y0 }, c2: { x: x1, y: y1 }, p1: { x: x1, y: y1 } });

describe("shared cases", () => {
  for (const row of cases.runs) {
    it(row.name, () => {
      const runs = readRuns(row.curves);
      expect(shape(runs)).toEqual(row.expect);
      expect(writeRuns(runs)).toEqual(row.curves);
    });
  }
  for (const row of cases.operations) {
    it(row.name, () => {
      const runs = readRuns(row.curves);
      const result =
        row.op === "breakAt" ? breakAt(runs, row.point!)
        : row.op === "deleteSegment" ? deleteSegment(runs, row.segment!)
        : row.op === "joinEnds" ? joinEnds(runs, row.ends![0]!, row.ends![1]!)?.runs ?? null
        : row.op === "bendSegment" ? bendSegment(runs, row.segment!, row.t!, row.by![0]!, row.by![1]!)
        : deletePoints(runs, new Set(row.points));
      expect(result).not.toBeNull();
      expect(writeRuns(result!)).toEqual(row.result);
      expect(shape(readRuns(writeRuns(result!)))).toEqual(row.expect);
    });
  }
});

describe("point types", () => {
  const through = (hin: [number, number] | null, hout: [number, number] | null) => ({ x: 0, y: 0, hin: hin && { x: hin[0], y: hin[1] }, hout: hout && { x: hout[0], y: hout[1] } });

  it("are read from the handles", () => {
    expect(pointType(through(null, null))).toBe("corner");
    expect(pointType(through([-10, 0], [10, 0]))).toBe("smooth");
    expect(pointType(through([-10, 0], [25, 0]))).toBe("aligned");
    expect(pointType(through([-10, 0], [0, 10]))).toBe("free");
    expect(pointType(through([10, 0], [20, 0]))).toBe("free");
    expect(pointType(through(null, [10, 0]))).toBe("free");
  });

  it("are set on a corner of a square and kept by a handle drag", () => {
    const runs = withPointType(readRuns(square()), 1, "smooth")!;
    const point = pathPointAt(runs, 1)!;
    expect(pointType(point)).toBe("smooth");
    expect(pointType(withHandle(point, "hout", { x: 120, y: -30 }, "smooth"))).toBe("smooth");
    const aligned = withHandle(point, "hout", { x: 180, y: -20 }, "aligned");
    expect(pointType(aligned)).toBe("aligned");
    expect(Math.hypot(aligned.hin!.x - 100, aligned.hin!.y)).toBeCloseTo(Math.hypot(point.hin!.x - 100, point.hin!.y), 2);
    expect(withHandle(point, "hout", { x: 180, y: -20 }, "free").hin).toEqual(point.hin);
    expect(pathPointAt(withPointType(runs, 1, "corner")!, 1)).toEqual({ x: 100, y: 0, hin: null, hout: null });
  });

  it("make a free point aligned, and then smooth", () => {
    const free = readRuns([
      { id: "a", p0: { x: 0, y: 0 }, c1: { x: 0, y: 0 }, c2: { x: 40, y: 0 }, p1: { x: 50, y: 0 } },
      { id: "b", p0: { x: 50, y: 0 }, c1: { x: 50, y: 30 }, c2: { x: 100, y: 0 }, p1: { x: 100, y: 0 } },
    ]);
    const aligned = withPointType(free, 1, "aligned")!;
    expect(pointType(pathPointAt(aligned, 1)!)).toBe("aligned");
    expect(pointType(pathPointAt(withPointType(aligned, 1, "smooth")!, 1)!)).toBe("smooth");
  });

  it("stay when a neighbouring segment is bent", () => {
    const smooth = withPointType(readRuns(square()), 1, "smooth")!;
    expect(pointType(pathPointAt(bendSegment(smooth, 0, 0.5, 0, 20)!, 1)!)).toBe("smooth");
  });
});

describe("points and segments", () => {
  it("moves the chosen points with their handles, and leaves the others", () => {
    const runs = movePoints(withPointType(readRuns(square()), 1, "smooth")!, new Set([1, 2]), 5, 7);
    expect(pathPointAt(runs, 1)).toMatchObject({ x: 105, y: 7 });
    expect(pathPointAt(runs, 2)).toMatchObject({ x: 105, y: 107 });
    expect(pathPointAt(runs, 0)).toEqual({ x: 0, y: 0, hin: null, hout: null });
    expect(pointType(pathPointAt(runs, 1)!)).toBe("smooth");
  });

  it("adds a point without changing the other ids, and gives the new curve a free one", () => {
    const added = addPoint(readRuns(square()), 1, 0.5)!;
    expect(added.index).toBe(2);
    const curves = writeRuns(added.runs);
    expect(curves.map((curve) => curve.id)).toEqual(["a", "b", "curve-1", "c", "d"]);
    expect(curves[1]!.p1).toEqual({ x: 100, y: 50 });
  });

  it("refuses to leave a run too short, and lets a run chosen whole go", () => {
    const two = readRuns([...square(), line("e", 200, 0, 300, 0)]);
    expect(deletePoints(two, new Set([0, 1]))).toBeNull();
    expect(deletePoints(two, new Set([4]))).toBeNull();
    expect(shape(deletePoints(two, new Set([4, 5]))!)).toEqual([{ curves: 4, closed: true }]);
    expect(deletePoints(two, new Set([0, 1, 2, 3, 4, 5]))).toBeNull();
  });

  it("does not break at a free end, and breaks a curve back along its way in", () => {
    expect(breakAt(readRuns([line("a", 0, 0, 100, 0)]), 0)).toBeNull();
    const smooth = withPointType(readRuns(square()), 1, "smooth")!;
    const broken = breakAt(smooth, 1)!;
    const [first, last] = [broken[0]!.points[0]!, broken[0]!.points[broken[0]!.points.length - 1]!];
    expect(Math.hypot(first.x - last.x, first.y - last.y)).toBeCloseTo(PATH_BREAK_GAP, 2);
    expect(first.hin).toBeNull();
    expect(last.hout).toBeNull();
  });

  it("closes what a break opened", () => {
    const broken = breakAt(readRuns(square()), 1)!;
    expect(shape(closeGaps(broken))).toEqual([{ curves: 4, closed: true }]);
    expect(closeGaps(readRuns([line("a", 0, 0, 100, 0)]))[0]!.closed).toBe(false);
  });

  it("opens in their points the runs that only path_open held open", () => {
    const two = readRuns([...square(), ...square().map((c, i) => ({ ...line(`x${i}`, c.p0.x + 200, c.p0.y, c.p1.x + 200, c.p1.y) }))]);
    expect(shape(openInPoints(two, 1))).toEqual([{ curves: 4, closed: false }, { curves: 4, closed: true }]);
  });

  it("finds the ends of two runs that lie nearest to each other", () => {
    const runs = readRuns([line("a", 0, 0, 100, 0), line("b", 300, 0, 120, 0)]);
    expect(nearestEnds(runs, 1)).toEqual([1, 3]);
    expect(nearestEnds(readRuns(square()), 1)).toBeNull();
  });

  it("chooses points by a box and by a drawn outline", () => {
    const runs = readRuns(square());
    expect(pointsInRect(runs, { x: 110, y: 110 }, { x: 90, y: -10 })).toEqual([1, 2]);
    expect(pointsInLasso(runs, [{ x: -10, y: -10 }, { x: 150, y: -10 }, { x: -10, y: 150 }])).toEqual([0, 1, 3]);
    expect(pointsInLasso(runs, [{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
  });
});

describe("the box of a path layer", () => {
  it("stays while the points stay inside", () => {
    const box = { x: 10, y: 20, width: 100, height: 100 };
    expect(refitPath(box, [line("a", 10, 10, 90, 90)], 2)).toMatchObject({ box, grew: false });
  });

  it("grows with the points and keeps the drawing where it was", () => {
    const fitted = refitPath({ x: 10, y: 20, width: 100, height: 100 }, [line("a", -30, 0, 100, 100)], 2);
    expect(fitted.box).toEqual({ x: -22, y: 18, width: 134, height: 104 });
    expect(fitted.curves[0]!.p0).toEqual({ x: 2, y: 2 });
  });

  it("places a turned box so that the drawing stays", () => {
    // Turned by a quarter about its middle: the local point (0, 0) stands at the top right.
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 90 };
    const fitted = refitPath(box, [line("a", -50, 0, 100, 100)], 0);
    expect(fitted.box).toEqual({ x: -25, y: -25, width: 150, height: 100, rotation: 90 });
  });
});

describe("the curves of another layer", () => {
  it("stand on the page where they stood", () => {
    const [moved] = curvesInBox([line("a", 0, 0, 10, 0)], { x: 100, y: 50, width: 10, height: 10 }, { x: 40, y: 40, width: 100, height: 100 });
    expect(moved!.p0).toEqual({ x: 60, y: 10 });
    expect(moved!.p1).toEqual({ x: 70, y: 10 });
  });

  it("keep their place when either layer is turned", () => {
    const from = { x: 0, y: 0, width: 100, height: 100, rotation: 90 };
    const to = { x: 0, y: 0, width: 100, height: 100, rotation: 180 };
    // Turned by a quarter, (0, 0) stands at the top right; seen from a half turn, that is the bottom left.
    expect(curvesInBox([line("a", 0, 0, 100, 0)], from, to)[0]!.p0).toEqual({ x: 0, y: 100 });
    expect(curvesInBox([line("a", 0, 0, 100, 0)], from, from)[0]!.p0).toEqual({ x: 0, y: 0 });
  });
});

const ring = (...corners: [number, number][]): CubicCurve[] => corners.map((from, i) => line(`r${i}`, ...from, ...corners[(i + 1) % corners.length]!));
/** Twice the area inside a run: its sign is the way the run goes round. */
const turns = (run: PathRun): number => run.points.reduce((sum, a, i) => sum + a.x * run.points[(i + 1) % run.points.length]!.y - run.points[(i + 1) % run.points.length]!.x * a.y, 0);
const freeEnds = (runs: readonly PathRun[]): number[] => Array.from({ length: pointCount(runs) }, (_, i) => i).filter((i) => isEndPoint(runs, i));

/** Every way of choosing the two ends of one gap, then of the other, after a ring was broken twice. */
function rejoined(curves: CubicCurve[]): PathRun[][] {
  // Broken at its third point, then at what was its first: two halves, two gaps.
  const halves = breakAt(breakAt(readRuns(curves), 2)!, 2)!;
  const gaps = freeEnds(halves).flatMap((a, i, all) => all.slice(i + 1).map((b) => [a, b] as const)).filter(([a, b]) => {
    const [p, q] = [pathPointAt(halves, a)!, pathPointAt(halves, b)!];
    return Math.hypot(p.x - q.x, p.y - q.y) < 0.05;
  });
  return gaps.flatMap((gap) => [gap, [gap[1], gap[0]] as const]).flatMap(([a, b]) => {
    const once = joinEnds(halves, a, b)!.runs;
    const [c, d] = freeEnds(once) as [number, number];
    return [joinEnds(once, c, d)!.runs, joinEnds(once, d, c)!.runs];
  });
}

describe("join keeps the run of the first end as it is drawn", () => {
  const hole = ring([30, 30], [30, 70], [70, 70], [70, 30]);

  it("two halves of a hole go round as the hole did, whichever end is chosen first", () => {
    const before = Math.sign(turns(readRuns(hole)[0]!));
    const all = rejoined(hole);
    expect(all).toHaveLength(8);
    for (const runs of all) {
      expect(shape(runs)).toEqual([{ curves: 4, closed: true }]);
      expect(Math.sign(turns(runs[0]!))).toBe(before);
    }
  });

  it("puts the other line before or after it, so that its arrow head stays on its end", () => {
    const runs = readRuns([line("a", 0, 0, 100, 0), line("b", 0, 50, 0, 1)]);
    // The start of the first line and the end of the second.
    const joined = joinEnds(runs, 0, 3)!.runs[0]!;
    expect(joined.points.map((p) => [p.x, p.y])).toEqual([[0, 50], [0, 1], [0, 0], [100, 0]]);
    // Both starts chosen: the second line turns round, the first does not.
    const turned = joinEnds(runs, 0, 2)!.runs[0]!;
    expect(turned.points.map((p) => [p.x, p.y])).toEqual([[0, 1], [0, 50], [0, 0], [100, 0]]);
  });
});

describe("join puts a break back where it was", () => {
  const wave: CubicCurve[] = [
    { id: "a", p0: { x: 0, y: 0 }, c1: { x: 10, y: -20 }, c2: { x: 40, y: -10 }, p1: { x: 50, y: 30 } },
    { id: "b", p0: { x: 50, y: 30 }, c1: { x: 63, y: 83 }, c2: { x: 90, y: 40 }, p1: { x: 100, y: 0 } },
  ];

  it("keeps the point and both handles, whichever of the two ends is chosen first", () => {
    const whole = readRuns(wave);
    const broken = breakAt(whole, 1)!;
    const [a, b] = [1, 2];
    for (const [first, second] of [[a, b], [b, a]] as const) {
      expect(joinEnds(broken, first, second)!.runs[0]!.points).toEqual(whole[0]!.points);
    }
  });

  it("does the same for a ring broken twice", () => {
    const corners = (run: PathRun) => run.points.map((p) => `${p.x} ${p.y}`).sort();
    const whole = ring([30, 30], [30, 70], [70, 70], [70, 30]);
    for (const runs of rejoined(whole)) expect(corners(runs[0]!)).toEqual(corners(readRuns(whole)[0]!));
  });
});

describe("a loop of one curve", () => {
  const loop: CubicCurve[] = [{ id: "a", p0: { x: 10, y: 10 }, c1: { x: 60, y: -30 }, c2: { x: 60, y: 60 }, p1: { x: 10, y: 10 } }];

  it("is a closed run of one point, so that a move does not tear it", () => {
    const runs = readRuns(loop);
    expect(shape(runs)).toEqual([{ curves: 1, closed: true }]);
    expect(pointCount(runs)).toBe(1);
    expect(writeRuns(runs)).toEqual(loop);
    const [moved] = writeRuns(movePoints(runs, new Set([0]), 5, 5));
    expect([moved!.p0, moved!.p1]).toEqual([{ x: 15, y: 15 }, { x: 15, y: 15 }]);
  });

  it("bends by both of its handles", () => {
    const [bent] = writeRuns(bendSegment(readRuns(loop), 0, 0.5, 0, 7.5)!);
    expect([bent!.c1, bent!.c2]).toEqual([{ x: 60, y: -20 }, { x: 60, y: 70 }]);
  });

  it("closes again after a break, by a join or by unticking open", () => {
    const broken = breakAt(readRuns(loop), 0)!;
    expect(shape(broken)).toEqual([{ curves: 1, closed: false }]);
    expect(writeRuns(joinEnds(broken, 0, 1)!.runs)).toEqual(loop);
    expect(writeRuns(closeGaps(broken))).toEqual(loop);
  });
});
