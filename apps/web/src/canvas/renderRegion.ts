import type { RenderRegion } from "@layouthero/renderer";
import type { Camera } from "./types.ts";

/**
 * Three units meet on the canvas (P1-B-01):
 *  - page px: layers, layout, hit tests and handles, whatever the zoom;
 *  - CSS px: the view and the pointer, `page px * zoom`;
 *  - device px: what the screen lights up, `CSS px * device pixel ratio`.
 *
 * The bitmap under the layers holds device px. The engine draws a WINDOW of the page around the
 * camera (D05) with `zoom * device pixel ratio` pixels for every page px, so an edge is as sharp as
 * the screen allows and the bitmap is never larger than the view and a margin, however large the
 * page is and however far out it is seen.
 */
export const MAX_WINDOW_AXIS = 4096;
/** Upper bound on window pixels: about 32 MB a buffer. */
export const MAX_RENDER_WINDOW_PIXELS = 4096 * 2048;
/** Drawn beside the view on every side, as a share of it, so that a small pan has something to show. */
export const RENDER_WINDOW_MARGIN = 0.125;

export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of the page in the bitmap, in page px, and the bitmap itself. */
export interface RenderWindow extends WorldRect {
  /** Bitmap px for one page px. */
  scale: number;
  pixelWidth: number;
  pixelHeight: number;
}

type ViewSize = { width: number; height: number };

/** Where the device pixels of the screen lie in the view: their number per CSS px and the first one. */
export interface DeviceGrid {
  dpr: number;
  /** Place of the view's corner between two device pixels, in `0..1` device px. */
  left: number;
  top: number;
}

export const PLAIN_GRID: DeviceGrid = { dpr: 1, left: 0, top: 0 };

/** The grid under an element whose content begins at `left`, `top` CSS px of the window. */
export function deviceGrid(left: number, top: number, devicePixelRatio: number): DeviceGrid {
  const dpr = devicePixelRatio > 0 && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  const part = (at: number) => {
    const rest = (((at * dpr) % 1) + 1) % 1;
    // A layout that is whole up to rounding is whole.
    return Number.isFinite(rest) && rest > 1e-3 && rest < 1 - 1e-3 ? rest : 0;
  };
  return { dpr, left: part(left), top: part(top) };
}

function safeZoom(camera: Camera): number {
  return camera.zoom > 0 && Number.isFinite(camera.zoom) ? camera.zoom : 1;
}

/** Device px for one page px. */
export function screenScale(camera: Camera, grid: DeviceGrid): number {
  return safeZoom(camera) * grid.dpr;
}

/**
 * The camera moved by less than one device pixel, so that the page begins on a whole one. Without it
 * the browser smears every bitmap pixel over two pixels of the screen.
 */
export function cameraOnGrid(camera: Camera, grid: DeviceGrid): Camera {
  const scale = screenScale(camera, grid);
  const snap = (at: number, offset: number) => (Math.round(at * scale - offset) + offset) / scale;
  const x = snap(camera.x, grid.left);
  const y = snap(camera.y, grid.top);
  return x === camera.x && y === camera.y ? camera : { ...camera, x, y };
}

export function visibleWorldRect(camera: Camera, viewSize: ViewSize): WorldRect {
  const zoom = safeZoom(camera);
  return {
    x: camera.x,
    y: camera.y,
    width: viewSize.width / zoom,
    height: viewSize.height / zoom,
  };
}

function containsRect(outer: WorldRect, inner: WorldRect, slack: number): boolean {
  return (
    inner.x >= outer.x - slack &&
    inner.y >= outer.y - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

/**
 * The scale to draw at: `wanted`, or less when the view alone would have more pixels than a bitmap
 * may have (a view larger than 4096 device px). The whole view is always drawn.
 */
export function windowScale(camera: Camera, viewSize: ViewSize, wanted: number): number {
  const visible = visibleWorldRect(camera, viewSize);
  // One pixel for the part of a pixel at each end.
  const room = (max: number, span: number) => (max - 2) / Math.max(span, 1e-6);
  const pixels = Math.sqrt(MAX_RENDER_WINDOW_PIXELS / Math.max(visible.width * visible.height, 1e-6));
  return Math.min(
    wanted,
    room(MAX_WINDOW_AXIS, visible.width),
    room(MAX_WINDOW_AXIS, visible.height),
    // The same two pixels, on an area.
    pixels * (1 - 4 / MAX_WINDOW_AXIS),
  );
}

/**
 * The window to draw for a camera, with `wanted` bitmap px for a page px ({@link screenScale} on the
 * canvas, 1 or 2 in the pixel preview). Its first pixel lies on the grid `n / scale` of the page, so
 * two windows of one scale show the same pixels where they overlap.
 */
export function renderWindowForCamera(camera: Camera, viewSize: ViewSize, wanted: number): RenderWindow {
  const visible = visibleWorldRect(camera, viewSize);
  const scale = windowScale(camera, viewSize, wanted);
  const axis = (start: number, span: number, margin: number): [number, number] => {
    // A view on the grid is not made one pixel larger by a rounding error.
    const first = Math.floor(start * scale + 1e-3);
    const last = Math.ceil((start + span) * scale - 1e-3);
    const beside = Math.round((last - first) * margin);
    return [first - beside, Math.max(1, last - first + 2 * beside)];
  };
  let columns = axis(visible.x, visible.width, RENDER_WINDOW_MARGIN);
  let rows = axis(visible.y, visible.height, RENDER_WINDOW_MARGIN);
  if (columns[1] > MAX_WINDOW_AXIS || rows[1] > MAX_WINDOW_AXIS || columns[1] * rows[1] > MAX_RENDER_WINDOW_PIXELS) {
    columns = axis(visible.x, visible.width, 0);
    rows = axis(visible.y, visible.height, 0);
  }
  return {
    x: columns[0] / scale,
    y: rows[0] / scale,
    width: columns[1] / scale,
    height: rows[1] / scale,
    scale,
    pixelWidth: columns[1],
    pixelHeight: rows[1],
  };
}

/** Whether a window has pixels for everything the camera sees, sharp or not. */
export function coversView(window: RenderWindow, camera: Camera, viewSize: ViewSize): boolean {
  // Half a bitmap pixel is a rounding error, not a gap.
  return containsRect(window, visibleWorldRect(camera, viewSize), 0.5 / window.scale);
}

/** Whether a window is what {@link renderWindowForCamera} would draw, up to its margin. */
export function keepRenderWindow(
  current: RenderWindow | null,
  camera: Camera,
  viewSize: ViewSize,
  wanted: number,
): boolean {
  return (
    current !== null &&
    current.scale === windowScale(camera, viewSize, wanted) &&
    coversView(current, camera, viewSize)
  );
}

export function sameRenderWindow(a: RenderWindow | null, b: RenderWindow | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.scale === b.scale &&
    a.pixelWidth === b.pixelWidth &&
    a.pixelHeight === b.pixelHeight
  );
}

/**
 * Whether something of the page lies outside the fixed surface at 0,0: right of or below it, or at a
 * negative origin. An engine that cannot draw a window would leave that part out.
 */
export function needsRenderWindow(
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  surface: { width: number; height: number },
): boolean {
  return (
    bounds.minX < 0 ||
    bounds.minY < 0 ||
    Math.ceil(bounds.maxX) > surface.width ||
    Math.ceil(bounds.maxY) > surface.height
  );
}

/** The window as the engine takes it. */
export function engineRegion(window: RenderWindow): RenderRegion {
  return {
    x: window.x,
    y: window.y,
    width: window.pixelWidth,
    height: window.pixelHeight,
    scale: window.scale,
  };
}
