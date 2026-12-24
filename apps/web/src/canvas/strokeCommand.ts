/** The stroke of all selected layers, as one undo step. */
import type { Document, Node, Operation, Rgba, StrokeLayer } from "@layouthero/core";
import { buildSurfaceCommand, cloneSurface, newStroke } from "./surfaceEdit.ts";

const WITH_STROKE: ReadonlySet<string> = new Set(["frame", "rect", "ellipse"]);

/** The one stroke of a layer; null without a stroke, undefined when it has more of them or cannot have any. */
export function strokeOf(node: Node): StrokeLayer | null | undefined {
  if (!WITH_STROKE.has(node.kind)) return undefined;
  const strokes = node.surface?.strokes ?? [];
  return strokes.length > 1 ? undefined : (strokes[0] ?? null);
}

export type StrokeChange =
  /** A layer without a stroke gets one, a layer keeps the opacity of its own. */
  | { kind: "color"; color: Rgba }
  /** Only layers that have a stroke. */
  | { kind: "thickness"; thickness: number }
  | { kind: "thicknessBy"; delta: number }
  | { kind: "add" }
  | { kind: "remove" };

function changed(stroke: StrokeLayer | null, change: StrokeChange): StrokeLayer | null {
  switch (change.kind) {
    case "add":
      return stroke ?? newStroke([]);
    case "remove":
      return null;
    case "color": {
      const base = stroke ?? newStroke([]);
      return { ...base, color: { ...change.color, a: base.color.a } };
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
    if (before === undefined) return [];
    const after = changed(before, change);
    if (JSON.stringify(after) === JSON.stringify(before)) return [];
    const built = buildSurfaceCommand(document, node.id.value, { ...cloneSurface(node.surface), strokes: after ? [after] : [] });
    return built.ok ? built.batch.operations : [];
  });
}
