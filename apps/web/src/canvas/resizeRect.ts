// Resizing by a handle on the canvas.
import { normalizeRect } from "./camera.ts";
import type { SnapHandle, SnapResult } from "./snap.ts";
import { centreOf, turnPoint } from "./turnedBox.ts";
import type { Rect } from "./types.ts";

export function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * The box of a turned layer after its handle was dragged by `dx`, `dy` on the page. The drag counts along
 * the sides of the turned box, and the opposite side or corner stays where the picture shows it.
 */
export function resizeTurnedRect(
  initial: Rect,
  rotation: number,
  handle: SnapHandle,
  dx: number,
  dy: number,
  preserveAspect: boolean,
  pixelSnap: boolean,
): Rect {
  const drag = turnPoint({ x: dx, y: dy }, { x: 0, y: 0 }, -rotation);
  const { width: rawWidth, height: rawHeight } = computeResizedRect(initial, handle, drag.x, drag.y, preserveAspect);
  const snap = (value: number) => (pixelSnap ? Math.max(1, Math.round(value)) : value);
  const width = /[ew]/.test(handle) ? snap(rawWidth) : initial.width;
  const height = /[ns]/.test(handle) ? snap(rawHeight) : initial.height;
  const x = handle.includes("w") ? initial.x + initial.width - width : initial.x;
  const y = handle.includes("n") ? initial.y + initial.height - height : initial.y;
  const centre = turnPoint(centreOf({ x, y, width, height }), centreOf(initial), rotation);
  return { x: roundCoord(centre.x - width / 2), y: roundCoord(centre.y - height / 2), width, height };
}

/** The box of an upright layer after its handle was dragged by `dx`, `dy`. */
export function computeResizedRect(
  initial: Rect,
  handle: SnapHandle,
  dx: number,
  dy: number,
  preserveAspect: boolean,
): Rect {
  let left = initial.x;
  let top = initial.y;
  let right = initial.x + initial.width;
  let bottom = initial.y + initial.height;

  if (handle.includes("w")) left = Math.min(right - 1, initial.x + dx);
  if (handle.includes("e")) right = Math.max(left + 1, initial.x + initial.width + dx);
  if (handle.includes("n")) top = Math.min(bottom - 1, initial.y + dy);
  if (handle.includes("s")) bottom = Math.max(top + 1, initial.y + initial.height + dy);

  let width = right - left;
  let height = bottom - top;

  if (preserveAspect && (handle === "nw" || handle === "ne" || handle === "se" || handle === "sw")) {
    const aspect = initial.width / Math.max(1, initial.height);
    if (width / Math.max(1, height) > aspect) {
      height = Math.max(1, width / aspect);
    } else {
      width = Math.max(1, height * aspect);
    }
    if (handle.includes("w")) left = right - width;
    if (handle.includes("n")) top = bottom - height;
  }

  return {
    x: roundCoord(left),
    y: roundCoord(top),
    width: roundCoord(Math.max(1, width)),
    height: roundCoord(Math.max(1, height)),
  };
}

/**
 * A corner that snapped to a guide on one axis takes the other side from the proportions of the start, so
 * snapping does not squash the layer. Only the guide it really follows stays on the canvas.
 */
export function withProportions(initial: Rect, snapped: SnapResult, handle: SnapHandle, pixelSnap: boolean): SnapResult {
  if (handle.length !== 2) return snapped;
  const { rect } = snapped;
  const aspect = initial.width / Math.max(1, initial.height);
  const byHeight = !snapped.guides.some((guide) => guide.axis === "x") && snapped.guides.some((guide) => guide.axis === "y");
  const side = (value: number) => Math.max(1, pixelSnap ? Math.round(value) : roundCoord(value));
  const width = byHeight ? side(rect.height * aspect) : rect.width;
  const height = byHeight ? rect.height : side(rect.width / aspect);
  return {
    rect: {
      x: handle.includes("w") ? roundCoord(rect.x + rect.width - width) : rect.x,
      y: handle.includes("n") ? roundCoord(rect.y + rect.height - height) : rect.y,
      width,
      height,
    },
    guides: snapped.guides.filter((guide) => (guide.axis === "y") === byHeight),
  };
}

/** The same change of size on the other side too, so the centre of the layer stays where it was (Alt). */
export function resizedFromCentre(initial: Rect, resized: Rect): Rect {
  const width = Math.max(1, 2 * resized.width - initial.width);
  const height = Math.max(1, 2 * resized.height - initial.height);
  return { x: initial.x + (initial.width - width) / 2, y: initial.y + (initial.height - height) / 2, width, height };
}

/** The box a drag from (x0, y0) to (x1, y1) draws: `square` gives it equal sides, `centred` puts its centre at the start. */
export function drawnRect(draft: { x0: number; y0: number; x1: number; y1: number; square: boolean; centred: boolean }): Rect | null {
  let dx = draft.x1 - draft.x0;
  let dy = draft.y1 - draft.y0;
  if (draft.square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = dx < 0 ? -side : side;
    dy = dy < 0 ? -side : side;
  }
  const [x, y] = draft.centred ? [draft.x0 - dx, draft.y0 - dy] : [draft.x0, draft.y0];
  return normalizeRect(x, y, draft.x0 + dx, draft.y0 + dy);
}
