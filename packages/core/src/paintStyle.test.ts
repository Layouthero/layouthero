// V5-F04: copy and paste of a style carries the new paint fields, and nothing it did not carry before.
import { describe, expect, it } from "vitest";
import { applyNodeStyle, copyNodeStyle } from "./clipboard";
import { parseId, type Document, type Node, type StrokeLayer, type FillLayer } from "./index";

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
    expect(paste(source, node("rect")).patch.surface).toEqual({ strokes: source.surface!.strokes });
    const round = paste(source, node("ellipse"));
    expect(round.patch.surface?.strokes).toEqual([stroke({ dash: [4, 2] })]);
    expect(round.skipped).toContain("surface.strokes.sides");
  });

  it("paints the letters of a text, which keeps none of its dormant entries", () => {
    const source = node("text", { surface: { on_content: true, fills: [fill], strokes: [stroke()] } });
    const target = node("text", { surface: { strokes: [stroke({ id: "old", thickness: 9 })], shadows: [] } });
    expect(paste(source, target).patch.surface).toEqual({ on_content: true, fills: [fill], strokes: [stroke()] });
    const box = paste(source, node("rect"));
    expect(box.patch.surface).toEqual({ fills: [fill], strokes: [stroke()] });
    expect(box.skipped).not.toContain("surface.fills");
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

const shadow = (over: Record<string, unknown> = {}) => ({ id: "d", visible: true, kind: "outer" as const, blur: 4, spread: 2, offset_x: 0, offset_y: 3, color: { r: 0, g: 0, b: 0, a: 90 }, ...over });
const blur = { kind: "layer" as const, radius: 3 };
const behindToo = { kind: "background" as const, radius: 6 };

describe("a copied style and the shadows, blur and blend mode", () => {
  it("leaves them alone for a layer without a new field, as before", () => {
    const style = copyNodeStyle(node("rect", { surface: { shadows: [shadow()], blur, blend: { mode: "multiply", isolated: false } } }));
    expect(style.fields).not.toHaveProperty("effects");
  });

  it("carries all of them once the layer uses one of 0.2.6", () => {
    const source = node("rect", { surface: { shadows: [shadow({ behind: true })], blur, more_blur: [behindToo], blend: { mode: "overlay", isolated: false } } });
    const pasted = paste(source, node("rect"));
    expect(pasted.patch.surface).toEqual(source.surface);
    expect(pasted.applied).toContain("surface.effects");
    expect(pasted.skipped).toEqual([]);
  });

  it("gives letters only what they can have", () => {
    const source = node("rect", { surface: { shadows: [shadow({ behind: true })], blur, more_blur: [behindToo], blend: { mode: "overlay", isolated: false } } });
    const pasted = paste(source, node("text", { surface: { strokes: [stroke({ id: "old" })] } }));
    expect(pasted.patch.surface).toEqual({ on_content: true, shadows: [shadow({ spread: 0 })], blur, blend: { mode: "overlay", isolated: false } });
    expect(pasted.skipped).toEqual(["surface.shadows.spread", "surface.shadows.behind", "surface.blur.background"]);
  });

  it("takes them from letters that show them, and from no other letters", () => {
    const marked = node("text", { surface: { on_content: true, shadows: [shadow({ spread: 0 })] } });
    expect(paste(marked, node("image")).patch.surface).toEqual({ shadows: [shadow({ spread: 0 })] });
    expect(copyNodeStyle(node("text", { surface: { shadows: [shadow()] } })).fields).not.toHaveProperty("effects");
  });

  it("keeps the drawing of an icon, and casts no shadow behind it", () => {
    const at = (x: number, y: number) => ({ x, y });
    const drawing = { curves: [{ id: "c0", p0: at(2, 2), c1: at(9, 2), c2: at(15, 2), p1: at(22, 2) }], drawing_box: { width: 24, height: 24, line_width: 2 } };
    const source = node("rect", { surface: { shadows: [shadow({ behind: true })], blur, more_blur: [behindToo], blend: { mode: "overlay", isolated: false }, strokes: [stroke({ sides: ["top"] })] } });
    const pasted = paste(source, node("rect", { surface: drawing }));
    expect(pasted.patch.surface).toEqual({ ...drawing, shadows: [shadow()], blur, more_blur: [behindToo], blend: { mode: "overlay", isolated: false }, strokes: [stroke()] });
    expect(pasted.skipped).toEqual(["surface.strokes.sides", "surface.shadows.behind"]);
  });

  it("gives a group and an instance the blend mode alone, as one picture", () => {
    const source = node("rect", { surface: { shadows: [shadow({ behind: true })], blend: { mode: "hue", isolated: false } } });
    expect(paste(source, node("group")).patch.surface).toEqual({ blend: { mode: "hue", isolated: true } });
    expect(paste(source, node("instance")).patch.surface).toEqual({ on_content: true, blend: { mode: "hue", isolated: true } });
    expect(paste(source, node("group")).skipped).toEqual(["surface.shadows"]);
  });
});

describe("the fills of a copied style", () => {
  const red = { kind: "solid" as const, r: 200, g: 0, b: 0, a: 255 };
  const gradient = { ...fill, id: "g", paint: { kind: "gradient" as const, gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: fill.paint.color }, { id: "b", offset: 1, color: { ...fill.paint.color, r: 200 } }] } } } as unknown as FillLayer;
  const picture = { ...fill, id: "p", paint: { kind: "image" as const, asset_ref: "x", status: "ok" } } as unknown as FillLayer;

  it("come along from a shape with a gradient, which gave an empty paint before", () => {
    const source = node("rect", { surface: { fills: [gradient] } });
    for (const kind of ["frame", "rect", "ellipse"] as const) {
      expect(paste(source, node(kind, { paint: red })).patch, kind).toMatchObject({ paint: { kind: "none" }, surface: { fills: [gradient] } });
    }
    expect(paste(source, node("text", { paint: red })).patch.surface).toEqual({ on_content: true, fills: [gradient] });
  });

  it("give way to a plain color, which they would hide", () => {
    const source = node("rect", { paint: red });
    const box = paste(source, node("rect", { surface: { fills: [gradient], strokes: [stroke()] } }));
    expect(box.patch).toMatchObject({ paint: red });
    expect(box.patch.surface).toEqual({ strokes: [stroke()] });
    const text = paste(source, node("text", { surface: { on_content: true, fills: [gradient] } }));
    expect(text.patch.surface).toBeNull();
  });

  it("leave the target its color where only a picture was seen, which stays behind", () => {
    const { patch } = paste(node("rect", { surface: { fills: [picture] } }), node("rect", { paint: red, surface: { fills: [gradient] } }));
    expect(patch).not.toHaveProperty("paint");
    expect(patch).not.toHaveProperty("surface");
  });

  it("do not lie over a picture, and an old copy without them changes no fill", () => {
    const over = paste(node("rect", { surface: { fills: [gradient] } }), node("image"));
    expect(over.patch.surface).toBeUndefined();
    const old = copyNodeStyle(node("rect", { paint: red }));
    delete old.fields.fills;
    expect(applyNodeStyle(document, old, node("rect", { surface: { fills: [gradient] } })).patch.surface).toBeUndefined();
  });
});
