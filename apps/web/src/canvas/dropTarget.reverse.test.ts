// Dropping into a reversed layout: the place follows the eye, so the layer that
// comes next in flow order is the one on the visual left.
import { describe, expect, it } from "vitest";
import { parseId, type Node, type Page } from "@layouthero/core";
import { dropFinder } from "./dropTarget.ts";

function node(id: string, parent: string | null, children: string[], layout: Node["layout"]): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 60, height: 60, rotation: 0 }, layout,
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as unknown as Node;
}

function setup(reverse: boolean): Page {
  const layout = { kind: "row" as const, gap: 20, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" as const, ...(reverse ? { reverse: true as const } : {}) };
  return {
    id: parseId("pg"), name: "S",
    nodes: [
      node("parent", null, ["a", "b", "c"], layout),
      node("a", "parent", [], { kind: "none" }),
      node("b", "parent", [], { kind: "none" }),
      node("c", "parent", [], { kind: "none" }),
    ],
    ordered_root_ids: [parseId("parent")],
  } as unknown as Page;
}

// In a reversed row the first layer in the list stands on the right.
const reversedScene = [
  { id: "parent", x: 0, y: 0, width: 400, height: 100, painted: true },
  { id: "a", x: 320, y: 20, width: 60, height: 60, painted: true },
  { id: "b", x: 160, y: 20, width: 60, height: 60, painted: true },
  { id: "c", x: 0, y: 20, width: 60, height: 60, painted: true },
];
const plainScene = [
  { id: "parent", x: 0, y: 0, width: 400, height: 100, painted: true },
  { id: "a", x: 0, y: 20, width: 60, height: 60, painted: true },
  { id: "b", x: 160, y: 20, width: 60, height: 60, painted: true },
  { id: "c", x: 320, y: 20, width: 60, height: 60, painted: true },
];

describe("dropFinder.slotAt with strokes that take space", () => {
  it("starts an empty frame's line at the effective padding", () => {
    const layout = { kind: "row" as const, gap: 20, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" as const, strokes_take_space: true as const };
    const page = {
      id: parseId("pg"), name: "S",
      nodes: [{ ...node("parent", null, [], layout), surface: { strokes: [{ id: "s", visible: true, thickness: 12, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }] } }],
      ordered_root_ids: [parseId("parent")],
    } as unknown as Page;
    const finder = dropFinder(page, [{ id: "parent", x: 0, y: 0, width: 400, height: 100, painted: true }]);
    expect(finder.slotAt("parent", 5, 50)?.line).toMatchObject({ x0: 22, y0: 22 });
  });
});

describe("dropFinder.slotAt in a reversed row", () => {
  it("drops at the visual left end at the end of the list", () => {
    const finder = dropFinder(setup(true), reversedScene);
    expect(finder.slotAt("parent", 30, 50)?.before).toBeNull();
  });

  it("drops between two layers before the one on the visual left", () => {
    const finder = dropFinder(setup(true), reversedScene);
    expect(finder.slotAt("parent", 110, 50)?.before).toBe("c");
    expect(finder.slotAt("parent", 270, 50)?.before).toBe("b");
  });

  it("keeps the plain order without reverse", () => {
    const finder = dropFinder(setup(false), plainScene);
    expect(finder.slotAt("parent", 10, 50)?.before).toBe("a");
    expect(finder.slotAt("parent", 110, 50)?.before).toBe("b");
  });
});
