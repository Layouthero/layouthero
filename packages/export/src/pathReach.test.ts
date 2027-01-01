// What reaches out of the box of a path written for another size (`paint.path-box.1`): the points and heads as they
// are drawn, not as they are stored.
import { describe, expect, it } from "vitest";
import { parseId, type Node, type PathBoxSize } from "@layouthero/core";
import { ownReach } from "./areaReach";
import { shadowGrownRect } from "./shadowBounds";

/** A line at `y` of the box the points were written for, from its left to `to`. */
const line = (path_box: PathBoxSize, y: number, to: number, stroke: object = {}): Node =>
  ({
    id: parseId("p"), kind: "rect", parent_id: null, geometry: { x: 0, y: 0, width: 100, height: 10, rotation: 0 },
    surface: {
      path_box,
      path_open: true,
      curves: [{ id: "c", p0: { x: 0, y }, c1: { x: to / 3, y }, c2: { x: (to * 2) / 3, y }, p1: { x: to, y } }],
      strokes: [{ id: "k", visible: true, thickness: 4, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, ...stroke }],
    },
  }) as unknown as Node;

describe("reach of a stretched path", () => {
  it("counts how far the stretched points leave the box", () => {
    // Stroke reach is 16; a point at 20 of a box 10 wide is drawn at 200 of 100, so 100 beyond.
    expect(ownReach(line({ width: 10, height: 10 }, 5, 20), { width: 100, height: 10 })).toBe(116);
    // A point at 100 of a box 100 wide is drawn at the edge of a box 10 wide.
    expect(ownReach(line({ width: 100, height: 10 }, 5, 100), { width: 10, height: 10 })).toBe(16);
  });

  it("grows a picture for a head where it is drawn", () => {
    const node = line({ width: 10, height: 100 }, 50, 10, { end_head: "arrow" });
    const grown = shadowGrownRect({ width: 100, height: 10 }, [node], [{ id: "p", x: 0, y: 0, width: 100, height: 10 }]);
    expect(grown).toEqual({ x: 0, y: -3, width: 100, height: 16 });
  });
});
