// Turned layers: overlap, clipping and backgrounds are judged by the area the turned box covers.
import { describe, expect, it } from "vitest";
import { parseId, turnedOverlap, type Document, type Node } from "@layouthero/core";
import { analyzeStressLayout, auditDocument, projectLayoutBoxes, type LayoutEngine } from "./index";

type Box = [x: number, y: number, width: number, height: number, rotation?: number];

function layer(id: string, kind: Node["kind"], parent: string | null, [x, y, width, height, rotation = 0]: Box, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x, y, width, height, rotation }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" } } : {}),
    ...extra,
  } as Node;
}

const WHITE = { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } } as const;

function page(layers: Node[]): Document {
  const nodes = [layer("root", "frame", null, [0, 0, 400, 400], WHITE), ...layers];
  for (const node of nodes) node.children = nodes.filter((n) => n.parent_id?.value === node.id.value).map((n) => n.id);
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("root")] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

/** Boxes as the engine reports them, given by hand. */
const engine = (boxes: Record<string, Box>): LayoutEngine => ({
  projectShapes: () => ({
    nodes: Object.entries({ root: [0, 0, 400, 400] as Box, ...boxes }).map(([id, [x, y, width, height, rotation]]) => ({ id, x, y, width, height, rotation })),
  }),
});

const rules = (document: Document, boxes?: Record<string, Box>) =>
  auditDocument(document, boxes ? { layoutProjections: projectLayoutBoxes(engine(boxes), document) } : {}).issues;
const named = (issues: ReturnType<typeof rules>, rule: string) => issues.filter((issue) => issue.ruleId === rule);

