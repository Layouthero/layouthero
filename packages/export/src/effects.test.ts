// V5-F04 (0.2.6): shadows behind a box, shadows of letters, several blurs, progressive blur and the
// blend modes in the HTML, React and Tailwind exports.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type NodeSurface, type Rgba, type ShadowEffect } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const RED: Rgba = { r: 255, g: 0, b: 0, a: 255 };
const INK: Rgba = { r: 10, g: 20, b: 30, a: 255 };
const shadow = (extra: Partial<ShadowEffect> = {}): ShadowEffect => ({
  id: "s", visible: true, kind: "outer", blur: 8, spread: 0, offset_x: 3, offset_y: 4, color: RED, ...extra,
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
  const html = out.files.find((file) => file.path.endsWith(".html"))!.content;
  const rule = (selector: string): string => {
    const at = sheet.indexOf(`\n${selector} {`);
    return at < 0 ? "" : sheet.slice(at, sheet.indexOf("}", at));
  };
  return { sheet, html, rule, diag: (id: string) => out.diagnostics.filter((d) => d.ruleId === id) };
}

const rect = (surface: NodeSurface, extra: Partial<Node> = {}) => exported([node("n1", { surface, ...extra })]);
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

/** The SVG inside a `url("data:image/svg+xml,…")` of a rule. */
const svgOf = (rule: string): string => decodeURIComponent(/url\("data:image\/svg\+xml,([^"]*)"\)/.exec(rule)?.[1] ?? "");

describe("a shadow behind a box", () => {
  const glass = { kind: "solid" as const, r: 0, g: 0, b: 255, a: 64 };

  it("is drawn inside the box, under the color of the layer", () => {
    const made = rect({ shadows: [shadow({ behind: true, spread: 2 })] }, { paint: glass });
    const own = made.rule(".lh-n1");
    expect(own).toContain("background-color: transparent");
    // The color first: CSS lists the layer on top first.
    expect(own).toMatch(/background-image: linear-gradient\(rgba\(0,0,255,0\.251\), rgba\(0,0,255,0\.251\)\), url\("data:image\/svg\+xml,/);
    const svg = svgOf(own);
    expect(svg).toContain("viewBox='0 0 200 100'");
    expect(svg).toContain("stdDeviation='4'");
    // The box grown by the spread and moved by the offset.
    expect(svg).toContain("x='1' y='2' width='204' height='104'");
    // The part outside the box stays a box shadow.
    expect(own).toContain("box-shadow: 3px 4px 8px 2px rgb(255,0,0)");
    expect(made.diag("SURFACE_SHADOW_BEHIND_SIZE")).toEqual([]);
  });

  it("keeps the fills over it and the corners and the round shape", () => {
    const fills = [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: { r: 1, g: 2, b: 3, a: 40 } } }];
    const corners = { radii: [10, 0, 0, 0] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const round = rect({ fills, corners, shadows: [shadow({ behind: true })] }).rule(".lh-n1");
    expect(round.indexOf("rgba(1,2,3,")).toBeLessThan(round.indexOf("data:image/svg+xml"));
    expect(svgOf(round)).toContain("<path d='M13 4H203V104H3V14A10 10 0 0 1 13 4Z'");
    const oval = rect({ shadows: [shadow({ behind: true })] }, { kind: "ellipse" }).rule(".lh-n1");
    expect(svgOf(oval)).toContain("<ellipse cx='103' cy='54' rx='100' ry='50'");
  });

  it("says that a box of no fixed size stretches it", () => {
    const made = rect({ shadows: [shadow({ behind: true })] }, { size_mode: ["fill", "fixed"] });
    expect(made.diag("SURFACE_SHADOW_BEHIND_SIZE")).toHaveLength(1);
  });

  it("leaves a shadow that is not behind as it was", () => {
    const own = rect({ shadows: [shadow()] }, { paint: glass }).rule(".lh-n1");
    expect(own).toContain("background-color: rgba(0,0,255,0.251)");
    expect(own).not.toContain("data:image/svg");
  });
});

describe("shadows of letters", () => {
  const filterOf = (html: string): string => /<filter id="lh-fx-t"[\s\S]*?<\/filter>/.exec(html)?.[0] ?? "";

  it("are one filter on the letters, which the box does not cut", () => {
    const made = words({ on_content: true, shadows: [shadow(), shadow({ id: "i", kind: "inner", blur: 2, offset_x: 1, offset_y: 0 })] });
    expect(made.rule(".lh-t")).toContain('filter: url("#lh-fx-t")');
    expect(made.rule(".lh-t")).not.toContain("text-shadow");
    const filter = filterOf(made.html);
    expect(filter).toContain('color-interpolation-filters="sRGB"');
    expect(filter).toContain('<feOffset in="SourceAlpha" dx="3" dy="4"');
    expect(filter).toContain('stdDeviation="4"');
    expect(filter).toContain('operator="atop"');
    expect(filter).toContain('flood-color="rgb(255,0,0)"');
    expect(made.diag("SURFACE_SHADOW_TEXT")).toEqual([]);
    expect(made.diag("SURFACE_SHADOW_TEXT_ALPHA")).toEqual([]);
  });

  it("say where see-through letters cast a weaker shadow than in the editor", () => {
    const faint = words({ on_content: true, shadows: [shadow()] }, { paint: { kind: "solid", r: 0, g: 0, b: 0, a: 128 } });
    expect(faint.diag("SURFACE_SHADOW_TEXT_ALPHA")).toHaveLength(1);
  });

  it("stay unwritten on a text that did not opt in", () => {
    const made = words({ shadows: [shadow()] });
    expect(made.html).not.toContain("<filter");
    expect(made.rule(".lh-t")).not.toContain("filter:");
    expect(made.diag("SURFACE_SHADOW_TEXT")).toHaveLength(1);
  });

  it("go into the React and Tailwind exports too", () => {
    const text = node("t", {
      kind: "text", paint: { kind: "solid", ...INK },
      text: { characters: "Words", font_size: 16, font_id: "noto-sans-latin-400" },
      surface: { on_content: true, shadows: [shadow()] },
    });
    const react = exportReact(documentOf([text]), { format: "react" }).files.map((file) => file.content).join("\n");
    expect(react).toContain("lh-fx-t");
    expect(react).toContain("feGaussianBlur");
    const tailwind = exportTailwind(documentOf([text])).files.map((file) => file.content).join("\n");
    expect(tailwind).toContain("feGaussianBlur");
    expect(tailwind).toContain("lh-fx-t");
  });
});

describe("fills of letters that blend", () => {
  const fill = (id: string, blend: string, color: Rgba = RED) => ({ id, visible: true, opacity: 1, blend, paint: { kind: "solid" as const, color } });
  const ramp = (id: string, blend: string) => ({
    id, visible: true, opacity: 1, blend,
    paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: RED }, { id: "b", offset: 1, color: INK }] } },
  });
  const words = (extra: Partial<Node>) =>
    node("t", { kind: "text", text: { characters: "Mixed", font_id: "inter-regular-4.0", font_size: 16 }, ...extra });
  const painted = (...fills: NonNullable<NodeSurface["fills"]>) => words({ surface: { on_content: true, fills } });

  it("writes the mix of single colors itself, which every browser then shows alike", () => {
    // |230 - 20|, |120 - 60|, |40 - 40|
    const out = exported([painted(fill("a", "normal", { r: 230, g: 120, b: 40, a: 255 }), fill("b", "difference", { r: 20, g: 60, b: 40, a: 255 }))]);
    expect(out.sheet).toContain("rgb(210,60,0)");
    expect(out.sheet).not.toContain("difference");
    expect(out.diag("SURFACE_TEXT_FILL_BLEND")).toEqual([]);
    expect(out.diag("SURFACE_FILL_BLEND_ALPHA")).toEqual([]);
  });

  it("leaves a mix with a gradient to CSS and says that WebKit does not do it", () => {
    for (const layer of [
      painted(fill("a", "normal"), ramp("b", "difference")),
      // Over the color of the text alone it is the same.
      words({ paint: { kind: "solid", ...INK }, surface: { on_content: true, fills: [ramp("b", "overlay")] } }),
    ]) {
      const out = exported([layer]);
      expect(out.diag("SURFACE_TEXT_FILL_BLEND")).toHaveLength(1);
      expect(out.diag("SURFACE_TEXT_FILL_BLEND")[0]!.message).toMatch(/WebKit/);
    }
  });

  it("says nothing where there is nothing to mix with, or for a box", () => {
    for (const layer of [
      painted(ramp("b", "difference")),
      painted(fill("a", "normal"), ramp("b", "normal")),
      node("r", { surface: { fills: [fill("a", "normal"), ramp("b", "difference")] } }),
    ]) {
      expect(exported([layer]).diag("SURFACE_TEXT_FILL_BLEND")).toEqual([]);
    }
  });
});

