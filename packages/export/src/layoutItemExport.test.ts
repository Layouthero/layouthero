import { describe, expect, it } from "vitest";
import { parseId, type Document, type Layout, type Node, type SizeMode } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";
import { flowItemCss } from "./layoutCss";

const pad = { top: 0, right: 0, bottom: 0, left: 0 };

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as Node;
}

function family(layout: Layout, kids: Array<[string, [SizeMode, SizeMode], Partial<Node>?]>): Document {
  const parent = node("p", { kind: "frame", layout, children: kids.map(([id]) => parseId(id)) });
  const children = kids.map(([id, mode, over]) => node(id, { parent_id: parseId("p"), size_mode: mode, ...over }));
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [parent, ...children], ordered_root_ids: [parent.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function rules(doc: Document): Record<string, string> {
  const sheet = exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  const out: Record<string, string> = {};
  for (const match of sheet.matchAll(/^\.(lh-[\w-]+) \{\n([\s\S]*?)\n\}/gm)) out[match[1]!] = match[2]!;
  return out;
}

const row: Layout = { kind: "row", gap: 8, padding: pad, align: "start" };

describe("align_self export", () => {
  it("writes align-self on the cross axis, and a cross fill stays stretched", () => {
    const css = rules(family(row, [
      ["a", ["fixed", "fixed"], { align_self: "end" }],
      ["b", ["fixed", "fixed"], { align_self: "center" }],
      ["c", ["fixed", "fill"], { align_self: "end", max: [1000, 100_000] }],
      ["d", ["fixed", "fixed"]],
    ]));
    expect(css["lh-a"]).toContain("align-self: safe flex-end;");
    expect(css["lh-b"]).toContain("align-self: safe center;");
    expect(css["lh-c"]).toContain("align-self: stretch;");
    expect(css["lh-d"]).not.toContain("align-self");
  });

  it("stands a cross fill with a maximum at its own alignment, beside its margins and strokes", () => {
    const stroke = { id: "s", visible: true, thickness: 6, align: "outer", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 1 } };
    const kids: Parameters<typeof family>[1] = [
      ["a", ["fixed", "fill"], { align_self: "end" }],
      ["b", ["fixed", "fill"], { align_self: "center", margin: { top: 4, bottom: 6 } }],
      ["c", ["fixed", "fill"], { align_self: "start" }],
      ["d", ["fixed", "fill"], { align_self: "end", margin: { top: -4 } }],
      ["e", ["fixed", "fill"], { align_self: "end", surface: { strokes: [stroke] } as unknown as Node["surface"] }],
    ];
    const css = rules(family(row, kids));
    expect(css["lh-a"]).toMatch(/align-self: safe flex-end;\n {2}height: 100%;/);
    expect(css["lh-b"]).toMatch(/align-self: safe center;\n {2}height: calc\(100% - 10px\);/);
    expect(css["lh-c"]).toContain("align-self: stretch;");
    expect(css["lh-d"]).toMatch(/align-self: safe flex-end;\n {2}height: calc\(100% \+ 4px\);/);
    expect(css["lh-e"]).toMatch(/align-self: safe flex-end;\n {2}height: 100%;/);
    // The strokes of a layer stand beside it where the row takes them for space.
    expect(rules(family({ ...row, strokes_take_space: true }, kids))["lh-e"]).toMatch(/height: calc\(100% - 12px\);/);
    // The alignment of the row counts for a layer without one of its own.
    expect(rules(family({ ...row, align: "center" }, [["a", ["fixed", "fill"]], ["b", ["fixed", "fill"], { align_self: "start" }]]))).toMatchObject({
      "lh-a": expect.stringContaining("align-self: safe center;"), "lh-b": expect.stringContaining("align-self: stretch;"),
    });
  });

  it("writes margin as CSS margin, one side or all four", () => {
    const css = rules(family(row, [
      ["a", ["fixed", "fixed"], { margin: { left: 10, top: 4 } }],
      ["b", ["fixed", "fixed"], { margin: { top: 1, right: 2, bottom: 3, left: 4 } }],
      ["c", ["fixed", "fixed"], { margin: { left: -8 } }],
      ["d", ["fixed", "fixed"]],
    ]));
    expect(css["lh-a"]).toContain("margin: 4px 0px 0px 10px;");
    expect(css["lh-b"]).toContain("margin: 1px 2px 3px 4px;");
    expect(css["lh-c"]).toContain("margin-left: -8px;");
    expect(css["lh-d"]).not.toContain("margin-");
    expect(css["lh-d"]).not.toContain("margin:");
  });

  it("writes visibility: hidden, not display: none, for a hidden layer that keeps space", () => {
    const css = rules(family(row, [
      ["a", ["fixed", "fixed"], { visible: false, keeps_space: true }],
      ["b", ["fixed", "fixed"], { visible: false }],
      ["c", ["fixed", "fixed"], { visible: false, keeps_space: true, semantic_role: "private" }],
    ]));
    expect(css["lh-a"]).toContain("visibility: hidden;");
    expect(css["lh-a"]).not.toContain("display: none;");
    expect(css["lh-b"]).toContain("display: none;");
    expect(css["lh-c"]).toContain("display: none;");
    expect(css["lh-c"]).not.toContain("visibility: hidden;");
  });

  it("marks a private layer that asks to keep space as hidden, like every other hidden layer", () => {
    const doc = family(row, [
      ["a", ["fixed", "fixed"], { visible: false, keeps_space: true }],
      ["c", ["fixed", "fixed"], { visible: false, keeps_space: true, semantic_role: "private" }],
      ["d", ["fixed", "fixed"], { visible: false, keeps_space: true, semantic_role: "confidential" }],
    ]);
    const html = exportHtml(doc, { format: "html" }).files.map((f) => f.content).join("\n");
    const classes = (id: string) => new RegExp(`class="([^"]*\\blh-id-${id}\\b[^"]*)"`).exec(html)![1];
    expect(classes("a")).not.toContain("lh-hidden");
    expect(classes("c")).toContain("lh-hidden");
    expect(classes("d")).toContain("lh-hidden");
  });

  it("leaves off the hidden class where a width range keeps the space of a hidden layer", () => {
    const doc = family(row, [["a", ["fixed", "fixed"], { visible: false }]]);
    const phone = parseId("phone");
    doc.manifest.breakpoints = [{ id: phone, name: "Phone", min_width: 0, max_width: 500 }];
    const nodes = doc.manifest.pages[0]!.nodes;
    nodes.find((n) => n.parent_id === null)!.size_mode = ["fill", "fixed"];
    nodes.find((n) => n.id.value === "a")!.width_overrides = [{ range_ids: [phone], set: { keeps_space: true } }];
    const html = exportHtml(doc, { format: "html" }).files.map((f) => f.content).join("\n");
    expect(/class="[^"]*\blh-id-a\b[^"]*"/.exec(html)![0]).not.toContain("lh-hidden");
    expect(html).toContain("visibility: hidden;");
  });

  it("writes visibility: hidden in React and Tailwind too", () => {
    const doc = family(row, [["a", ["fixed", "fixed"], { visible: false, keeps_space: true }]]);
    expect(exportReact(doc, { format: "react" }).files.map((f) => f.content).join("\n")).toContain('visibility: "hidden"');
    expect(exportTailwind(doc).files.map((f) => f.content).join("\n")).toContain("invisible");
  });

  it("writes margin in React and Tailwind too", () => {
    const doc = family(row, [["a", ["fixed", "fixed"], { margin: { left: 8 } }]]);
    expect(exportReact(doc, { format: "react" }).files.map((f) => f.content).join("\n")).toContain('marginLeft: "8px"');
    expect(exportTailwind(doc).files.map((f) => f.content).join("\n")).toContain("ml-[8px]");
  });

  it("writes align-self in React and Tailwind too", () => {
    const doc = family(row, [["a", ["fixed", "fixed"], { align_self: "end" }]]);
    expect(exportReact(doc, { format: "react" }).files.map((f) => f.content).join("\n")).toContain('alignSelf: "safe flex-end"');
    expect(exportTailwind(doc).files.map((f) => f.content).join("\n")).toContain("[align-self:safe_flex-end]");
  });
});

describe("baseline export", () => {
  it("writes align-items: baseline on a row and a wrap, not a column", () => {
    const rowDoc = family({ kind: "row", gap: 8, padding: pad, align: "start", baseline: true }, [["a", ["fixed", "fixed"]]]);
    expect(rules(rowDoc)["lh-p"]).toContain("align-items: baseline;");
    const wrapDoc = family({ kind: "wrap", gap: 8, row_gap: 6, padding: pad, align: "start", baseline: true }, [["a", ["fixed", "fixed"]]]);
    expect(rules(wrapDoc)["lh-p"]).toContain("align-items: baseline;");
    const columnDoc = family({ kind: "column", gap: 8, padding: pad, align: "start", baseline: true }, [["a", ["fixed", "fixed"]]]);
    expect(rules(columnDoc)["lh-p"]).not.toContain("align-items: baseline");
  });

  it("writes align-self: baseline only on a row or a wrap, and a cross fill stays stretched", () => {
    const css = rules(family(row, [
      ["a", ["fixed", "fixed"], { align_self: "baseline" }],
      ["b", ["fixed", "fill"], { align_self: "baseline" }],
    ]));
    expect(css["lh-a"]).toContain("align-self: baseline;");
    expect(css["lh-b"]).toContain("align-self: stretch;");
    const columnCss = rules(family({ kind: "column", gap: 8, padding: pad, align: "start" }, [
      ["a", ["fixed", "fixed"], { align_self: "baseline" }],
    ]));
    expect(columnCss["lh-a"]).not.toContain("align-self");
  });

  it("writes baseline in React and Tailwind too", () => {
    const doc = family({ kind: "row", gap: 8, padding: pad, align: "start", baseline: true }, [
      ["a", ["fixed", "fixed"], { align_self: "baseline" }],
    ]);
    expect(exportReact(doc, { format: "react" }).files.map((f) => f.content).join("\n")).toContain('alignItems: "baseline"');
    expect(exportReact(doc, { format: "react" }).files.map((f) => f.content).join("\n")).toContain('alignSelf: "baseline"');
    expect(exportTailwind(doc).files.map((f) => f.content).join("\n")).toContain("[align-items:baseline]");
    expect(exportTailwind(doc).files.map((f) => f.content).join("\n")).toContain("[align-self:baseline]");
  });
});

describe("size_rel export", () => {
  it("writes a percent of the parent in a row, on main and cross axes", () => {
    const css = rules(family(row, [
      ["a", ["fixed", "fixed"], { size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 25, of: "parent" } } }],
      ["b", ["fixed", "fill"], { size_rel: { width: { percent: 25, of: "parent" } } }],
    ]));
    expect(css["lh-a"]).toContain("width: 50%;");
    expect(css["lh-a"]).toContain("height: 25%;");
    expect(css["lh-a"]).toContain("flex: 0 0 auto;");
    // A cross fill with no cross size_rel stays stretched.
    expect(css["lh-b"]).toContain("width: 25%;");
    expect(css["lh-b"]).toContain("align-self: stretch;");
  });

  it("writes cqw and cqh for the main frame, and marks the root as its container", () => {
    const css = rules(family(row, [
      ["a", ["fixed", "fixed"], { size_rel: { width: { percent: 50, of: "main_frame" }, height: { percent: 25, of: "main_frame" } } }],
    ]));
    expect(css["lh-a"]).toContain("width: 50cqw;");
    expect(css["lh-a"]).toContain("height: 25cqh;");
    expect(css["lh-p"]).toContain("container-type: size;");
  });

  it("writes a percent of the cell in a grid", () => {
    const grid: Layout = { kind: "grid", columns: 2, gap: 8, row_gap: 6, padding: pad, align: "start" };
    const css = rules(family(grid, [
      ["a", ["fixed", "fixed"], { size_rel: { width: { percent: 50, of: "parent" } } }],
    ]));
    expect(css["lh-a"]).toContain("width: 50%;");
  });

  it("writes a percent for a layer outside auto layout", () => {
    const doc = family({ kind: "none" }, [
      ["a", ["fixed", "fixed"], { size_rel: { width: { percent: 50, of: "parent" } } }],
    ]);
    const css = rules(doc);
    expect(css["lh-a"]).toContain("width: 50%;");
  });
});

