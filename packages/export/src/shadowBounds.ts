// What outer shadows cover, for a picture that is to keep them whole.
import { centreOf, clipsContent, shadowExportBounds, turnedBounds, turnPoint, type Node, type ShadowEffect } from "@layouthero/core";

/** A laid-out layer: its upright box and its turn. */
export interface InkBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  painted?: boolean;
}

/** What a layer and its shadows cover in the raster; a turned layer turns its shadows along. */
function shadowInk(box: InkBox, shadows: readonly ShadowEffect[]): { x: number; y: number; width: number; height: number } {
  const ink = shadowExportBounds({ x: box.x, y: box.y, width: box.width, height: box.height }, shadows);
  if (!box.rotation) return ink;
  const centre = centreOf(box);
  const inkCentre = turnPoint(centreOf(ink), centre, box.rotation);
  return turnedBounds({ ...ink, x: inkCentre.x - ink.width / 2, y: inkCentre.y - ink.height / 2, rotation: box.rotation });
}

/** The part of a layer and its shadows that its parent frames let through. */
export function drawnInk(box: InkBox, node: Node, shadows: readonly ShadowEffect[], byId: ReadonlyMap<string, Node>, boxes: ReadonlyMap<string, InkBox>) {
  const ink = shadowInk(box, shadows);
  let [left, top, right, bottom] = [ink.x, ink.y, ink.x + ink.width, ink.y + ink.height];
  for (let parent = node.parent_id; parent; parent = byId.get(parent.value)?.parent_id ?? null) {
    const parentBox = clipsContent(byId.get(parent.value)) ? boxes.get(parent.value) : undefined;
    if (!parentBox) continue;
    const frame = turnedBounds(parentBox);
    left = Math.max(left, frame.x);
    top = Math.max(top, frame.y);
    right = Math.min(right, frame.x + frame.width);
    bottom = Math.min(bottom, frame.y + frame.height);
  }
  return { left, top, right, bottom };
}

/**
 * ED25: raster rect that also holds the outer shadows of everything the area holds completely.
 * A layer the area cuts is cropped on purpose, so its shadow does not grow the PNG. A shadow that a
 * parent frame clips is not drawn past that frame, so it does not grow the PNG either.
 */
export function shadowGrownRect(
  size: { width: number; height: number },
  derivedNodes: readonly Node[],
  scene: readonly InkBox[],
): { x: number; y: number; width: number; height: number } {
  const byId = new Map(derivedNodes.map((node) => [node.id.value, node]));
  const boxes = new Map(scene.map((box) => [box.id, box]));
  let left = 0;
  let top = 0;
  let right = size.width;
  let bottom = size.height;
  for (const box of scene) {
    const node = byId.get(box.id);
    const shadows = (node?.surface?.shadows ?? []).filter((shadow) => shadow.visible && shadow.kind === "outer");
    if (!node || shadows.length === 0 || box.painted === false) continue;
    const own = turnedBounds(box);
    if (own.x < -0.5 || own.y < -0.5 || own.x + own.width > size.width + 0.5 || own.y + own.height > size.height + 0.5) {
      continue;
    }
    const ink = drawnInk(box, node, shadows, byId, boxes);
    left = Math.min(left, Math.floor(ink.left));
    top = Math.min(top, Math.floor(ink.top));
    right = Math.max(right, Math.ceil(ink.right));
    bottom = Math.max(bottom, Math.ceil(ink.bottom));
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
