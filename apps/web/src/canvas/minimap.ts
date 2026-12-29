import type { Page } from "@layouthero/core";
import { clampZoom, unionBounds } from "./camera.ts";
import type { Camera, Rect, SceneBox } from "./types.ts";

/** Smallest drawn frame marker, so a small frame on a very wide page stays visible. */
export const MIN_MARKER = 4;
/** A frame drawn smaller than this is too small to aim at; a click near it goes to its centre. */
const SNAP_BELOW = 12;
const SNAP_RADIUS = 6;

export interface MinimapModel {
  width: number;
  height: number;
  worldBounds: Rect;
  scale: number;
  frameRects: Array<{ id: string; name: string; rect: Rect }>;
  viewportRect: Rect;
  worldToMap: (wx: number, wy: number) => { x: number; y: number };
  mapToWorld: (mx: number, my: number) => { x: number; y: number };
}

/**
 * Build the minimap transform from visible root boxes. Returns null for an
 * empty page or a degenerate viewport, so navigation can hide without
 * dividing by zero.
 */
export function minimapModel(input: {
  page: Page;
  sceneNodes: readonly SceneBox[] | null;
  camera: Camera;
  viewSize: { width: number; height: number };
  width: number;
  height: number;
  padding?: number;
}): MinimapModel | null {
  const { page, sceneNodes, camera, viewSize, width, height } = input;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  if (page.ordered_root_ids.length === 0) return null;
  const padding = input.padding ?? 6;
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const nodeById = new Map(page.nodes.map((node) => [node.id.value, node]));
  const roots: Array<{ id: string; name: string; box: Rect }> = [];
  for (const root of page.ordered_root_ids) {
    const node = nodeById.get(root.value);
    // A frame that is not drawn has no place on the map, and Page Down does not lead to it.
    if (!node || node.visible === false) continue;
    const scene = sceneById.get(root.value);
    const box = scene
      ? { x: scene.x, y: scene.y, width: scene.width, height: scene.height }
      : node.geometry;
    const rect = { x: box.x, y: box.y, width: box.width, height: box.height };
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) continue;
    if (rect.width <= 0 || rect.height <= 0) continue;
    roots.push({ id: root.value, name: node.name, box: rect });
  }
  if (roots.length === 0) return null;
  const worldBounds = unionBounds(roots.map((item) => item.box));
  if (!worldBounds || worldBounds.width <= 0 || worldBounds.height <= 0) return null;
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  if (innerWidth <= 0 || innerHeight <= 0) return null;
  const scale = Math.min(innerWidth / worldBounds.width, innerHeight / worldBounds.height);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const offsetX = padding + (innerWidth - worldBounds.width * scale) / 2 - worldBounds.x * scale;
  const offsetY = padding + (innerHeight - worldBounds.height * scale) / 2 - worldBounds.y * scale;
  const worldToMap = (wx: number, wy: number) => ({
    x: wx * scale + offsetX,
    y: wy * scale + offsetY,
  });
  const mapToWorld = (mx: number, my: number) => ({
    x: (mx - offsetX) / scale,
    y: (my - offsetY) / scale,
  });

  const zoom = clampZoom(camera.zoom);
  const viewWidth = viewSize.width > 0 ? viewSize.width / zoom : 0;
  const viewHeight = viewSize.height > 0 ? viewSize.height / zoom : 0;
  const topLeft = worldToMap(camera.x, camera.y);
  const viewportRect: Rect = {
    x: topLeft.x,
    y: topLeft.y,
    width: viewWidth * scale,
    height: viewHeight * scale,
  };
  const frameRects = roots.map((item) => {
    const topLeftFrame = worldToMap(item.box.x, item.box.y);
    return {
      id: item.id,
      name: item.name,
      rect: {
        x: topLeftFrame.x,
        y: topLeftFrame.y,
        width: item.box.width * scale,
        height: item.box.height * scale,
      },
    };
  });
  return {
    width,
    height,
    worldBounds,
    scale,
    frameRects,
    viewportRect,
    worldToMap,
    mapToWorld,
  };
}

type MapRect = MinimapModel["viewportRect"];

/** Marker of a frame: its real rect, grown about its centre to at least MIN_MARKER. */
export function markerRect(rect: MapRect): MapRect {
  const width = Math.max(MIN_MARKER, rect.width);
  const height = Math.max(MIN_MARKER, rect.height);
  return { x: rect.x - (width - rect.width) / 2, y: rect.y - (height - rect.height) / 2, width, height };
}

/** The viewport box held inside the map, so it stays visible when the view is off the content. */
export function shownViewport(model: MinimapModel): MapRect {
  const { viewportRect: view, width: mapWidth, height: mapHeight } = model;
  const width = Math.min(mapWidth, Math.max(MIN_MARKER, view.width));
  const height = Math.min(mapHeight, Math.max(MIN_MARKER, view.height));
  return {
    x: Math.min(mapWidth - width, Math.max(0, view.x)),
    y: Math.min(mapHeight - height, Math.max(0, view.y)),
    width,
    height,
  };
}

/** Whether any frame reaches outside the view. Only then is there something to navigate to. */
export function contentOutsideView(model: MinimapModel): boolean {
  const view = model.viewportRect;
  if (view.width <= 0 || view.height <= 0) return true;
  return model.frameRects.some(
    ({ rect }) =>
      rect.x < view.x ||
      rect.y < view.y ||
      rect.x + rect.width > view.x + view.width ||
      rect.y + rect.height > view.y + view.height,
  );
}

/** World point a click at a map position goes to. */
export function minimapClickTarget(model: MinimapModel, mapX: number, mapY: number): { x: number; y: number } {
  let best: { distance: number; rect: MapRect } | null = null;
  for (const frame of model.frameRects) {
    if (frame.rect.width >= SNAP_BELOW || frame.rect.height >= SNAP_BELOW) continue;
    const distance = Math.hypot(
      mapX - (frame.rect.x + frame.rect.width / 2),
      mapY - (frame.rect.y + frame.rect.height / 2),
    );
    if (distance <= SNAP_RADIUS && (!best || distance < best.distance)) best = { distance, rect: frame.rect };
  }
  return best
    ? model.mapToWorld(best.rect.x + best.rect.width / 2, best.rect.y + best.rect.height / 2)
    : model.mapToWorld(mapX, mapY);
}