describe("a blend mode of a vector shape", () => {
  const point = (x: number, y: number) => ({ x, y });
  const square = [point(0, 0), point(200, 0), point(200, 100), point(0, 100)];
  const curves = square.map((from, i) => ({ id: `c${i}`, p0: from, c1: from, c2: square[(i + 1) % 4]!, p1: square[(i + 1) % 4]! }));
  const network = {
    vertices: square.map((at, i) => ({ id: `v${i}`, ...at })),
    edges: square.map((_, i) => ({ id: `e${i}`, a: `v${i}`, b: `v${(i + 1) % 4}` })),
    regions: [{ id: "r", edge_ids: ["e0", "e1", "e2", "e3"], open: false }],
  };

  it("is written for a path and for a network", () => {
    for (const shape of [{ curves }, { network }] as NodeSurface[]) {
      const out = rect({ ...shape, blend: { mode: "hue", isolated: false } }, { paint: { kind: "solid", ...RED } });
      expect(out.rule(".lh-n1")).toContain("mix-blend-mode: hue");
    }
  });
});

describe("blur and blend", () => {
  it("lists several blurs in one filter each way", () => {
    const own = rect({
      blur: { kind: "layer", radius: 4 },
      more_blur: [{ kind: "background", radius: 8 }, { kind: "layer", radius: 2 }],
    }).rule(".lh-n1");
    expect(own).toContain("filter: blur(2.582px) blur(1.4142px);");
    expect(own).toContain("backdrop-filter: blur(4.899px);");
  });

  it("writes a progressive blur as one blur of the middle radius and says so", () => {
    const made = rect({ blur: { kind: "layer", radius: 12, progressive: { x0: 0, y0: 0, x1: 0, y1: 1, start: 0 } } });
    expect(made.rule(".lh-n1")).toContain("filter: blur(3.7417px);");
    expect(made.diag("SURFACE_BLUR_PROGRESSIVE")).toHaveLength(1);
  });

  it("blurs and mixes painted letters, shadows first", () => {
    const made = words({
      on_content: true,
      shadows: [shadow()],
      blur: { kind: "layer", radius: 6 },
      blend: { mode: "color-dodge", isolated: false },
    });
    expect(made.rule(".lh-t")).toContain('filter: url("#lh-fx-t") blur(3.7417px);');
    expect(made.rule(".lh-t")).toContain("mix-blend-mode: color-dodge;");
    expect(made.diag("SURFACE_TEXT_NOT_EXPORTED")).toEqual([]);
  });

  it("writes every blend mode of a layer and of a fill", () => {
    const paint = { kind: "solid" as const, color: RED };
    const made = rect({
      fills: [
        { id: "a", visible: true, opacity: 1, blend: "normal", paint },
        { id: "b", visible: true, opacity: 1, blend: "luminosity", paint },
      ],
      blend: { mode: "soft-light", isolated: false },
    });
    expect(made.rule(".lh-n1")).toContain("background-blend-mode: luminosity, normal;");
    expect(made.rule(".lh-n1")).toContain("mix-blend-mode: soft-light;");
    expect(made.diag("SURFACE_BLEND_UNKNOWN")).toEqual([]);
  });
});

