// Auto-layout export: children of a row/column/wrap/grid frame flow in the parent as CSS flex/grid
// items; roots and children of a `none` frame stay absolute. The pixel-level check against the
// engine is apps/web/src/export/layoutExport.browser.test.ts.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Layout, type Node, type SizeMode } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

const pad = (v: number) => ({ top: v, right: v, bottom: v, left: v });

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 7, y: 9, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    surface: null,
    ...over,
  } as Node;
}

function family(parentLayout: Layout, kids: Array<[string, [SizeMode, SizeMode]]>, parentOver: Partial<Node> = {}): Document {
  const parent = node("p", {
    kind: "frame",
    layout: parentLayout,
    children: kids.map(([id]) => parseId(id)),
    ...parentOver,
  });
  const children = kids.map(([id, mode]) => node(id, { parent_id: parseId("p"), size_mode: mode }));
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes: [parent, ...children], ordered_root_ids: [parent.id] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

function rules(doc: Document): Record<string, string> {
  const sheet = exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  const out: Record<string, string> = {};
  for (const match of sheet.matchAll(/^\.(lh-[\w-]+) \{\n([\s\S]*?)\n\}/gm)) out[match[1]!] = match[2]!;
  return out;
}

const row: Layout = { kind: "row", gap: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" };

describe("auto-layout export: children flow in their parent", () => {
  it("a child of a row is a flex item, not absolute", () => {
    const css = rules(family(row, [["a", ["fixed", "fixed"]]]));
    expect(css["lh-a"]).toContain("position: relative;");
    expect(css["lh-a"]).not.toMatch(/position: absolute|^\s*left:|^\s*top:/m);
    expect(css["lh-p"]).toContain("position: absolute;"); // the root itself stays placed
    expect(css["lh-p"]).toContain("padding: 1px 2px 3px 4px;");
    expect(css["lh-p"]).toContain("gap: 8px;");
  });

  it("Fixed, Hug and Fill write their own flex sizing on the main axis (row: width)", () => {
    const css = rules(family(row, [["fx", ["fixed", "fixed"]], ["hg", ["hug", "hug"]], ["fl", ["fill", "fill"]]]));
    expect(css["lh-fx"]).toMatch(/width: 100px;[\s\S]*flex: 0 0 auto;/);
    expect(css["lh-fx"]).toContain("height: 40px;");
    expect(css["lh-hg"]).toContain("flex: 0 0 auto;");
    expect(css["lh-hg"]).not.toMatch(/^\s*(width|height):/m);
    expect(css["lh-fl"]).toContain("flex: 1 1 0px;");
    expect(css["lh-fl"]).toContain("align-self: stretch;");
    expect(css["lh-fl"]).not.toMatch(/width: 100%|height: 100%/);
  });

  it("a column swaps the axes: Fill height grows, Fill width stretches", () => {
    const css = rules(family({ ...row, kind: "column" }, [["fl", ["fill", "fill"]]]));
    expect(css["lh-p"]).toContain("flex-direction: column;");
    expect(css["lh-fl"]).toContain("flex: 1 1 0px;");
    expect(css["lh-fl"]).toContain("align-self: stretch;");
  });

  it("alignment drives both axes like the engine; overflow never goes negative (safe)", () => {
    const at = (align: "start" | "center" | "end" | "justify") => rules(family({ ...row, align }, [["a", ["fixed", "fixed"]]]))["lh-p"]!;
    expect(at("start")).toMatch(/align-items: flex-start;[\s\S]*justify-content: flex-start;/);
    expect(at("center")).toMatch(/align-items: safe center;[\s\S]*justify-content: safe center;/);
    expect(at("end")).toMatch(/align-items: safe flex-end;[\s\S]*justify-content: safe flex-end;/);
    expect(at("justify")).toMatch(/align-items: flex-start;[\s\S]*justify-content: space-between;/);
  });

  it("around and evenly write space-around / space-evenly, plain: every browser falls back to the start on overflow, like the engine", () => {
    const at = (kind: "row" | "column" | "wrap", distribute: "around" | "evenly") => {
      const layout = kind === "wrap"
        ? { kind, gap: 8, row_gap: 4, padding: pad(0), align: "start", distribute } as Layout
        : { kind, gap: 8, padding: pad(0), align: "start", distribute } as Layout;
      return rules(family(layout, [["a", ["fixed", "fixed"]]]))["lh-p"]!;
    };
    for (const kind of ["row", "column", "wrap"] as const) {
      expect(at(kind, "around")).toContain("justify-content: space-around;");
      expect(at(kind, "evenly")).toContain("justify-content: space-evenly;");
    }
  });

  it("a wrap writes align-content for align_content; a missing key stays flex-start", () => {
    const at = (align_content?: "center" | "end" | "between" | "around" | "evenly") => {
      const layout = { kind: "wrap", gap: 8, row_gap: 4, padding: pad(0), align: "start", ...(align_content ? { align_content } : {}) } as Layout;
      return rules(family(layout, [["a", ["fixed", "fixed"]]]))["lh-p"]!;
    };
    expect(at()).toContain("align-content: flex-start;");
    expect(at("center")).toContain("align-content: center;");
    expect(at("end")).toContain("align-content: flex-end;");
    expect(at("between")).toContain("align-content: space-between;");
    expect(at("around")).toContain("align-content: space-around;");
    expect(at("evenly")).toContain("align-content: space-evenly;");
  });

  it("a negative gap writes no CSS gap: start margins on the items and the same added to the start padding", () => {
    const rowCss = rules(family({ kind: "row", gap: -8, padding: pad(4), align: "start" }, [["a", ["fixed", "fixed"]], ["b", ["fixed", "fixed"]]]));
    expect(rowCss["lh-p"]).toContain("gap: 0px;");
    expect(rowCss["lh-p"]).toContain("padding: 4px 4px 4px 12px;");
    expect(rowCss["lh-a"]).toContain("margin-left: -8px;");
    expect(rowCss["lh-b"]).toContain("margin-left: -8px;");
    const colCss = rules(family({ kind: "column", gap: -6, padding: pad(2), align: "start" }, [["a", ["fixed", "fixed"]]]));
    expect(colCss["lh-p"]).toContain("padding: 8px 2px 2px 2px;");
    expect(colCss["lh-a"]).toContain("margin-top: -6px;");
    const wrapCss = rules(family({ kind: "wrap", gap: -8, row_gap: -4, padding: pad(0), align: "start" }, [["a", ["fixed", "fixed"]]]));
    expect(wrapCss["lh-p"]).toContain("column-gap: 0px;");
    expect(wrapCss["lh-p"]).toContain("row-gap: 0px;");
    expect(wrapCss["lh-p"]).toContain("padding: 4px 0px 0px 8px;");
    expect(wrapCss["lh-a"]).toContain("margin-left: -8px;");
    expect(wrapCss["lh-a"]).toContain("margin-top: -4px;");
  });

  it("a flow child keeps its negative-gap margin and position: relative; an anchored child keeps its offsets and takes no margin", () => {
    // The frame has no margins of its own: the flow child's margin-left comes
    // from the negative gap alone, and position: relative from being in flow.
    // The anchored child is placed by its offsets instead and takes no part.
    const doc = family({ kind: "row", gap: -8, padding: pad(4), align: "start" }, [["a", ["fixed", "fixed"]], ["b", ["fixed", "fixed"]]]);
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "b")!.placement = {
      x: { kind: "end", offset: 12 },
      y: { kind: "start", offset: 6 },
    };
    const css = rules(doc);
    expect(css["lh-a"]).toContain("margin-left: -8px;");
    expect(css["lh-a"]).toContain("position: relative;");
    expect(css["lh-a"]).not.toMatch(/position: absolute|right:|top:/);
    expect(css["lh-b"]).toContain("position: absolute;");
    expect(css["lh-b"]).toContain("right: 12px;");
    expect(css["lh-b"]).toContain("top: 6px;");
    expect(css["lh-b"]).not.toContain("margin-left");
    expect(css["lh-b"]).not.toContain("margin-top");
  });

  it("wrap becomes flex-wrap with both gaps; grid becomes a column grid", () => {
    const wrap = rules(family({ kind: "wrap", gap: 5, row_gap: 7, padding: pad(2), align: "start" }, [["a", ["fixed", "fixed"]], ["f", ["fill", "fixed"]]]));
    expect(wrap["lh-p"]).toContain("flex-wrap: wrap;");
    expect(wrap["lh-p"]).toContain("column-gap: 5px;");
    expect(wrap["lh-p"]).toContain("row-gap: 7px;");
    expect(wrap["lh-f"]).toContain("flex: 1 1 0px;");
    const grid = rules(family({ kind: "grid", columns: 3, gap: 5, row_gap: 7, padding: pad(2), align: "start" }, [["a", ["fixed", "fixed"]], ["f", ["fill", "fixed"]]]));
    expect(grid["lh-p"]).toContain("display: grid;");
    expect(grid["lh-p"]).toContain("grid-template-columns: repeat(3, minmax(0, 1fr));");
    expect(grid["lh-f"]).toContain("justify-self: stretch;");
  });

  it("children of a `none` frame and roots keep absolute x/y", () => {
    const css = rules(family({ kind: "none" }, [["a", ["fixed", "fixed"]]]));
    expect(css["lh-a"]).toContain("position: absolute;");
    expect(css["lh-a"]).toContain("left: 7px;");
    expect(css["lh-a"]).toContain("top: 9px;");
    expect(css["lh-p"]).toContain("position: absolute;");
  });

  it("a Fill side in a `none` frame is the stored size, as the engine draws it; a root still fills", () => {
    const css = rules(family({ kind: "none" }, [["a", ["fill", "fill"]]], { size_mode: ["fill", "fixed"] }));
    expect(css["lh-a"]).toContain("width: 100px;");
    expect(css["lh-a"]).toContain("height: 40px;");
    expect(css["lh-p"]).toContain("width: 100%;");
  });

  it("padding is inside the box (border-box), margins and UA padding are reset: once for the page, not in each rule", () => {
    const document = family(row, [["a", ["fixed", "fixed"]]]);
    const css = exportHtml(document, { format: "html" }).files.find((file) => file.path.endsWith(".css"))!.content;
    expect(css.split(".lh-document * { box-sizing: border-box; margin: 0; padding: 0; border: 0; }")).toHaveLength(2);
    // Before the rules of the layers: a padding or a border of a layer wins over it.
    expect(css.indexOf(".lh-document * {")).toBeLessThan(css.indexOf(".lh-p {"));
    for (const rule of Object.values(rules(document))) expect(rule).not.toMatch(/box-sizing|margin: 0;|border: 0;/);
    expect(rules(document)["lh-p"]).toMatch(/padding: \d+px/);
  });

  it("React carries the same flow: child style has no left/top", () => {
    const tsx = exportReact(family(row, [["a", ["fixed", "fixed"]]]), { format: "react" }).files[0]!.content;
    const child = tsx.slice(tsx.indexOf("export const LHa"), tsx.indexOf("export const LHp"));
    expect(child).toContain('position: "relative"');
    expect(child).not.toMatch(/left:|top:/);
    expect(child).toContain('flex: "0 0 auto"');
    const root = tsx.slice(tsx.indexOf("export const LHp"));
    expect(root).toContain('position: "absolute"');
  });
});

describe("export document extent", () => {
  const sheet = (doc: Document) => exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;

  it(".lh-document gets the extent of its roots, so it no longer collapses to 0 height", () => {
    // Root at (7,9), 100x40 -> extent 107 x 49.
    expect(sheet(family({ kind: "none" }, []))).toMatch(/\.lh-document \{[^}]*width: 107px;[^}]*height: 49px;/);
  });

  it("hidden roots take no part in the extent", () => {
    const doc = family({ kind: "none" }, [], { visible: false });
    expect(sheet(doc)).toMatch(/\.lh-document \{[^}]*width: 0px;[^}]*height: 0px;/);
  });
});

