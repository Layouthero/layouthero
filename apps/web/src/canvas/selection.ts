import { clipsContent, siblingDrawOrder } from "@layouthero/core";
import type { Node, Page } from "@layouthero/core";
import { getLocaleSnapshot, translate, type Locale, type MessageKey } from "../i18n/index.ts";
import { byId } from "./byId.ts";
import { unionBounds } from "./camera.ts";
import { hitShapeContains } from "./hitShape.ts";
import { boxShowsAt, rectInParent, turnedBounds, turnedCorners, uprightPoint } from "./turnedBox.ts";
import type { Rect, SceneBox } from "./types.ts";

export type SelectBlockReason =
  | "hidden"
  | "locked"
  | "hidden-ancestor"
  | "locked-ancestor"
  | "missing";

export type SelectBlock =
  | { ok: true }
  | { ok: false; reason: SelectBlockReason };

export function selectionBlock(page: Page, nodeId: string): SelectBlock {
  // The index is made once for the list of layers: callers ask this for each of thousands of chosen layers.
  return selectionBlockIn(byId(page.nodes), nodeId);
}

/**
 * [`selectionBlock`] over a node index the caller already built. Asking it for every node of a
 * page builds that index once instead of once per node (K07: O(n) instead of O(n^2) for the
 * layer tree's 500 rows).
 *
 * `throughHidden` asks about locks alone: the layer list selects and names a hidden layer too.
 */
export function selectionBlockIn(
  byId: ReadonlyMap<string, Page["nodes"][number]>,
  nodeId: string,
  throughHidden = false,
): SelectBlock {
  const node = byId.get(nodeId);
  if (!node) return { ok: false, reason: "missing" };
  if (!node.visible && !throughHidden) return { ok: false, reason: "hidden" };
  if (node.locked) return { ok: false, reason: "locked" };

  const seen = new Set<string>([nodeId]);
  let parent = node.parent_id;
  while (parent) {
    if (seen.has(parent.value)) break;
    seen.add(parent.value);
    const ancestor = byId.get(parent.value);
    if (!ancestor) return { ok: false, reason: "missing" };
    if (!ancestor.visible && !throughHidden) return { ok: false, reason: "hidden-ancestor" };
    if (ancestor.locked) return { ok: false, reason: "locked-ancestor" };
    parent = ancestor.parent_id;
  }
  return { ok: true };
}

const SELECTION_BLOCK_KEYS: Record<SelectBlockReason, MessageKey> = {
  hidden: "selection.block.hidden",
  locked: "selection.block.locked",
  "hidden-ancestor": "selection.block.hiddenAncestor",
  "locked-ancestor": "selection.block.lockedAncestor",
  missing: "selection.block.missing",
};

export function describeSelectionBlock(
  page: Page,
  nodeId: string,
  reason: SelectBlockReason,
  locale: Locale = getLocaleSnapshot(),
): string {
  const name = page.nodes.find((node) => node.id.value === nodeId)?.name ?? nodeId;
  return translate(locale, SELECTION_BLOCK_KEYS[reason], { name });
}

const STAYS_KEYS: Record<SelectBlockReason, MessageKey> = {
  hidden: "selection.stays.hidden",
  locked: "selection.stays.locked",
  "hidden-ancestor": "selection.stays.hiddenAncestor",
  "locked-ancestor": "selection.stays.lockedAncestor",
  missing: "selection.stays.missing",
};

/** Why a layer stays as it is, in a list where its name stands before. */
export function whyLayerStays(reason: SelectBlockReason, locale: Locale = getLocaleSnapshot()): string {
  return translate(locale, STAYS_KEYS[reason]);
}

/**
 * Document paint order: parent, then children, following root order. Inside an auto layout the
 * children draw by `stack_order`, then layer order turned round by `first_on_top`
 * (`siblingDrawOrder`); outside one they stay in layer order. The last id is on top.
 */
export function paintOrder(page: Page): string[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const order: string[] = [];
  const walk = (id: string) => {
    const node = byId.get(id);
    if (!node) return;
    order.push(id);
    const children = node.children.map((child) => byId.get(child.value)).filter((c): c is Node => c !== undefined);
    const draw = siblingDrawOrder(
      children,
      node.layout.kind !== "none" ? (node.layout.stacking as "first_on_top" | undefined) : undefined,
      node.layout.kind !== "none",
    );
    for (const index of draw) walk(children[index]!.id.value);
  };
  for (const root of page.ordered_root_ids) walk(root.value);
  return order;
}

export interface SelectHit {
  id: string | null;
  blockedId: string | null;
  reason: SelectBlockReason | null;
}

function ellipseContains(
  x: number,
  y: number,
  w: number,
  h: number,
  px: number,
  py: number,
): boolean {
  if (w <= 0 || h <= 0) return false;
  const rx = w * 0.5;
  const ry = h * 0.5;
  const nx = (px - (x + rx)) / rx;
  const ny = (py - (y + ry)) / ry;
  return nx * nx + ny * ny <= 1.0;
}

