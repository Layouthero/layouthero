// The grids of a turned frame are drawn turned with it and no layer snaps to them.
import { describe, expect, it } from "vitest";
import { parseId, type Node } from "@layouthero/core";
import { collectVisibleBaselineGrids } from "./baselineGrid.ts";
import { canvasSnapTargets } from "./canvasSnapTargets.ts";
import { turnStyle } from "./GridOverlays.tsx";
import { collectVisibleLayoutGrids } from "./layoutGrid.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

// A frame of 400 x 300 at (100, 100): its middle is (300, 250).
const setup = (rotation: number) => {
  const frame = boxNode("frame", null, [], {
    geometry: { x: 100, y: 100, width: 400, height: 300, rotation },
    layout_grids: [{ id: parseId("g"), kind: "columns", count: 4, margin: 20, gutter: 10, visible: true }],
    baseline_grid: { offset: 0, step: 50, visible: true, typography_token_id: null },
  } as Partial<Node>);
  const document = boxDocument([frame]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id];
  return { document, page: document.manifest.pages[0]! };
};

describe("the grids of a turned frame", () => {
  it("are turned with it around its middle", () => {
    const { document, page } = setup(30);
    const turn = { degrees: 30, x: 300, y: 250 };
    expect(collectVisibleLayoutGrids(page, null)[0]!.turn).toEqual(turn);
    expect(collectVisibleBaselineGrids(document, page, null)[0]!.turn).toEqual(turn);
    // While the frame is being turned, the turn on the screen counts.
    expect(collectVisibleLayoutGrids(page, null, undefined, () => 45)[0]!.turn!.degrees).toBe(45);
    expect(turnStyle(turn, { x: 100, y: 50, zoom: 2 })).toEqual({ transform: "rotate(30deg)", transformOrigin: "400px 400px" });
  });

  it("attract no layer, and those of an upright frame do", () => {
    const grids = (rotation: number) => {
      const { document, page } = setup(rotation);
      return canvasSnapTargets(document, page, null).filter((target) => target.edgesOnly).length;
    };
    expect(grids(0)).toBe(4 + 6);
    expect(grids(30)).toBe(0);
    const { page } = setup(0);
    expect(collectVisibleLayoutGrids(page, null)[0]!.turn).toBeUndefined();
  });
});
