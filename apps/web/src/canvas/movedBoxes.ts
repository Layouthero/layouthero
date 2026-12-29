import type { Node } from "@layouthero/core";
import type { Rect, SceneBox } from "./types.ts";

/** The chosen layers and the frames around them that the second picture puts elsewhere than the first, or null for none. */
export function movedBoxes(nodes: ReadonlyMap<string, Node>, chosen: readonly string[], rest: readonly SceneBox[], live: readonly SceneBox[]): ReadonlyMap<string, Rect> | null {
  const wanted = new Set<string>();
  for (const id of chosen) for (let next: string | undefined = id; next !== undefined && !wanted.has(next); next = nodes.get(next)?.parent_id?.value) wanted.add(next);
  if (wanted.size === 0) return null;
  const before = new Map<string, SceneBox>();
  for (const box of rest) if (wanted.has(box.id)) before.set(box.id, box);
  const moved = new Map<string, Rect>();
  for (const { id, x, y, width, height } of live) {
    if (!wanted.has(id)) continue;
    const at = before.get(id);
    if (!at || at.x !== x || at.y !== y || at.width !== width || at.height !== height) moved.set(id, { x, y, width, height });
  }
  return moved.size > 0 ? moved : null;
}
