// K07 stage 4: per-render and per-pointer-move work of the viewport that used to walk the whole
// page. The answers must not change; only the repeated work goes away.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { collectVisibleBaselineGrids } from "./baselineGrid.ts";
import { collectVisibleLayoutGrids } from "./layoutGrid.ts";
import { collectSnapTargets } from "./snap.ts";

function rect(i: number, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(`r${i}`),
    kind: "rect",
    name: `r${i}`,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: i * 10, y: 0, width: 8, height: 8, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  };
}

function pageOf(nodes: Node[]): Page {
  return { id: parseId("p"), name: "p", nodes, ordered_root_ids: nodes.map((n) => n.id) };
}

describe("snap targets memo", () => {
  const page = pageOf([rect(0), rect(1), rect(2, { visible: false })]);
  const scene = [{ id: "r0", x: 1, y: 1, width: 5, height: 5 }] as never;

  it("returns the same list for the same page, scene and excluded ids, and a fresh one otherwise", () => {
    const a = collectSnapTargets(page, scene, ["r1"]);
    expect(collectSnapTargets(page, scene, ["r1"])).toBe(a);
    expect(a.map((t) => t.id)).toEqual(["r0"]);
    expect(a[0]).toMatchObject({ x: 1, y: 1, width: 5, height: 5 });
    const other = collectSnapTargets(page, scene, []);
    expect(other).not.toBe(a);
    expect(other.map((t) => t.id)).toEqual(["r0", "r1"]);
    // a new page object (a commit) or a new scene (a repaint) invalidates it
    expect(collectSnapTargets(pageOf(page.nodes), scene, [])).not.toBe(other);
    expect(collectSnapTargets(page, [...(scene as never[])] as never, [])).not.toBe(other);
    // and the list is what the unmemoized walk gave: hidden nodes are not targets
    expect(collectSnapTargets(page, null, []).map((t) => t.id)).toEqual(["r0", "r1"]);
  });
});

describe("grid overlays on a page without grids", () => {
  it("answer [] and still find a visible grid when there is one", () => {
    const plain = pageOf([rect(0), rect(1)]);
    expect(collectVisibleLayoutGrids(plain, null)).toEqual([]);
    expect(collectVisibleBaselineGrids({} as Document, plain, null)).toEqual([]);

    const frame = rect(3, {
      kind: "frame",
      geometry: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      layout_grids: [
        { id: parseId("grid-1"), kind: "columns", count: 3, margin: 0, gutter: 10, visible: true },
      ],
    });
    const withGrid = pageOf([rect(0), frame]);
    const found = collectVisibleLayoutGrids(withGrid, null);
    expect(found.map((g) => g.nodeId)).toEqual(["r3"]);
    expect(found[0]!.tracks.length).toBe(3);
  });
});
