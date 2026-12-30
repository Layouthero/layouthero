// The margin of a chosen item, shown on the canvas as a pale band around it, the way the
// padding of a layout shows around its room. No drag handles: the number fields change it.
import { marginWithStrokeRoom, type Layout, type Margin, type Node } from "@layouthero/core";
import type { Rect } from "./types.ts";

/** The layer's own centre: the band turns around it, as the layer does, not around the band's centre. */
export function marginBandRotationCenter(box: Rect): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * The item's box widened by its margin, plus the outer room of its own stroke when the parent's
 * layout takes strokes for space; null when the widening is all zero.
 */
export function marginBand(node: Pick<Node, "margin" | "kind" | "surface">, box: Rect, parentLayout?: Layout | null): Rect | null {
  const sides = ["top", "right", "bottom", "left"].map((side) => marginWithStrokeRoom(node.margin, node, parentLayout)[side as keyof Margin]) as number[];
  if (sides.every((side) => side === 0)) return null;
  const [top, right, bottom, left] = sides as [number, number, number, number];
  return { x: box.x - left, y: box.y - top, width: box.width + left + right, height: box.height + top + bottom };
}
