// The margin band on the canvas: the chosen item's box widened by its margin.
import { describe, expect, it } from "vitest";
import type { Node, StrokeLayer } from "@layouthero/core";
import { marginBand, marginBandRotationCenter } from "./marginBand.ts";

const box = { x: 100, y: 50, width: 80, height: 40 };

describe("marginBand", () => {
  it("widening the box by each side", () => {
    expect(marginBand({ margin: { top: 10, right: 20, bottom: 5, left: 15 } }, box)).toEqual({ x: 85, y: 40, width: 115, height: 55 });
  });

  it("shrinks with a negative margin", () => {
    expect(marginBand({ margin: { left: -10, top: -4 } }, box)).toEqual({ x: 110, y: 54, width: 70, height: 36 });
  });

  it("rotates around the layer's box, not around the widened band", () => {
    const band = marginBand({ margin: { top: 10, right: 20, bottom: 5, left: 15 } }, box)!;
    expect(marginBandRotationCenter(box)).toEqual({ x: 140, y: 70 });
    expect(marginBandRotationCenter(box)).not.toEqual({ x: band.x + band.width / 2, y: band.y + band.height / 2 });
  });

  it("adds the outer stroke room when the parent takes strokes for space", () => {
    const stroke = (thickness: number, align: StrokeLayer["align"]): StrokeLayer =>
      ({ id: `s${thickness}${align}`, visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } });
    const child = { margin: { top: 2 }, surface: { strokes: [stroke(6, "outer")] } } as unknown as Node;
    expect(marginBand(child, box, { kind: "row", strokes_take_space: true })).toEqual({ x: 94, y: 42, width: 92, height: 54 });
    expect(marginBand(child, box, { kind: "row" })).toEqual({ x: 100, y: 48, width: 80, height: 42 });
    expect(marginBand(child, box)).toEqual({ x: 100, y: 48, width: 80, height: 42 });
  });

  it("shows nothing without a margin", () => {
    expect(marginBand({}, box)).toBeNull();
    expect(marginBand({ margin: {} }, box)).toBeNull();
    expect(marginBand({ margin: { top: 0, left: 0 } }, box)).toBeNull();
  });
});
