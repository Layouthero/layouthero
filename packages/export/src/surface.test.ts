// D09: node.surface reaches the HTML/React export; what CSS cannot say exactly is reported.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type FillLayer, type Node, type NodeSurface, type Rgba } from "@layouthero/core";
import { ANGULAR_GRADIENT_FORMATS, angularGradientExport, angularRasterTargets, exportHtml, exportReact, type RasterFillRef } from "./index";

const red: Rgba = { r: 255, g: 0, b: 0, a: 255 };
const blue: Rgba = { r: 0, g: 0, b: 255, a: 255 };

function node(id: string, surface: NodeSurface | null, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: over.kind ?? "rect",
    name: id,
    parent_id: null,
    children: over.children ?? [],
    visible: true,
    locked: false,
    geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: over.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: over.paint ?? { kind: "none" },
    asset_ref: over.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    surface,
  } as Node;
}

function documentOf(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: [nodes[0]!.id] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as Document;
}

function fill(over: Partial<FillLayer> & Pick<FillLayer, "paint">): FillLayer {
  return { id: "f", visible: true, opacity: 1, blend: "normal", ...over };
}

function css(surface: NodeSurface, over: Partial<Node> = {}) {
  const doc = documentOf([node("n1", surface, over)]);
  const out = exportHtml(doc, { format: "html" });
  const sheet = out.files.find((f) => f.path.endsWith(".css"))!.content;
  const rule = sheet.slice(sheet.indexOf(".lh-n1 {"));
  return { out, rule, diag: (id: string) => out.diagnostics.filter((d) => d.ruleId === id) };
}

const stop = (id: string, offset: number, color: Rgba) => ({ id, offset, color });

