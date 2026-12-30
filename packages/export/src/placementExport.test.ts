// layout.out-of-flow.1 export: an anchored child is `position:absolute` with offsets from its parent
// (any parent layout); it adds no flex/grid slot. Documents without a placement export unchanged.
import { describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Layout, type Node, type Placement } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 7, y: 9, width: 12, height: 12, rotation: 0 },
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

function doc(parentLayout: Layout, badge: Partial<Node>): Document {
  const parent = node("p", {
    kind: "frame",
    layout: parentLayout,
    children: [parseId("a"), parseId("badge")],
    geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
  });
  const a = node("a", { parent_id: parseId("p") });
  const b = node("badge", { parent_id: parseId("p"), ...badge });
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes: [parent, a, b], ordered_root_ids: [parent.id] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

function rules(document: Document): Record<string, string> {
  const sheet = exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  const out: Record<string, string> = {};
  for (const match of sheet.matchAll(/^\.(lh-[\w-]+) \{\n([\s\S]*?)\n\}/gm)) out[match[1]!] = match[2]!;
  return out;
}

const pad = { top: 4, right: 4, bottom: 4, left: 4 };
const layouts: Layout[] = [
  { kind: "row", gap: 8, padding: pad, align: "start" },
  { kind: "column", gap: 8, padding: pad, align: "start" },
  { kind: "wrap", gap: 8, row_gap: 8, padding: pad, align: "start" },
  { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: pad, align: "start" },
  { kind: "none" },
];
const badge: Placement = { x: { kind: "end", offset: 12 }, y: { kind: "start", offset: 12 } };

describe("out-of-flow export", () => {
  it.each(layouts)("pins the badge 12px from the right/top of a %j parent with position:absolute", (layout) => {
    const css = rules(doc(layout, { placement: badge }));
    const rule = css["lh-badge"]!;
    expect(rule).toContain("position: absolute;");
    expect(rule).toContain("right: 12px;");
    expect(rule).toContain("top: 12px;");
    expect(rule).toContain("width: 12px;");
    expect(rule).toContain("height: 12px;");
    expect(rule).not.toMatch(/^\s*left:/m); // authored x/y are ignored while anchored
    expect(rule).not.toMatch(/flex:|justify-self|align-self/);
    expect(css["lh-p"]).toMatch(/position: (absolute|relative);/); // a positioned containing block
  });

  it("start/end/center/stretch map to edges; stretch sets no size, centre uses auto margins", () => {
    const rule = (placement: Placement, over: Partial<Node> = {}) =>
      rules(doc({ kind: "row", gap: 0, padding: pad, align: "start" }, { placement, ...over }))["lh-badge"]!;
    const start = rule({ x: { kind: "start", offset: 3 }, y: { kind: "end", offset: -5 } });
    expect(start).toContain("left: 3px;");
    expect(start).toContain("bottom: -5px;");
    const centre = rule({ x: { kind: "center", offset: 4 }, y: { kind: "center", offset: 0 } });
    expect(centre).toMatch(/left: 4px;[\s\S]*right: -4px;/);
    expect(centre).toContain("margin-left: auto;");
    expect(centre).toContain("margin-right: auto;");
    expect(centre).toContain("margin-top: auto;");
    const stretch = rule(
      { x: { kind: "stretch", start: 10, end: 30 }, y: { kind: "start", offset: 0 } },
      { size_mode: ["fill", "fixed"], max: [600, 1000] },
    );
    expect(stretch).toContain("left: 10px;");
    expect(stretch).toContain("right: 30px;");
    expect(stretch).not.toMatch(/^\s*width:/m);
    expect(stretch).toContain("max-width: 600px;");
    const hug = rule({ x: { kind: "center", offset: 0 }, y: { kind: "start", offset: 0 } }, { size_mode: ["hug", "hug"] });
    expect(hug).toContain("width: max-content;");
    expect(hug).not.toMatch(/^\s*height:/m);
  });

  it("a centred layer larger than its parent stays in the middle", () => {
    const placement: Placement = { x: { kind: "center", offset: 4 }, y: { kind: "center", offset: 0 } };
    // 500 px in a parent of 320 px: auto margins alone would leave it at the parent's left edge.
    const rule = rules(
      doc({ kind: "row", gap: 0, padding: pad, align: "start" }, { placement, geometry: { x: 0, y: 0, width: 500, height: 12, rotation: 0 } }),
    )["lh-badge"]!;
    expect(rule).toMatch(/left: -496px;[\s\S]*right: -504px;/);
    expect(rule).toContain("margin-left: auto;");
    expect(rule).toMatch(/top: 0(px)?;[\s\S]*bottom: 0(px)?;/);
  });

  it("a hidden anchored node is display:none at its authored offset, like any hidden node", () => {
    const rule = rules(doc({ kind: "row", gap: 0, padding: pad, align: "start" }, { placement: badge, visible: false }))["lh-badge"]!;
    expect(rule).toContain("display: none;");
    expect(rule).not.toMatch(/^\s*right:/m);
    expect(rule).toContain("left: 7px;");
    expect(rule).toContain("top: 9px;");
  });

  it("React export carries the same offsets", () => {
    const files = exportReact(doc({ kind: "row", gap: 8, padding: pad, align: "start" }, { placement: badge }), { format: "react" }).files;
    const source = files.map((f) => f.content).join("\n");
    expect(source).toMatch(/right: ["']?12px/);
    expect(source).toMatch(/position: ["']absolute/);
  });

  it("documents without a placement export exactly as before (null and absent are the same)", () => {
    const plain = doc({ kind: "row", gap: 8, padding: pad, align: "start" }, {});
    const withNull = doc({ kind: "row", gap: 8, padding: pad, align: "start" }, { placement: null });
    // Same clock for both: the bundle carries generatedAt.
    vi.useFakeTimers({ now: new Date("2026-12-21T00:00:00.000Z") });
    try {
      expect(exportHtml(withNull, { format: "html" })).toEqual(exportHtml(plain, { format: "html" }));
    } finally {
      vi.useRealTimers();
    }
    const css = rules(plain)["lh-badge"]!;
    expect(css).toContain("position: relative;");
    expect(css).not.toMatch(/^\s*(left|right|top|bottom):/m);
  });
});

describe("an anchored child among ordered siblings", () => {
  const at: Placement = { x: { kind: "start", offset: 4 }, y: { kind: "start", offset: 4 } };
  const rule = (document: Document) => /^\.lh-badge \{[\s\S]*?^\}/m.exec(exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content)![0];
  const row: Layout = { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };

  it("has its stack order, as the flow layers have", () => {
    expect(rule(doc(row, { placement: at, stack_order: 3 }))).toContain("z-index: 3;");
    expect(rule(doc(row, { placement: at, stack_order: -1 }))).toContain("z-index: -1;");
  });

  it("stands on the one scale of a layout with the first layer on top", () => {
    // Two children, the badge second: 1 of 2.
    expect(rule(doc({ ...row, stacking: "first_on_top" }, { placement: at }))).toContain("z-index: 1;");
  });

  it("has none where the parent does not lay out", () => {
    expect(rule(doc({ kind: "none" }, { placement: at, stack_order: 3 }))).not.toContain("z-index");
  });
});