/** Whether the picture shows the layer's shape at a point: turned, with its round corners. */
export function sceneBoxContains(box: SceneBox, node: Page["nodes"][number] | undefined, x: number, y: number): boolean {
  if (box.hit) return hitShapeContains(box.hit, x, y);
  if ((box.kind ?? node?.kind) !== "ellipse") return boxShowsAt(node, box, x, y);
  const point = uprightPoint(box, x, y);
  return ellipseContains(box.x, box.y, box.width, box.height, point.x, point.y);
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function intersectRects(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/** Match renderer clipping while allowing locked hits to fall through. */
export function topmostSelectable(
  page: Page,
  sceneNodes: readonly SceneBox[],
  x: number,
  y: number,
): SelectHit {
  const byScene = new Map(sceneNodes.map((node) => [node.id, node]));
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const order = paintOrder(page);
  const clipped = new Set<string>();
  for (const id of order) {
    const parentId = byId.get(id)?.parent_id?.value;
    if (!parentId) continue;
    const parentBox = byScene.get(parentId);
    if (
      clipped.has(parentId) ||
      (clipsContent(byId.get(parentId)) && parentBox && !boxShowsAt(byId.get(parentId), parentBox, x, y))
    ) {
      clipped.add(id);
    }
  }
  let blockedId: string | null = null;
  let reason: SelectBlockReason | null = null;
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const id = order[index]!;
    const box = byScene.get(id);
    if (!box?.painted || clipped.has(id)) continue;
    if (!sceneBoxContains(box, byId.get(id), x, y)) continue;
    const block = selectionBlock(page, id);
    if (block.ok) return { id, blockedId, reason };
    if (!blockedId) {
      blockedId = id;
      reason = block.reason;
    }
  }
  return { id: null, blockedId, reason };
}

export type MarqueeMode = "intersect" | "contain";

interface Point {
  x: number;
  y: number;
}

function pointInsideRect(point: Point, rect: Rect): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function projectCorners(corners: readonly Point[], axis: Point): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const corner of corners) {
    const value = corner.x * axis.x + corner.y * axis.y;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { min, max };
}

function orientedBoxIntersectsRect(corners: readonly Point[], rect: Rect): boolean {
  const rectCorners: Point[] = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
  const edges = [
    { x: corners[1]!.x - corners[0]!.x, y: corners[1]!.y - corners[0]!.y },
    { x: corners[3]!.x - corners[0]!.x, y: corners[3]!.y - corners[0]!.y },
  ];
  const axes: Point[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -edges[0]!.y, y: edges[0]!.x },
    { x: -edges[1]!.y, y: edges[1]!.x },
  ];
  for (const axis of axes) {
    const length = Math.hypot(axis.x, axis.y);
    if (length === 0) continue;
    const normalized = { x: axis.x / length, y: axis.y / length };
    const a = projectCorners(corners, normalized);
    const b = projectCorners(rectCorners, normalized);
    if (a.max <= b.min || b.max <= a.min) return false;
  }
  return true;
}

function orientedBoxContainedInRect(corners: readonly Point[], rect: Rect): boolean {
  return corners.every((corner) => pointInsideRect(corner, rect));
}

