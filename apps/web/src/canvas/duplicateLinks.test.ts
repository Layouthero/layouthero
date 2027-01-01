import { describe, expect, it } from "vitest";
import { parseId, type Node } from "@layouthero/core";
import { copySubtree } from "./duplicate.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100, 100], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

describe("copySubtree carries links to the copies", () => {
  it("points a copied node: link at the copy inside the subtree", () => {
    const heading = node("heading");
    const menu = node("menu", { children: [parseId("heading")], link: { to: "node:heading" } });
    heading.parent_id = parseId("menu");
    const byId = new Map([["menu", menu], ["heading", heading]]);
    const copies = copySubtree(byId, "menu", (id) => (id === "menu" ? "menu-copy" : id === "heading" ? "heading-copy" : undefined));
    expect(copies[0]!.link).toEqual({ to: "node:heading-copy" });
  });
});
