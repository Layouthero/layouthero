// An icon is drawn on a grid that is fitted into the box of its layer. The page can give that box another size than the
// one the layer holds: it fills, it hugs, or a width range changes it. The exported drawing has to follow.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

const RED = { r: 200, g: 0, b: 0, a: 255 };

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

const line = { id: "c", p0: { x: 2, y: 2 }, c1: { x: 2, y: 2 }, c2: { x: 22, y: 22 }, p1: { x: 22, y: 22 } };
const icon = (over: Partial<Node>) =>
  layer("a", { geometry: { x: 0, y: 0, width: 96, height: 48, rotation: 0 }, surface: { curves: [line], drawing_box: { width: 24, height: 24, line_width: 2 } } as Node["surface"], ...over });
const follows = 'width="100%" height="100%" viewBox="24 0 48 48"';

describe("an exported icon whose box is not the stored one", () => {
  it("is fitted into a box that fills or hugs, as the editor does", () => {
    expect(svg(icon({ size_mode: ["fill", "fixed"] }))).toContain(follows);
    expect(svg(icon({ size_mode: ["fixed", "hug"] }))).toContain(follows);
    expect(exportReact(page(icon({ size_mode: ["fill", "fixed"] })), { format: "react" }).files[0]!.content).toContain('width: "100%", height: "100%", viewBox: "24 0 48 48"');
    // Its line grows with it, as in the editor.
    expect(html(icon({ size_mode: ["fill", "fixed"] }))).not.toContain("non-scaling-stroke");
  });

  it("is fitted into the size a width range gives it, and keeps px where nothing changes the box", () => {
    expect(svg(icon({ width_overrides: ranged({ size: { width: 200 } }) }))).toContain(follows);
    expect(svg(icon({ width_overrides: ranged({ size_mode: ["fill", "fixed"] }) }))).toContain(follows);
    expect(svg(icon({ width_overrides: ranged({ visible: false }) }))).toContain('width="96" height="48"');
    expect(svg(icon({}))).toContain('width="96" height="48"');
  });

  it("keeps the width of a line that is said to keep it", () => {
    const kept = { curves: [line], strokes: [{ id: "s", visible: true, color: { r: 0, g: 0, b: 0, a: 255 }, weight: 2, align: "center", join: "round", cap: "round" }], drawing_box: { width: 24, height: 24, line_width: 2, line_fixed: true } } as unknown as Node["surface"];
    expect(html(icon({ size_mode: ["fill", "fixed"], surface: kept }))).toContain('vector-effect="non-scaling-stroke"');
    expect(html(icon({ surface: kept }))).not.toContain("non-scaling-stroke");
  });
});
