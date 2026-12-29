// V5-F11 (0.4.10): corners of a layer in a saved style, and what a style covers.
import { describe, expect, it } from "vitest";
import { parseId, type Node } from "@layouthero/core";
import { canIncludeCorners, hasOwnLook, hasRoundedCorners, styleFrom } from "./styleEdits.ts";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(10, 20, 30) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const rounded = { radii: [12, 12, 12, 12] as [number, number, number, number], smooth: 0, proportion_lock: true };

describe("corners in styleFrom", () => {
  it("keeps the numbers seen, even when a radius variable gives them", () => {
    const seen = node("card", { surface: { corners: rounded }, token_bindings: { radius: { value: "radius" } } });
    const style = styleFrom(seen, "appearance", "Round");
    expect(style?.corners).toEqual(rounded);
    expect(hasRoundedCorners(seen)).toBe(true);
  });

  it("drops corners when asked not to include them", () => {
    const style = styleFrom(node("card", { surface: { corners: rounded } }), "appearance", "Round", { includeCorners: false });
    expect(style?.corners).toBeUndefined();
  });

  it("never carries corners for a text or an ellipse", () => {
    expect(styleFrom(node("letters", { kind: "text", surface: { corners: rounded } }), "appearance", "Round")?.corners).toBeUndefined();
    expect(styleFrom(node("oval", { kind: "ellipse", surface: { corners: rounded } }), "appearance", "Round")?.corners).toBeUndefined();
  });
});

describe("canIncludeCorners", () => {
  it("is appearance only, rounded only, and never for a text or an ellipse", () => {
    const round = node("round", { surface: { corners: rounded } });
    expect(canIncludeCorners(round, "appearance")).toBe(true);
    expect(canIncludeCorners(round, "effects")).toBe(false);
    expect(canIncludeCorners(node("sharp"), "appearance")).toBe(false);
    expect(canIncludeCorners(node("letters", { kind: "text", surface: { corners: rounded } }), "appearance")).toBe(false);
    expect(canIncludeCorners(node("oval", { kind: "ellipse", surface: { corners: rounded } }), "appearance")).toBe(false);
  });
});

describe("hasOwnLook with corners", () => {
  const plain = node("plain", { paint: { kind: "none" } });
  // Only corners: no paint, no fills, no strokes, so the corners alone decide.
  const round = node("round", { paint: { kind: "none" }, surface: { corners: rounded } });
  it("a style without corners covers no corners", () => {
    expect(hasOwnLook(round, "appearance", { id: parseId("s"), name: "S", kind: "appearance", fills: [] })).toBe(false);
  });
  it("a style with corners covers the corners of a round layer", () => {
    expect(hasOwnLook(round, "appearance", { id: parseId("s"), name: "S", kind: "appearance", corners: rounded })).toBe(true);
  });
  it("a sharp layer has no corners to cover", () => {
    expect(hasOwnLook(plain, "appearance", { id: parseId("s"), name: "S", kind: "appearance", corners: rounded })).toBe(false);
  });
});
