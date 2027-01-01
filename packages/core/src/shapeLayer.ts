// V5-F07: a new shape or line layer with its usual values, for the canvas, the command line and agents.
import type { Node, Paint } from "./index";
import type { Id } from "./index";
import type { LayerShape, StrokeHead } from "./shapes";
import type { Geometry } from "./index";
import type { Rgba, StrokeLayer, Vec2 } from "./surface";

/** The values a shape starts with. */
export const DEFAULT_SHAPES: { [K in LayerShape["kind"]]: Extract<LayerShape, { kind: K }> } = {
  polygon: { kind: "polygon", sides: 5 },
  star: { kind: "star", points: 5, ratio: 0.382 },
  arc: { kind: "arc", start: 0, sweep: 270, inner: 0 },
};

/** The side of a new shape nobody gave a size, and the width of a new line. */
export const DEFAULT_SHAPE_SIZE = 100;
export const DEFAULT_LINE_THICKNESS = 2;

const base = (id: Id, name: string, parent_id: Id | null, geometry: Geometry, paint: Paint): Omit<Node, "kind"> => ({
  id, name, parent_id, geometry, paint, children: [], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100_000, 100_000],
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});

/** A polygon or star on a rectangle, an arc on an ellipse. */
export function shapeLayer(input: { shape: LayerShape; id: Id; name: string; parent_id: Id | null; geometry: Geometry; paint: Paint }): Node {
  return { ...base(input.id, input.name, input.parent_id, input.geometry, input.paint), kind: input.shape.kind === "arc" ? "ellipse" : "rect", shape: input.shape };
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * A straight line from one point to another, in the coordinates of the parent, with the heads at its
 * ends; an arrow is a line with a head. The box holds both points with the width of the line around them.
 */
export function lineLayer(input: {
  id: Id; name: string; parent_id: Id | null; from: Vec2; to: Vec2; color: Rgba;
  thickness?: number; start_head?: StrokeHead; end_head?: StrokeHead;
}): Node {
  const { from, to } = input;
  const thickness = input.thickness ?? DEFAULT_LINE_THICKNESS;
  if (!(Number.isFinite(thickness) && thickness > 0)) throw new Error("thickness must be above 0");
  const x = Math.floor(Math.min(from.x, to.x) - thickness);
  const y = Math.floor(Math.min(from.y, to.y) - thickness);
  const geometry = { x, y, width: Math.ceil(Math.max(from.x, to.x) + thickness) - x, height: Math.ceil(Math.max(from.y, to.y) + thickness) - y, rotation: 0 };
  const p0 = { x: round(from.x - x), y: round(from.y - y) };
  const p1 = { x: round(to.x - x), y: round(to.y - y) };
  const stroke: StrokeLayer = {
    id: "stroke-1", visible: true, thickness, align: "center", cap: "butt", join: "miter", dash: [], color: input.color,
    ...(input.start_head ? { start_head: input.start_head } : {}),
    ...(input.end_head ? { end_head: input.end_head } : {}),
  };
  return {
    ...base(input.id, input.name, input.parent_id, geometry, { kind: "none" }),
    kind: "rect",
    // The handles at the ends make it a straight line to the line tool and the inspector.
    surface: { curves: [{ id: "c1", p0, c1: { ...p0 }, c2: { ...p1 }, p1 }], path_open: true, strokes: [stroke], path_box: { width: geometry.width, height: geometry.height } },
  };
}
