// What the window "Arrange a width" reads from a document: its screens, the preview of the ticked changes and the
// order of the layers in the list. The rules that propose the changes are in `@layouthero/core`.
import {
  setOverrideValues,
  type ArrangeItem,
  type Document,
  type Node,
  type Operation,
  type Page,
  type UprightRect,
} from "@layouthero/core";
import type { WidthPicture } from "./widthPicture.ts";
import { screenRootId } from "./widthViews.ts";

/** The top frames of a page, in the order of the page. */
export function screensOf(page: Page): Node[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  return page.ordered_root_ids.map((id) => byId.get(id.value)).filter((node): node is Node => node?.kind === "frame" && node.visible);
}

/** The frame that is chosen or holds the selection, else the first one that is wider than `width`. */
export function defaultScreen(page: Page, selection: readonly string[], width: number): string | null {
  const screens = screensOf(page);
  const held = selection[0] ? screenRootId(page, selection[0]) : null;
  const chosen = screens.find((node) => node.id.value === held) ?? screens.find((node) => node.geometry.width > width) ?? screens[0];
  return chosen?.id.value ?? null;
}

/** The boxes that the rules ask for, as the canvas laid the screen out. */
export function boxesOf(picture: WidthPicture): ReadonlyMap<string, UprightRect> {
  if (picture.error !== undefined) throw new Error(picture.error);
  return new Map(picture.scene.nodes.map((node) => [node.id, { x: node.x, y: node.y, width: node.width, height: node.height }]));
}

/** The document with the ticked changes, for the picture "After". Every other layer is the same object. */
export function previewOf(document: Document, operations: readonly Operation[]): Document {
  const sets = new Map(operations.flatMap((op) => (op.kind === "SetWidthOverride" ? [[op.id.value, op] as const] : [])));
  if (sets.size === 0) return document;
  const pages = document.manifest.pages.map((page) => {
    if (!page.nodes.some((node) => sets.has(node.id.value))) return page;
    const nodes = page.nodes.map((node) => {
      const op = sets.get(node.id.value);
      if (!op) return node;
      const next: Node = { ...node };
      const overrides = setOverrideValues(node.width_overrides, op.range_ids, op.set);
      if (overrides) next.width_overrides = overrides;
      else delete next.width_overrides;
      return next;
    });
    return { ...page, nodes };
  });
  return { ...document, manifest: { ...document.manifest, pages } };
}

/** The place of every layer of a screen as the list of layers reads it: a layer, then what is in it. */
export function layerOrder(page: Page, rootId: string): Map<string, number> {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const order = new Map<string, number>();
  const pending = [rootId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    const node = byId.get(id);
    if (!node || order.has(id)) continue;
    order.set(id, order.size);
    for (let i = node.children.length - 1; i >= 0; i -= 1) pending.push(node.children[i]!.value);
  }
  return order;
}

/** The changes by layer, in the order of the layers. */
export function groupByLayer(items: readonly ArrangeItem[], order: ReadonlyMap<string, number>): { id: string; items: ArrangeItem[] }[] {
  const groups = new Map<string, ArrangeItem[]>();
  for (const item of items) {
    const list = groups.get(item.node_id.value) ?? [];
    list.push(item);
    groups.set(item.node_id.value, list);
  }
  return [...groups]
    .sort(([a], [b]) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map(([id, list]) => ({ id, items: list }));
}
