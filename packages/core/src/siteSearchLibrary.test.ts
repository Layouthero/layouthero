import { describe, expect, it } from "vitest";
import { canonicalJson, createLibraryRelease, parseId, type Component } from "./index";

const component: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("root"),
  nodes: [{ id: parseId("root"), kind: "frame", name: "root", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null }],
  overrides_whitelist: [],
};

describe("library publishing and site fields", () => {
  it("a release takes components only: no manifest.site and no page web", () => {
    const release = createLibraryRelease("1.0.0", [component], null);
    expect(canonicalJson(release)).not.toContain('"site"');
    expect(canonicalJson(release)).not.toContain('"web"');
    expect(release.components.map((item) => item.id.value)).toEqual(["card"]);
  });
});
