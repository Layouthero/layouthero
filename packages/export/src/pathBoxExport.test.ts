// V5-F07 `paint.path-box.1` in the HTML, React and Tailwind exports: points are written as they are drawn in the
// layer's box.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type PathBoxSize } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

function layer(id: string, kind: Node["kind"], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parseId("root"), children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 50, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}

function makeDoc(layers: Node[]): Document {
  const root = layer("root", "frame", { parent_id: null, children: layers.map((node) => node.id), geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, paint: { kind: "none" } });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...layers], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

/** A straight line from corner to corner of a box of 100 x 100. */
const path = (path_box: PathBoxSize, size: Node["size_mode"] = ["fixed", "fixed"]): Node =>
  layer("path", "rect", {
    size_mode: size,
    surface: {
      path_box,
      path_open: true,
      curves: [{ id: "c", p0: { x: 0, y: 0 }, c1: { x: 25, y: 25 }, c2: { x: 75, y: 75 }, p1: { x: 100, y: 100 } }],
      strokes: [{ id: "k", visible: true, thickness: 4, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }],
    },
  });

const options = { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true } as const;
const exports = (document: Document): string[] => [
  exportHtml(document, options).files.find((file) => file.path.endsWith(".html"))!.content,
  exportReact(document, { ...options, format: "react" }).files[0]!.content,
  exportTailwind(document).files.find((file) => file.path.endsWith(".html"))!.content,
];

describe("export of a path written for another size", () => {
  const box = { width: 100, height: 100 };

  it("writes the points times box/path_box in every format", () => {
    for (const content of exports(makeDoc([path(box)]))) expect(content).toContain("M0 0C50 12.5 150 37.5 200 50");
  });

  it("stretches the viewBox of a Fill or Hug size by the box it has, not by the box the points were written for", () => {
    for (const content of exports(makeDoc([path(box, ["fill", "fixed"])]))) {
      expect(content).toContain("0 0 200 50");
      expect(content).toContain("M0 0C50 12.5 150 37.5 200 50");
    }
  });
});
