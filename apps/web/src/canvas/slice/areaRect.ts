// V5-F14: the rectangles of the slice tool: from two points, from the layers selected, and dragged by a handle.
import type { ExportAreaRect } from "@layouthero/core";

export type Point = { x: number; y: number };
export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Handle = (typeof HANDLES)[number];

/** The rectangle between two corners, in whole pixels, at least one pixel wide and high. */
export function rectBetween(a: Point, b: Point): ExportAreaRect {
  const [left, right] = [Math.round(Math.min(a.x, b.x)), Math.round(Math.max(a.x, b.x))];
  const [top, bottom] = [Math.round(Math.min(a.y, b.y)), Math.round(Math.max(a.y, b.y))];
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/** Where a handle stands on a rectangle. */
export function handlePoint(rect: ExportAreaRect, handle: Handle): Point {
  return {
    x: handle.includes("w") ? rect.x : handle.includes("e") ? rect.x + rect.width : rect.x + rect.width / 2,
    y: handle.startsWith("n") ? rect.y : handle.startsWith("s") ? rect.y + rect.height : rect.y + rect.height / 2,
  };
}

/**
 * The handle a press takes: the nearest within `reach`. None in the middle half of the rectangle, which moves it:
 * the reach of a finger would else cover all of a small area.
 */
export function handleAt(rect: ExportAreaRect, at: Point, reach: number): Handle | undefined {
  if (Math.abs(at.x - rect.x - rect.width / 2) <= rect.width / 4 && Math.abs(at.y - rect.y - rect.height / 2) <= rect.height / 4) return undefined;
  const away = (handle: Handle) => {
    const point = handlePoint(rect, handle);
    return Math.max(Math.abs(point.x - at.x), Math.abs(point.y - at.y));
  };
  const nearest = HANDLES.reduce((best, handle) => (away(handle) < away(best) ? handle : best));
  return away(nearest) <= reach ? nearest : undefined;
}

/** The rectangle with the sides of `handle` at `to`; a side pulled past the other one changes places with it. */
export function resized(rect: ExportAreaRect, handle: Handle, to: Point): ExportAreaRect {
  const left = handle.includes("w") ? to.x : rect.x;
  const right = handle.includes("e") ? to.x : rect.x + rect.width;
  const top = handle.startsWith("n") ? to.y : rect.y;
  const bottom = handle.startsWith("s") ? to.y : rect.y + rect.height;
  return rectBetween({ x: left, y: top }, { x: right, y: bottom });
}

export const inside = (rect: ExportAreaRect, point: Point): boolean =>
  point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;

/** The box around these boxes, each turned about its middle; null without a box. */
export function boxAround(boxes: ReadonlyArray<ExportAreaRect & { rotation?: number }>): ExportAreaRect | null {
  const points = boxes.flatMap((box) => {
    const turn = ((box.rotation ?? 0) * Math.PI) / 180;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    return [-1, 1].flatMap((sx) =>
      [-1, 1].map((sy) => {
        const [dx, dy] = [(sx * box.width) / 2, (sy * box.height) / 2];
        return { x: cx + dx * Math.cos(turn) - dy * Math.sin(turn), y: cy + dx * Math.sin(turn) + dy * Math.cos(turn) };
      }),
    );
  });
  if (points.length === 0) return null;
  // A turn leaves numbers like 99.99999999: they must not add a pixel.
  const down = (value: number) => Math.floor(value + 1 / 256);
  const up = (value: number) => Math.ceil(value - 1 / 256);
  const left = down(Math.min(...points.map((point) => point.x)));
  const top = down(Math.min(...points.map((point) => point.y)));
  return {
    x: left,
    y: top,
    width: Math.max(1, up(Math.max(...points.map((point) => point.x))) - left),
    height: Math.max(1, up(Math.max(...points.map((point) => point.y))) - top),
  };
}
