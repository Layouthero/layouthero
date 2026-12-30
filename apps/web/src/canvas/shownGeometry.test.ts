// The drawn size of a percent axis, as the canvas shows it (0.5.1, point B).
import { describe, expect, it } from "vitest";
import { parseId, type Node, type Page } from "@layouthero/core";
import { shownGeometry } from "./shownGeometry.ts";
import type { SceneBox } from "./types.ts";

function node(id: string, parent: string | null, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

const page: Page = {
  id: parseId("pg"), name: "P",
  nodes: [
    node("parent", null, {}),
    node("child", "parent", { size_rel: { width: { of: "parent", percent: 50 } } }),
    node("plain", "parent", {}),
  ],
  ordered_root_ids: [parseId("parent")],
} as unknown as Page;

const scene: SceneBox[] = [
  { id: "parent", kind: "frame", x: 0, y: 0, width: 672, height: 200, painted: true },
  { id: "child", kind: "rect", x: 0, y: 0, width: 336, height: 40, painted: true },
  { id: "plain", kind: "rect", x: 400, y: 0, width: 120, height: 40, painted: true },
];

describe("shownGeometry for a percent size", () => {
  it("shows the drawn width of a percent axis, not the stored one", () => {
    expect(shownGeometry(page, page.nodes[1]!, scene).width).toBe(336);
  });

  it("keeps the stored width of a plain fixed layer", () => {
    expect(shownGeometry(page, page.nodes[2]!, scene).width).toBe(120);
  });
});
