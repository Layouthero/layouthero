// V5-F07 `shapes.1` in the HTML, React and Tailwind exports: a shape leaves as the path it draws, heads as
// filled marks, and a shape with a Fill or Hug size stretches with its box.
import { describe, expect, it } from "vitest";
import { parseId, shapeOutline, type Document, type LayerShape, type Node, type StrokeLayer } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const RED = { r: 200, g: 0, b: 0, a: 255 };

function layer(id: string, kind: Node["kind"], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parseId("root"), children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "solid", ...RED }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}

function makeDoc(layers: Node[]): Document {
  const root = layer("root", "frame", { parent_id: null, children: layers.map((node) => node.id), geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, paint: { kind: "none" } });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...layers], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const stroke = (over: Partial<StrokeLayer> = {}): StrokeLayer => ({
  id: "k", visible: true, thickness: 4, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 128 }, ...over,
});

const level = (heads: Partial<StrokeLayer>, size: Node["size_mode"] = ["fixed", "fixed"]): Node =>
  layer("line", "rect", {
    paint: { kind: "none" }, size_mode: size,
    surface: {
      curves: [{ id: "c", p0: { x: 0, y: 50 }, c1: { x: 33, y: 50 }, c2: { x: 67, y: 50 }, p1: { x: 100, y: 50 } }],
      path_open: true,
      strokes: [stroke(heads)],
    },
  });

const options = { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true } as const;
const htmlOf = (document: Document) => exportHtml(document, options).files.find((file) => file.path.endsWith(".html"))!.content;
const svgOf = (document: Document) => htmlOf(document).match(/<svg[\s\S]*?<\/svg>/)![0];

describe("export of shapes", () => {
  const triangle: LayerShape = { kind: "polygon", sides: 3 };

  it("writes a polygon as the path it draws, without a box fill behind it", () => {
    const document = makeDoc([layer("a", "rect", { shape: triangle })]);
    const svg = svgOf(document);
    const first = shapeOutline(triangle, 100, 100)[0]!;
    expect(svg).toContain(`M${first.p0.x} ${first.p0.y}C`);
    expect(svg).toContain('fill="rgb(200,0,0)"');
    expect(svg).toContain('width="100" height="100"');
    expect(svg).not.toContain("viewBox");
    expect(htmlOf(document)).not.toMatch(/background-color:\s*rgb\(200,0,0\)/);
  });

  it("keeps the hole of a ring", () => {
    const svg = svgOf(makeDoc([layer("a", "ellipse", { shape: { kind: "arc", start: 0, sweep: 360, inner: 0.5 } })]));
    const d = svg.match(/<path d="([^"]+)" fill="rgb\(200,0,0\)"\/>/)![1]!;
    expect(d.match(/M/g)).toHaveLength(2);
  });

  it("stretches a shape with a Fill or Hug size with its box, its lines kept as wide as they are", () => {
    const node = layer("a", "rect", { shape: triangle, size_mode: ["fill", "fixed"], surface: { strokes: [stroke()] } });
    const svg = svgOf(makeDoc([node]));
    expect(svg).toContain('width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none"');
    expect(svg.match(/<path [^>]*stroke="rgb\(0,0,0\)"[^>]*>/)![0]).toContain('vector-effect="non-scaling-stroke"');
    const react = exportReact(makeDoc([node]), { ...options, format: "react" }).files[0]!.content;
    expect(react).toContain('viewBox: "0 0 100 100"');
    expect(react).toContain('preserveAspectRatio: "none"');
  });

  it("draws the outline in the React and the Tailwind export", () => {
    const document = makeDoc([layer("a", "rect", { shape: triangle })]);
    expect(exportReact(document, { ...options, format: "react" }).files[0]!.content).toContain("M50 0C");
    expect(exportTailwind(document).files.find((file) => file.path.endsWith(".html"))!.content).toContain("M50 0C");
  });
});

describe("export of stroke heads", () => {
  it("stops the line in the head and writes the head in the colour of the stroke, as one coat", () => {
    const svg = svgOf(makeDoc([level({ end_head: "triangle" })]));
    // 3 widths of 4 px short of the end.
    expect(svg).toContain("88 50");
    expect(svg).toContain('<path d="M100 50L84 58L84 42Z" fill="rgb(0,0,0)"/>');
    expect(svg).toMatch(/<g opacity="0\.50\d*"><path d="M0 50C[^>]*stroke="rgb\(0,0,0\)"[^>]*\/><path d="M100 50L84 58L84 42Z"/);
  });

  it("writes a round head as a circle", () => {
    expect(svgOf(makeDoc([level({ start_head: "circle" })]))).toContain('<circle cx="7" cy="50" r="7" fill="rgb(0,0,0)"/>');
  });

  it("warns that an arrow with a Fill or Hug size keeps the length of its current box", () => {
    const rules = (node: Node) => exportHtml(makeDoc([node]), options).diagnostics.map((item) => item.ruleId);
    expect(rules(level({ end_head: "arrow" }, ["fill", "fixed"]))).toContain("SURFACE_NETWORK_HEAD_SIZE");
    expect(rules(level({ end_head: "arrow" }))).not.toContain("SURFACE_NETWORK_HEAD_SIZE");
  });
});
