/** The round handles inside a selected box: where they stand, and which radius a drag of one gives. */
import { uprightPoint, type CornerRadii, type Node } from "@layouthero/core";
import type { Rect } from "./types.ts";

/** Top left, then clockwise, in the order of `CornerRadii.radii`. */
export type Corner = 0 | 1 | 2 | 3;
export const CORNERS: readonly Corner[] = [0, 1, 2, 3];

/** On a smaller box the handles would lie on each other and on the ones that change the size. */
const SMALLEST_PX = 72;
/** A square corner has its handle this far inside, away from the one that changes the size. */
const INSET_PX = 14;

/** A layer with four corners of its own; a drawn path has none. */
export const hasCorners = (node: Node | undefined): node is Node =>
  node !== undefined && (node.kind === "frame" || node.kind === "rect") && !node.shape && !node.surface?.curves?.length && !node.surface?.network;

/** The middles of the handles inside the box, in pixels of the screen; none on a small box. */
export function roundingHandles(width: number, height: number, zoom: number, radii: CornerRadii["radii"]): Array<{ corner: Corner; x: number; y: number }> {
  const [w, h] = [width * zoom, height * zoom];
  if (Math.min(w, h) < SMALLEST_PX) return [];
  return CORNERS.map((corner) => {
    const inset = Math.min(Math.max(radii[corner] * zoom, INSET_PX), Math.min(w, h) / 2);
    return { corner, x: corner === 1 || corner === 2 ? w - inset : inset, y: corner >= 2 ? h - inset : inset };
  });
}

/** The whole radius after a drag from one point of the page to another; it ends where the round corners meet. */
export function draggedRadius(box: Rect & { rotation: number }, corner: Corner, from: number, start: { x: number; y: number }, at: { x: number; y: number }): number {
  const [a, b] = [uprightPoint(box, start.x, start.y), uprightPoint(box, at.x, at.y)];
  const right = corner === 1 || corner === 2 ? -1 : 1;
  const down = corner >= 2 ? -1 : 1;
  const inwards = ((b.x - a.x) * right + (b.y - a.y) * down) / 2;
  return Math.round(Math.max(0, Math.min(Math.min(box.width, box.height) / 2, from + inwards)));
}

/** All corners take the new radius, or the dragged one alone. */
export function radiiWith(radii: CornerRadii["radii"], corner: Corner, radius: number, alone: boolean): CornerRadii["radii"] {
  return radii.map((old, index) => (!alone || index === corner ? radius : old)) as CornerRadii["radii"];
}
