// V5-W02, 0.5.0: where a cell is written, for a drop and for an arrow alike. The inspector's
// chosen range wins; else the shown width's range, but only when the layer already has its own
// grid_cell there; else the base. Everything else in a batch goes to the base.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { cellRangeFor } from "./cellRange.ts";

const breakpoints = [
  { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 },
  { id: parseId("wide"), name: "Wide", min_width: 500, max_width: null },
];

function nodeWith(overrides?: Node["width_overrides"]): Node {
  const document = documentOf("Cell range", [[layer("rect", "Card", [0, 0, 40, 40], { width_overrides: overrides })]]);
  return document.manifest.pages[0]!.nodes[0]!;
}

const doc = (): Document => {
  const document = documentOf("Cell range", [[layer("rect", "Card", [0, 0, 40, 40])]]);
  document.manifest.breakpoints = breakpoints;
  return document;
};

describe("where a cell is written", () => {
  it("the inspector's chosen range wins, over the shown width's range", () => {
    expect(cellRangeFor({ document: doc(), node: nodeWith(), chosenRangeId: "wide", shownRangeId: "phone" })).toBe("wide");
  });

  it("the shown range, but only when the layer already has its own grid_cell there", () => {
    const withCell = nodeWith([{ range_ids: [{ value: "phone" }], set: { grid_cell: { rows: 2 } } }]);
    expect(cellRangeFor({ document: doc(), node: withCell, chosenRangeId: null, shownRangeId: "phone" })).toBe("phone");
    expect(cellRangeFor({ document: doc(), node: withCell, chosenRangeId: null, shownRangeId: "wide" })).toBeNull();
    expect(cellRangeFor({ document: doc(), node: nodeWith(), chosenRangeId: null, shownRangeId: "phone" })).toBeNull();
  });

  it("else the base, and a chosen range that does not exist does not count", () => {
    expect(cellRangeFor({ document: doc(), node: nodeWith(), chosenRangeId: null, shownRangeId: null })).toBeNull();
    expect(cellRangeFor({ document: doc(), node: nodeWith(), chosenRangeId: "gone", shownRangeId: null })).toBeNull();
  });

  it("a document without breakpoints writes to the base", () => {
    const noRanges = doc();
    delete noRanges.manifest.breakpoints;
    const withCell = nodeWith([{ range_ids: [{ value: "phone" }], set: { grid_cell: { rows: 2 } } }]);
    expect(cellRangeFor({ document: noRanges, node: withCell, chosenRangeId: "phone", shownRangeId: "phone" })).toBeNull();
  });
});
