// A layer's box can be one the page works out while its size mode says Fixed: a percent size, and a size a width range
// gives it. What is written once for a box (a drawing, a cropped picture, an angular gradient) has to know.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";
import { angularGradientExport } from "./surface";

const RED = { r: 200, g: 0, b: 0, a: 255 };
const half = { width: { percent: 50, of: "parent" as const } };

function layer(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: parseId("root"), children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "solid", ...RED }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}

function page(node: Node): Document {
  const root = layer("root", { kind: "frame", parent_id: null, children: [node.id], size_mode: ["fill", "fixed"], geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, paint: { kind: "none" } });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
      breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 }],
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, node], ordered_root_ids: [root.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const ranged = (set: object): Node["width_overrides"] => [{ range_ids: [parseId("phone")], set }] as unknown as Node["width_overrides"];
const html = (node: Node) => exportHtml(page(node), { format: "html" }).files.find((file) => file.path.endsWith(".html"))!.content;
const svg = (node: Node) => /<svg [^>]*>/.exec(html(node))![0];

describe("a drawing whose box is not the stored one", () => {
  const shape = (over: Partial<Node>) => layer("a", { shape: { kind: "polygon", sides: 3 }, ...over });
  const stretched = 'width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none"';

  it("stretches with a percent size, also one a width range alone gives", () => {
    expect(svg(shape({ size_rel: half }))).toContain(stretched);
    expect(svg(shape({ width_overrides: ranged({ size_rel: half }) }))).toContain(stretched);
    expect(exportReact(page(shape({ size_rel: half })), { format: "react" }).files[0]!.content).toContain('preserveAspectRatio: "none"');
  });

  it("stretches with the size a width range gives it", () => {
    expect(svg(shape({ width_overrides: ranged({ size: { width: 200 } }) }))).toContain(stretched);
    expect(svg(shape({ width_overrides: ranged({ margin: { left: 4 } }) }))).toContain('width="100" height="100"');
  });

  it("fits an icon on its grid into the box it has, as the editor does", () => {
    const icon = layer("a", {
      geometry: { x: 0, y: 0, width: 96, height: 48, rotation: 0 }, size_rel: half,
      surface: { curves: [{ id: "c", p0: { x: 2, y: 2 }, c1: { x: 2, y: 2 }, c2: { x: 22, y: 22 }, p1: { x: 22, y: 22 } }], drawing_box: { width: 24, height: 24, line_width: 2 } } as Node["surface"],
    });
    expect(svg(icon)).toContain('width="100%" height="100%" viewBox="24 0 48 48"');
    expect(svg(icon)).not.toContain("preserveAspectRatio");
    // Its line grows with it, as in the editor.
    expect(html(icon)).not.toContain("non-scaling-stroke");
    // So does the size that a width range alone gives, and a range that leaves the size alone changes nothing.
    const fixed = { ...icon, size_rel: undefined } as Node;
    expect(svg({ ...fixed, width_overrides: ranged({ size: { width: 200 } }) })).toContain('width="100%" height="100%"');
    expect(svg({ ...fixed, width_overrides: ranged({ margin: { left: 4 } }) })).toContain('width="96" height="48"');
  });

  it("keeps the width of a line that is said to keep it", () => {
    const icon = layer("a", { size_rel: half, surface: { curves: [{ id: "c", p0: { x: 2, y: 2 }, c1: { x: 2, y: 2 }, c2: { x: 22, y: 22 }, p1: { x: 22, y: 22 } }], strokes: [{ id: "s", visible: true, color: { r: 0, g: 0, b: 0, a: 255 }, weight: 2, align: "center", join: "round", cap: "round" }], drawing_box: { width: 24, height: 24, line_width: 2, line_fixed: true } } as unknown as Node["surface"] });
    expect(html(icon)).toContain('vector-effect="non-scaling-stroke"');
  });
});

describe("a gradient whose box is a percent", () => {
  it("does not call a conic gradient exact on a square that a percent makes another shape", () => {
    expect(angularGradientExport(layer("a")).exact).toBe(true);
    expect(angularGradientExport(layer("a", { size_rel: half })).exact).toBe(false);
  });
});
