// V5-F04 (0.2.5): stroke sides and paints, clip off, painted text and fills over pictures in the
// HTML, React and Tailwind exports.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type FillGradient, type Node, type NodeSurface, type Rgba, type StrokeLayer } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const RED: Rgba = { r: 255, g: 0, b: 0, a: 255 };
const INK: Rgba = { r: 10, g: 20, b: 30, a: 255 };
const gradient: FillGradient = {
  kind: "gradient",
  gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: RED }, { id: "b", offset: 1, color: INK }] },
};
const fills = [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: gradient }];
const stroke = (extra: Partial<StrokeLayer> = {}): StrokeLayer => ({
  id: "s", visible: true, thickness: 4, align: "inner", cap: "butt", join: "miter", dash: [], color: RED, ...extra,
});

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
    semantic_role: null, text: null, surface: null, ...extra,
  } as Node;
}

function documentOf(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}

function exported(nodes: Node[]) {
  const out = exportHtml(documentOf(nodes), { format: "html" });
  const sheet = out.files.find((file) => file.path.endsWith(".css"))!.content;
  /** The declarations of the first rule with exactly this selector. */
  const rule = (selector: string): string => {
    const at = sheet.indexOf(`\n${selector} {`);
    return at < 0 ? "" : sheet.slice(at, sheet.indexOf("}", at));
  };
  return { sheet, rule, diag: (id: string) => out.diagnostics.filter((d) => d.ruleId === id) };
}

const rect = (surface: NodeSurface, extra: Partial<Node> = {}) => exported([node("n1", { surface, ...extra })]);

describe("a frame that does not clip", () => {
  const nodes = (clip?: boolean) => [
    node("f", { kind: "frame", children: [parseId("c")], ...(clip === undefined ? {} : { clip_content: clip }) }),
    node("c", { parent_id: parseId("f") }),
  ];

  it("leaves out overflow hidden", () => {
    expect(exported(nodes()).rule(".lh-f")).toContain("overflow: hidden");
    expect(exported(nodes(false)).rule(".lh-f")).not.toContain("overflow");
  });
});

