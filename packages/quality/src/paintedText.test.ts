// V5-F04: a text painted on its letters is not judged by the color under the paint.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type FillLayer, type Node, type NodeSurface, type Paint, type Rgba, type StrokeLayer } from "@layouthero/core";
import { checkContrast, defaultOptions, makeEvidence } from "./index";

const rgb = (v: number, a = 255): Rgba => ({ r: v, g: v, b: v, a });
const solid = (v: number): Paint => ({ kind: "solid", ...rgb(v) });
const fill = (paint: FillLayer["paint"], extra: Partial<FillLayer> = {}): FillLayer => ({ id: "f", visible: true, opacity: 1, blend: "normal", paint, ...extra });
const gradient = (...colors: Rgba[]): FillLayer["paint"] => ({
  kind: "gradient",
  gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: colors.map((color, i) => ({ id: `s${i}`, offset: i / (colors.length - 1), color })) },
});

function words(paint: Paint, surface: NodeSurface | null): Node {
  return {
    id: parseId("t"), kind: "text", name: "t", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    text: { characters: "Hello", font_size: 14, font_id: "inter-regular-4.0" }, surface,
  } as Node;
}

function issues(node: Node, background?: number) {
  const behind = background === undefined ? [] : [{ ...node, id: parseId("b"), kind: "rect", text: null, surface: null, paint: solid(background) } as Node];
  const nodes = [...behind, node];
  const document = {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: nodes.map((n) => n.id) }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
  return checkContrast(document, defaultOptions(), makeEvidence({ revision: 1, document })).map((issue) => [
    issue.ruleId,
    issue.manualReview?.reason ?? issue.contrast?.foreground,
  ]);
}

const painted = (...fills: FillLayer[]): NodeSurface => ({ on_content: true, fills });

describe("contrast of painted text", () => {
  it("is judged by the fill that covers the letters, not by the color under it", () => {
    expect(issues(words(solid(0), painted(fill({ kind: "solid", color: rgb(0xcc) }))))).toEqual([["CONTRAST_LOW", "#cccccc"]]);
    expect(issues(words(solid(0xcc), painted(fill({ kind: "solid", color: rgb(0) }))))).toEqual([]);
    // No color under the paint does not leave the text unjudged.
    expect(issues(words({ kind: "none" }, painted(fill({ kind: "solid", color: rgb(0xcc) }))))).toEqual([["CONTRAST_LOW", "#cccccc"]]);
  });

  it("takes the worst color of a gradient, the ones between its stops included", () => {
    expect(issues(words(solid(0), painted(fill(gradient(rgb(0), rgb(0xcc))))))).toEqual([["CONTRAST_LOW", "#cccccc"]]);
    expect(issues(words(solid(0xcc), painted(fill(gradient(rgb(0), rgb(0x33))))))).toEqual([]);
    // Black and white both stand out on middle grey; what lies between them does not.
    const across = issues(words(solid(0), painted(fill(gradient(rgb(0), rgb(255))))), 0x80);
    expect(across[0]![0]).toBe("CONTRAST_LOW");
  });

  it.each([
    ["a picture", words(solid(0), painted(fill({ kind: "image", asset_ref: "x", status: "ok" })))],
    ["a see-through gradient over no color", words({ kind: "none" }, painted(fill(gradient(rgb(0, 120), rgb(0)))))],
    ["a blended fill", words(solid(0), painted(fill({ kind: "solid", color: rgb(0) }, { blend: "multiply" })))],
    [
      "an outline",
      words(solid(0), { on_content: true, strokes: [{ id: "s", visible: true, thickness: 2, align: "outer", cap: "butt", join: "miter", dash: [], color: rgb(255) } as StrokeLayer] }),
    ],
  ])("asks for a look at %s", (_, node) => {
    expect(issues(node)).toEqual([["CONTRAST_MANUAL_REVIEW", "painted_text"]]);
  });

  it("leaves a dormant surface out", () => {
    expect(issues(words(solid(0), { fills: [fill({ kind: "solid", color: rgb(0xcc) })] }))).toEqual([]);
  });
});