describe("D09 surface export", () => {
  it("exports a node without surface exactly as before (no new declarations)", () => {
    const { rule, out } = css({} as NodeSurface);
    expect(rule).not.toMatch(/background-image|box-shadow|filter|mix-blend|border-radius/);
    expect(out.diagnostics).toEqual([]);
  });

  it("fills: solid layers stack top-first, opacity folds into alpha, hidden layers are skipped", () => {
    const { rule } = css({
      fills: [
        fill({ id: "a", paint: { kind: "solid", color: red } }),
        fill({ id: "b", opacity: 0.5, paint: { kind: "solid", color: blue } }),
        fill({ id: "c", visible: false, paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }),
      ],
    });
    expect(rule).toContain(
      "background-image: linear-gradient(rgba(0,0,255,0.5), rgba(0,0,255,0.5)), linear-gradient(rgb(255,0,0), rgb(255,0,0));",
    );
    expect(rule).not.toContain("rgb(1,2,3)");
  });

  it("gradients: axis-aligned linear is exact at any size", () => {
    const { rule, out } = css(
      { fills: [fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop("s1", 0, red), stop("s2", 1, blue)] } } })] },
      { size_mode: ["fill", "hug"] },
    );
    expect(rule).toContain("linear-gradient(to right, rgb(255,0,0) 0%, rgb(0,0,255) 100%)");
    expect(out.diagnostics).toEqual([]);
  });

  it("gradients: a stop range maps to CSS percentages", () => {
    const { rule } = css({ fills: [fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 0, y1: 0.5, stops: [stop("s1", 0, red), stop("s2", 1, blue)] } } })] });
    expect(rule).toContain("linear-gradient(to bottom, rgb(255,0,0) 0%, rgb(0,0,255) 50%)");
  });

  it("gradients: diagonal gradient on a fixed box uses the pixel-space angle and line", () => {
    // 200x100 box, u,v diagonal (0,0)->(1,1): iso-lines go through the other diagonal's direction.
    const { rule, out } = css({ fills: [fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops: [stop("s1", 0, red), stop("s2", 1, blue)] } } })] });
    const m = /linear-gradient\((-?[\d.]+)deg, rgb\(255,0,0\) (-?[\d.]+)%, rgb\(0,0,255\) (-?[\d.]+)%\)/.exec(rule)!;
    expect(m).not.toBeNull();
    // g = (1/200, 1/100) -> CSS angle atan2(gx, -gy) = atan2(0.005, -0.01) = 153.43deg
    expect(Number(m[1])).toBeCloseTo(153.4349, 3);
    // t=0 at the top-left corner and t=1 at the bottom-right corner = the ends of the CSS line.
    expect(Number(m[2])).toBeCloseTo(0, 2);
    expect(Number(m[3])).toBeCloseTo(100, 2);
    expect(out.diagnostics).toEqual([]);
  });

  it("gradients: a diagonal gradient on an unfixed box is written for a square and reported", () => {
    const { diag } = css(
      { fills: [fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops: [stop("s1", 0, red), stop("s2", 1, blue)] } } })] },
      { size_mode: ["fill", "fixed"] },
    );
    expect(diag("SURFACE_GRADIENT_ANGLE")).toHaveLength(1);
  });

  it("gradients: radial uses box-relative ellipse radii", () => {
    const { rule } = css({ fills: [fill({ paint: { kind: "gradient", gradient: { kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [stop("s1", 0, red), stop("s2", 1, blue)] } } })] });
    expect(rule).toContain("radial-gradient(ellipse 50% 50% at 50% 50%, rgb(255,0,0) 0%, rgb(0,0,255) 100%)");
  });

  it("gradients: angular is a conic gradient, exact only on a square fixed box", () => {
    const angular = { kind: "angular" as const, cx: 0.5, cy: 0.5, rotation: 0, stops: [stop("s1", 0, red), stop("s2", 1, blue)] };
    const square = css({ fills: [fill({ paint: { kind: "gradient", gradient: angular } })] }, { geometry: { x: 0, y: 0, width: 80, height: 80, rotation: 0 } });
    expect(square.rule).toContain("conic-gradient(from 90deg at 50% 50%, rgb(255,0,0) 0deg, rgb(0,0,255) 360deg)");
    expect(square.out.diagnostics).toEqual([]);
    const wide = css({ fills: [fill({ paint: { kind: "gradient", gradient: angular } })] });
    expect(wide.diag("SURFACE_GRADIENT_ANGULAR")).toHaveLength(1);
    expect(wide.diag("SURFACE_GRADIENT_ANGULAR")[0]!.message).toMatch(/angular gradient/);
  });

  it("gradients: stops with different alpha are reported (premultiplied interpolation)", () => {
    const { diag } = css({ fills: [fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop("s1", 0, red), stop("s2", 1, { ...blue, a: 0 })] } } })] });
    expect(diag("SURFACE_GRADIENT_ALPHA")).toHaveLength(1);
  });

  it("image fills: cover/center from the asset path, provenance and not-embedded warning", () => {
    const { rule, out, diag } = css({ fills: [fill({ paint: { kind: "image", asset_ref: "sha256:abc/def", status: "ok" } })] });
    expect(rule).toContain('background-image: url("assets/sha256%3Aabc%2Fdef");');
    expect(rule).toContain("background-size: cover;");
    expect(rule).toContain("background-position: center;");
    expect(out.provenance).toEqual([{ assetRef: "sha256:abc/def", nodeIds: ["n1"], source: "document.asset_ref" }]);
    expect(diag("ASSET_NOT_EMBEDDED")).toHaveLength(1);
  });

  it("image fills: broken assets are left out and reported, opacity below 1 is reported", () => {
    const broken = css({ fills: [fill({ paint: { kind: "image", asset_ref: "x", status: "broken" } })] });
    expect(broken.rule).not.toContain("background-image");
    expect(broken.diag("SURFACE_FILL_IMAGE_BROKEN")).toHaveLength(1);
    const faded = css({ fills: [fill({ opacity: 0.4, paint: { kind: "image", asset_ref: "y", status: "ok" } })] });
    expect(faded.diag("SURFACE_FILL_IMAGE_OPACITY")).toHaveLength(1);
  });

  it("fill blend: multiply over an opaque layer is exact; otherwise it is reported", () => {
    const ok = css({
      fills: [
        fill({ id: "base", paint: { kind: "solid", color: red } }),
        fill({ id: "top", blend: "multiply", paint: { kind: "solid", color: blue } }),
      ],
    });
    expect(ok.rule).toContain("background-blend-mode: multiply, normal;");
    expect(ok.out.diagnostics).toEqual([]);
    const lonely = css({ fills: [fill({ blend: "screen", paint: { kind: "solid", color: blue } })] });
    expect(lonely.diag("SURFACE_FILL_BLEND_ALPHA")).toHaveLength(1);
  });

  it("fill blend: a mode that comes out the same as on the canvas is not reported", () => {
    const solid = (id: string, color: Rgba, over: Partial<FillLayer> = {}) => fill({ id, paint: { kind: "solid", color }, ...over });
    const paint = { kind: "solid" as const, r: 200, g: 200, b: 200, a: 255 };
    const warned = (fills: FillLayer[], over: Partial<Node> = {}) => css({ fills }, over).diag("SURFACE_FILL_BLEND_ALPHA").length;
    // The color of the layer lies under the fills, so it is a solid backdrop.
    for (const mode of ["multiply", "screen", "color"]) expect(warned([solid("a", blue, { blend: mode })], { paint }), mode).toBe(0);
    expect(warned([solid("a", blue, { blend: "multiply", opacity: 0.5 })], { paint })).toBe(0);
    expect(warned([solid("a", red), solid("b", blue, { blend: "screen", opacity: 0.5 })])).toBe(0);
    // The newer modes follow the order of CSS over anything: nothing, or a see-through color.
    expect(warned([solid("a", blue, { blend: "overlay" })])).toBe(0);
    expect(warned([solid("a", red, { opacity: 0.4 }), solid("b", blue, { blend: "luminosity" })])).toBe(0);
  });

  it("fill blend: multiply and screen over nothing solid stay reported", () => {
    const solid = (id: string, color: Rgba, over: Partial<FillLayer> = {}) => fill({ id, paint: { kind: "solid", color }, ...over });
    const veil = { kind: "solid" as const, r: 200, g: 200, b: 200, a: 128 };
    for (const mode of ["multiply", "screen"]) {
      const top = solid("top", blue, { blend: mode });
      expect(css({ fills: [top] }).diag("SURFACE_FILL_BLEND_ALPHA"), mode).toHaveLength(1);
      expect(css({ fills: [top] }, { paint: veil }).diag("SURFACE_FILL_BLEND_ALPHA"), mode).toHaveLength(1);
      expect(css({ fills: [solid("base", red, { opacity: 0.4 }), top] }).diag("SURFACE_FILL_BLEND_ALPHA"), mode).toHaveLength(1);
      // A picture under the fills may let the page through.
      expect(css({ fills: [top], on_content: true }, { kind: "image", asset_ref: "sha256:abc" }).diag("SURFACE_FILL_BLEND_ALPHA"), mode).toHaveLength(1);
    }
  });

  it("fill blend: an unknown token is skipped like the editor does, and reported", () => {
    const { rule, diag } = css({ fills: [fill({ blend: "vivid-light", paint: { kind: "solid", color: red } })] });
    expect(rule).not.toContain("background-image");
    expect(diag("SURFACE_BLEND_UNKNOWN")).toHaveLength(1);
  });

  it("shadows: drop and inner shadows, top-first, hidden ones skipped", () => {
    const { rule, out } = css({
      shadows: [
        { id: "a", visible: true, kind: "outer", blur: 8, spread: 2, offset_x: 3, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 128 } },
        { id: "b", visible: true, kind: "inner", blur: 4, spread: 0, offset_x: 0, offset_y: 1, color: { r: 255, g: 255, b: 255, a: 255 } },
        { id: "c", visible: false, kind: "outer", blur: 99, spread: 0, offset_x: 0, offset_y: 0, color: red },
      ],
    });
    expect(rule).toContain("box-shadow: inset 0px 1px 4px 0px rgb(255,255,255), 3px 4px 8px 2px rgba(0,0,0,0.502);");
    expect(out.diagnostics).toEqual([]);
  });

  it("a shadow on a text node is reported, not drawn around its box", () => {
    const { diag, rule } = css(
      { shadows: [{ id: "a", visible: true, kind: "outer", blur: 2, spread: 0, offset_x: 0, offset_y: 1, color: red }] },
      { kind: "text" },
    );
    expect(diag("SURFACE_SHADOW_TEXT")).toHaveLength(1);
    expect(rule).not.toContain("box-shadow");
  });

  it("blur: layer blur is filter, background blur is backdrop-filter, kernel difference is noted", () => {
    const layer = css({ blur: { kind: "layer", radius: 10 } });
    // A box of half-width 10, the editor's blur, spreads as a Gaussian of sqrt(10 * 11 / 3).
    expect(layer.rule).toContain("filter: blur(6.0553px);");
    expect(layer.rule).not.toContain("backdrop-filter");
    expect(layer.diag("SURFACE_BLUR_KERNEL")[0]!.severity).toBe("info");
    const glass = css({ blur: { kind: "background", radius: 12 } });
    expect(glass.rule).toContain("backdrop-filter: blur(7.2111px);");
  });

  it("blur: the background blur is written for Safari before 18 too, prefixed first", () => {
    const item = node("n1", { blur: { kind: "background", radius: 12 } });
    const glass = css(item.surface!);
    expect(glass.rule).toContain("  -webkit-backdrop-filter: blur(7.2111px);\n  backdrop-filter: blur(7.2111px);\n");
    const react = exportReact(documentOf([item]), { format: "react" }).files[0]!.content;
    expect(react).toMatch(/WebkitBackdropFilter: "blur\(7\.2111px\)",\s*backdropFilter: "blur\(7\.2111px\)"/);
  });

  it("blend mode: known modes become mix-blend-mode, isolation is kept, unknown is reported", () => {
    const multiply = css({ blend: { mode: "multiply", isolated: true } });
    expect(multiply.rule).toContain("mix-blend-mode: multiply;");
    expect(multiply.rule).toContain("isolation: isolate;");
    const unknown = css({ blend: { mode: "vivid-light", isolated: false } });
    expect(unknown.rule).not.toContain("mix-blend-mode");
    expect(unknown.diag("SURFACE_BLEND_UNKNOWN")).toHaveLength(1);
  });

  it("blend mode: a non-isolated group cannot blend its children one by one in CSS", () => {
    const doc = documentOf([node("n1", { blend: { mode: "screen", isolated: false } }, { children: [parseId("n2")] }), node("n2", null)]);
    const out = exportHtml(doc, { format: "html" });
    expect(out.diagnostics.filter((d) => d.ruleId === "SURFACE_BLEND_GROUP")).toHaveLength(1);
  });

  it("corners: plain radii become border-radius (clamped like the editor); smoothing is reported", () => {
    const plain = css({ corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: true } });
    expect(plain.rule).toContain("border-radius: 8px 8px 8px 8px;");
    const clamped = css({ corners: { radii: [80, 80, 80, 80], smooth: 0, proportion_lock: true } }, { geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(clamped.rule).toContain("border-radius: 50px 50px 50px 50px;");
    const smooth = css({ corners: { radii: [8, 8, 8, 8], smooth: 0.6, proportion_lock: true } });
    expect(smooth.diag("SURFACE_CORNER_SMOOTHING")).toHaveLength(1);
  });

  it("an ellipse keeps its shape", () => {
    const { rule } = css({ fills: [fill({ paint: { kind: "solid", color: red } })] }, { kind: "ellipse" });
    expect(rule).toContain("border-radius: 50%;");
  });

  it("effects CSS cannot write are reported, never silent", () => {
    const stroke = { id: "s", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: red };
    const { diag, rule } = css({
      strokes: [stroke],
      mask: { kind: "alpha", mask_id: "m" },
      boolean: { op: "union", argument_ids: ["a", "b"] },
      image_adjust: { exposure: 0.1, saturation: 0, contrast: 0, decode: "ok", last_good: null },
    });
    // A plain inner stroke is exported now (box-shadow ring) and is no longer reported as lost.
    expect(rule).toContain("box-shadow: inset 0 0 0 2px rgb(255,0,0);");
    expect(diag("SURFACE_STROKE_NOT_EXPORTED")).toHaveLength(0);
    expect(diag("SURFACE_MASK_NOT_EXPORTED")).toHaveLength(1);
    expect(diag("SURFACE_BOOLEAN_NOT_EXPORTED")).toHaveLength(1);
    expect(diag("SURFACE_IMAGE_ADJUST_NOT_EXPORTED")).toHaveLength(1);
  });

  it("React export carries the same styles and diagnostics", () => {
    const doc = documentOf([
      node("n1", {
        fills: [fill({ paint: { kind: "image", asset_ref: "img", status: "ok" } })],
        shadows: [{ id: "a", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: red }],
        mask: { kind: "alpha", mask_id: "m" },
      }),
    ]);
    const out = exportReact(doc, { format: "react" });
    const code = out.files[0]!.content;
    expect(code).toContain('boxShadow: "0px 2px 4px 0px rgb(255,0,0)"');
    expect(code).toContain('backgroundImage: "url(\\"assets/img\\")"');
    expect(out.diagnostics.map((d) => d.ruleId)).toEqual(expect.arrayContaining(["SURFACE_MASK_NOT_EXPORTED", "ASSET_NOT_EMBEDDED"]));
    expect(out.provenance).toHaveLength(1);
  });
});

