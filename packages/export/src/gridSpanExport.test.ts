// layout.grid-span.1 export: `grid-column: span N`, clamped to the grid like the engine.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: null, surface: null,
    ...over,
  } as Node;
}

function doc(spans: number[]): Document {
  const children = spans.map((columns, index) =>
    node(`c${index}`, { parent_id: parseId("g"), ...(columns > 1 ? { grid_span: { columns } } : {}) }),
  );
  const grid = node("g", {
    kind: "frame",
    layout: { kind: "grid", columns: 3, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    children: children.map((child) => child.id),
  });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "p", nodes: [grid, ...children], ordered_root_ids: [grid.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("grid span export", () => {
  it("writes grid-column only for spans, clamped with a warning", () => {
    const out = exportHtml(doc([1, 2, 5]), { format: "html" });
    const css = out.files.find((f) => f.path.endsWith(".css"))!.content;
    expect(css.match(/grid-column: [^;]+;/g)).toEqual(["grid-column: span 2;", "grid-column: span 3;"]);
    expect(out.diagnostics.filter((d) => d.ruleId === "GRID_SPAN_CLAMPED").map((d) => d.nodeId?.value)).toEqual(["c2"]);
    const react = exportReact(doc([2]), { format: "react" }).files[0]!.content;
    expect(react).toContain('gridColumn: "span 2"');
    expect(exportHtml(doc([1, 1]), { format: "html" }).files[1]!.content).not.toContain("grid-column");
  });
});
