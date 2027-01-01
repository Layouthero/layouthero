// What a point edit writes into the document: the runs as the curves of the layer, the "open path" flag kept true
// to them, and the box grown to hold them. One UpdateNode, so one undo step.

import { openInPoints, refitPath, writeRuns, type Document, type Node, type NodeSurface, type PathRun, type Vec2 } from "@layouthero/core";
import { boxAfter } from "./drawnPath.ts";
import { PEN_STROKE_THICKNESS } from "./penPath.ts";
import { buildSurfaceCommand, cloneSurface, type SurfaceBuild } from "./surfaceEdit.ts";

export interface PathChange {
  runs: readonly PathRun[];
  /** The number of the run this change closed. */
  closed?: number;
  /** True when this change opened a run or took a segment away. */
  opened?: boolean;
}

/**
 * The surface with these runs. `path_open` is one flag for the whole layer: before a run is closed the other runs
 * are opened in their points and the flag goes. A layer whose last closed run was opened says so, unless a stroke
 * is inside or outside the outline, which that flag does not allow and an open run draws centred anyway.
 */
export function surfaceWithRuns(surface: NodeSurface | null | undefined, change: PathChange): NodeSurface {
  const next = cloneSurface(surface);
  let runs = change.runs;
  if (change.closed !== undefined && next.path_open) {
    runs = openInPoints(runs, change.closed);
    delete next.path_open;
  }
  const centred = (next.strokes ?? []).every((stroke) => stroke.align === "center");
  if (change.opened && centred && !runs.some((run) => run.closed)) next.path_open = true;
  next.curves = writeRuns(runs);
  return next;
}

/**
 * The command for the new surface of a path layer; the box grows with it when a curve left it. The curves of a
 * surface with a `path_box` are in the px of that box (see `drawnPath`). A side the layout sets does not move, so
 * the points keep their place in it.
 */
export function pathCommand(document: Document, node: Node, surface: NodeSurface): SurfaceBuild {
  const drawn = surface.path_box ?? null;
  const from = drawn ? { ...node.geometry, width: drawn.width, height: drawn.height } : node.geometry;
  const fitted = refitPath(from, surface.curves ?? [], PEN_STROKE_THICKNESS);
  let { curves } = fitted;
  const box = { ...fitted.box };
  let next: NodeSurface = { ...surface };
  if (drawn) {
    const fixed = node.size_mode.map((mode) => mode === "fixed");
    if (!fixed[0] || !fixed[1]) {
      const dx = fixed[0] ? 0 : box.x - from.x;
      const dy = fixed[1] ? 0 : box.y - from.y;
      const back = (p: Vec2): Vec2 => ({ x: p.x + dx, y: p.y + dy });
      curves = curves.map((c) => ({ id: c.id, p0: back(c.p0), c1: back(c.c1), c2: back(c.c2), p1: back(c.p1) }));
      if (!fixed[0]) Object.assign(box, { x: from.x, width: from.width });
      if (!fixed[1]) Object.assign(box, { y: from.y, height: from.height });
    }
    next = { ...next, path_box: boxAfter(node, drawn, box) };
  }
  const built = buildSurfaceCommand(document, node.id.value, { ...next, curves });
  const moved = fitted.grew && (box.x !== from.x || box.y !== from.y || box.width !== from.width || box.height !== from.height);
  if (!built.ok || !moved) return built;
  const { x, y, width, height } = box;
  return {
    ok: true,
    batch: {
      ...built.batch,
      operations: built.batch.operations.map((op) =>
        op.kind === "UpdateNode" ? { ...op, patch: { ...op.patch, geometry: { ...node.geometry, x, y, width, height } } } : op,
      ),
    },
  };
}
