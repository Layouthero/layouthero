export { scaledDocument as buildPixelPreviewDocument } from "@layouthero/export";
import { MAX_RENDER_SURFACE } from "./surface.ts";
import type { Camera } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export type PixelPreviewScale = "off" | 1 | 2;

export const PIXEL_GRID_MIN_ZOOM = 4;
export const MAX_PIXEL_GRID_LINES_PER_AXIS = 400;

export interface PixelPreviewSceneKey {
  wire: string;
  pageId: string;
  pixelPreviewScale: PixelPreviewScale;
}

export interface PixelGridLine {
  axis: "x" | "y";
  worldPos: number;
  screenPos: number;
}

/**
 * Guard against displaying a stale raster buffer from a previous preview scale,
 * document revision, or page. Changing `pixelPreviewScale` invalidates any cached scene immediately.
 */
export function isPixelPreviewSceneValid(
  state: { wire: string; pageId: string; pixelPreviewScale: PixelPreviewScale } | null,
  expected: PixelPreviewSceneKey,
): boolean {
  if (!state) return false;
  return (
    state.wire === expected.wire &&
    state.pageId === expected.pageId &&
    state.pixelPreviewScale === expected.pixelPreviewScale
  );
}

export function targetRasterSize(
  renderSize: { width: number; height: number },
  scale: PixelPreviewScale,
): { ok: true; width: number; height: number; rasterScale: 1 | 2 } | { ok: false; error: string } {
  const factor: 1 | 2 = scale === 2 ? 2 : 1;
  const width = Math.max(1, Math.round(renderSize.width * factor));
  const height = Math.max(1, Math.round(renderSize.height * factor));
  if (width > MAX_RENDER_SURFACE || height > MAX_RENDER_SURFACE) {
    return {
      ok: false,
      error: translateNow("cmd.pixelPreview.podgladPikselowyPrzekraczaLimitPowierzchni", { factor, width, height, maxRenderSurface: MAX_RENDER_SURFACE }),
    };
  }
  return { ok: true, width, height, rasterScale: factor };
}

export function normalizeSceneBoxesFromRaster<
  T extends { x: number; y: number; width: number; height: number },
>(nodes: readonly T[], rasterScale: 1 | 2): T[] {
  if (rasterScale === 1) return [...nodes];
  return nodes.map((node) => ({
    ...node,
    x: node.x / rasterScale,
    y: node.y / rasterScale,
    width: node.width / rasterScale,
    height: node.height / rasterScale,
  }));
}

export function computePixelGridLines(input: {
  camera: Camera;
  viewSize: { width: number; height: number };
  scale: PixelPreviewScale;
  worldBounds?: { width: number; height: number } | null;
}): PixelGridLine[] {
  const { camera, viewSize, scale, worldBounds } = input;
  if (scale === "off" || !Number.isFinite(camera.zoom) || camera.zoom < PIXEL_GRID_MIN_ZOOM) {
    return [];
  }
  if (viewSize.width <= 0 || viewSize.height <= 0) return [];

  const stepWorld = 1 / scale;
  const viewMinX = camera.x;
  const viewMaxX = camera.x + viewSize.width / camera.zoom;
  const viewMinY = camera.y;
  const viewMaxY = camera.y + viewSize.height / camera.zoom;

  const minX = Math.max(worldBounds ? 0 : -Infinity, viewMinX);
  const maxX = Math.min(worldBounds ? worldBounds.width : Infinity, viewMaxX);
  const minY = Math.max(worldBounds ? 0 : -Infinity, viewMinY);
  const maxY = Math.min(worldBounds ? worldBounds.height : Infinity, viewMaxY);

  const lines: PixelGridLine[] = [];

  if (maxX > minX) {
    const startIdx = Math.ceil(minX / stepWorld);
    const endIdx = Math.floor(maxX / stepWorld);
    const count = endIdx - startIdx + 1;
    if (count > 0 && count <= MAX_PIXEL_GRID_LINES_PER_AXIS) {
      for (let i = startIdx; i <= endIdx; i += 1) {
        const worldPos = i * stepWorld;
        lines.push({
          axis: "x",
          worldPos,
          screenPos: (worldPos - camera.x) * camera.zoom,
        });
      }
    }
  }

  if (maxY > minY) {
    const startIdx = Math.ceil(minY / stepWorld);
    const endIdx = Math.floor(maxY / stepWorld);
    const count = endIdx - startIdx + 1;
    if (count > 0 && count <= MAX_PIXEL_GRID_LINES_PER_AXIS) {
      for (let i = startIdx; i <= endIdx; i += 1) {
        const worldPos = i * stepWorld;
        lines.push({
          axis: "y",
          worldPos,
          screenPos: (worldPos - camera.y) * camera.zoom,
        });
      }
    }
  }

  return lines;
}

export function extractRgbaSlice(
  rgba: Uint8Array,
  sceneWidth: number,
  rect: { x: number; y: number; width: number; height: number },
): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row += 1) {
    const srcStart = ((rect.y + row) * sceneWidth + rect.x) * 4;
    const dstStart = row * rect.width * 4;
    out.set(rgba.subarray(srcStart, srcStart + rect.width * 4), dstStart);
  }
  return out;
}
