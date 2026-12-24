/** The handles of a selected box: which ones it has at this size on the screen, and which one is at a point. */
import type { SnapHandle } from "./snap.ts";
import type { Rect } from "./types.ts";

export const HANDLES: readonly SnapHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const CORNERS = ["nw", "ne", "se", "sw"] as const satisfies readonly SnapHandle[];
export const SIDES = ["n", "e", "s", "w"] as const satisfies readonly SnapHandle[];
const HIT_RADIUS_PX = 7;
/**
 * With a side shorter than this eight handles would cover the layer, and it could not be taken in its middle any
 * more. Such a box has only its corners; they are drawn on it and taken from outside, and so are its sides.
 */
const SMALL_PX = 24;
/** Lower than this, two corners would touch: the outline alone says what is selected. */
const THIN_PX = 8;
const OUTSIDE_PX = 4;

export function handlesFor(width: number, height: number): { handles: readonly SnapHandle[]; size: "full" | "small" | "thin" } {
  const low = Math.min(width, height);
  return low < SMALL_PX ? { handles: CORNERS, size: low < THIN_PX ? "thin" : "small" } : { handles: HANDLES, size: "full" };
}

/** The handle of `rect` at a point of the page. */
export function handleAt(rect: Rect, zoom: number, x: number, y: number): SnapHandle | null {
  const scale = Math.max(zoom, 0.01);
  const { handles, size } = handlesFor(rect.width * scale, rect.height * scale);
  const out = size === "full" ? 0 : OUTSIDE_PX / scale;
  const reach = HIT_RADIUS_PX / scale;
  for (const handle of handles) {
    const at = (from: number, length: number, start: string, end: string) =>
      handle.includes(start) ? from - out : handle.includes(end) ? from + length + out : from + length / 2;
    if (Math.hypot(x - at(rect.x, rect.width, "w", "e"), y - at(rect.y, rect.height, "n", "s")) < reach) return handle;
  }
  return null;
}
