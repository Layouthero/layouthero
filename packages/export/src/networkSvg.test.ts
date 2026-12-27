// ED30: a vector network in the HTML and React export and as an SVG file.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type FillLayer, type Node, type NodeSurface, type Rgba, type StrokeLayer, type VectorNetwork } from "@layouthero/core";
import { exportHtml, exportNodeCss, exportReact } from "./index";
import { networkSvg, networkSvgFile } from "./networkSvg";

const red: Rgba = { r: 255, g: 0, b: 0, a: 255 };
const blue: Rgba = { r: 0, g: 0, b: 255, a: 255 };
/** Triangle a-b-c (a region) with a loose edge c-d. */
const network = (open = false): VectorNetwork => ({
  vertices: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 100, y: 0 },
    { id: "c", x: 100, y: 80 },
    { id: "d", x: 160, y: 80 },
  ],
  edges: [
    { id: "ab", a: "a", b: "b" },
    { id: "bc", a: "b", b: "c" },
    { id: "ca", a: "c", b: "a" },
    { id: "cd", a: "c", b: "d" },
  ],
  regions: [{ id: "r", edge_ids: ["ab", "bc", "ca"], open }],
});
const fill = (over: Partial<FillLayer> = {}): FillLayer => ({ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: red }, ...over });
const stroke = (over: Partial<StrokeLayer> = {}): StrokeLayer => ({ id: "s", visible: true, thickness: 4, align: "center", cap: "butt", join: "miter", dash: [], color: blue, ...over });

function node(surface: NodeSurface, over: Partial<Node> = {}): Node {
  return {
    id: parseId("n1"), kind: "rect", name: "n1", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 10, y: 20, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
    surface, ...over,
  } as Node;
}
function doc(item: Node): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes: [item], ordered_root_ids: [item.id] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}
const url = (ref: string) => `assets/${ref}`;
const draw = (surface: NodeSurface, over: Partial<Node> = {}) => {
  const out = networkSvg(node({ network: network(), ...surface }, over), url);
  return { ...out, rules: out.diagnostics.map((d) => d.ruleId) };
};

