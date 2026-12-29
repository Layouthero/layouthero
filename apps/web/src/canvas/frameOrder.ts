/** The order in which a person reads the frames of a page, and the view that shows one of them. */
import { centerCameraOn, fitBounds } from "./camera.ts";
import type { Camera, Rect } from "./types.ts";

export interface PlacedFrame {
  id: string;
  box: Rect;
}

/**
 * Row by row, left to right, by where the frames are and not by their order in the layers. A row begins with its
 * highest frame; another belongs to it when it begins above the middle of that one, or of itself where it is lower.
 */
export function readingOrder<T extends PlacedFrame>(frames: readonly T[]): T[] {
  const across = (a: T, b: T) => a.box.x - b.box.x || a.box.y - b.box.y || a.id.localeCompare(b.id);
  const rows: T[][] = [];
  for (const frame of [...frames].sort((a, b) => a.box.y - b.box.y || across(a, b))) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (first && frame.box.y < first.box.y + Math.min(first.box.height, frame.box.height) / 2) row.push(frame);
    else rows.push([frame]);
  }
  return rows.flatMap((row) => row.sort(across));
}

/**
 * The frame a step goes to, with its number from one. From `current` it wraps round the ends; with no frame chosen
 * it is the one nearest `middle`, whichever way the step goes.
 */
export function frameToShow(order: readonly PlacedFrame[], current: string | null, step: 1 | -1, middle: { x: number; y: number }): { id: string; at: number } | null {
  if (order.length === 0) return null;
  const from = order.findIndex((frame) => frame.id === current);
  const away = ({ box }: PlacedFrame) => Math.hypot(box.x + box.width / 2 - middle.x, box.y + box.height / 2 - middle.y);
  const index = from >= 0 ? (from + step + order.length) % order.length : order.reduce((best, frame, i) => (away(frame) < away(order[best]!) ? i : best), 0);
  return { id: order[index]!.id, at: index + 1 };
}

/**
 * The frame in the middle of what the tools leave free. The zoom stays where the whole frame fits with it; else the
 * frame is fitted, never above 100 %.
 */
export function jumpCamera(camera: Camera, view: { width: number; height: number }, bounds: Rect, padding: number, covered: { top: number; bottom: number }): Camera {
  const { zoom } = camera;
  const clear = view.height - covered.top - covered.bottom;
  if (bounds.width * zoom > view.width - padding * 2 || bounds.height * zoom > clear - padding * 2) return fitBounds(view, bounds, padding, 1, covered);
  return centerCameraOn(view, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2 - (covered.top - covered.bottom) / 2 / zoom, zoom);
}
