import type { Camera, Rect } from "./types.ts";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** Camera translation stays inside the same coordinate range the document validates. */
export const MAX_CAMERA_COORDINATE = 1_000_000_000;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** What the buttons and the keys of the zoom stop at. The wheel and two fingers go between them. */
const ZOOM_STEPS = [0.1, 0.15, 0.2, 0.25, 1 / 3, 0.5, 2 / 3, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8] as const;

/** The next step above or below; from between two steps it is the nearer end, not a jump over it. */
export function nextZoomStep(zoom: number, direction: "in" | "out"): number {
  const now = clampZoom(zoom);
  return direction === "in" ? (ZOOM_STEPS.find((step) => step > now * 1.01) ?? MAX_ZOOM) : (ZOOM_STEPS.findLast((step) => step < now / 1.01) ?? MIN_ZOOM);
}

function clampCameraAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_CAMERA_COORDINATE, Math.max(-MAX_CAMERA_COORDINATE, value));
}

/** Clamp camera translation and zoom before a value is used for projection or input. */
export function clampCamera(camera: Camera): Camera {
  return {
    zoom: clampZoom(camera.zoom),
    x: clampCameraAxis(camera.x),
    y: clampCameraAxis(camera.y),
  };
}

export function isCameraClamped(camera: Camera): boolean {
  return (
    camera.x !== clampCameraAxis(camera.x) ||
    camera.y !== clampCameraAxis(camera.y) ||
    camera.zoom !== clampZoom(camera.zoom)
  );
}

export function screenToWorld(camera: Camera, sx: number, sy: number): { x: number; y: number } {
  return {
    x: camera.x + sx / camera.zoom,
    y: camera.y + sy / camera.zoom,
  };
}

export function worldToScreen(camera: Camera, wx: number, wy: number): { x: number; y: number } {
  return {
    x: (wx - camera.x) * camera.zoom,
    y: (wy - camera.y) * camera.zoom,
  };
}

/** Zoom while keeping the world point under the screen cursor fixed. */
export function zoomAtPoint(camera: Camera, sx: number, sy: number, nextZoom: number): Camera {
  const zoom = clampZoom(nextZoom);
  const world = screenToWorld(camera, sx, sy);
  return clampCamera({
    zoom,
    x: world.x - sx / zoom,
    y: world.y - sy / zoom,
  });
}

/** Screen-pixel drag. Positive dx moves the artwork to the right. */
export function panBy(camera: Camera, dx: number, dy: number): Camera {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return clampCamera(camera);
  const zoom = clampZoom(camera.zoom);
  return clampCamera({
    zoom,
    x: camera.x - dx / zoom,
    y: camera.y - dy / zoom,
  });
}

/** Move the camera centre in world units without touching document geometry. */
export function panCameraByWorld(camera: Camera, dx: number, dy: number): Camera {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return clampCamera(camera);
  return clampCamera({
    zoom: clampZoom(camera.zoom),
    x: camera.x + dx,
    y: camera.y + dy,
  });
}

/** Put a world point at the centre of the view, keeping the current zoom. */
export function centerCameraOn(
  view: { width: number; height: number },
  worldX: number,
  worldY: number,
  zoom: number,
): Camera {
  const nextZoom = clampZoom(zoom);
  const width = Number.isFinite(view.width) && view.width > 0 ? view.width : 1;
  const height = Number.isFinite(view.height) && view.height > 0 ? view.height : 1;
  return clampCamera({
    zoom: nextZoom,
    x: worldX - width / (2 * nextZoom),
    y: worldY - height / (2 * nextZoom),
  });
}

/** Narrower windows show one frame of a page at first. */
const PHONE = 600;

/**
 * What a phone opens a page on: of several frames the narrowest, across the whole width and from its top, as a phone
 * shows a page. Null where the page is shown whole.
 */
export function readableFrame(frames: readonly Rect[], view: { width: number; height: number }, windowWidth: number): Rect | null {
  if (windowWidth > PHONE || frames.length < 2) return null;
  const { x, y, width, height } = frames.reduce((best, frame) => (frame.width < best.width ? frame : best));
  // The bars over and under the canvas take a part of its height.
  return { x, y, width, height: Math.min(height, width * (view.height / view.width) * 0.7) };
}

