/** The stroke of all selected layers, as one undo step. */
import type { Document, Node, Operation, Rgba, StrokeLayer, StrokeSide } from "@layouthero/core";
import { buildSurfaceCommand, cloneSurface, newStroke, shownSurface, withContentPaint } from "./surfaceEdit.ts";
import { toggledSide } from "./StrokeSides.tsx";

const WITH_STROKE: ReadonlySet<string> = new Set(["frame", "rect", "ellipse", "text", "image"]);

/** Has sides a stroke can be limited to (`paint.strokes.2`). */
export function hasSides(node: Node): boolean {
  if (node.kind !== "frame" && node.kind !== "rect" && node.kind !== "image") return false;
  return !node.shape && !node.surface?.network && (node.surface?.curves?.length ?? 0) === 0;
}

/** The one stroke of a layer; null without a stroke, undefined when it has more of them or cannot have any. */
export function strokeOf(node: Node): StrokeLayer | null | undefined {
  if (!WITH_STROKE.has(node.kind)) return undefined;
  const strokes = shownSurface(node).strokes ?? [];
  return strokes.length > 1 ? undefined : (strokes[0] ?? null);
}

export type StrokeChange =
  /** A layer without a stroke gets one, a layer keeps the opacity of its own. */
  | { kind: "color"; color: Rgba }
  /** Only layers that have a stroke. */
  | { kind: "thickness"; thickness: number }
  | { kind: "thicknessBy"; delta: number }
  | { kind: "side"; side: StrokeSide; on: boolean }
  | { kind: "add" }
  | { kind: "remove" };

function changed(stroke: StrokeLayer | null, change: StrokeChange): StrokeLayer | null {
  switch (change.kind) {
    case "add":
      return stroke ?? newStroke([]);
    case "remove":
      return null;
    case "color": {
      // One color takes the place of a gradient or a picture.
      const { paint: _paint, ...base } = stroke ?? newStroke([]);
      return { ...base, color: { ...change.color, a: base.color.a } };
    }
    case "side": {
      if (!stroke) return stroke;
      const { sides: _sides, ...rest } = stroke;
      const sides = toggledSide(stroke.sides, change.side, change.on);
      return sides ? { ...rest, sides } : rest;
    }
    case "thickness":
      return stroke && { ...stroke, thickness: change.thickness };
    case "thicknessBy":
      return stroke && { ...stroke, thickness: Math.max(0, Math.round((stroke.thickness + change.delta) * 1e6) / 1e6) };
  }
}

/** The operations for the layers that the change makes different; the others are left out. */
export function strokeOperations(document: Document, nodes: readonly Node[], change: StrokeChange): Operation[] {
  return nodes.flatMap((node): Operation[] => {
    const before = strokeOf(node);
    if (before === undefined || (change.kind === "side" && !hasSides(node))) return [];
    const after = changed(before, change);
    if (JSON.stringify(after) === JSON.stringify(before)) return [];
    const next = withContentPaint(node, { ...cloneSurface(shownSurface(node)), strokes: after ? [after] : [] });
    const built = buildSurfaceCommand(document, node.id.value, next);
    return built.ok ? built.batch.operations : [];
  });
}
