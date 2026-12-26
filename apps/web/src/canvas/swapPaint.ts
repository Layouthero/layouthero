// A087: the top fill and the top stroke of a layer change paints. Without a stroke the fill becomes a 1 px stroke;
// without a fill the stroke's paint becomes the fill.
import { resolveNodePaint, type ArtworkTheme, type Document, type FillPaint, type Node, type NodeSurface, type Operation, type Rgba, type StrokeLayer } from "@layouthero/core";
import { buildSurfaceCommand, cloneSurface, newStroke, nextSurfaceId, shownSurface, withContentPaint } from "./surfaceEdit.ts";

const SWAPPED: ReadonlySet<string> = new Set(["frame", "rect", "ellipse", "text", "image"]);

/** The last visible item is the one seen on top. */
const topOf = <T extends { visible: boolean }>(items: readonly T[] | null | undefined): T | undefined =>
  [...(items ?? [])].reverse().find((item) => item.visible) ?? items?.[items.length - 1];

const faded = (color: Rgba, opacity: number): Rgba => (opacity >= 1 ? color : { ...color, a: Math.round(color.a * opacity) });

/** The stroke with the paint of a fill. A stroke has no opacity of its own, so that of the fill goes into the colors. */
function painted(stroke: StrokeLayer, paint: FillPaint, opacity: number): StrokeLayer {
  const { paint: _paint, ...line } = stroke;
  if (paint.kind === "solid") return { ...line, color: faded(paint.color, opacity) };
  if (paint.kind === "gradient") {
    return { ...line, paint: { ...paint, gradient: { ...paint.gradient, stops: paint.gradient.stops.map((stop) => ({ ...stop, color: faded(stop.color, opacity) })) } } };
  }
  return { ...line, paint };
}

const paintOfStroke = (stroke: StrokeLayer): FillPaint => stroke.paint ?? { kind: "solid", color: stroke.color };

function operationsOf(document: Document, node: Node, theme: ArtworkTheme): Operation[] {
  // A line icon has one color and it is its line: there is no fill to trade it with.
  if (!SWAPPED.has(node.kind) || node.surface?.drawing_box?.line_width !== undefined) return [];
  const surface: NodeSurface = cloneSurface(shownSurface(node));
  const stroke = topOf(surface.strokes);
  const fill = topOf(surface.fills);
  // Without fill layers a layer is filled with its one color, which may come from a token.
  const own = fill || node.kind === "image" ? null : resolveNodePaint(document, node, theme);
  const color = own?.kind === "solid" ? { r: own.r, g: own.g, b: own.b, a: own.a } : null;
  const source = fill ?? (color ? { paint: { kind: "solid", color } as FillPaint, opacity: 1 } : null);
  if (!stroke && !source) return [];

  /** The color of the layer itself, or null for none. */
  let layerColor: Rgba | null | undefined;
  if (source) {
    const line = stroke ?? newStroke([]);
    const next = painted(line, source.paint, source.opacity);
    surface.strokes = stroke ? surface.strokes!.map((item) => (item === stroke ? next : item)) : [next];
  } else {
    surface.strokes = surface.strokes!.filter((item) => item !== stroke);
  }
  const back = stroke ? paintOfStroke(stroke) : null;
  if (fill) {
    surface.fills = back ? surface.fills!.map((item) => (item === fill ? { ...item, opacity: 1, paint: back } : item)) : surface.fills!.filter((item) => item !== fill);
  } else if (!back) {
    layerColor = null;
  } else if (back.kind === "solid" && node.kind !== "image") {
    layerColor = back.color;
  } else {
    surface.fills = [{ id: nextSurfaceId("fill", (surface.fills ?? []).map((item) => item.id)), visible: true, opacity: 1, blend: "normal", paint: back }];
    if (color) layerColor = null;
  }

  const operations: Operation[] = [];
  if (layerColor !== undefined) {
    if (node.token_bindings?.fill) operations.push({ kind: "BindToken", node_id: node.id, property: "fill", token_id: null });
    operations.push({ kind: "SetStyle", id: node.id, paint: layerColor ? { kind: "solid", ...layerColor } : { kind: "none" } });
  }
  const built = buildSurfaceCommand(document, node.id.value, withContentPaint(node, surface));
  if (!built.ok) return [];
  // A layer that never had a surface and needs none keeps it that way.
  return [...operations, ...(node.surface || (surface.strokes?.length ?? 0) > 0 || (surface.fills?.length ?? 0) > 0 ? built.batch.operations : [])];
}

/** One batch for all the layers; those with nothing to swap are left out. */
export function swapPaintOperations(document: Document, nodes: readonly Node[], theme: ArtworkTheme): Operation[] {
  return nodes.flatMap((node) => operationsOf(document, node, theme));
}
