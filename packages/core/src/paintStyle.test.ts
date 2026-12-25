// V5-F04: copy and paste of a style carries the new paint fields, and nothing it did not carry before.
import { describe, expect, it } from "vitest";
import { applyNodeStyle, copyNodeStyle } from "./clipboard";
import { parseId, type Document, type Node, type StrokeLayer } from "./index";

const stroke = (over: Partial<StrokeLayer> = {}): StrokeLayer => ({ id: "s", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 1, g: 2, b: 3, a: 255 }, ...over });
const fill = { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: { r: 9, g: 9, b: 9, a: 255 } } };
const node = (kind: Node["kind"], over: Partial<Node> = {}): Node =>
  ({
    id: parseId("n"), kind, name: "n", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "A", font_size: 16, font_id: "noto-sans-latin-400" } } : {}), ...over,
  }) as Node;
const document = { tokens: [], components: [] } as unknown as Document;
const paste = (from: Node, to: Node) => applyNodeStyle(document, copyNodeStyle(from), to);

describe("a copied style and the paint fields", () => {
  it("leaves strokes and fills alone for a layer without a new field, as before", () => {
    const style = copyNodeStyle(node("rect", { surface: { strokes: [stroke()], fills: [fill] } }));
    expect(Object.keys(style.fields)).not.toContain("strokes");
    expect(Object.keys(style.fields)).not.toContain("content_fills");
  });

  it("carries strokes of chosen sides, without what the target cannot hold", () => {
    const source = node("rect", { surface: { strokes: [stroke({ sides: ["top"], dash: [4, 2], dash_fit: "corners" })] } });
    expect(paste(source, node("rect", { surface: { fills: [fill] } })).patch.surface).toEqual({ fills: [fill], strokes: source.surface!.strokes });
    const round = paste(source, node("ellipse"));
    expect(round.patch.surface?.strokes).toEqual([stroke({ dash: [4, 2] })]);
    expect(round.skipped).toContain("surface.strokes.sides");
  });

  it("paints the letters of a text, which keeps none of its dormant entries", () => {
    const source = node("text", { surface: { on_content: true, fills: [fill], strokes: [stroke()] } });
    const target = node("text", { surface: { strokes: [stroke({ id: "old", thickness: 9 })], shadows: [] } });
    expect(paste(source, target).patch.surface).toEqual({ on_content: true, fills: [fill], strokes: [stroke()] });
    const box = paste(source, node("rect"));
    expect(box.patch.surface).toEqual({ strokes: [stroke()] });
    expect(box.skipped).toContain("surface.fills");
  });

  it("does not take a picture with it, which another project may not have", () => {
    const paint = { kind: "image" as const, asset_ref: "a".repeat(64), status: "ok" as const };
    const style = copyNodeStyle(node("rect", { surface: { strokes: [stroke({ paint })] } }));
    expect(style.fields.strokes).toEqual([stroke()]);
  });

  it("carries whether a frame clips, to frames", () => {
    const open = node("frame", { clip_content: false });
    expect(paste(open, node("frame")).patch.clip_content).toBe(false);
    expect(paste(node("frame"), node("frame", { clip_content: false })).patch.clip_content).toBeNull();
    expect(paste(node("frame"), node("frame")).patch).not.toHaveProperty("clip_content");
    expect(paste(open, node("rect")).patch).not.toHaveProperty("clip_content");
  });
});
