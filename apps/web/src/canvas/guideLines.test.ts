// V5-F08: where the guides and the row and square grids of a page are drawn on the canvas.
import { describe, expect, it } from "vitest";
import { parseId, type Node, type Page } from "@layouthero/core";
import { collectGuideLines } from "./guideLines.ts";
import { collectVisibleLayoutGrids } from "./layoutGrid.ts";

function frame(id: string, extra: Partial<Node>): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 100, y: 50, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
const page = (nodes: Node[], extra: Partial<Page> = {}): Page => ({
  id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((node) => node.id), ...extra,
});

describe("guide lines", () => {
  it("are page lines in canvas coordinates and frame lines across their frame, turned with it", () => {
    const lines = collectGuideLines(
      page(
        [frame("a", { geometry: { x: 100, y: 50, width: 200, height: 100, rotation: 90 }, guides: [{ id: parseId("g"), axis: "x", position: 20 }] })],
        { guides: [{ id: parseId("g"), axis: "y", position: -8, color: { r: 255, g: 0, b: 0, a: 255 } }] },
      ),
      null,
    );
    expect(lines).toEqual([
      { owner: null, id: "g", axis: "y", position: -8, color: "rgb(255 0 0)", span: null, turn: null },
      { owner: "a", id: "g", axis: "x", position: 120, color: null, span: [50, 150], turn: { degrees: 90, x: 200, y: 100 } },
    ]);
  });

  it("leaves out those of a hidden frame", () => {
    expect(collectGuideLines(page([frame("a", { visible: false, guides: [{ id: parseId("g"), axis: "x", position: 0 }] })]), null)).toEqual([]);
  });
});

describe("row and square grids", () => {
  it("draw rows down the frame and squares from its top left corner", () => {
    const [rows, squares] = collectVisibleLayoutGrids(
      page([frame("a", { layout_grids: [
        { id: parseId("r"), kind: "rows", count: 2, margin: 10, gutter: 20, visible: true },
        { id: parseId("s"), kind: "square", size: 64, visible: true },
      ] })]),
      null,
    );
    expect(rows).toMatchObject({ kind: "rows", size: 30, tracks: [{ x: 100, y: 60, width: 200, height: 30 }, { x: 100, y: 110, width: 200, height: 30 }] });
    expect(squares).toMatchObject({ kind: "square", size: 64, box: { x: 100, y: 50, width: 200, height: 100 } });
  });
});
