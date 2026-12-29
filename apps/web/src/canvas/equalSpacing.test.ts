// V5-F08, 0.4.7: a moved layer takes the distance that two others stand apart, and the equal distances are shown.
import { describe, expect, it } from "vitest";
import { byStart, equalMarks, equalSnap, neighborsOn } from "./equalSpacing.ts";
import { snapMoveRect } from "./snap.ts";

const box = (x: number, y = 0, width = 100, height = 60) => ({ x, y, width, height });
// Two cards 24 px apart, and room to the right.
const pair = [box(0), box(124)];
const near = (moved: ReturnType<typeof box>, others = pair, threshold = 6) => equalSnap(moved, neighborsOn("x", moved, others), "x", threshold, false);

describe("equal distances along a row", () => {
  it("puts the moved layer as far from its neighbor as two others stand", () => {
    expect(near(box(251))).toEqual({ delta: -3, gap: 24 });
    // And before the first of them.
    expect(near(box(-128))).toEqual({ delta: 4, gap: 24 });
  });

  it("puts it in the middle between two neighbors", () => {
    expect(near(box(153), [box(0), box(300)])).toEqual({ delta: -3, gap: 50 });
  });

  it("leaves it alone when nothing is within reach, or another layer is in the way", () => {
    expect(near(box(260))).toBeNull();
    expect(near(box(251), [...pair, box(240, 0, 20)])).toBeNull();
  });

  it("looks past a background that lies under the moved layer", () => {
    const background = box(-20, -20, 600, 100);
    expect(near(box(251), [background, ...pair])).toEqual({ delta: -3, gap: 24 });
  });

  it("looks only at layers beside it", () => {
    expect(near(box(251, 200))).toBeNull();
  });

  it("takes whole px when positions are whole, the rest going to the far side", () => {
    const others = [box(0), box(301)];
    expect(equalSnap(box(153), neighborsOn("x", box(153), others), "x", 6, true)).toEqual({ delta: -3, gap: 50 });
  });

  it("shows every distance that is as large as one of its own", () => {
    const three = [box(0), box(124), box(400)];
    const marks = equalMarks(box(248), neighborsOn("x", box(248), three), "x", false);
    expect(marks.map((mark) => [mark.from.x, mark.to.x, mark.label])).toEqual([[100, 124, "24"], [224, 248, "24"]]);
    expect(equalMarks(box(260), neighborsOn("x", box(260), three), "x", false)).toEqual([]);
  });

  it("shows 24 and 25 as equal only as the two halves of a middle", () => {
    // 25 from the second card: one px off what the two stand apart, with whole positions.
    expect(equalMarks(box(249), neighborsOn("x", box(249), pair), "x", true)).toEqual([]);
    const ends = [box(0), box(301)];
    expect(equalMarks(box(150), neighborsOn("x", box(150), ends), "x", true).map((mark) => mark.label)).toEqual(["50", "51"]);
  });

  it("shows the distances it has taken also after widths that are not whole", () => {
    const cards = [box(0, 0, 100.9), box(124.9, 0, 100.9)];
    const snapped = equalSnap(box(251), neighborsOn("x", box(251), cards), "x", 6, true)!;
    const moved = box(251 + snapped.delta);
    expect(moved.x).toBe(250);
    expect(equalMarks(moved, neighborsOn("x", moved, cards), "x", true)).toHaveLength(2);
  });

  it("sorts the neighbors once, and a move only reads them in that order", () => {
    const sorted = byStart([box(248, 0), box(0, 90), box(124, 0)]);
    expect([sorted.x.map((item) => item.x), sorted.y.map((item) => item.y)]).toEqual([[0, 124, 248], [0, 0, 90]]);
    const given = [box(124), box(0)];
    expect(neighborsOn("x", box(251), given)).toEqual(given);
  });

  it("shows nothing for layers that only touch", () => {
    const touching = [box(0), box(100)];
    expect(equalMarks(box(200), neighborsOn("x", box(200), touching), "x", false)).toEqual([]);
  });

  it("works down a column too", () => {
    const column = [box(0, 0), box(0, 80)];
    expect(equalSnap(box(0, 163), neighborsOn("y", box(0, 163), column), "y", 6, false)).toEqual({ delta: -3, gap: 20 });
  });
});

describe("the order of what attracts", () => {
  const equal = (axis: "x" | "y", moved: ReturnType<typeof box>, threshold: number) => equalSnap(moved, neighborsOn(axis, moved, pair), axis, threshold, false);
  const left = (target: Parameters<typeof snapMoveRect>[1]) => snapMoveRect(box(251, 7), target, 1, { equal }).rect.x;

  it("is taken when no line is as near", () => {
    expect(left([])).toBe(248);
  });

  it("gives way to a guide and to a layer's edge as near, and wins over a grid line and a middle", () => {
    const guide = { id: "g", x: 254, y: 0, width: 0, height: 0, line: "x" as const };
    expect(left([guide])).toBe(254);
    expect(left([{ id: "layer", x: 254, y: 200, width: 50, height: 50 }])).toBe(254);
    expect(left([{ id: "grid", x: 254, y: 0, width: 50, height: 300, edgesOnly: true }])).toBe(248);
    // A line nearer than the equal distance wins whatever it is.
    expect(left([{ id: "grid", x: 252, y: 0, width: 50, height: 300, edgesOnly: true }])).toBe(252);
  });
});