describe("hidden layers", () => {
  it("a hidden layer is display:none and the stylesheet carries a .lh-hidden rule", () => {
    const doc = family(row, [["a", ["fixed", "fixed"]]]);
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "a")!.visible = false;
    const out = exportHtml(doc, { format: "html" });
    const sheet = out.files.find((f) => f.path.endsWith(".css"))!.content;
    expect(sheet).toMatch(/\.lh-hidden \{ display: none !important; \}/);
    expect(rules(doc)["lh-a"]).toContain("display: none;");
    expect(rules(doc)["lh-a"]).not.toContain("display: block;");
    expect(out.files.find((f) => f.path.endsWith(".html"))!.content).toContain("lh-hidden");
  });

  it("React hides it too", () => {
    const doc = family(row, [["a", ["fixed", "fixed"]]]);
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "a")!.visible = false;
    const tsx = exportReact(doc, { format: "react" }).files[0]!.content;
    const child = tsx.slice(tsx.indexOf("export const LHa"), tsx.indexOf("export const LHp"));
    expect(child).toContain('display: "none"');
  });

  it("reverse writes the reversed flex direction", () => {
    const css = rules(
      family({ kind: "row", gap: 8, padding: pad(0), align: "start", reverse: true }, [["a", ["fixed", "fixed"]]]),
    );
    expect(css["lh-p"]).toContain("flex-direction: row-reverse;");
    const column = rules(
      family({ kind: "column", gap: 8, padding: pad(0), align: "start", reverse: true }, [["a", ["fixed", "fixed"]]]),
    );
    expect(column["lh-p"]).toContain("flex-direction: column-reverse;");
    const wrap = rules(
      family({ kind: "wrap", gap: 8, row_gap: 4, padding: pad(0), align: "start", reverse: true }, [["a", ["fixed", "fixed"]]]),
    );
    expect(wrap["lh-p"]).toContain("flex-direction: row-reverse;");
    expect(wrap["lh-p"]).not.toContain("flex-direction: column");
  });

  it("a negative gap with reverse puts the negative margin and the padding growth on the far side", () => {
    const css = rules(
      family({ kind: "row", gap: -10, padding: pad(0), align: "start", reverse: true }, [["a", ["fixed", "fixed"]]]),
    );
    expect(css["lh-a"]).toContain("margin-right: -10px;");
    expect(css["lh-a"]).not.toContain("margin-left");
    expect(css["lh-p"]).toContain("padding: 0px 10px 0px 0px;");
    const column = rules(
      family({ kind: "column", gap: -10, padding: pad(0), align: "start", reverse: true }, [["a", ["fixed", "fixed"]]]),
    );
    expect(column["lh-a"]).toContain("margin-bottom: -10px;");
    expect(column["lh-p"]).toContain("padding: 0px 0px 10px 0px;");
  });

  it("stack_order writes z-index on the item and isolation on the parent", () => {
    const doc = family(row, [["a", ["fixed", "fixed"]], ["b", ["fixed", "fixed"]]]);
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "b")!.stack_order = 3;
    const css = rules(doc);
    expect(css["lh-b"]).toContain("z-index: 3;");
    expect(css["lh-a"]).not.toContain("z-index");
    expect(css["lh-p"]).toContain("isolation: isolate;");
  });

  it("first_on_top puts the first item highest", () => {
    const css = rules(
      family(
        { kind: "row", gap: 8, padding: pad(0), align: "start", stacking: "first_on_top" },
        [["a", ["fixed", "fixed"]], ["b", ["fixed", "fixed"]], ["c", ["fixed", "fixed"]]],
      ),
    );
    expect(css["lh-a"]).toContain("z-index: 3;");
    expect(css["lh-b"]).toContain("z-index: 2;");
    expect(css["lh-c"]).toContain("z-index: 1;");
    expect(css["lh-p"]).toContain("isolation: isolate;");
  });

  it("first_on_top with stack_order: every item's z-index is (stack_order ?? 0) * length + (length - index)", () => {
    const ids = [["a", undefined], ["b", 1], ["c", 2], ["d", -1], ["e", undefined]] as const;
    const five = (layout: Layout): Document => {
      const doc = family(layout, ids.map(([id]) => [id, ["fixed", "fixed"]] as [string, [SizeMode, SizeMode]]));
      for (const [id, order] of ids) if (order !== undefined) doc.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!.stack_order = order;
      return doc;
    };
    const layouts: Layout[] = [
      { kind: "row", gap: -20, padding: pad(0), align: "start", stacking: "first_on_top" },
      { kind: "column", gap: -20, padding: pad(0), align: "start", stacking: "first_on_top" },
      { kind: "wrap", gap: -20, row_gap: -10, padding: pad(0), align: "start", stacking: "first_on_top" },
      { kind: "grid", columns: 2, gap: 8, row_gap: 4, padding: pad(0), align: "start", stacking: "first_on_top" },
    ];
    for (const layout of layouts) {
      const css = rules(five(layout));
      // Draw order: c (2) on top, then b (1), then a, d, e by layer order turned round, then d (-1) at the bottom.
      const want: Record<string, number> = { a: 5, b: 9, c: 13, d: -3, e: 1 };
      for (const [id, z] of Object.entries(want)) expect(css[`lh-${id}`], `${layout.kind} ${id}`).toContain(`z-index: ${z};`);
      expect(css["lh-p"], layout.kind).toContain("isolation: isolate;");
    }
  });

  it("first_on_top with stack_order in a width range writes the formula in the media query", () => {
    const doc = family(
      { kind: "row", gap: -20, padding: pad(0), align: "start" },
      [["a", ["fixed", "fixed"]], ["b", ["fixed", "fixed"]], ["c", ["fixed", "fixed"]], ["d", ["fixed", "fixed"]], ["e", ["fixed", "fixed"]]],
      { size_mode: ["fill", "fixed"], width_overrides: [{ range_ids: [parseId("phone")], set: { layout: { kind: "row", gap: -20, padding: pad(0), align: "start", stacking: "first_on_top" } } }] },
    );
    const middle = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "c")!;
    middle.width_overrides = [{ range_ids: [parseId("phone")], set: { stack_order: 1 } }];
    doc.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
    const sheet = exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
    const media = sheet.slice(sheet.indexOf("@media (0px"));
    expect(media).toContain("isolation: isolate;");
    const want: Record<string, number> = { a: 5, b: 4, c: 8, d: 2, e: 1 };
    for (const [id, z] of Object.entries(want)) expect(media, `media ${id}`).toContain(`z-index: ${z};`);
  });

  it("a stack_order on a child of a none frame writes nothing", () => {
    const doc = family({ kind: "none" }, [["a", ["fixed", "fixed"]]]);
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "a")!.stack_order = 3;
    expect(rules(doc)["lh-a"]).not.toContain("z-index");
  });

  it("writes no limits that limit nothing, but keeps those of a page frame, real ones and the zero minimum in a flow", () => {
    const free: Layout = { kind: "none" };
    const limitless = (doc: Document): Document => {
      for (const item of doc.manifest.pages[0]!.nodes) item.max = [100_000, 100_000];
      return doc;
    };
    const apart = rules(limitless(family(free, [["a", ["fixed", "fixed"]]])));
    expect(apart["lh-a"]).not.toMatch(/(min|max)-(width|height)/);
    expect(apart["lh-p"]).toContain("max-width: none;");
    const flow = rules(limitless(family({ kind: "row", gap: 0, align: "start", padding: pad(0) } as Layout, [["a", ["fixed", "fixed"]]])));
    expect(flow["lh-a"]).toContain("min-width: 0px;");
    expect(flow["lh-a"]).not.toMatch(/max-(width|height)/);
    expect(flow["lh-p"]).not.toContain("padding");
    expect(rules(family(free, [["a", ["fixed", "fixed"]]]))["lh-a"]).toContain("max-width: 1000px;");
  });
});

