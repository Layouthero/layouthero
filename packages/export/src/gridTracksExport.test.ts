// layout.grid-tracks.1 export: the sizes of the columns and rows as grid templates.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const grid = (over: Partial<LayoutGrid> = {}): LayoutGrid => ({ kind: "grid", columns: 4, gap: 0, row_gap: 0, padding, align: "start", ...over });
const sized = grid({
  column_tracks: [{ kind: "px", value: 120 }, { kind: "fr" }, { kind: "auto" }, { kind: "hug" }],
  row_tracks: [{ kind: "fr", value: 2.5 }, { kind: "hug" }],
});

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: null, surface: null,
    ...over,
  } as Node;
}

function doc(layout: LayoutGrid, over: Partial<Node> = {}, breakpoints?: unknown): Document {
  const child = node("c", { parent_id: parseId("g") });
  const frame = node("g", { kind: "frame", layout, children: [child.id], ...over });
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

describe("grid track export", () => {
  it("writes every size, and rows past the named ones as high as their content", () => {
    const css = cssOf(doc(sized));
    expect(css).toContain("grid-template-columns: 120px minmax(0, 1fr) auto max-content;");
    expect(css).toContain("grid-template-rows: minmax(0, 2.5fr) max-content;");
    expect(css).toContain("grid-auto-rows: max-content;");
    const react = exportReact(doc(sized), { format: "react" }).files[0]!.content;
    expect(react).toContain('gridTemplateColumns: "120px minmax(0, 1fr) auto max-content"');
    expect(react).toContain('gridTemplateRows: "minmax(0, 2.5fr) max-content"');
    expect(react).toContain('gridAutoRows: "max-content"');
    const tailwind = exportTailwind(doc(sized)).files.map((f) => f.content).join("\n");
    expect(tailwind).toContain("grid-cols-[120px_minmax(0,1fr)_auto_max-content]");
    expect(tailwind).toContain("grid-rows-[minmax(0,2.5fr)_max-content]");
    expect(tailwind).toContain("auto-rows-[max-content]");
  });

  it("names the content rows also when only columns or only rows have sizes", () => {
    const columns = cssOf(doc(grid({ columns: 2, column_tracks: [{ kind: "px", value: 0 }, { kind: "fr", value: 3 }] })));
    expect(columns).toContain("grid-auto-rows: max-content;");
    expect(columns).not.toContain("grid-template-rows");
    const rows = cssOf(doc(grid({ row_tracks: [{ kind: "px", value: 48 }] })));
    expect(rows).toContain("grid-template-columns: repeat(4, minmax(0, 1fr));");
    expect(rows).toContain("grid-template-rows: 48px;");
  });

  it("keeps an auto row as high as its content in a grid that follows its content up to a maximum", () => {
    const rows = grid({ row_tracks: [{ kind: "auto" }, { kind: "px", value: 48 }] });
    expect(cssOf(doc(rows, { size_mode: ["fixed", "hug"], max: [1000, 100] }))).toContain("grid-template-rows: max-content 48px;");
    // Without a maximum, or with a height of its own, `auto` means the same in every browser.
    expect(cssOf(doc(rows, { size_mode: ["fixed", "hug"], max: [1000, 100_000] }))).toContain("grid-template-rows: auto 48px;");
    expect(cssOf(doc(rows))).toContain("grid-template-rows: auto 48px;");
  });

  it("leaves the CSS of a grid without sizes as it was", () => {
    const css = cssOf(doc(grid(), { size_mode: ["fixed", "hug"], max: [100_000, 100_000] }));
    expect(css).toContain("grid-template-columns: repeat(4, minmax(0, 1fr));");
    expect(css).not.toContain("grid-template-rows");
    expect(css).not.toContain("grid-auto-rows");
  });

  it("takes the sizes back in a width range that has none", () => {
    // Ranges apply under a root that fills the width.
    const document = doc(sized, { size_mode: ["fill", "hug"], max: [100_000, 100_000], width_overrides: [{ range_ids: [parseId("sm")], set: { layout: grid({ columns: 1 }) } }] } as Partial<Node>, [
      { id: parseId("sm"), name: "Phone", min_width: 0, max_width: 599 },
    ]);
    const range = cssOf(document).split(/@media \(0px <= width < \d+px\) \{/)[1]!;
    expect(range).toContain("grid-template-columns: repeat(1, minmax(0, 1fr));");
    expect(range).toContain("grid-template-rows: revert;");
    expect(range).toContain("grid-auto-rows: revert;");
  });
});
