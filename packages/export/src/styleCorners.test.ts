// 0.4.10: the exports draw the corners of a saved style, not only a layer's own.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const corners = { radii: [8, 8, 8, 8] as [number, number, number, number], smooth: 0, proportion_lock: false };

function documentOf(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
    styles: [{ id: parseId("look"), name: "Look", kind: "appearance" as const, fills: [], corners }],
  } as Document;
}

const node = (id: string): Node =>
  ({
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, style: "look",
  }) as unknown as Node;

describe("a layer that takes its corners from a style", () => {
  it("HTML and CSS draw them", () => {
    const files = exportHtml(documentOf([node("n1")]), { format: "html" }).files.map((file) => file.content).join("\n");
    expect(files).toContain("border-radius: 8px 8px 8px 8px");
  });

  it("React draws them", () => {
    const files = exportReact(documentOf([node("n1")]), { format: "react" }).files.map((file) => file.content).join("\n");
    expect(files).toContain("8px");
    expect(files).toMatch(/border[-]?[Rr]adius/);
  });

  it("Tailwind draws them", () => {
    const files = exportTailwind(documentOf([node("n1")])).files.map((file) => file.content).join("\n");
    expect(files).toMatch(/rounded/);
    expect(files).toContain("8px");
  });
});
