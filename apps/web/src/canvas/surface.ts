import { turnedBounds, type Page } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";

export const MAX_RENDER_SURFACE = 4096;

export type SurfaceSize =
  | { ok: true; width: number; height: number; warnings: string[] }
  | { ok: false; error: string };

/**
 * Integer CSS-px surface for `project(document, width, height)`.
 * This is the layout viewport, not the camera. Pan and zoom stay in the view transform.
 */
export function surfaceForPage(page: Page): SurfaceSize {
  let width = 1;
  let height = 1;
  const warnings: string[] = [];
  for (const node of page.nodes) {
    const right = node.geometry.x + node.geometry.width;
    const bottom = node.geometry.y + node.geometry.height;
    if (!Number.isFinite(right) || !Number.isFinite(bottom)) {
      return { ok: false, error: translateNow("cmd.surface.nonFiniteGeometryCannotSize") };
    }
    if (node.geometry.x < 0 || node.geometry.y < 0) {
      warnings.push(
        translateNow("cmd.surface.hasANegativeOriginThe", { name: node.name }),
      );
    }
    width = Math.max(width, Math.ceil(right));
    height = Math.max(height, Math.ceil(bottom));
  }
  if (width > MAX_RENDER_SURFACE || height > MAX_RENDER_SURFACE) {
    return {
      ok: false,
      error: translateNow("cmd.surface.pageExtentExceedsTheCss", { width, height, maxRenderSurface: MAX_RENDER_SURFACE }),
    };
  }
  return { ok: true, width, height, warnings };
}

/**
 * Where the picture of a page begins: at 0,0, or left of or above it where a layer stands there, as the exported page
 * does. The versions of one page share a place, so that their pictures stay comparable.
 */
export function pictureOrigin(versions: readonly Page[]): { x: number; y: number } {
  const boxes = versions.flatMap((page) => {
    const roots = new Set(page.ordered_root_ids.map((id) => id.value));
    return page.nodes.filter((node) => roots.has(node.id.value) && node.visible).map((node) => turnedBounds(node.geometry));
  });
  return { x: Math.floor(Math.min(0, ...boxes.map((box) => box.x))), y: Math.floor(Math.min(0, ...boxes.map((box) => box.y))) };
}

/** The page with that place at 0,0, for the engine, which draws nothing left of or above it. */
export function pageFrom(page: Page, origin: { x: number; y: number }): Page {
  if (origin.x === 0 && origin.y === 0) return page;
  const nodes = page.nodes.map((node) => (node.parent_id ? node : { ...node, geometry: { ...node.geometry, x: node.geometry.x - origin.x, y: node.geometry.y - origin.y } }));
  return { ...page, nodes };
}

export interface PageBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type CanvasSurface =
  | {
      ok: true;
      /** Page extent from the origin, CSS px. The size of the world box, not of the raster. */
      width: number;
      height: number;
      /** Union of the root nodes (world space), always including the origin. */
      bounds: PageBounds;
      warnings: string[];
    }
  | { ok: false; error: string };

/**
 * Surface for the editing canvas. Unlike {@link surfaceForPage} a large or negative extent is not
 * an error: the canvas rasterises a window of the world under the camera, see renderRegion.ts.
 */
export function canvasSurfaceForPage(page: Page): CanvasSurface {
  let width = 1;
  let height = 1;
  const bounds: PageBounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  for (const node of page.nodes) {
    const { x, y } = node.geometry;
    const right = x + node.geometry.width;
    const bottom = y + node.geometry.height;
    if (![x, y, right, bottom].every(Number.isFinite)) {
      return { ok: false, error: translateNow("cmd.surface.nonFiniteGeometryCannotSize") };
    }
    if (!node.parent_id) {
      // Root geometry is in world space; children are relative to their parent.
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, right);
      bounds.maxY = Math.max(bounds.maxY, bottom);
    }
    width = Math.max(width, Math.ceil(right));
    height = Math.max(height, Math.ceil(bottom));
  }
  return {
    ok: true,
    width,
    height,
    bounds,
    warnings: [],
  };
}