describe("stroke export", () => {
  const stroke = (over: Partial<import("@layouthero/core").StrokeLayer> = {}) => ({
    id: "s", visible: true, thickness: 4, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: red, ...over,
  });

  it("inner / outer / center alignment become a box-shadow ring and never touch the box size", () => {
    expect(css({ strokes: [stroke({ align: "inner" })] }).rule).toContain("box-shadow: inset 0 0 0 4px rgb(255,0,0);");
    expect(css({ strokes: [stroke({ align: "outer" })] }).rule).toContain("box-shadow: 0 0 0 4px rgb(255,0,0);");
    const center = css({ strokes: [stroke({ align: "center" })] });
    expect(center.rule).toContain("box-shadow: inset 0 0 0 2px rgb(255,0,0), 0 0 0 2px rgb(255,0,0);");
    expect(center.rule).not.toMatch(/border:\s*[1-9]/); // no layout-moving border
    expect(center.diag("SURFACE_STROKE_NOT_EXPORTED")).toHaveLength(0);
    expect(center.out.diagnostics).toEqual([]);
  });

  it("colour keeps its alpha; hidden and zero-width strokes are skipped; later strokes sit on top", () => {
    const { rule } = css({
      strokes: [
        stroke({ id: "a", color: { r: 0, g: 0, b: 255, a: 128 }, thickness: 2 }),
        stroke({ id: "b", visible: false }),
        stroke({ id: "c", thickness: 0 }),
        stroke({ id: "d", align: "outer", thickness: 6 }),
      ],
    });
    expect(rule).toContain("box-shadow: 0 0 0 6px rgb(255,0,0), inset 0 0 0 2px rgba(0,0,255,0.502);");
  });

  it("strokes go above shadows in one box-shadow list", () => {
    const { rule } = css({
      strokes: [stroke({ align: "outer" })],
      shadows: [{ id: "x", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: blue }],
    });
    expect(rule).toContain("box-shadow: 0 0 0 4px rgb(255,0,0), 0px 2px 4px 0px rgb(0,0,255);");
  });

  it("the browser's default dashes are written as an outline; the offset follows the alignment", () => {
    const inner = css({ strokes: [stroke({ thickness: 4, dash: [8, 4] })] });
    expect(inner.rule).toContain("outline: 4px dashed rgb(255,0,0);");
    expect(inner.rule).toContain("outline-offset: -4px;");
    expect(css({ strokes: [stroke({ thickness: 4, dash: [8, 4], align: "center" })] }).rule).toContain("outline-offset: -2px;");
    expect(css({ strokes: [stroke({ thickness: 4, dash: [8, 4], align: "outer" })] }).rule).toContain("outline-offset: 0px;");
    // thin lines: 3w on, 2w off
    expect(css({ strokes: [stroke({ thickness: 2, dash: [6, 4] })] }).rule).toContain("outline: 2px dashed");
    expect(inner.diag("SURFACE_STROKE_DASH_FIT")).toHaveLength(1);
  });

  it("losses stay reported: arbitrary dash, second dashed stroke, caps, joins, text, vectors", () => {
    const odd = css({ strokes: [stroke({ dash: [5, 1, 2] })] });
    expect(odd.diag("SURFACE_STROKE_DASH")).toHaveLength(1);
    expect(odd.rule).toContain("box-shadow: inset 0 0 0 4px"); // exported solid, not dropped
    expect(odd.rule).not.toContain("outline");
    const two = css({ strokes: [stroke({ id: "a", dash: [8, 4] }), stroke({ id: "b", dash: [8, 4] })] });
    expect(two.diag("SURFACE_STROKE_DASH_MULTI")).toHaveLength(1);
    expect(css({ strokes: [stroke({ dash: [8, 4], cap: "round" })] }).diag("SURFACE_STROKE_CAP")).toHaveLength(1);
    expect(css({ strokes: [stroke({ align: "outer", join: "round" })] }).diag("SURFACE_STROKE_JOIN")).toHaveLength(1);
    // Joins are invisible on rounded boxes and on an inner stroke.
    expect(css({ strokes: [stroke({ align: "inner", join: "round" })] }).diag("SURFACE_STROKE_JOIN")).toHaveLength(0);
    expect(css({ strokes: [stroke({ align: "outer", join: "bevel" })], corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: true } }).diag("SURFACE_STROKE_JOIN")).toHaveLength(0);
    const text = css({ strokes: [stroke()] }, { kind: "text" });
    expect(text.diag("SURFACE_STROKE_TEXT")).toHaveLength(1);
    expect(text.rule).not.toContain("box-shadow");
    const vector = css({ strokes: [stroke()], path_open: true });
    expect(vector.diag("SURFACE_STROKE_VECTOR")).toHaveLength(1);
    expect(vector.rule).not.toContain("box-shadow");
  });

  it("React carries the stroke too", () => {
    const doc = documentOf([node("n1", { strokes: [stroke({ align: "outer" }), stroke({ id: "d", dash: [8, 4] })] })]);
    const code = exportReact(doc, { format: "react" }).files[0]!.content;
    expect(code).toContain('boxShadow: "0 0 0 4px rgb(255,0,0)"');
    expect(code).toContain('outline: "4px dashed rgb(255,0,0)"');
  });
});

