// Where one can see a layer, and so press it: its box, turned as the picture shows it, without what the frames
// around it cut off.
import { clipsContent, type Node } from "@layouthero/core";
import type { ProjectedNode } from "@layouthero/renderer";

export interface TurnedBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees about the centre of the box. */
  rotation?: number;
}

/** The upright box around a turned one. */
export function uprightBox(at: TurnedBox): { x: number; y: number; width: number; height: number } {
  if (!at.rotation) return { x: at.x, y: at.y, width: at.width, height: at.height };
  const turn = (at.rotation * Math.PI) / 180;
  const width = Math.abs(at.width * Math.cos(turn)) + Math.abs(at.height * Math.sin(turn));
  const height = Math.abs(at.width * Math.sin(turn)) + Math.abs(at.height * Math.cos(turn));
  return { x: at.x + (at.width - width) / 2, y: at.y + (at.height - height) / 2, width, height };
}

/**
 * The part of a box that all the limits show, or `null` when they show none of it. A turned box that reaches past a
 * limit becomes the upright box of what is left.
 */
export function shownPart<T extends TurnedBox>(at: T, limits: readonly TurnedBox[]): T | null {
  const whole = uprightBox(at);
  let [left, top, right, bottom] = [whole.x, whole.y, whole.x + whole.width, whole.y + whole.height];
  for (const limit of limits.map(uprightBox)) {
    left = Math.max(left, limit.x);
    top = Math.max(top, limit.y);
    right = Math.min(right, limit.x + limit.width);
    bottom = Math.min(bottom, limit.y + limit.height);
  }
  if (right - left <= 0.01 || bottom - top <= 0.01) return null;
  const cut = [left - whole.x, top - whole.y, whole.x + whole.width - right, whole.y + whole.height - bottom].some((by) => by > 0.01);
  if (!cut) return at;
  const { rotation: _turned, ...upright } = at;
  return { ...upright, x: left, y: top, width: right - left, height: bottom - top } as T;
}

/** The boxes of the frames that cut off what reaches past them, around `node` on its page. */
export function cuttingFrames(nodes: ReadonlyMap<string, Node>, boxes: ReadonlyMap<string, ProjectedNode>, node: Node): ProjectedNode[] {
  const found: ProjectedNode[] = [];
  let parent = node.parent_id ? nodes.get(node.parent_id.value) : undefined;
  for (let depth = 0; parent && depth < 1000; depth += 1) {
    const box = clipsContent(parent) ? boxes.get(parent.id.value) : undefined;
    if (box) found.push(box);
    parent = parent.parent_id ? nodes.get(parent.parent_id.value) : undefined;
  }
  return found;
}