describe("ED30 network export", () => {
  it("HTML draws fills and strokes along the network instead of painting the box, with nothing reported lost", () => {
    const item = node({ network: network(), fills: [fill()], strokes: [stroke()] }, { paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 } });
    const out = exportHtml(doc(item), { format: "html" });
    const html = out.files[0]!.content;
    expect(html).toContain('<path d="M0 0L100 0L100 80Z" fill="rgb(9,9,9)"/>');
    expect(html).toContain('<path d="M0 0L100 0L100 80Z" fill="rgb(255,0,0)"/>');
    expect(html).toContain('d="M100 80L160 80M0 0L100 0L100 80Z" fill="none" stroke="rgb(0,0,255)" stroke-width="4"');
    expect(html).toContain("overflow:visible");
    expect(out.diagnostics).toEqual([]);
    const css = exportNodeCss(doc(item), { format: "html" }).get("n1")!.css;
    expect(css).not.toMatch(/background|box-shadow/);
  });

  it("React carries the same drawing as HTML", () => {
    const item = doc(node({ network: network(), fills: [fill()], strokes: [stroke()] }));
    const code = exportReact(item, { format: "react" });
    expect(code.diagnostics).toEqual([]);
    const inner = networkSvg(item.manifest.pages[0]!.nodes[0]!, url).inner;
    expect(code.files[0]!.content).toContain(`dangerouslySetInnerHTML: { __html: ${JSON.stringify(inner)} }`);
  });

  it("an open region is stroked but not filled, and its edges are separate runs", () => {
    const { inner } = draw({ network: network(true), fills: [fill()], strokes: [stroke()] });
    expect(inner).not.toContain("rgb(255,0,0)");
    expect(inner).toContain('d="M0 0L100 0M100 0L100 80M100 80L0 0M100 80L160 80"');
  });

  it("inner and outer strokes apply to closed runs only; the loose edge stays centred", () => {
    const inner = draw({ strokes: [stroke({ align: "inner" })] }).inner;
    expect(inner).toMatch(/d="M0 0L100 0L100 80Z"[^>]*stroke-width="8"[^>]*clip-path="url\(#lh-net-n1-clip-0\)"/);
    expect(inner).toMatch(/d="M100 80L160 80"[^>]*stroke-width="4"/);
    const outer = draw({ strokes: [stroke({ align: "outer" })] }).inner;
    expect(outer).toMatch(/stroke-width="8"[^>]*mask="url\(#lh-net-n1-out-0\)"/);
  });

  it("regions side by side are one path, all the same way round, so that no seam and no hole is left between them", () => {
    const two: VectorNetwork = {
      vertices: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 50, y: 0 }, { id: "c", x: 50, y: 40 }, { id: "d", x: 0, y: 40 }],
      edges: [{ id: "ab", a: "a", b: "b" }, { id: "bc", a: "b", b: "c" }, { id: "ca", a: "c", b: "a" }, { id: "cd", a: "c", b: "d" }, { id: "da", a: "d", b: "a" }],
      // The second one is listed the other way round.
      regions: [{ id: "r1", edge_ids: ["ab", "bc", "ca"], open: false }, { id: "r2", edge_ids: ["da", "cd", "ca"], open: false }],
    };
    const { inner } = draw({ network: two, fills: [fill()] });
    expect(inner.match(/<path/g)).toHaveLength(1);
    const loops = /d="([^"]+)"/.exec(inner)![1]!.split("Z").filter(Boolean).map((loop) => loop.slice(1).split("L").map((pair) => pair.split(" ").map(Number)));
    expect(loops).toHaveLength(2);
    for (const loop of loops) {
      const turn = loop.reduce((sum, [x, y], i) => sum + x! * loop[(i + 1) % loop.length]![1]! - loop[(i + 1) % loop.length]![0]! * y!, 0);
      expect(turn).toBeGreaterThan(0);
    }
  });

  it("an outer stroke and a shadow of one filled shape lie uncut under it; with a clear fill they are cut", () => {
    const loop = network();
    const only: VectorNetwork = { vertices: loop.vertices.slice(0, 3), edges: loop.edges.slice(0, 3), regions: loop.regions };
    const shadow = { id: "sh", visible: true, kind: "outer" as const, blur: 0, spread: 0, offset_x: 3, offset_y: 4, color: { ...red, g: 90, a: 100 } };
    const look = { network: only, strokes: [stroke({ align: "outer" }), stroke({ id: "t", color: { ...blue, g: 90 } })], shadows: [shadow] };
    const { inner } = draw({ ...look, fills: [fill()] });
    expect(inner).not.toContain("mask");
    const order = ["rgb(255,90,0)", 'stroke-width="8"', 'fill="rgb(255,0,0)"', 'stroke="rgb(0,90,255)"'].map((part) => inner.indexOf(part));
    expect(order.every((place) => place >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const clear = draw({ ...look, fills: [fill({ opacity: 0.5 })] }).inner;
    expect(clear).toContain('mask="url(#lh-net-n1-out-0)"');
    expect(clear).toContain('mask="url(#lh-net-n1-own)"');
  });

  it("a translucent stroke gets its alpha once for the whole layer; dashes, caps and joins are kept", () => {
    const { inner } = draw({ strokes: [stroke({ color: { ...blue, a: 51 }, dash: [5, 1, 2], cap: "round", join: "bevel", align: "outer" })] });
    expect(inner).toContain('<g opacity="0.2">');
    expect(inner).toContain('stroke="rgb(0,0,255)"');
    expect(inner).toContain('stroke-dasharray="5 1 2 5 1 2"');
    expect(inner).toContain('stroke-linecap="round" stroke-linejoin="bevel"');
  });

  it("gradients use the engine's box space; an unusable dash is solid as in the engine", () => {
    const stops = [{ id: "1", offset: 0, color: red }, { id: "2", offset: 1, color: blue }];
    const out = draw({
      fills: [fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops } } })],
      strokes: [stroke({ dash: [0, 0] })],
    });
    expect(out.inner).toContain('gradientUnits="userSpaceOnUse" gradientTransform="scale(200 100)" x1="0" y1="0" x2="1" y2="1"');
    expect(out.inner).not.toContain("stroke-dasharray");
    expect(out.rules).toEqual([]);
  });

  it("reports what SVG cannot repeat instead of dropping it", () => {
    const stops = [{ id: "1", offset: 0, color: red }, { id: "2", offset: 1, color: blue }];
    const angular = fill({ paint: { kind: "gradient", gradient: { kind: "angular", cx: 0.5, cy: 0.5, rotation: 0, stops } } });
    expect(draw({ fills: [angular] }).rules).toEqual(["SURFACE_NETWORK_ANGULAR"]);
    expect(draw({ fills: [angular] }).inner).toContain('fill="rgb(255,0,0)"');
    const linear = fill({ paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops } } });
    expect(draw({ fills: [linear] }, { geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 30 } }).rules).toEqual(["SURFACE_NETWORK_FILL_ROTATED"]);
    expect(draw({ fills: [linear] }, { size_mode: ["fill", "fixed"] }).rules).toEqual(["SURFACE_NETWORK_FILL_SIZE"]);
    const image = (scale_mode: "crop" | "fit") => fill({ paint: { kind: "image", asset_ref: "a1", status: "ok", scale_mode } as FillLayer["paint"] });
    expect(draw({ fills: [image("crop")] }).rules).toEqual(["SURFACE_NETWORK_IMAGE_SCALE"]);
    expect(draw({ fills: [image("fit")] })).toMatchObject({ rules: [], assetRefs: ["a1"] });
    expect(draw({ fills: [fill({ blend: "weird" })] }).rules).toEqual(["SURFACE_BLEND_UNKNOWN"]);
    expect(draw({ fills: [fill({ blend: "multiply" })] }).rules).toEqual(["SURFACE_NETWORK_BLEND_EMPTY"]);
  });

  it("soft, narrowed and inner shadows are drawn, and nothing is reported lost", () => {
    const shadow = { id: "sh", visible: true, kind: "outer" as const, blur: 6, spread: -1, offset_x: 3, offset_y: 4, color: { ...blue, a: 102 } };
    const both = draw({ fills: [fill()], shadows: [shadow, { ...shadow, id: "in", kind: "inner", spread: 2 }] });
    expect(both.rules).toEqual([]);
    // CSS blurs a shadow with a Gaussian of half its blur; the room for it is part of the drawing.
    expect(both.inner).toMatch(/<filter id="lh-net-n1-soft-6" filterUnits="userSpaceOnUse"[^>]*color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="3"\/>/);
    expect(both.inner).toContain('<mask id="lh-net-n1-less-1"');
    // The inner shadow lies on the fill: what its moved and narrowed shape leaves free.
    expect(both.inner).toMatch(/<\/path>|fill="rgb\(255,0,0\)"\/><rect [^>]*fill="rgb\(0,0,255\)" opacity="0\.4" mask="url\(#lh-net-n1-in-0\)"\/>$/);
    const seen = draw({ fills: [fill({ opacity: 0.5 })], shadows: [{ ...shadow, kind: "inner" }] });
    expect(seen.rules).toEqual([]);
    expect(seen.inner).toContain("mix-blend-mode:plus-lighter");
    // A hidden or clear one leaves no trace.
    expect(draw({ fills: [fill()], shadows: [{ ...shadow, visible: false }, { ...shadow, color: { ...blue, a: 0 }, kind: "inner" }] }).inner).toBe(draw({ fills: [fill()] }).inner);
  });

  it("a background blur of a drawing is cut to it, on an element of its own, in HTML and React", () => {
    const item = doc(node({ network: network(), fills: [fill({ opacity: 0.5 })], strokes: [stroke()], blur: { kind: "background", radius: 6 } }, { opacity: 0.8 }));
    const html = exportHtml(item, { format: "html" });
    const own = /\.lh-n1 \{[^}]*\}/.exec(html.files[1]!.content)![0];
    expect(own).not.toMatch(/backdrop-filter|opacity/);
    const ground = /<span aria-hidden="true" style="([^"]*)"><\/span><svg [^>]*style="([^"]*)"/.exec(html.files[0]!.content)!;
    expect(ground[1]).toMatch(/opacity:0\.8;-webkit-mask:url\(&quot;data:image\/svg\+xml,[^&"]*&quot;\) 0 0 \/ 100% 100% no-repeat;mask:/);
    expect(ground[1]).toMatch(/-webkit-backdrop-filter:blur\([\d.]+px\);backdrop-filter:blur\([\d.]+px\)$/);
    expect(ground[2]).toContain("opacity:0.8");
    const react = exportReact(item, { format: "react" }).files[0]!.content;
    expect(react).toMatch(/React\.createElement\("span", \{ "aria-hidden": true, style: \{[^}]*"backdropFilter":"blur/);
    // A box keeps it on its own element.
    expect(exportHtml(doc(node({ fills: [fill({ opacity: 0.5 })], blur: { kind: "background", radius: 6 } })), { format: "html" }).files[0]!.content).not.toContain("<span");
  });

  it("warns about a blend only where the drawing differs from the canvas", () => {
    const top = (blend: string, over: Partial<FillLayer> = {}) => fill({ id: "top", blend, paint: { kind: "solid", color: blue }, ...over });
    const rules = (fills: FillLayer[], a = 255) => draw({ fills }, { paint: { kind: "solid", r: 9, g: 9, b: 9, a } }).rules;
    expect(rules([top("multiply", { opacity: 0.5 })])).toEqual([]);
    expect(rules([top("overlay")], 128)).toEqual([]);
    expect(rules([top("overlay", { opacity: 0.5 })])).toEqual([]);
    expect(rules([top("multiply")], 128)).toEqual(["SURFACE_FILL_BLEND_ALPHA"]);
    expect(rules([top("screen")], 128)).toEqual(["SURFACE_FILL_BLEND_ALPHA"]);
  });

  it("leaves out only what the canvas does not draw when there is nothing below", () => {
    // multiply and screen draw nothing without a layer below; the newer modes draw their own color, as CSS does.
    for (const blend of ["multiply", "screen"]) {
      expect(draw({ fills: [fill({ blend })] })).toMatchObject({ inner: "", rules: ["SURFACE_NETWORK_BLEND_EMPTY"] });
    }
    for (const blend of ["overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"]) {
      const out = draw({ fills: [fill({ blend })] });
      expect(out.inner, blend).toBe(`<g style="isolation:isolate"><g style="mix-blend-mode:${blend}"><path d="M0 0L100 0L100 80Z" fill="rgb(255,0,0)"/></g></g>`);
      expect(out.rules, blend).toEqual([]);
    }
    // It is a layer below for the next one.
    expect(draw({ fills: [fill({ blend: "overlay" }), fill({ id: "top", blend: "multiply", paint: { kind: "solid", color: blue } })] }).rules).toEqual([]);
  });

  it("an image fill of a network is listed as not embedded, and masks stay reported", () => {
    const item = node({ network: network(), fills: [fill({ paint: { kind: "image", asset_ref: "a1", status: "ok" } as FillLayer["paint"] })], mask: { kind: "alpha", mask_id: "m" } });
    const rules = exportHtml(doc(item), { format: "html" }).diagnostics.map((d) => d.ruleId);
    expect(rules).toContain("ASSET_NOT_EMBEDDED");
    expect(rules).toContain("SURFACE_MASK_NOT_EXPORTED");
    expect(rules).not.toContain("SURFACE_VECTOR_NOT_EXPORTED");
  });

  it("rotation is exported in degrees, the unit of the document and the engine", () => {
    const geometry = { x: 0, y: 0, width: 200, height: 100, rotation: 30 };
    const css = (surface: NodeSurface) => exportHtml(doc(node(surface, { geometry })), { format: "html" }).files[1]!.content;
    expect(css({ network: network() })).toContain("rotate(30deg)");
    expect(css({ fills: [fill()] })).toContain("rotate(30deg)");
  });

  it("an ordinary path is drawn like a network, in HTML and React, with nothing reported lost", () => {
    const p = (x: number, y: number) => ({ x, y });
    const line = (id: string, a: [number, number], b: [number, number]) => ({ id, p0: p(...a), c1: p(...a), c2: p(...b), p1: p(...b) });
    const closed = [line("1", [0, 0], [50, 0]), line("2", [50, 0], [50, 40]), line("3", [50, 40], [0, 0])];
    const item = doc(node({ curves: closed, fills: [fill()], strokes: [stroke({ align: "inner" })] }, { paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 } }));
    const html = exportHtml(item, { format: "html" });
    expect(html.files[0]!.content).toContain('<path d="M0 0C0 0 50 0 50 0C50 0 50 40 50 40C50 40 0 0 0 0Z" fill="rgb(255,0,0)"/>');
    expect(html.diagnostics).toEqual([]);
    expect(exportNodeCss(item, { format: "html" }).get("n1")!.css).not.toMatch(/background|box-shadow/);
    const react = exportReact(item, { format: "react" });
    expect(react.files[0]!.content).toContain(JSON.stringify(networkSvg(item.manifest.pages[0]!.nodes[0]!, url).inner));
    expect(react.diagnostics).toEqual([]);

    const open = exportHtml(doc(node({ curves: closed.slice(0, 2), path_open: true, fills: [fill()], strokes: [stroke()] })), { format: "html" });
    expect(open.files[0]!.content).toContain('d="M0 0C0 0 50 0 50 0C50 0 50 40 50 40" fill="none" stroke="rgb(0,0,255)"');
    expect(open.files[0]!.content).not.toContain("rgb(255,0,0)");
  });

  it("the SVG file holds everything drawn, rotation included, and lists what it leaves out", () => {
    const plain = networkSvgFile(node({ network: network(), strokes: [stroke()] }), url);
    expect(plain.content).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="\d+" viewBox="-16 -16 /);
    expect(plain.diagnostics).toEqual([]);
    const rich = networkSvgFile(
      node({ network: network(), strokes: [stroke()], blur: { kind: "layer", radius: 4 }, mask: { kind: "alpha", mask_id: "m" } }, { geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 90 } }),
      url,
    );
    expect(rich.content).toContain('transform="rotate(90 100 50)"');
    expect(rich.diagnostics).toMatchObject([{ ruleId: "SVG_FILE_NOT_EXPORTED", message: "Not part of the SVG file of n1: blur, mask." }]);
  });

  it("the SVG file says that a progressive blur and a further blur are left out", () => {
    const progressive = { x0: 0, y0: 0, x1: 1, y1: 1, start: 12 };
    for (const surface of [
      { blur: { kind: "layer" as const, radius: 0, progressive } },
      { blur: { kind: "layer" as const, radius: 0 }, more_blur: [{ kind: "layer" as const, radius: 6 }] },
    ]) {
      const made = networkSvgFile(node({ network: network(), strokes: [stroke()], ...surface }), url);
      expect(made.diagnostics).toMatchObject([{ ruleId: "SVG_FILE_NOT_EXPORTED", message: "Not part of the SVG file of n1: blur." }]);
    }
  });
});

describe("V5-F04 painted strokes on a network", () => {
  const ramp = { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: red }, { id: "b", offset: 1, color: blue }] } };
  const picture = { kind: "image" as const, asset_ref: "a".repeat(64), status: "ok" as const };

  it("lays a gradient over the box grown by the part of the stroke outside it", () => {
    const out = draw({ strokes: [stroke({ paint: ramp, color: { r: 0, g: 0, b: 0, a: 0 } })] });
    // A centered stroke of 4 px reaches 2 px out of the 200 x 100 box.
    expect(out.inner).toContain('gradientUnits="userSpaceOnUse" gradientTransform="translate(-2 -2) scale(204 104)"');
    expect(out.inner).toContain('stroke="url(#lh-net-n1-stroke-s)"');
    expect(out.inner).not.toContain("rgb(0,0,0)");
    expect(out.rules).toEqual([]);
  });

  it("fills the stroke with a picture and names its file", () => {
    const out = draw({ strokes: [stroke({ paint: picture, align: "inner" })] });
    expect(out.inner).toContain(`<pattern id="lh-net-n1-stroke-s" patternUnits="userSpaceOnUse" x="0" y="0" width="200" height="100">`);
    expect(out.inner).toContain(`<image href="assets/${picture.asset_ref}" x="0" y="0" width="200" height="100" preserveAspectRatio="xMidYMid slice"/>`);
    expect(out.assetRefs).toEqual([picture.asset_ref]);
  });

  it("says when it cannot: an angular gradient takes its first color, a broken picture draws nothing", () => {
    const sweep = { kind: "gradient" as const, gradient: { kind: "angular" as const, cx: 0.5, cy: 0.5, rotation: 0, stops: ramp.gradient.stops } };
    const angular = draw({ strokes: [stroke({ paint: sweep })] });
    expect(angular.inner).toContain('stroke="rgb(255,0,0)"');
    expect(angular.rules).toEqual(["SURFACE_NETWORK_ANGULAR"]);
    const broken = draw({ strokes: [stroke({ paint: { ...picture, status: "broken" } })] });
    expect(broken.inner).not.toContain("stroke=");
    expect(broken.rules).toEqual(["SURFACE_FILL_IMAGE_BROKEN"]);
  });
});