describe("ED22 angular gradient export capability", () => {
  const angular = { kind: "angular" as const, cx: 0.5, cy: 0.5, rotation: 0, stops: [stop("s1", 0, red), stop("s2", 1, blue)] };
  const surface: NodeSurface = { fills: [fill({ paint: { kind: "gradient", gradient: angular } })] } as NodeSurface;
  const boxes: Array<[string, Partial<Node>]> = [
    ["square fixed", { geometry: { x: 0, y: 0, width: 80, height: 80, rotation: 0 } }],
    ["wide fixed", { geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } }],
    ["fill width", { size_mode: ["fill", "fixed"] }],
  ];

  /** What the web app hands over after rendering each target: a 2x PNG named by the target. */
  const rasterRefs = (doc: Document): Record<string, RasterFillRef> =>
    Object.fromEntries(angularRasterTargets(doc).map((t) => [t.key, { path: t.path, width: t.width * 2, height: t.height * 2 }]));

  it.each(boxes)("capability data matches what both real exporters write (%s)", (_name, over) => {
    const target = node("n1", surface, over);
    const capability = angularGradientExport(target);
    const doc = documentOf([target]);
    const options = { rasterFills: rasterRefs(doc) };
    const html = exportHtml(doc, { format: "html", ...options });
    const react = exportReact(doc, { format: "react", ...options });
    expect(capability.formats).toEqual(ANGULAR_GRADIENT_FORMATS);
    expect(capability.formats).toEqual([html.format, react.format]);
    expect(capability.writer).toBe(capability.exact ? "conic-gradient" : "image");
    expect(angularRasterTargets(doc).length).toBe(capability.exact ? 0 : 1);
    for (const out of [html, react]) {
      const written = out.files.map((file) => file.content).join("\n");
      const diag = out.diagnostics.filter((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR");
      if (capability.exact) {
        expect(written).toContain("conic-gradient");
        expect(written).not.toContain("assets/");
        expect(diag).toHaveLength(0);
      } else {
        // A conic-gradient would shift the stops: that layer is the engine's PNG, never a gradient.
        expect(written).not.toContain("conic-gradient");
        const quote = out.format === "react" ? '\\"' : '"';
        expect(written).toContain(`url(${quote}assets/lh-angular-n1-f.png${quote})`);
        expect(diag).toHaveLength(1);
        expect(diag[0]!.message).toBe(capability.message);
        expect(diag[0]!.message).toMatch(/PNG image/);
      }
    }
  });

  it("an image fill covers the box (100% 100%, centred) and the unfixed box adds the scaling diagnostic", () => {
    const fixed = documentOf([node("n1", surface)]);
    const fixedCss = exportHtml(fixed, { format: "html", rasterFills: rasterRefs(fixed) }).files.find((f) => f.path.endsWith(".css"))!.content;
    expect(fixedCss).toContain('background-image: url("assets/lh-angular-n1-f.png");');
    expect(fixedCss).toContain("background-size: 100% 100%;");
    expect(fixedCss).toContain("background-position: center;");
    expect(fixedCss).toContain("background-repeat: no-repeat;");
    const unfixed = documentOf([node("n1", surface, { size_mode: ["hug", "fixed"] })]);
    const out = exportHtml(unfixed, { format: "html", rasterFills: rasterRefs(unfixed) });
    expect(out.diagnostics.filter((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR_SCALES")).toHaveLength(1);
    expect(out.diagnostics.find((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR_SCALES")!.message).toMatch(/resizing the box.*scales it/);
    expect(fixed && exportHtml(fixed, { format: "html", rasterFills: rasterRefs(fixed) }).diagnostics.some((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR_SCALES")).toBe(false);
  });

  it("without a supplied image the exporters keep the conic-gradient and say the angles shift", () => {
    const doc = documentOf([node("n1", surface)]);
    for (const out of [exportHtml(doc, { format: "html" }), exportReact(doc, { format: "react" })]) {
      expect(out.files.map((f) => f.content).join("\n")).toContain("conic-gradient");
      const diag = out.diagnostics.find((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR")!;
      expect(diag.message).toBe(angularGradientExport(doc.manifest.pages[0]!.nodes[0]!).conicMessage);
      expect(diag.message).toMatch(/written as a CSS conic-gradient/);
    }
  });

  it("states the exact loss on a non-square box and drops the old no-vector wording", () => {
    const wide = node("n1", surface);
    const capability = angularGradientExport(wide);
    // 200x100: a ray at editor angle t is drawn at atan(tan(t) / 2); the largest gap is atan(0.5 / (2 * sqrt(0.5))).
    expect(capability).toMatchObject({ exact: false, problem: "non-square-box", size: { w: 200, h: 100 } });
    expect(capability.maxAngleErrorDegrees).toBeCloseTo((Math.atan(0.5 / (2 * Math.sqrt(0.5))) * 180) / Math.PI, 1);
    const out = exportHtml(documentOf([wide]), { format: "html", rasterFills: rasterRefs(documentOf([wide])) });
    const message = out.diagnostics.find((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR")!.message;
    expect(message).toContain("200x100");
    expect(message).toContain(`up to ${capability.maxAngleErrorDegrees} degrees`);
    expect(message).not.toMatch(/cannot write as vectors/);
  });

  it("is exact on a square fixed box and reports an unknown shift on an unfixed one", () => {
    expect(angularGradientExport(node("n1", surface, { geometry: { x: 0, y: 0, width: 64, height: 64, rotation: 0 } }))).toMatchObject({ exact: true, problem: null, maxAngleErrorDegrees: 0 });
    expect(angularGradientExport(node("n1", surface, { size_mode: ["hug", "fixed"] }))).toMatchObject({ exact: false, problem: "unfixed-box", maxAngleErrorDegrees: null, size: null });
  });
});


describe("image fill scale modes export", () => {
  const image = (extra: Record<string, unknown> = {}) =>
    fill({ paint: { kind: "image", asset_ref: "img", status: "ok", ...extra } as FillLayer["paint"] });

  it("an absent mode and an explicit fill write exactly the historical cover/center/no-repeat", () => {
    const absent = css({ fills: [image()] }).rule;
    const explicit = css({ fills: [image({ scale_mode: "fill" })] }).rule;
    expect(explicit).toBe(absent);
    expect(absent).toContain("background-size: cover;");
    expect(absent).toContain("background-position: center;");
    expect(absent).toContain("background-repeat: no-repeat;");
  });

  it("fit is contain, crop is natural size centred, both without repeat", () => {
    const fit = css({ fills: [image({ scale_mode: "fit" })] }).rule;
    expect(fit).toContain("background-size: contain;");
    expect(fit).toContain("background-position: center;");
    expect(fit).toContain("background-repeat: no-repeat;");
    const crop = css({ fills: [image({ scale_mode: "crop" })] }).rule;
    expect(crop).toContain("background-size: auto;");
    expect(crop).toContain("background-position: center;");
    expect(crop).toContain("background-repeat: no-repeat;");
  });

  it("tile repeats at natural size from the top-left corner", () => {
    const tile = css({ fills: [image({ scale_mode: "tile" })] });
    expect(tile.rule).toContain("background-size: auto;");
    expect(tile.rule).toContain("background-position: 0 0;");
    expect(tile.rule).toContain("background-repeat: repeat;");
    expect(tile.diag("SURFACE_FILL_IMAGE_TILE_SCALE")).toHaveLength(0);
  });

  it("a tile_scale other than 1 is reported, not guessed", () => {
    const tile = css({ fills: [image({ scale_mode: "tile", tile_scale: 2 })] });
    expect(tile.diag("SURFACE_FILL_IMAGE_TILE_SCALE")).toHaveLength(1);
    expect(css({ fills: [image({ scale_mode: "tile", tile_scale: 1 })] }).diag("SURFACE_FILL_IMAGE_TILE_SCALE")).toHaveLength(0);
  });

  it("modes sit per layer, bottom layer last as CSS lists them", () => {
    const rule = css({
      fills: [fill({ id: "a", paint: { kind: "solid", color: red } }), { ...image({ scale_mode: "tile" }), id: "b" }],
    }).rule;
    expect(rule).toContain("background-size: auto, 100% 100%;");
    expect(rule).toContain("background-repeat: repeat, no-repeat;");
  });

  it("React export writes the same mapping", () => {
    const doc = documentOf([node("n1", { fills: [image({ scale_mode: "fit" })] })]);
    const code = exportReact(doc, { format: "react" }).files[0]!.content;
    expect(code).toContain('backgroundSize: "contain"');
    expect(code).toContain('backgroundRepeat: "no-repeat"');
  });
});

it("a font name or token text from a document cannot end the style element", () => {
  const attack = "</style><script>alert(1)</script>";
  const text = { characters: "a", font_id: attack, font_size: 16 } as Node["text"];
  const document = documentOf([{ ...node("n1", null, { kind: "text" }), text }]);
  const html = exportHtml(document, { format: "html" }).files[0]!.content;
  expect(html).toContain("font-family");
  expect(html.match(/<\/style>/g)).toHaveLength(1);
  expect(html).not.toContain("</style><script>");
});
