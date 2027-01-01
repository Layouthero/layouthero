// V5-F07 `paint.path-box.1`: an editor works on the points of a path as they are drawn, in the px of the layer's
// laid-out box, and what it writes says that box. So a stretched path is edited where it is seen.

import { stretchedSurface, type Node, type NodeSurface, type Page } from "@layouthero/core";
import type { SceneBox } from "./types.ts";

interface Size {
  width: number;
  height: number;
}

/**
 * The layer with its points in the px of `box`, and `path_box` saying so. The same layer when it has no
 * `path_box`: its points are px already.
 */
export function drawnPath(node: Node, box: Size): Node {
  if (!node.surface?.path_box) return node;
  const { width, height } = box;
  return { ...node, surface: { ...stretchedSurface(node.surface, width, height), path_box: { width, height } } };
}

/** The page with every path as it is drawn; the same page when none is stretched by a box. */
export function drawnPaths(page: Page | null, sceneNodes: readonly SceneBox[] | null): Page | null {
  if (!page?.nodes.some((node) => node.surface?.path_box)) return page;
  const boxes = new Map((sceneNodes ?? []).map((box) => [box.id, box]));
  return { ...page, nodes: page.nodes.map((node) => drawnPath(node, boxes.get(node.id.value) ?? node.geometry)) };
}

/**
 * The `path_box` to write beside points that were edited in the px of `drawn`, when the layer is given the box
 * `next`: the side of `next` where the layer keeps its own size, the drawn side where its layout sets it.
 */
export function boxAfter(node: Pick<Node, "size_mode">, drawn: Size, next: Size): NonNullable<NodeSurface["path_box"]> {
  return {
    width: node.size_mode[0] === "fixed" ? next.width : drawn.width,
    height: node.size_mode[1] === "fixed" ? next.height : drawn.height,
  };
}