describe("warnings count every blur of a layer, the progressive one and the further ones too", () => {
  const soft = { x0: 0, y0: 0, x1: 1, y1: 1, start: 12 };
  const blurs: Array<[string, NodeSurface]> = [
    ["a progressive blur", { blur: { kind: "layer", radius: 0, progressive: soft } }],
    ["a further blur", { blur: { kind: "background", radius: 4 }, more_blur: [{ kind: "layer", radius: 6 }] }],
  ];

  it.each(blurs)("an unpainted text says that %s is not drawn", (_what, surface) => {
    const lost = words(surface).diag("SURFACE_TEXT_NOT_EXPORTED");
    expect(lost).toHaveLength(1);
    expect(lost[0]!.message).toContain("blur");
  });

  // The engine paints a layer with a layer blur together with the layers inside it, as CSS does, so
  // a blend mode inside it is no difference, even under a rotated layer.
  it.each(blurs)("no layer inside one with %s is said to blend differently", (_what, surface) => {
    const inside = (parent: NodeSurface) =>
      exported([
        node("turned", { kind: "frame", geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 10 }, children: [parseId("soft")] }),
        node("soft", { kind: "frame", parent_id: parseId("turned"), children: [parseId("mixed")], surface: parent }),
        node("mixed", { parent_id: parseId("soft"), surface: { blend: { mode: "multiply", isolated: false } } }),
      ]).diag("SURFACE_BLEND_ISOLATED");
    expect(inside({})).toHaveLength(1);
    expect(inside(surface)).toEqual([]);
  });
});
