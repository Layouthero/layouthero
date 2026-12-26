// A087: the top fill and the top stroke of a layer change places.
import { describe, expect, it } from "vitest";
import { DocumentStore, type FillLayer, type Gradient, type Node, type StrokeLayer } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { swapPaintOperations } from "./swapPaint.ts";
import { newStroke } from "./surfaceEdit.ts";

const RED = { r: 200, g: 0, b: 0, a: 255 };
const BLUE = { r: 0, g: 0, b: 200, a: 255 };
const RAMP: Gradient = { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: RED }, { id: "b", offset: 1, color: BLUE }] };
const stroke = (extra: Partial<StrokeLayer> = {}): StrokeLayer => ({ ...newStroke([]), thickness: 4, color: BLUE, ...extra });
const LINE = { id: "c", p0: { x: 0, y: 0 }, c1: { x: 8, y: 0 }, c2: { x: 16, y: 0 }, p1: { x: 24, y: 0 } };
const fill = (paint: FillLayer["paint"], extra: Partial<FillLayer> = {}): FillLayer => ({ id: "f", visible: true, opacity: 1, blend: "normal", paint, ...extra });

function swapped(node: Node, times = 1): Node {
  const store = new DocumentStore({ document: makeSurfaceDocument([node]) });
  for (let i = 0; i < times; i += 1) {
    const operations = swapPaintOperations(store.getDocument(), store.getDocument().manifest.pages[0]!.nodes, "light");
    if (operations.length === 0) break;
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!applied.ok) throw new Error(applied.error.message);
  }
  return store.getDocument().manifest.pages[0]!.nodes[0]!;
}
const rect = (extra: Partial<Node> = {}) => makeSurfaceNode("r1", { paint: { kind: "solid", ...RED }, ...extra });

describe("swap fill and stroke", () => {
  it("changes the colors and keeps the line; twice is where it began", () => {
    const start = rect({ surface: { strokes: [stroke()] } });
    const once = swapped(start);
    expect(once.paint).toEqual({ kind: "solid", ...BLUE });
    expect(once.surface?.strokes).toEqual([stroke({ color: RED })]);
    expect(swapped(start, 2)).toEqual(start);
  });

  it("moves a gradient onto the stroke and back", () => {
    const start = rect({ surface: { fills: [fill({ kind: "gradient", gradient: RAMP })], strokes: [stroke()] } });
    const once = swapped(start);
    expect(once.surface?.strokes?.[0]?.paint).toEqual({ kind: "gradient", gradient: RAMP });
    expect(once.surface?.fills?.[0]?.paint).toEqual({ kind: "solid", color: BLUE });
    const twice = swapped(start, 2);
    expect(twice.surface?.fills?.[0]?.paint).toEqual({ kind: "gradient", gradient: RAMP });
    expect(twice.surface?.strokes?.[0]).toEqual(stroke({ color: BLUE }));
  });

  it("puts the opacity of a fill into the color of the stroke", () => {
    const once = swapped(rect({ surface: { fills: [fill({ kind: "solid", color: RED }, { opacity: 0.5 })], strokes: [stroke()] } }));
    expect(once.surface?.strokes?.[0]?.color).toEqual({ ...RED, a: 128 });
    expect(once.surface?.fills?.[0]).toMatchObject({ opacity: 1, paint: { kind: "solid", color: BLUE } });
  });

  it("makes a 1 px stroke of a fill alone, and a fill of a stroke alone", () => {
    const lined = swapped(rect());
    expect(lined.paint).toEqual({ kind: "none" });
    expect(lined.surface?.strokes).toMatchObject([{ thickness: 1, color: RED }]);
    const filled = swapped(rect({ paint: { kind: "none" }, surface: { strokes: [stroke()] } }));
    expect(filled.paint).toEqual({ kind: "solid", ...BLUE });
    expect(filled.surface?.strokes ?? []).toEqual([]);
  });

  it("outlines the letters of a text with their color", () => {
    const text = makeSurfaceNode("r1", { kind: "text", paint: { kind: "solid", ...RED }, text: { characters: "Hi", font_id: "inter-regular-4.0", font_size: 16 } });
    const outlined = swapped(text);
    expect(outlined.paint).toEqual({ kind: "none" });
    expect(outlined.surface).toMatchObject({ on_content: true, strokes: [{ color: RED }] });
  });

  it("leaves a layer with neither, and a group, as they are", () => {
    for (const node of [rect({ paint: { kind: "none" } }), rect({ kind: "group" })]) {
      expect(swapPaintOperations(makeSurfaceDocument([node]), [node], "light")).toEqual([]);
    }
  });

  it("leaves a line icon as it is: its color is its line", () => {
    const icon = rect({ surface: { curves: [LINE], drawing_box: { width: 24, height: 24, line_width: 2 } } });
    expect(swapPaintOperations(makeSurfaceDocument([icon]), [icon], "light")).toEqual([]);
  });

  it("trades the fill of a filled icon for an outline, as of any shape", () => {
    const icon = rect({ surface: { curves: [LINE], drawing_box: { width: 256, height: 256 }, fill_rule: "nonzero" } });
    const once = swapped(icon);
    expect(once.paint).toEqual({ kind: "none" });
    expect(once.surface).toMatchObject({ drawing_box: { width: 256, height: 256 }, fill_rule: "nonzero", strokes: [{ thickness: 1, color: RED }] });
  });
});
