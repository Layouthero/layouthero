// layout.grid-place.1 export: a cell, the spans and the alignment of a layer as CSS grid placement.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type GridCell, type LayoutGrid, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const grid = (over: Partial<LayoutGrid> = {}): LayoutGrid => ({ kind: "grid", columns: 3, gap: 0, row_gap: 0, padding, align: "start", ...over });

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 14, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: null, surface: null,
    ...over,
  } as Node;
}

function doc(cell: GridCell | undefined, over: Partial<Node> = {}, layout = grid(), breakpoints?: unknown): Document {
  const child = node("c", { parent_id: parseId("g"), ...(cell ? { grid_cell: cell } : {}), ...over });
  const frame = node("g", { kind: "frame", layout, children: [child.id] });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "p", nodes: [frame, child], ordered_root_ids: [frame.id] }],
      active_branch: null, revision: 1,
      ...(breakpoints ? { breakpoints } : {}),
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const cssOf = (document: Document) => exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
/** The declarations of the rule of one layer. */
const ruleOf = (css: string, id: string) => css.match(new RegExp(`\\.lh-${id} \\{([^}]*)\\}`))![1]!;

describe("grid cell export", () => {
  it("writes nothing new for a grid without cells", () => {
    const document = doc(undefined);
    Object.assign(document.manifest.pages[0]!.nodes[0]!, { size_mode: ["fixed", "hug"], max: [100_000, 100_000] });
    const css = cssOf(document);
    for (const name of ["grid-row", "grid-column", "justify-self", "align-self", "grid-auto-rows"]) expect(css).not.toContain(name);
  });

  it("writes the cell, the spans and the alignment in HTML, React and Tailwind", () => {
    const document = doc({ column: 2, row: 3, rows: 2, justify: "center", align: "end" }, { grid_span: { columns: 2 } });
    const rule = ruleOf(cssOf(document), "c");
    expect(rule).toContain("grid-column: 2 / span 2;");
    expect(rule).toContain("grid-row: 3 / span 2;");
    expect(rule).toContain("justify-self: safe center;");
    expect(rule).toContain("align-self: safe end;");
    expect(rule).toContain("width: 12px;");
    expect(ruleOf(cssOf(document), "g")).toContain("grid-auto-rows: max-content;");
    const react = exportReact(document, { format: "react" }).files[0]!.content;
    expect(react).toContain('gridColumn: "2 / span 2"');
    expect(react).toContain('gridRow: "3 / span 2"');
    const tailwind = exportTailwind(document).files.map((f) => f.content).join("\n");
    for (const utility of ["[grid-column:2_/_span_2]", "[grid-row:3_/_span_2]", "[justify-self:safe_center]", "[align-self:safe_end]"]) {
      expect(tailwind).toContain(utility);
    }
  });

  it("gives a stretched layer no size of its own on that axis, and a filling one stays filling", () => {
    const stretched = ruleOf(cssOf(doc({ justify: "stretch", align: "stretch" })), "c");
    expect(stretched).toContain("justify-self: stretch;");
    expect(stretched).toContain("align-self: stretch;");
    expect(stretched).not.toMatch(/(^|\s)(width|height): /);
    const filling = ruleOf(cssOf(doc({ justify: "end", align: "end" }, { size_mode: ["fill", "fill"], max: [100_000, 100_000] })), "c");
    expect(filling).toContain("justify-self: stretch;");
    expect(filling).toContain("align-self: stretch;");
    // With a maximum it may be smaller than its cell: then it keeps its alignment.
    const limited = ruleOf(cssOf(doc({ justify: "end", align: "center" }, { size_mode: ["fill", "fill"], max: [50, 100_000] })), "c");
    expect(limited).toContain("justify-self: safe end;");
    expect(limited).toContain("width: 100%;");
    expect(limited).toContain("align-self: stretch;");
    const own = ruleOf(cssOf(doc({ justify: "start" }, {}, grid({ align: "justify" }))), "c");
    expect(own).toContain("justify-self: start;");
    expect(own).toContain("width: 12px;");
  });

  it("leaves out a column past the last one, and cuts a span at it", () => {
    const beyond = ruleOf(cssOf(doc({ column: 4, row: 2, rows: 3 })), "c");
    expect(beyond).not.toContain("grid-column");
    expect(beyond).toContain("grid-row: span 3;");
    const cut = ruleOf(cssOf(doc({ column: 3, row: 1 }, { grid_span: { columns: 2 } })), "c");
    expect(cut).toContain("grid-column: 3;");
  });

  it("takes the cell back in a width range", () => {
    const ranges = [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 }];
    const document = doc({ column: 2, row: 2 }, { width_overrides: [{ range_ids: [parseId("narrow")], set: { grid_cell: null } }] }, grid(), ranges);
    document.manifest.pages[0]!.nodes[0]!.size_mode = ["fill", "fixed"];
    const media = cssOf(document).split("@media (0px <= width < 600px)")[1]!;
    expect(media).toContain("grid-column: revert");
    expect(media).toContain("grid-row: revert");
  });
});
