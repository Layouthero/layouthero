// V5-W02, 0.5.0 (B091): arrow keys on a placed layer move it by one cell; a layer its parent
// puts in place must not get a changed x and y nobody sees.
import { describe, expect, it } from "vitest";
import type { Layout, Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { nudgeDecision, nudgeLayers } from "./nudge.ts";

const gridLayout: Layout = {
  kind: "grid",
  columns: 3,
  gap: 10,
  row_gap: 10,
  padding: { top: 20, right: 20, bottom: 20, left: 20 },
  align: "start",
};
const rowLayout: Layout = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" };

function parents() {
  const document = documentOf("Nudge", [
    [
      layer("frame", "Grid", [0, 0, 400, 300], { layout: gridLayout }),
      layer("frame", "Row", [0, 0, 400, 100], { layout: rowLayout }),
      layer("rect", "Placed", [0, 0, 40, 40], { inside: "Grid", grid_cell: { column: 2, row: 1, rows: 2, justify: "center" } }),
      layer("rect", "Flowing", [0, 0, 40, 40], { inside: "Grid" }),
      layer("rect", "InRow", [0, 0, 40, 40], { inside: "Row" }),
      layer("rect", "Pinned", [0, 0, 40, 40], { inside: "Row", placement: { x: { kind: "start", offset: 5 }, y: { kind: "start", offset: 5 } } }),
      layer("rect", "Free", [0, 0, 40, 40]),
    ],
  ]);
  const page = document.manifest.pages[0]!;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const decide = (name: string, dx: number, dy: number, single = true) => {
    const node = byId.get(name)!;
    return nudgeDecision({ node, parent: node.parent_id ? byId.get(node.parent_id.value) : undefined, dx, dy, single });
  };
  return { decide, byId, document };
}

describe("an arrow on a layer its parent puts in place", () => {
  it("writes nothing: a flowing grid layer and a row layer are held", () => {
    const { decide } = parents();
    expect(decide("Flowing", 1, 0)).toEqual({ kind: "held", name: "Flowing" });
    expect(decide("InRow", 0, 1)).toEqual({ kind: "held", name: "InRow" });
  });

  it("a pinned layer in a row moves by pixels, as does a free layer", () => {
    const { decide } = parents();
    expect(decide("Pinned", 1, 0)).toEqual({ kind: "move" });
    expect(decide("Free", 0, -1)).toEqual({ kind: "move" });
  });
});

describe("an arrow on a placed layer", () => {
  it("moves by one cell, also with Shift, keeping its span and alignment", () => {
    const { decide } = parents();
    expect(decide("Placed", 10, 0)).toEqual({ kind: "cell", id: "Placed", name: "Placed", column: 3, row: 1, cell: { column: 3, row: 1, rows: 2, justify: "center" } });
    expect(decide("Placed", -10, 0)).toEqual({ kind: "cell", id: "Placed", name: "Placed", column: 1, row: 1, cell: { column: 1, row: 1, rows: 2, justify: "center" } });
    expect(decide("Placed", 0, 10)).toMatchObject({ kind: "cell", column: 2, row: 2 });
  });

  it("stops at the edges and says so", () => {
    const { decide } = parents();
    expect(decide("Placed", 0, -1)).toEqual({ kind: "edge", name: "Placed", edge: "first-row" });
    const { byId } = parents();
    const last = byId.get("Placed")!;
    last.grid_cell = { column: 3, row: 100 };
    expect(nudgeDecision({ node: last, parent: byId.get("Grid"), dx: 1, dy: 0, single: true })).toEqual({ kind: "edge", name: "Placed", edge: "last-column" });
    expect(nudgeDecision({ node: last, parent: byId.get("Grid"), dx: 0, dy: 1, single: true })).toEqual({ kind: "edge", name: "Placed", edge: "last-row" });
    last.grid_cell = { column: 2, row: 1 };
    last.grid_span = { columns: 2 };
    expect(nudgeDecision({ node: last, parent: byId.get("Grid"), dx: 1, dy: 0, single: true })).toEqual({ kind: "edge", name: "Placed", edge: "last-column" });
    last.grid_cell = { column: 1, row: 99, rows: 2 };
    expect(nudgeDecision({ node: last, parent: byId.get("Grid"), dx: 0, dy: 1, single: true })).toEqual({ kind: "edge", name: "Placed", edge: "last-row" });
  });

  it("a column past the last one is held, not moved, and a mixed selection does not place", () => {
    const { decide, byId } = parents();
    const past = byId.get("Placed")!;
    past.grid_cell = { column: 5, row: 1 };
    expect(nudgeDecision({ node: past, parent: byId.get("Grid"), dx: 1, dy: 0, single: true })).toEqual({ kind: "held", name: "Placed" });
    const back = byId.get("Placed")!;
    back.grid_cell = { column: 2, row: 1 };
    expect(decide("Placed", 1, 0, false)).toEqual({ kind: "held", name: "Placed" });
  });
});

describe("an arrow that puts a placed layer under a locked one", () => {
  it("says so after the cell it went to", () => {
    const { document } = parents();
    const page = document.manifest.pages[0]!;
    const lock = page.nodes.find((node) => node.name === "Flowing")!;
    Object.assign(lock, { locked: true, grid_cell: { column: 3, row: 1 } });
    const result = nudgeLayers({ document, page, selection: ["Placed"], dx: 1, dy: 0, locale: "en" });
    expect(result.message).toMatch(/: \p{L}+ \d, \p{L}+ \d\. “Placed” now lies under a locked layer\.$/u);
    expect(nudgeLayers({ document, page, selection: ["Placed"], dx: -1, dy: 0, locale: "en" }).message).not.toContain("locked");
  });
});