describe("auto-layout export: the page places layers where the editor does", () => {
  const with_ = (document: Document, id: string, over: Partial<Node>): Document => {
    const nodes = document.manifest.pages[0]!.nodes;
    document.manifest.pages[0]!.nodes = nodes.map((one) => (one.id.value === id ? { ...one, ...over } : one));
    return document;
  };
  const grid = (align: "start" | "justify" = "start"): Layout => ({ kind: "grid", columns: 2, gap: 5, row_gap: 7, padding: pad(0), align });
  const inside = (value: number): Layout => ({ kind: "column", gap: 0, padding: pad(value), align: "start" });

  it("keeps the rows of a grid as high as their layers unless the grid follows its content without a limit", () => {
    const rows = (over: Partial<Node>) => /grid-auto-rows: [^;]+/.exec(rules(family(grid(), [["a", ["fixed", "hug"]]], over))["lh-p"]!)?.[0];
    expect(rows({ size_mode: ["fixed", "fixed"] })).toBe("grid-auto-rows: max-content");
    expect(rows({ size_mode: ["fixed", "fill"], max: [100_000, 100_000] })).toBe("grid-auto-rows: max-content");
    expect(rows({ size_mode: ["fixed", "hug"], max: [100_000, 300] })).toBe("grid-auto-rows: max-content");
    expect(rows({ size_mode: ["fixed", "hug"], max: [100_000, 100_000] })).toBeUndefined();
  });

  it("places a filled layer with a maximum by the alignment of its row or column", () => {
    const of = (kind: "row" | "column", align: "start" | "center" | "end", max: [number, number], mode: SizeMode = "fixed") =>
      rules(with_(family({ kind, gap: 0, padding: pad(0), align }, [["a", kind === "column" ? ["fill", "fixed"] : ["fixed", "fill"]]], { size_mode: [mode, mode] }), "a", { max }))["lh-a"]!;
    expect(of("column", "center", [60, 100_000])).toMatch(/align-self: safe center;\n\s*width: 100%;/);
    expect(of("column", "end", [60, 100_000])).toMatch(/align-self: safe flex-end;\n\s*width: 100%;/);
    expect(of("row", "center", [100_000, 30])).toMatch(/align-self: safe center;\n\s*height: 100%;/);
    expect(of("column", "center", [60, 100_000], "hug")).toContain("width: 100%;");
    // At the start, without a maximum, or in a row as high as its content, stretching is right.
    expect(of("column", "start", [60, 100_000])).toContain("align-self: stretch;");
    expect(of("column", "center", [100_000, 100_000])).toContain("align-self: stretch;");
    expect(of("row", "center", [100_000, 30], "hug")).toContain("align-self: stretch;");
  });

  it("starts filled layers with different paddings from the same width, also when only one width range differs", () => {
    const pair = (first: Partial<Node>, second: Partial<Node>, kind: "row" | "wrap" = "row", mode: SizeMode = "fixed") => {
      const layout = { kind, gap: 0, ...(kind === "wrap" ? { row_gap: 0 } : {}), padding: pad(0), align: "start" } as Layout;
      const css = rules(with_(with_(family(layout, [["a", ["fill", "fixed"]], ["b", ["fill", "fixed"]]], { size_mode: [mode, "fixed"] }), "a", first), "b", second));
      return ["lh-a", "lh-b"].map((name) => /flex: [^;]+/.exec(css[name] ?? "")?.[0]);
    };
    expect(pair({ kind: "frame", layout: inside(24) }, {})).toEqual(["flex: 1 1 48px", "flex: 1 1 48px"]);
    expect(pair({ kind: "frame", layout: inside(24) }, { kind: "frame", layout: inside(24) })).toEqual(["flex: 1 1 0px", "flex: 1 1 0px"]);
    expect(pair({ kind: "frame", layout: inside(24) }, { visible: false })[0]).toBe("flex: 1 1 0px");
    expect(pair({ kind: "frame", layout: inside(24) }, {}, "row", "hug")).toEqual(["flex: 1 1 0px", "flex: 1 1 0px"]);
    expect(pair({ kind: "frame", layout: inside(8), width_overrides: [{ range_ids: [parseId("phone")], set: { layout: inside(4) } }] }, { kind: "frame", layout: inside(8) })).toEqual([
      "flex: 1 1 16px",
      "flex: 1 1 16px",
    ]);
    // Minimums that differ do not change the shares of a wrapping line.
    expect(pair({ min: [30, 0] }, {}, "wrap")).toEqual(["flex: 1 1 0px", "flex: 1 1 0px"]);
  });

  it("gives a justified grid that follows its content the width of its layers", () => {
    const says = (mode: SizeMode, most: number, over: Partial<Node> = {}) =>
      rules(with_(family(grid("justify"), [["a", ["fixed", "fixed"]]], { size_mode: [mode, "hug"], max: [most, 1000] }), "a", over))["lh-a"]!.match(/(min-width|contain|contain-intrinsic-inline-size): [^;]+/g);
    expect(says("hug", 100_000)).toEqual(["min-width: 100px"]);
    expect(says("hug", 100_000, { max: [70, 1000] })).toEqual(["min-width: 70px"]);
    expect(says("hug", 300)).toEqual(["min-width: 0px", "contain: inline-size", "contain-intrinsic-inline-size: 100px"]);
    // The browser adds the padding of the layer to that size.
    expect(says("hug", 300, { kind: "frame", layout: inside(8) })).toEqual(["min-width: 0px", "contain: inline-size", "contain-intrinsic-inline-size: 84px"]);
    expect(says("fixed", 100_000)).toEqual(["min-width: 0px"]);
  });
});
