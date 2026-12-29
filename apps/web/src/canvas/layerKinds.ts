// V5-F11: the kinds the list of layers can be narrowed to.

import type { Node } from "@layouthero/core";

export const LAYER_KINDS = ["frame", "group", "text", "picture", "shape", "path", "component"] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

/**
 * Every kind the layer counts as; a rectangle filled with a picture is a shape and a picture.
 * `isSource`: a component was made from this layer.
 */
export function kindsOfLayer(node: Node, isSource: boolean): LayerKind[] {
  const kinds: LayerKind[] = [];
  const path = (node.surface?.curves?.length ?? 0) > 0 || Boolean(node.surface?.network);
  if (node.kind === "frame" || node.kind === "group" || node.kind === "text") kinds.push(node.kind);
  if (node.kind === "image" || node.surface?.fills?.some((fill) => fill.visible && fill.paint.kind === "image")) kinds.push("picture");
  if (path) kinds.push("path");
  else if (node.kind === "rect" || node.kind === "ellipse") kinds.push("shape");
  if (node.kind === "instance" || isSource) kinds.push("component");
  return kinds;
}
