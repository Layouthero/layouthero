// V5-F11: "Show only selection". A view of the open page: nothing here is stored, exported or played.

import type { Node, Page } from "@layouthero/core";

export interface Focus {
  pageId: string;
  /** The layers that were chosen when the view began. */
  chosen: readonly string[];
  /**
   * Where the hidden part begins: top layers, and layers beside those on the way to a chosen one. A layer made later
   * is not named here, so it is shown.
   */
  outside: readonly string[];
}

const index = (page: Page) => new Map(page.nodes.map((node) => [node.id.value, node]));

/** `ids` and everything in them. */
function withDescendants(byId: ReadonlyMap<string, Node>, ids: Iterable<string>): Set<string> {
  const all = new Set<string>();
  const waiting = [...ids];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    const node = byId.get(id);
    if (!node || all.has(id)) continue;
    all.add(id);
    for (const child of node.children) waiting.push(child.value);
  }
  return all;
}

/** The view that shows `ids`; null when there is nothing to show or nothing else to hide. */
export function enterFocus(page: Page, ids: readonly string[]): Focus | null {
  const byId = index(page);
  const chosen = [...new Set(ids)].filter((id) => byId.has(id));
  if (chosen.length === 0) return null;
  const inside = withDescendants(byId, chosen);
  const frames = new Set<string>();
  for (const id of chosen) {
    for (let parent = byId.get(id)!.parent_id?.value; parent !== undefined && !frames.has(parent); parent = byId.get(parent)?.parent_id?.value) {
      frames.add(parent);
    }
  }
  const shown = (id: string) => inside.has(id) || frames.has(id);
  // A mask of a layer that is shown keeps its effect.
  const masks = new Set<string>();
  for (const node of page.nodes) {
    if (shown(node.id.value) && node.surface?.mask) masks.add(node.surface.mask.mask_id);
  }
  const hides = (id: string) => !shown(id) && !masks.has(id);
  const outside = page.ordered_root_ids.map((id) => id.value).filter(hides);
  for (const id of frames) {
    if (inside.has(id)) continue;
    for (const child of byId.get(id)?.children ?? []) if (hides(child.value)) outside.push(child.value);
  }
  return outside.length > 0 ? { pageId: page.id.value, chosen, outside } : null;
}

/** Whether the view still has something to show on this page. */
export function focusStands(page: Page, focus: Focus): boolean {
  if (page.id.value !== focus.pageId) return false;
  const byId = index(page);
  return focus.chosen.some((id) => byId.has(id));
}

/** Every layer of the page that the view does not show. */
export function hiddenInFocus(page: Page, focus: Focus): ReadonlySet<string> {
  return withDescendants(index(page), focus.outside);
}

/**
 * The copy of the page the canvas draws. A hidden top layer is not drawn. A layer hidden inside a frame keeps its
 * room, so that the others of an auto layout stay where they are.
 */
export function focusPage(page: Page, focus: Focus): Page {
  const outside = new Set(focus.outside);
  return {
    ...page,
    nodes: page.nodes.map((node) =>
      !outside.has(node.id.value) ? node : node.parent_id ? { ...node, opacity: 0 } : { ...node, visible: false }),
  };
}
