/**
 * V5-F07: the commands of shapes on the canvas and in the inspector: draw a polygon or star, change the
 * values of a shape, give an ellipse an arc, and turn a shape into an ordinary path.
 */
import { normalizedShape, shapeSurface, type Document, type LayerShape, type Node, type Page, type Paint } from "@layouthero/core";
import { createNodeCommand, type NodeCommand } from "./frameCommand.ts";
import type { CanvasBatch, Rect } from "./types.ts";

export type ShapeTool = "polygon" | "star";

export const isShapeTool = (tool: string): tool is ShapeTool => tool === "polygon" || tool === "star";

/**
 * The number for the next layer that is named like "Pencil 1": one more than the highest on the page. A pencil
 * stroke, a pen path and an arrow are the same sort of layer in the file, so only their names tell them apart.
 */
export function nextNumber(page: Page, nameWith: (n: number) => string): number {
  const [before = "", after = ""] = nameWith(1).split("1");
  let highest = 0;
  for (const { name } of page.nodes) {
    if (!name.startsWith(before) || !name.endsWith(after)) continue;
    const digits = name.slice(before.length, name.length - after.length);
    if (/^[0-9]{1,6}$/.test(digits)) highest = Math.max(highest, Number(digits));
  }
  return highest + 1;
}

/** One CreateNode batch for a new polygon or star of this box. */
export function createShapeCommand(input: {
  document: Document;
  pageId: string;
  name: string;
  shape: LayerShape;
  geometry: Rect;
  paint: Paint;
}): NodeCommand {
  const built = createNodeCommand({ document: input.document, pageId: input.pageId, name: input.name, kind: input.shape.kind === "arc" ? "ellipse" : "rect", geometry: input.geometry, paint: input.paint });
  if (!built.ok) return built;
  return {
    ...built,
    batch: { ...built.batch, operations: built.batch.operations.map((op) => (op.kind === "CreateNode" ? { ...op, node: { ...op.node, shape: input.shape } } : op)) },
  };
}

/** One UpdateNode batch for new values of a shape; no operation when nothing changes. */
export function shapeBatch(document: Document, node: Node, shape: LayerShape): CanvasBatch {
  const next = normalizedShape(shape) ?? null;
  const same = JSON.stringify(next) === JSON.stringify(node.shape ?? null);
  return {
    expected_revision: document.manifest.revision,
    operations: same ? [] : [{ kind: "UpdateNode", id: node.id, patch: { shape: next } }],
  };
}

/**
 * The shape as an ordinary path with the same look. The curves are written for the box the layer has now, which
 * `path_box` says, so the path goes on following a box that fills or hugs.
 */
export function convertToPathBatch(document: Document, node: Node, size: { width: number; height: number }): CanvasBatch {
  const shape = node.shape!;
  const surface = shapeSurface(shape, node.surface, size.width, size.height);
  // A hole runs the other way round; without one the usual winding does.
  if (!(shape.kind === "arc" && shape.inner > 0)) delete surface.fill_rule;
  surface.path_box = { width: size.width, height: size.height };
  return {
    expected_revision: document.manifest.revision,
    operations: [{ kind: "UpdateNode", id: node.id, patch: { shape: null, surface } }],
  };
}
