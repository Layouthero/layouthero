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

  it("wrap becomes flex-wrap with both gaps; grid becomes a column grid", () => {
    const wrap = rules(family({ kind: "wrap", gap: 5, row_gap: 7, padding: pad(2), align: "start" }, [["a", ["fixed", "fixed"]], ["f", ["fill", "fixed"]]]));
    expect(wrap["lh-p"]).toContain("flex-wrap: wrap;");
    expect(wrap["lh-p"]).toContain("column-gap: 5px;");
    expect(wrap["lh-p"]).toContain("row-gap: 7px;");
    expect(wrap["lh-f"]).toContain("flex: 1 1 0px;"); // basis = the child's min width (0 here)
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
