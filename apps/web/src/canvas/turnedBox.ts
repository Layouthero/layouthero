/** Turned boxes on the canvas; the geometry itself is in core, where the audit uses it too. */
import { centreOf, resolveCornerRadii, uprightPoint, type Node, type TurnedBox } from "@layouthero/core";
import type { Rect } from "./types.ts";

export { centreOf, turnPoint, turnedBounds, turnedCorners, uprightPoint, type TurnedBox } from "@layouthero/core";

/** The box of a layer as its parent counts it: relative to the parent's corner, before the parent's turn. */
export function rectInParent(rect: Rect, parent: TurnedBox | { x: number; y: number }): Rect {
  const centre = "width" in parent ? uprightPoint(parent, rect.x + rect.width / 2, rect.y + rect.height / 2) : centreOf(rect);
  return { x: centre.x - rect.width / 2 - parent.x, y: centre.y - rect.height / 2 - parent.y, width: rect.width, height: rect.height };
}

/** Whether a point is inside the turned box and its round corners; a frame shows its layers only there. */
export function boxShowsAt(node: Node | undefined, box: TurnedBox, px: number, py: number): boolean {
  const { x, y } = uprightPoint(box, px, py);
  const [left, top] = [x - box.x, y - box.y];
  const [right, bottom] = [box.width - left, box.height - top];
  if (left < 0 || top < 0 || right <= 0 || bottom <= 0) return false;
  const corners = node?.surface?.corners;
  if (!corners) return true;
  const { radii } = resolveCornerRadii(box.width, box.height, corners);
  const cutOff = (r: number, dx: number, dy: number) => dx < r && dy < r && Math.hypot(r - dx, r - dy) > r;
  return !(cutOff(radii[0], left, top) || cutOff(radii[1], right, top) || cutOff(radii[2], right, bottom) || cutOff(radii[3], left, bottom));
}
