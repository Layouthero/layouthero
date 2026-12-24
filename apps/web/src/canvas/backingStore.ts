/**
 * PF19 — backing store after a DPR change.
 *
 * Hit testing stays in CSS pixels, so the same corner maps to the same world
 * point at 1x and 2x. The project document is not an input. A non-positive CSS
 * size pauses rendering.
 */
export interface BackingStore {
  paused: boolean;
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  backingWidth: number;
  backingHeight: number;
}

export function resolveBackingStore(cssWidth: number, cssHeight: number, dpr: number): BackingStore {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  if (!(cssWidth > 0) || !(cssHeight > 0)) {
    return {
      paused: true,
      cssWidth,
      cssHeight,
      dpr: safeDpr,
      backingWidth: 0,
      backingHeight: 0,
    };
  }
  return {
    paused: false,
    cssWidth,
    cssHeight,
    dpr: safeDpr,
    backingWidth: Math.max(1, Math.round(cssWidth * safeDpr)),
    backingHeight: Math.max(1, Math.round(cssHeight * safeDpr)),
  };
}

/** World point under a CSS pixel. Device pixel ratio does not move the hit. */
export function cornerWorldPoint(
  camera: { x: number; y: number; zoom: number },
  cssX: number,
  cssY: number,
): { x: number; y: number } {
  const zoom = Number.isFinite(camera.zoom) && camera.zoom !== 0 ? camera.zoom : 1;
  return {
    x: camera.x + cssX / zoom,
    y: camera.y + cssY / zoom,
  };
}