describe("turned layers in the audit", () => {
  // Two labels 200 x 20: their upright boxes are 40 px apart, turned by 90 degrees they cross.
  const crossing: Record<string, Box> = { a: [100, 100, 200, 20], b: [100, 140, 200, 20, 90] };
  // The upright boxes cover each other; turned by 90 degrees one of them stands clear of the other.
  const clear: Record<string, Box> = { a: [100, 100, 60, 20], b: [100, 100, 200, 20, 90] };
  const labels = (boxes: Record<string, Box>) => page(Object.entries(boxes).map(([id, box]) => layer(id, "text", "root", box)));

  it.each([["the engine's boxes", true], ["authored geometry", false]] as const)("finds an overlap where the picture has one, by %s", (_name, computed) => {
    const [hit, ...more] = named(rules(labels(crossing), computed ? crossing : undefined), "TEXT_OVERLAP");
    expect(more).toEqual([]);
    expect(hit!.nodeIds!.map((id) => id.value)).toEqual(["a", "b"]);
    const { x, y, width, height } = hit!.overlap!;
    expect([x, y, width, height].map((v) => Math.round(v * 100) / 100)).toEqual([190, 100, 20, 20]);
    expect(named(rules(labels(clear), computed ? clear : undefined), "TEXT_OVERLAP")).toEqual([]);
  });

  it("keeps turned labels apart whose surrounding rectangles meet, but not the labels", () => {
    // Parallel strips at 45 degrees, 40 px apart across the text.
    const strips = { a: { x: 100, y: 100, width: 200, height: 20, rotation: 45 }, b: { x: 100 + 40 * Math.SQRT1_2, y: 100 - 40 * Math.SQRT1_2, width: 200, height: 20, rotation: 45 } };
    expect(turnedOverlap(strips.a, strips.b)).toBeNull();
    expect(turnedOverlap(strips.a, { ...strips.b, rotation: -45 })).not.toBeNull();
    expect(turnedOverlap(strips.a, strips.a)).not.toBeNull();
  });

  it("does not call a control cut off that lies inside its turned frame", () => {
    // The frame turned by 90 degrees covers 150..250 x 100..300; the button lies along its bottom side.
    const boxes: Record<string, Box> = { card: [100, 150, 200, 100, 90], cta: [145, 150, 80, 40, 90] };
    const button = { semantic_role: "button" };
    const inside = page([layer("card", "frame", "root", [100, 150, 200, 100, 90]), layer("cta", "frame", "card", [30, 45, 80, 40], button)]);
    expect(named(rules(inside, boxes), "TEXT_CLIPPED")).toEqual([]);
    // Pushed along the frame's own side by 100 px it passes the right side of the frame by 10.
    const out = page([layer("card", "frame", "root", [100, 150, 200, 100, 90]), layer("cta", "frame", "card", [130, 45, 80, 40], button)]);
    const found = named(rules(out, { ...boxes, cta: [145, 250, 80, 40, 90] }), "TEXT_CLIPPED");
    expect(found.map((issue) => [issue.nodeId!.value, issue.clippedEdges])).toEqual([["cta", [{ edge: "right", by: 10 }]]]);
    expect(named(rules(out), "TEXT_CLIPPED").map((issue) => issue.clippedEdges)).toEqual([[{ edge: "right", by: 10 }]]);
  });

  it("calls a turned control cut off whose upright box would fit", () => {
    const box: Box = [150, 10, 100, 20, 90];
    const document = page([layer("cta", "frame", "root", box, { semantic_role: "button" })]);
    for (const issues of [rules(document), rules(document, { cta: box })]) {
      expect(named(issues, "TEXT_CLIPPED").map((issue) => issue.clippedEdges)).toEqual([[{ edge: "top", by: 30 }]]);
    }
  });

  it("does not call a hidden layer cut off, hidden always or only at this width", () => {
    const box: Box = [350, 10, 100, 20];
    const button = (extra: Partial<Node>, ranges = false) => {
      const document = page([layer("cta", "frame", "root", box, { semantic_role: "button", ...extra })]);
      if (ranges) document.manifest.breakpoints = [{ id: parseId("small"), name: "Small", min_width: 0, max_width: 640 }];
      return document;
    };
    const only = (visible: boolean) => ({ visible: !visible, width_overrides: [{ range_ids: [parseId("small")], set: { visible } }] });
    for (const boxes of [undefined, { cta: box }]) {
      expect(named(rules(button({}), boxes), "TEXT_CLIPPED")).toHaveLength(1);
      expect(named(rules(button({ visible: false }), boxes), "TEXT_CLIPPED")).toEqual([]);
      // The frame is 400 px wide, so the range holds.
      expect(named(rules(button(only(true), true), boxes), "TEXT_CLIPPED")).toHaveLength(1);
      expect(named(rules(button(only(false), true), boxes), "TEXT_CLIPPED")).toEqual([]);
    }
  });

  it("judges contrast on the colour the turned text stands on", () => {
    const dark = layer("dark", "rect", "root", [180, 0, 40, 100], { paint: { kind: "solid", r: 20, g: 20, b: 20, a: 255 } });
    // Upright the text lies over the dark bar; turned by 90 degrees about its centre it stands below it.
    const text = (rotation: number) => page([structuredClone(dark), layer("t", "text", "root", [100, 200, 200, 20, rotation])]);
    expect(named(rules(text(0)), "CONTRAST_LOW")).toEqual([]);
    expect(named(rules(text(90)), "CONTRAST_LOW")).toEqual([]);
    const high = (rotation: number) => page([structuredClone(dark), layer("t", "text", "root", [100, 110, 200, 20, rotation])]);
    expect(named(rules(high(0)), "CONTRAST_LOW")).toEqual([]);
    expect(named(rules(high(90)), "CONTRAST_LOW").map((issue) => issue.nodeId!.value)).toEqual(["t"]);
  });

  it("the stress check counts a turned text inside its turned frame as inside", () => {
    const boxes: Record<string, Box> = { card: [100, 150, 200, 100, 90], t: [160, 190, 80, 20, 90] };
    const document = page([layer("card", "frame", "root", [100, 150, 200, 100, 90]), layer("t", "text", "card", [40, 40, 80, 20])]);
    const report = analyzeStressLayout(document, (doc, width) => projectLayoutBoxes(engine(boxes), doc, [width])[0]!, { widths: [390] });
    expect(report.nodes.map((n) => n.status)).toEqual(["ok"]);
    const outside = analyzeStressLayout(document, (doc, width) => projectLayoutBoxes(engine({ ...boxes, t: [160, 300, 80, 20, 90] }), doc, [width])[0]!, { widths: [390] });
    expect(outside.nodes[0]!.widths[0]!.reasons).toEqual(["outside_parent"]);
  });
});