describe("a percent on the cross side and align_self", () => {
  const parent = { layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }, size_mode: ["fixed", "fixed"], children: [] } as unknown as Node;
  const item = (size_mode: [string, string]) =>
    ({ id: { value: "a" }, size_mode, min: [0, 0], max: [4000, 4000], geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, align_self: "end", size_rel: { height: { percent: 50, of: "parent" } } }) as unknown as Node;
  it.each<[[string, string]]>([[["fixed", "fixed"]], [["fixed", "fill"]]])("keeps align_self (%j)", (modes) => {
    const css = flowItemCss(item(modes), parent, family(row, []));
    expect(css.height).toBe("50%");
    expect(css.alignSelf).toBe("safe flex-end");
  });
});

describe("a percent of the main frame across width ranges", () => {
  const phone = (set: object) => [{ range_ids: [parseId("phone")], set }] as unknown as Node["width_overrides"];
  function page(frame: Partial<Node>, item: Partial<Node>): Document {
    const root = node("p", { kind: "frame", layout: { kind: "column", gap: 0, padding: pad, align: "start" }, children: [parseId("box")], size_mode: ["fill", "fixed"], geometry: { x: 0, y: 0, width: 1440, height: 500, rotation: 0 }, ...frame });
    const box = node("box", { kind: "frame", parent_id: parseId("p"), children: [parseId("a")], size_mode: ["fixed", "hug"], layout: { kind: "column", gap: 0, padding: pad, align: "start" } });
    const a = node("a", { parent_id: parseId("box"), ...item });
    const document = family(row, []);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 }];
    document.manifest.pages[0] = { ...document.manifest.pages[0]!, nodes: [root, box, a], ordered_root_ids: [root.id] };
    return document;
  }
  const sheet = (document: Document) => exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  const inPhone = (css: string) => /@media \(0px <= width < 600px\) \{[\s\S]*?\n\}/.exec(css)![0];

  it("keeps the stored size where the range lets the frame follow its content", () => {
    const css = sheet(page({ width_overrides: phone({ size_mode: ["fill", "hug"] }) }, { size_rel: { height: { percent: 30, of: "main_frame" } } }));
    expect(css).toContain("height: 30cqh;");
    expect(inPhone(css)).toMatch(/\.lh-a \{\n\s+height: 20px;/);
  });

  it("makes the frame the container a percent of one range needs", () => {
    const css = sheet(page({}, { width_overrides: phone({ size_rel: { width: { percent: 50, of: "main_frame" } } }) }));
    expect(css).toContain("container-type: size;");
    expect(inPhone(css)).toContain("width: 50cqw;");
  });
});