function rectContainedIn(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/**
 * Select painted, unlocked layers under a marquee. `contain` requires the whole
 * layer inside the marquee; `intersect` accepts any crossing. Rotated layers
 * use oriented corners.
 */
export function marqueeSelectable(
  page: Page,
  sceneNodes: readonly SceneBox[],
  marquee: Rect,
  mode: MarqueeMode = "intersect",
): string[] {
  const byScene = new Map(sceneNodes.map((node) => [node.id, node]));
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const order = paintOrder(page);
  const clipByNode = new Map<string, Rect | null>();
  const hits: string[] = [];

  for (const id of order) {
    const node = byId.get(id);
    const parentId = node?.parent_id?.value;
    let activeClip: Rect | null = null;
    if (parentId) {
      const parentClip = clipByNode.get(parentId) ?? null;
      const parentNode = byId.get(parentId);
      const parentBox = byScene.get(parentId) ?? parentNode?.geometry ?? null;
      if (clipsContent(parentNode) && parentBox) {
        const bounds = turnedBounds(parentBox);
        activeClip = parentClip ? intersectRects(parentClip, bounds) : bounds;
      } else {
        activeClip = parentClip;
      }
      if (clipsContent(parentNode) && !activeClip) {
        clipByNode.set(id, { x: 0, y: 0, width: 0, height: 0 });
        continue;
      }
    }
    clipByNode.set(id, activeClip);

    const box = byScene.get(id);
    if (!box?.painted) continue;
    if (!selectionBlock(page, id).ok) continue;
    if ((box.rotation ?? 0) % 360 !== 0) {
      const corners = turnedCorners(box);
      if (activeClip && !orientedBoxIntersectsRect(corners, activeClip)) continue;
      const seen = activeClip ? intersectRects(marquee, activeClip) : marquee;
      if (mode === "contain" ? orientedBoxContainedInRect(corners, marquee) : seen && orientedBoxIntersectsRect(corners, seen)) {
        hits.push(id);
      }
      continue;
    }
    const effective = activeClip ? intersectRects(box, activeClip) : box;
    if (!effective) continue;
    if (mode === "contain" ? rectContainedIn(effective, marquee) : rectsIntersect(effective, marquee)) {
      hits.push(id);
    }
  }
  return hits;
}

export function boundsForPage(page: Page, sceneNodes: readonly SceneBox[] | null): Rect {
  const byNodeId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const visibleRoots = page.ordered_root_ids.filter((root) => byNodeId.get(root.value)?.visible !== false);
  const roots = visibleRoots.length > 0 ? visibleRoots : page.ordered_root_ids;
  const boxes: Rect[] = [];
  if (sceneNodes) {
    const byId = new Map(sceneNodes.map((node) => [node.id, node]));
    for (const root of roots) {
      const box = byId.get(root.value);
      if (box) boxes.push(turnedBounds(box));
    }
  }
  if (boxes.length === 0) {
    for (const root of roots) {
      const node = byNodeId.get(root.value);
      if (node) boxes.push(node.geometry);
    }
  }
  return unionBounds(boxes) ?? { x: 0, y: 0, width: 320, height: 240 };
}

export function worldToLocalRect(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  nodeId: string,
  worldRect: Rect,
): { rect: Rect; autoLayoutParent: string | null } {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const node = byId.get(nodeId);
  if (!node || !node.parent_id) {
    return { rect: worldRect, autoLayoutParent: null };
  }
  const parent = byId.get(node.parent_id.value);
  if (!parent) {
    return { rect: worldRect, autoLayoutParent: null };
  }
  const autoLayoutParent = parent.layout.kind !== "none" ? parent.layout.kind : null;
  const parentScene = sceneNodes?.find((item) => item.id === parent.id.value);
  const local = rectInParent(worldRect, parentScene ?? { x: parent.geometry.x, y: parent.geometry.y });
  return {
    rect: {
      x: Math.round(local.x * 1000) / 1000,
      y: Math.round(local.y * 1000) / 1000,
      width: worldRect.width,
      height: worldRect.height,
    },
    autoLayoutParent,
  };
}

/** Where a layer stands when there is no picture to ask: its own place and those of the frames around it, added up. */
export function placeWithoutPicture(byId: ReadonlyMap<string, Node>, id: string): Rect | null {
  const node = byId.get(id);
  if (!node) return null;
  let { x, y } = node.geometry;
  const seen = new Set([id]);
  let around = node.parent_id;
  while (around && !seen.has(around.value)) {
    seen.add(around.value);
    const parent = byId.get(around.value);
    if (!parent) break;
    x += parent.geometry.x;
    y += parent.geometry.y;
    around = parent.parent_id;
  }
  return { x, y, width: node.geometry.width, height: node.geometry.height };
}

export function boundsForIds(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  ids: readonly string[],
): Rect | null {
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const nodeById = new Map(page.nodes.map((node) => [node.id.value, node]));
  const boxes: Rect[] = [];
  for (const id of ids) {
    const sceneBox = sceneById.get(id);
    if (sceneBox) boxes.push(turnedBounds(sceneBox));
    else {
      const box = placeWithoutPicture(nodeById, id);
      if (box) boxes.push(box);
    }
  }
  return unionBounds(boxes);
}

export function toggleSelection(selection: readonly string[], id: string): string[] {
  return selection.includes(id) ? selection.filter((item) => item !== id) : [...selection, id];
}

/** The layers of a page that are in the selection, in page order. The selection is read into a set once. */
export function layersOfSelection(page: Page, selection: readonly string[]): Page["nodes"] {
  const chosen = new Set(selection);
  return page.nodes.filter((node) => chosen.has(node.id.value));
}

/** Selection ids with no selected ancestor. Deleting these covers the whole selection subtrees. */
export function topmostIds(page: Page, ids: readonly string[]): string[] {
  const selected = new Set(ids);
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  return ids.filter((id) => {
    let parent = byId.get(id)?.parent_id ?? null;
    while (parent) {
      if (selected.has(parent.value)) return false;
      parent = byId.get(parent.value)?.parent_id ?? null;
    }
    return true;
  });
}

/**
 * "Select all": every layer beside the selected ones, so that it stays inside the frame the user works in, and the
 * layers of the page when nothing is selected. Hidden and locked layers stay out.
 */
export function allBeside(page: Page, selection: readonly string[]): string[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const parents = new Set(selection.flatMap((id) => (byId.has(id) ? [byId.get(id)!.parent_id?.value ?? null] : [])));
  if (parents.size === 0) parents.add(null);
  return [...parents]
    .flatMap((id) => (id === null ? page.ordered_root_ids : (byId.get(id)?.children ?? [])))
    .map(({ value }) => value)
    .filter((id) => byId.get(id)?.visible && selectionBlockIn(byId, id).ok);
}
