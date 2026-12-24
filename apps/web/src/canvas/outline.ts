import type { Node, Page } from "@layouthero/core";
import { deepHitStack, type DeepHit } from "./deepSelect.ts";
import { selectionBlock } from "./selection.ts";
import { uprightPoint } from "./turnedBox.ts";
import type { SceneBox } from "./types.ts";

export interface OutlineShape {
  id: string;
  name: string;
  kind: Node["kind"];
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  cornerRadius: number;
}

function isNodeEffectivelyVisible(
  byId: ReadonlyMap<string, Node>,
  node: Node,
  cache: Map<string, boolean>,
): boolean {
  const cached = cache.get(node.id.value);
  if (cached !== undefined) return cached;
  const seen = new Set<string>();
  let current: Node | undefined = node;
  let visible = true;
  while (current) {
    if (seen.has(current.id.value)) break;
    seen.add(current.id.value);
    if (!current.visible) {
      visible = false;
      break;
    }
    current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
  }
  cache.set(node.id.value, visible);
  return visible;
}

/**
 * Collect unfilled wireframe shapes for visible (non-hidden) nodes in paint order.
 * Hidden layers and descendants of hidden parents are never emitted.
 */
export function collectOutlineShapes(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
): OutlineShape[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const visibleCache = new Map<string, boolean>();
  const shapes: OutlineShape[] = [];
  const visited = new Set<string>();

  const walk = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = byId.get(id);
    if (!node || !isNodeEffectivelyVisible(byId, node, visibleCache)) return;
    const box = sceneById.get(id) ?? node.geometry;
    if (
      Number.isFinite(box.x) &&
      Number.isFinite(box.y) &&
      Number.isFinite(box.width) &&
      Number.isFinite(box.height) &&
      box.width > 0 &&
      box.height > 0
    ) {
      const overrideRadius = typeof node.overrides.radius === "number" ? node.overrides.radius : 0;
      shapes.push({
        id,
        name: node.name,
        kind: node.kind,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        rotation: rotationOf(node, sceneById.get(id)),
        cornerRadius: Math.max(0, overrideRadius),
      });
    }
    for (const child of node.children) {
      walk(child.value);
    }
  };

  for (const root of page.ordered_root_ids) {
    walk(root.value);
  }
  return shapes;
}

function rotationOf(node: Node, box: SceneBox | undefined): number {
  const rotation = box ? box.rotation ?? 0 : node.geometry.rotation;
  return Number.isFinite(rotation) ? rotation : 0;
}

/**
 * Build hit-testing boxes for Outline mode: all visible (non-hidden) nodes participate
 * as outlines (`painted: true`), while hidden nodes stay strictly non-painted / hidden.
 */
export function buildOutlineSceneNodes(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
): SceneBox[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const visibleCache = new Map<string, boolean>();
  const out: SceneBox[] = [];

  for (const node of page.nodes) {
    const visible = isNodeEffectivelyVisible(byId, node, visibleCache);
    const sceneBox = sceneById.get(node.id.value);
    const source = sceneBox ?? node.geometry;
    out.push({
      id: node.id.value,
      kind: node.kind,
      x: source.x,
      y: source.y,
      width: source.width,
      height: source.height,
      rotation: rotationOf(node, sceneBox),
      painted: visible,
    });
  }
  return out;
}

export function isPointNearOutlineStroke(
  box: { x: number; y: number; width: number; height: number; kind?: string; rotation?: number },
  pointX: number,
  pointY: number,
  toleranceWorld: number,
): boolean {
  const { x: worldX, y: worldY } = uprightPoint(box, pointX, pointY);
  const tol = Math.max(0.5, toleranceWorld);
  if (box.width <= 0 || box.height <= 0) return false;

  if (box.kind === "ellipse") {
    const rx = box.width / 2;
    const ry = box.height / 2;
    const cx = box.x + rx;
    const cy = box.y + ry;
    const outerRx = rx + tol;
    const outerRy = ry + tol;
    const innerRx = Math.max(0, rx - tol);
    const innerRy = Math.max(0, ry - tol);
    const dx = worldX - cx;
    const dy = worldY - cy;
    const outsideOuter = (dx * dx) / (outerRx * outerRx) + (dy * dy) / (outerRy * outerRy) > 1;
    if (outsideOuter) return false;
    if (innerRx <= 0 || innerRy <= 0) return true;
    const insideInner = (dx * dx) / (innerRx * innerRx) + (dy * dy) / (innerRy * innerRy) < 1;
    return !insideInner;
  }

  const right = box.x + box.width;
  const bottom = box.y + box.height;
  if (
    worldX < box.x - tol ||
    worldX > right + tol ||
    worldY < box.y - tol ||
    worldY > bottom + tol
  ) {
    return false;
  }
  const nearLeft = Math.abs(worldX - box.x) <= tol;
  const nearRight = Math.abs(worldX - right) <= tol;
  const nearTop = Math.abs(worldY - box.y) <= tol;
  const nearBottom = Math.abs(worldY - bottom) <= tol;
  return nearLeft || nearRight || nearTop || nearBottom;
}

/**
 * In Outline mode, fills are transparent so clicking directly on an occluded layer's
 * wireframe border picks it on the first click even inside a covering layer's interior;
 * interior clicks fall back to normal paint-order selection and ED11 deep-select stack.
 */
export function pickOutlineStrokeHit(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  worldX: number,
  worldY: number,
  zoom: number,
): DeepHit | null {
  const outlineNodes = buildOutlineSceneNodes(page, sceneNodes);
  const stack = deepHitStack(page, outlineNodes, worldX, worldY);
  const boxById = new Map(outlineNodes.map((box) => [box.id, box]));
  const tol = Math.max(2, 6 / Math.max(zoom, 0.1));
  for (const hit of stack) {
    if (!hit.selectable) continue;
    const box = boxById.get(hit.id);
    if (box && isPointNearOutlineStroke(box, worldX, worldY, tol)) {
      return hit;
    }
  }
  // Fallback for cursors right on outer bottom/right stroke within tolerance
  const visibleShapes = collectOutlineShapes(page, sceneNodes);
  for (let i = visibleShapes.length - 1; i >= 0; i -= 1) {
    const shape = visibleShapes[i]!;
    if (!selectionBlock(page, shape.id).ok) continue;
    if (isPointNearOutlineStroke(shape, worldX, worldY, tol)) {
      return {
        id: shape.id,
        name: shape.name,
        kind: shape.kind,
        depth: 0,
        locked: false,
        blockedReason: null,
        selectable: true,
      };
    }
  }
  return null;
}