describe("a stroke of chosen sides", () => {
  it("is a border of those sides on a box of its own", () => {
    const { rule, diag } = rect({ strokes: [stroke({ sides: ["top", "left"] })] });
    const own = rule(".lh-id-n1::after");
    expect(own).toContain("border-width: 4px 0px 0px 4px");
    expect(own).toContain("border-color: rgb(255,0,0)");
    expect(own).toContain("top: 0px");
    expect(own).toContain("z-index: -1");
    expect(rule(".lh-n1")).toContain("isolation: isolate");
    expect(rule(".lh-n1")).not.toContain("box-shadow");
    expect(diag("SURFACE_STROKE_VECTOR")).toEqual([]);
  });

  it("reaches outside the box for an outer stroke, on the chosen sides only", () => {
    const own = rect({ strokes: [stroke({ align: "outer", sides: ["bottom"] })] }).rule(".lh-id-n1::after");
    expect(own).toContain("bottom: -4px");
    expect(own).toContain("top: 0px");
    expect(own).toContain("border-width: 0px 0px 4px 0px");
  });

  it("grows a round corner only along the chosen side", () => {
    const corners = { radii: [10, 10, 0, 0] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const own = rect({ corners, strokes: [stroke({ align: "outer", sides: ["top"] })] }).rule(".lh-id-n1::after");
    expect(own).toContain("border-radius: 10px 10px 0px 0px / 14px 14px 0px 0px");
  });

  it("keeps a plain stroke as it was exported before", () => {
    const { sheet, rule } = rect({ strokes: [stroke()] });
    expect(rule(".lh-n1")).toContain("box-shadow: inset 0 0 0 4px rgb(255,0,0)");
    expect(sheet).not.toContain("::after");
  });

  it("is not cut by a frame that clips: square solid sides become shadows outside it", () => {
    const made = exported([
      node("f", { kind: "frame", children: [parseId("c")], surface: { strokes: [stroke({ align: "outer", sides: ["top", "left"] })] } }),
      node("c", { parent_id: parseId("f") }),
    ]);
    expect(made.rule(".lh-f")).toContain("box-shadow: 0px -4px 0 0 rgb(255,0,0), -4px 0px 0 0 rgb(255,0,0), -4px -4px 0 0 rgb(255,0,0)");
    expect(made.sheet).not.toContain("::after");
  });

  it("never paints a see-through outside stroke twice", () => {
    const faint = { r: 255, g: 0, b: 0, a: 128 };
    const clipping = (strokeOf: Partial<StrokeLayer>) =>
      exported([
        node("f", { kind: "frame", children: [parseId("c")], surface: { strokes: [stroke({ align: "outer", color: faint, ...strokeOf })] } }),
        node("c", { parent_id: parseId("f") }),
      ]);
    // Two neighbouring sides would need shadows that overlap: kept inside, and said.
    const pair = clipping({ sides: ["top", "right"] });
    expect(pair.rule(".lh-f")).not.toContain("box-shadow");
    expect(pair.diag("SURFACE_STROKE_CLIPPED_OUTSIDE")).toHaveLength(1);
    // Sides that do not meet, and one side alone, stay outside.
    expect(clipping({ sides: ["top", "bottom"] }).diag("SURFACE_STROKE_CLIPPED_OUTSIDE")).toEqual([]);
    // All four are one ring.
    const all = clipping({ dash_fit: "corners", dash: [] });
    expect(all.rule(".lh-f")).toContain("box-shadow: 0 0 0 4px rgba(255,0,0,");
    expect(all.diag("SURFACE_STROKE_CLIPPED_OUTSIDE")).toEqual([]);
  });

  it("is written inside the edge, and said, where a clipping frame would cut a painted one", () => {
    const made = exported([
      node("f", { kind: "frame", children: [parseId("c")], surface: { strokes: [stroke({ align: "outer", paint: gradient })] } }),
      node("c", { parent_id: parseId("f") }),
    ]);
    expect(made.rule(".lh-id-f::after")).toContain("top: 0px");
    expect(made.diag("SURFACE_STROKE_CLIPPED_OUTSIDE")).toHaveLength(1);
  });
});

describe("a gradient or image as the paint of a stroke", () => {
  it("is a background that shows only where the border is", () => {
    const own = rect({ strokes: [stroke({ align: "outer", paint: gradient })] }).rule(".lh-id-n1::after");
    expect(own).toContain("linear-gradient(to right");
    expect(own).toContain("border-color: transparent");
    expect(own).toContain("background-origin: border-box");
    expect(own).toContain("mask-composite: exclude");
    expect(own).toContain("top: -4px");
  });

  it("is solid where it is also dashed, and says so", () => {
    const made = rect({ strokes: [stroke({ paint: gradient, dash: [8, 4] })] });
    expect(made.rule(".lh-id-n1::after")).toContain("border-style: solid");
    expect(made.diag("SURFACE_STROKE_DASH")).toHaveLength(1);
  });
});

describe("paint on a text", () => {
  const words = (surface: NodeSurface, extra: Partial<Node> = {}) =>
    exported([
      node("t", {
        kind: "text",
        paint: { kind: "solid", ...INK },
        text: { characters: "Words", font_size: 16, font_id: "noto-sans-latin-400" },
        surface,
        ...extra,
      }),
    ]);

  it("clips the fills to the letters and keeps the text selectable and readable", () => {
    const made = words({ on_content: true, fills });
    const own = made.rule(".lh-t");
    expect(own).toContain("background-image: linear-gradient(to right");
    expect(own).toContain("linear-gradient(rgb(10,20,30), rgb(10,20,30))");
    expect(own).toContain("-webkit-background-clip: text");
    expect(own).toContain("-webkit-text-fill-color: transparent");
    expect(made.sheet).toContain(".lh-id-t::selection");
    expect(made.sheet).toContain("forced-colors: active");
    expect(made.diag("SURFACE_TEXT_NOT_EXPORTED")).toEqual([]);
  });

  it("outlines the letters as CSS can: centered exactly, outside under the fill", () => {
    const centre = words({ on_content: true, strokes: [stroke({ align: "center" })] }).rule(".lh-t");
    expect(centre).toContain("-webkit-text-stroke: 4px rgb(255,0,0)");
    const outer = words({ on_content: true, strokes: [stroke({ align: "outer" })] }).rule(".lh-t");
    expect(outer).toContain("-webkit-text-stroke: 8px rgb(255,0,0)");
    expect(outer).toContain("paint-order: stroke fill");
    const inner = words({ on_content: true, strokes: [stroke({ align: "inner" })] });
    expect(inner.rule(".lh-t")).not.toContain("text-stroke");
    expect(inner.diag("SURFACE_STROKE_TEXT_INSIDE")).toHaveLength(1);
  });

  it("leaves a dormant surface unwritten, as before", () => {
    const made = words({ fills });
    expect(made.sheet).not.toContain("background-clip");
    expect(made.diag("SURFACE_TEXT_NOT_EXPORTED")).toHaveLength(1);
  });
});

describe("fills over a picture", () => {
  it("are listed above the picture", () => {
    const image = (on_content: boolean) =>
      rect({ fills, ...(on_content ? { on_content: true as const } : {}) }, { kind: "image", asset_ref: "photo" }).rule(".lh-n1");
    const under = image(false);
    expect(under.indexOf("url(")).toBeLessThan(under.indexOf("linear-gradient"));
    const over = image(true);
    expect(over.indexOf("linear-gradient")).toBeLessThan(over.indexOf("url("));
  });
});

describe("React and Tailwind", () => {
  const nodes = [node("n1", { surface: { strokes: [stroke({ sides: ["top"] })] } })];

  it("bring the rule of the stroke in their style sheet", () => {
    for (const out of [exportReact(documentOf(nodes), { format: "react" }), exportTailwind(documentOf(nodes))]) {
      expect(out.files.map((file) => file.content).join("\n")).toContain(".lh-id-n1::after {");
    }
  });
});
