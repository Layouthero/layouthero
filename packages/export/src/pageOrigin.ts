// Where an exported page begins. The canvas has no edges, but a browser cannot scroll left of or above the start of
// a page. A page with a layer there therefore begins at its leftmost and topmost layer, and all its layers move along.
import { turnedBounds, type Document, type Node, type Page } from "@layouthero/core";

/** Canvas px to the four decimals a position is written with. */
const toUnit = (value: number) => Number(value.toFixed(4));

/** A hidden layer takes no space, unless a range of widths shows it. */
const everShown = (node: Node) => node.visible || (node.width_overrides?.some((entry) => entry.set.visible === true) ?? false);

/** The canvas point at the top left corner of the exported page: 0,0, or a point left of or above it. */
export function pageOrigin(page: Page): { x: number; y: number } {
  const ids = new Set(page.ordered_root_ids.map((id) => id.value));
  const roots = page.nodes.filter((node) => ids.has(node.id.value) && everShown(node));
  if (!roots.some((root) => root.geometry.x < 0 || root.geometry.y < 0)) return { x: 0, y: 0 };
  // A turned layer reaches as far as its turned box.
  const boxes = roots.map((root) => turnedBounds(root.geometry));
  return { x: toUnit(Math.min(0, ...boxes.map((box) => box.x))), y: toUnit(Math.min(0, ...boxes.map((box) => box.y))) };
}

/** Where a layer of the page's own stands on the exported page. */
export function onPage(node: Node, origin: { x: number; y: number }): { x: number; y: number } {
  return { x: toUnit(node.geometry.x - origin.x), y: toUnit(node.geometry.y - origin.y) };
}

/** The document with each page's layers placed from that page's corner; the same document when no page has to move. */
export function fromPageOrigin(document: Document): Document {
  let moved = false;
  const pages = document.manifest.pages.map((page) => {
    const origin = pageOrigin(page);
    if (origin.x === 0 && origin.y === 0) return page;
    moved = true;
    const ids = new Set(page.ordered_root_ids.map((id) => id.value));
    return {
      ...page,
      nodes: page.nodes.map((node) => (ids.has(node.id.value) ? { ...node, geometry: { ...node.geometry, ...onPage(node, origin) } } : node)),
    };
  });
  return moved ? { ...document, manifest: { ...document.manifest, pages } } : document;
}
