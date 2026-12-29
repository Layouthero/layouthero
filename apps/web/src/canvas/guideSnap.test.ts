// V5-F08: what a moved, resized or drawn layer snaps to among guides, row grids and square grids.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type FrameLayoutGrid, type Guide, type Node } from "@layouthero/core";
import { canvasSnapTargets } from "./canvasSnapTargets.ts";
import { snapMoveRect, snapPoint, snapResizeRect } from "./snap.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const guide = (id: string, axis: "x" | "y", position: number): Guide => ({ id: parseId(id), axis, position });
const box = (x: number, y: number, width = 50, height = 40) => ({ x, y, width, height });

// A frame of 400 x 300 at (100, 100), and a loose layer far to the right of it.
function setup(frameMore: Partial<Node> = {}, pageGuides: Guide[] = [], looseAt = 900): { document: Document; page: Document["manifest"]["pages"][number] } {
  const frame = boxNode("frame", null, [], { geometry: { x: 100, y: 100, width: 400, height: 300, rotation: 0 }, ...frameMore } as Partial<Node>);
  const loose = boxNode("loose", null, [], { geometry: { x: looseAt, y: 800, width: 100, height: 100, rotation: 0 } });
  const document = boxDocument([frame, loose]);
  const page = document.manifest.pages[0]!;
  page.ordered_root_ids = [frame.id, loose.id];
  if (pageGuides.length > 0) page.guides = pageGuides;
  return { document, page };
}

const targetsOf = (s: ReturnType<typeof setup>, exclude: string[] = [], shown?: { guides: boolean; grids: boolean }) =>
  canvasSnapTargets(s.document, s.page, null, exclude, shown);
const movedTo = (s: ReturnType<typeof setup>, rect: ReturnType<typeof box>, exclude: string[] = [], shown?: { guides: boolean; grids: boolean }) => {
  const { x, y } = snapMoveRect(rect, targetsOf(s, exclude, shown), 1).rect;
  return [x, y];
};

const squares = (size: number): FrameLayoutGrid => ({ id: parseId("sq"), kind: "square", size, visible: true });
const rows: FrameLayoutGrid = { id: parseId("rows"), kind: "rows", count: 2, margin: 20, gutter: 10, visible: true };

describe("V5-F08: snapping to guides", () => {
  it("takes a guide of the page from anywhere on the canvas, by an edge or by the middle", () => {
    const s = setup({}, [guide("v", "x", 703), guide("h", "y", 604)]);
    expect(movedTo(s, box(700, 600))).toEqual([703, 604]);
    expect(movedTo(s, box(680, 587))).toEqual([678, 584]); // middle to 703, middle to 604
  });

  it("takes a guide of a frame only for a layer that lies over the frame", () => {
    const s = setup({ guides: [guide("g", "x", 57)] });
    expect(movedTo(s, box(154, 150))).toEqual([157, 150]);
    expect(movedTo(s, box(154, 600))).toEqual([154, 600]);
  });

  it("does not take a guide of a turned frame, of a dragged frame or a hidden one", () => {
    const turned = setup({ guides: [guide("g", "x", 57)], geometry: { x: 100, y: 100, width: 400, height: 300, rotation: 30 } });
    expect(movedTo(turned, box(154, 150))).toEqual([154, 150]);
    const s = setup({ guides: [guide("g", "x", 57)] });
    expect(movedTo(s, box(154, 150), ["frame"])).toEqual([154, 150]);
    const hidden = setup({ guides: [guide("g", "x", 57)] }, [guide("v", "x", 703)]);
    expect(movedTo(hidden, box(154, 150), [], { guides: false, grids: true })).toEqual([154, 150]);
    expect(movedTo(hidden, box(700, 600), [], { guides: false, grids: true })).toEqual([700, 600]);
  });

  it("gives a guide before a layer's edge when both are as near", () => {
    const s = setup({}, [guide("v", "x", 896)], 904);
    // The loose layer's left edge stands at 904, the guide at 896, the moved edge at 900.
    expect(movedTo(s, box(900, 500))[0]).toBe(896);
  });

  it("draws the line of a page guide only as far as the moved layer", () => {
    const s = setup({}, [guide("v", "x", 703)]);
    expect(snapMoveRect(box(700, 600), targetsOf(s), 1).guides).toEqual([{ axis: "x", value: 703, from: 600, to: 640 }]);
  });
});

describe("V5-F08: snapping to row and square grids", () => {
  // Rows of 300 px of height: margin 20, gutter 10, two rows of 125: 120..245 and 255..380 on the canvas.
  it("takes the edges of rows", () => {
    const s = setup({ layout_grids: [rows] });
    expect(movedTo(s, box(200, 258))[1]).toBe(255);
    expect(movedTo(s, box(200, 201))[1]).toBe(205); // bottom edge to 245
  });

  it("takes the nearest line of a square grid, inside the frame only", () => {
    const s = setup({ layout_grids: [squares(32)] });
    expect(movedTo(s, box(166, 162, 40, 44))).toEqual([164, 164]); // 100 + 2 * 32
    expect(movedTo(s, box(166, 610, 40, 44))).toEqual([166, 610]); // below the frame
    expect(snapPoint({ x: 195, y: 229 }, targetsOf(s), 1)).toMatchObject({ x: 196, y: 228 });
    expect(snapResizeRect(box(132, 132, 61, 50), "e", targetsOf(s), 1).rect.width).toBe(64);
  });

  it("does not take hidden grids", () => {
    const s = setup({ layout_grids: [rows, squares(32)] });
    expect(movedTo(s, box(166, 258, 40, 44), [], { guides: true, grids: false })).toEqual([166, 258]);
    const own = setup({ layout_grids: [{ ...squares(32), visible: false } as FrameLayoutGrid] });
    expect(movedTo(own, box(166, 162, 40, 44))).toEqual([166, 162]);
  });

  it("does not take the grids of a turned frame, which are drawn turned", () => {
    const s = setup({ layout_grids: [rows, squares(32)], geometry: { x: 100, y: 100, width: 400, height: 300, rotation: 30 } });
    expect(movedTo(s, box(166, 258, 40, 44))).toEqual([166, 258]);
  });

  it("gives a layer's edge before a grid line when both are as near", () => {
    const s = setup({ layout_grids: [squares(32)] }, [], 168);
    // The loose layer's left edge stands at 168, a grid line at 164, the moved edge at 166.
    expect(movedTo(s, box(166, 150, 40, 30))[0]).toBe(168);
  });
});