/** `covered`: height at the bottom of the view that lies under the tools. The bounds end above it. */
export function fitBounds(
  view: { width: number; height: number },
  bounds: Rect,
  padding: number,
  maxZoom = Infinity,
  covered = { top: 0, bottom: 0 },
): Camera {
  const { top, clear } =
    view.height - covered.top - covered.bottom > padding * 2
      ? { top: covered.top, clear: view.height - covered.top - covered.bottom }
      : { top: 0, clear: view.height };
  const pad = view.width <= padding * 2 || clear <= padding * 2 ? 0 : padding;
  const innerW = Math.max(1, view.width - pad * 2);
  const innerH = Math.max(1, clear - pad * 2);
  const zoom = clampZoom(Math.min(innerW / bounds.width, innerH / bounds.height, maxZoom));
  return clampCamera({
    zoom,
    x: bounds.x + bounds.width / 2 - view.width / zoom / 2,
    y: bounds.y + bounds.height / 2 - (top + clear / 2) / zoom,
  });
}

/** The shortest way that shows `bounds` whole at the same zoom; what is larger than the view is fitted instead. */
export function intoView(camera: Camera, view: { width: number; height: number }, bounds: Rect, padding: number, covered = { top: 0, bottom: 0 }): Camera {
  const { zoom } = camera;
  const clear = view.height - covered.top - covered.bottom;
  if (bounds.width * zoom > view.width - padding * 2 || bounds.height * zoom > clear - padding * 2) return fitBounds(view, bounds, padding, zoom, covered);
  const near = (at: number, start: number, size: number, from: number, to: number) => Math.min(start - from / zoom, Math.max(start + size - to / zoom, at));
  return clampCamera({
    zoom,
    x: near(camera.x, bounds.x, bounds.width, padding, view.width - padding),
    y: near(camera.y, bounds.y, bounds.height, covered.top + padding, view.height - covered.bottom - padding),
  });
}

/** The part of the page around `bounds` that is at least `least` large. It does not go past the edges of the page where the page is larger. */
export function closeUpOf(bounds: Rect, page: Rect, least: { width: number; height: number }): Rect {
  const along = (start: number, size: number, from: number, whole: number, min: number): [number, number] => {
    if (size >= min) return [start, size];
    const middle = start + size / 2 - min / 2;
    return [whole >= min ? Math.min(from + whole - min, Math.max(from, middle)) : middle, min];
  };
  const [x, width] = along(bounds.x, bounds.width, page.x, page.width, least.width);
  const [y, height] = along(bounds.y, bounds.height, page.y, page.height, least.height);
  return { x, y, width, height };
}

export function unionBounds(rects: readonly Rect[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rect of rects) {
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) continue;
    if (rect.width <= 0 || rect.height <= 0) continue;
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function normalizeRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Rect | null {
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const x = Math.min(x0, x1);
  const y = Math.min(y0, y1);
  const width = Math.abs(x1 - x0);
  const height = Math.abs(y1 - y0);
  if (width < 1 || height < 1) return null;
  return { x, y, width, height };
}

/** What the canvas showed when automatic fit was last considered. */
export interface AutoFitView {
  pageId: string;
  hasContent: boolean;
  /** The engine has measured this page at least once. */
  measured: boolean;
  width: number;
  height: number;
}

/**
 * Whether to fit the page automatically (owner decision 2026-12-21): when a page is opened and when
 * an empty page gets its first content from elsewhere (a template, an import, a paste). A first layer
 * that the person drew stays where they drew it (`byHand`). Until the user touches the app, the first measured scene
 * and a new view size still refit, because panels are settling. After that they do not: selecting a
 * layer resizes the canvas, and that must not move the camera.
 */
export function autoFitReason(
  previous: AutoFitView | null,
  next: AutoFitView,
  interacted: boolean,
  byHand = false,
): "open" | "first-content" | "settling" | null {
  if (!previous || previous.pageId !== next.pageId) return "open";
  if (!previous.hasContent && next.hasContent) return byHand ? null : "first-content";
  if (interacted) return null;
  const changed =
    previous.measured !== next.measured || previous.width !== next.width || previous.height !== next.height;
  return changed ? "settling" : null;
}
