import { describe, expect, it } from "vitest";
import { parseId, pointToCopies, type Node } from "./index";

const node = (extra: Partial<Node>): Node => ({
  id: parseId("copy"), kind: "frame", name: "copy", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100, 100], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

describe("pointToCopies remaps site links", () => {
  it("points node: links at copies, keeps the rest, and remaps override values", () => {
    const copy = node({
      link: { to: "node:heading" },
      text: {
        characters: "abcd", font_id: "inter-regular-4.0", font_size: 16,
        runs: [
          { start: 0, end: 2, link: "node:heading" },
          { start: 2, end: 4, link: "node:outside" },
        ],
      },
      overrides: { "child.link": { to: "node:heading" }, "other.text": { runs: [{ start: 0, end: 1, link: "node:heading" }] } },
    });
    pointToCopies(copy, (id) => (id === "heading" ? "heading-copy" : undefined));
    expect(copy.link).toEqual({ to: "node:heading-copy" });
    expect(copy.text?.runs).toEqual([
      { start: 0, end: 2, link: "node:heading-copy" },
      { start: 2, end: 4, link: "node:outside" },
    ]);
    expect(copy.overrides["child.link"]).toEqual({ to: "node:heading-copy" });
    expect((copy.overrides["other.text"] as { runs: unknown[] }).runs).toEqual([{ start: 0, end: 1, link: "node:heading-copy" }]);
  });

  it("points a page: link at the new page when a page copy is given", () => {
    const copy = node({ link: { to: "page:page-1" } });
    pointToCopies(copy, () => undefined, () => true, (id) => (id === "page-1" ? "page-2" : undefined));
    expect(copy.link).toEqual({ to: "page:page-2" });
  });
});
