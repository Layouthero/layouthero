// The note "SVG and PDF have no links" is about the picture that is drawn: its instances made into layers, and no
// layer it leaves out.
import { describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node, type PictureSource } from "@layouthero/core";
import { pictureHoldsLinks, picturePrivacy } from "./picturePrivacy";

const node = (id: string, kind: Node["kind"], at: readonly [number, number, number, number], over: Partial<Node> = {}, children: string[] = []): Node =>
  ({
    id: parseId(id), kind, name: id, parent_id: null, children: children.map((child) => parseId(child)), visible: true, locked: false,
    geometry: { x: at[0], y: at[1], width: at[2], height: at[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [2000, 2000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  }) as Node;
const inside = (parent: string, child: Node): Node => ({ ...child, parent_id: parseId(parent) });
const link = { to: "https://example.org/" };

function documentOf(nodes: Node[], components: Component[] = []): Document {
  const areas = [{ id: parseId("area"), name: "Area", rect: { x: 1000, y: 0, width: 200, height: 200 }, include_shadows: false }];
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id), export_areas: areas }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}
const card: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
  nodes: [node("card-root", "frame", [0, 0, 100, 60], {}, ["card-btn"]), inside("card-root", node("card-btn", "rect", [10, 10, 40, 20], { link }))],
  overrides_whitelist: [],
} as unknown as Component;
const words = { characters: "Read more", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 4, link: "https://example.org/" }] };
const layers = (...ids: string[]): PictureSource => ({ kind: "layers", layer_ids: ids });

describe("pictureHoldsLinks asks the drawn picture", () => {
  it("finds a link that comes from a component", () => {
    const document = documentOf(
      [node("frame", "frame", [0, 0, 300, 200], {}, ["use"]), inside("frame", node("use", "instance", [0, 0, 100, 60], { component_ref: parseId("card") }))],
      [card],
    );
    expect(pictureHoldsLinks(document, "pg", layers("frame"))).toBe(true);
    expect(pictureHoldsLinks(document, "pg", layers("use"))).toBe(true);
  });

  it("says nothing about a private layer the picture does not show", () => {
    const document = documentOf([
      node("frame", "frame", [0, 0, 300, 200], {}, ["secret"]),
      inside("frame", node("secret", "text", [0, 0, 100, 20], { semantic_role: "private", text: words as never, link })),
    ]);
    expect(pictureHoldsLinks(picturePrivacy(document, "pg", layers("frame")).document, "pg", layers("frame"))).toBe(false);
    expect(pictureHoldsLinks(document, "pg", layers("frame"))).toBe(true);
  });

  it("finds a link in an export area where the layer stands, not at its place inside its parent", () => {
    const document = documentOf([
      node("far", "frame", [1000, 0, 300, 200], {}, ["linked"]),
      inside("far", node("linked", "rect", [10, 10, 40, 20], { link })),
      node("near", "frame", [0, 0, 300, 200], {}, ["elsewhere"]),
      inside("near", node("elsewhere", "rect", [1010, 10, 40, 20], { link })),
    ]);
    expect(pictureHoldsLinks(document, "pg", { kind: "area", area_id: "area" })).toBe(true);
    const without = documentOf([node("near", "frame", [800, 0, 100, 100], {}, ["linked"]), inside("near", node("linked", "rect", [1010, 10, 40, 20], { link }))]);
    expect(pictureHoldsLinks(without, "pg", { kind: "area", area_id: "area" })).toBe(false);
  });

  it("says nothing about a layer inside a hidden one", () => {
    const document = documentOf([
      node("frame", "frame", [0, 0, 300, 200], {}, ["group"]),
      inside("frame", node("group", "frame", [0, 0, 100, 100], { visible: false }, ["linked"])),
      inside("group", node("linked", "rect", [0, 0, 40, 20], { link })),
    ]);
    expect(pictureHoldsLinks(document, "pg", layers("frame"))).toBe(false);
  });
});
