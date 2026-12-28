// Where an exported page begins. The canvas has no edges, but a browser cannot scroll left of or above the start of
// a page. A page with a layer there therefore begins at its leftmost and topmost layer, and all its layers move along.
import { centreOf, clipsContent, turnedBounds, turnedCorners, turnPoint, type Document, type Node, type Page, type UprightRect } from "@layouthero/core";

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

/**
 * The rectangles a layer paints outside its own box, as they stand before the layer is turned: the box widened by its
 * strokes, and the shape of each drop shadow. None for a layer that paints nothing out there.
 */
function outside(node: Node): UprightRect[] {
  const { x, y, width, height } = node.geometry;
  const reach: [number, number, number, number] = [0, 0, 0, 0];
  for (const stroke of node.surface?.strokes ?? []) {
    const wide = !stroke.visible || stroke.align === "inner" ? 0 : stroke.align === "outer" ? stroke.thickness : stroke.thickness / 2;
    (["left", "top", "right", "bottom"] as const).forEach((side, index) => {
      if (!stroke.sides || stroke.sides.includes(side)) reach[index] = Math.max(reach[index]!, wide);
    });
  }
  const [left, top, right, bottom] = reach;
  const rects = [{ x: x - left, y: y - top, width: width + left + right, height: height + top + bottom }];
  for (const shadow of node.surface?.shadows ?? []) {
    if (!shadow.visible || shadow.kind !== "outer") continue;
    const far = shadow.blur + shadow.spread;
    rects.push({ x: x + shadow.offset_x - far, y: y + shadow.offset_y - far, width: width + 2 * far, height: height + 2 * far });
  }
  return rects.filter((rect) => rect.x < x || rect.y < y || rect.x + rect.width > x + width || rect.y + rect.height > y + height);
}

/**
 * The room an exported page needs before its left and top edge for what its layers paint outside their boxes there:
 * a browser cannot scroll to what is left of or above the start of a page. Nothing for a page that reaches out nowhere,
 * and nothing for a page that is one frame: that is a screen or a website, which begins at the frame's edge.
 */
export function roomBefore(page: Page): { left: number; top: number } {
  const ids = new Set(page.ordered_root_ids.map((id) => id.value));
  const roots = page.nodes.filter((node) => ids.has(node.id.value) && everShown(node));
  if (roots.length === 1 && roots[0]!.kind === "frame") return { left: 0, top: 0 };
  const origin = pageOrigin(page);
  let left = 0;
  let top = 0;
  for (const node of roots) {
    const centre = centreOf(node.geometry);
    for (const rect of outside(node)) {
      // A turned layer turns what it paints outside with it, about the middle of its own box.
      for (const corner of turnedCorners(rect)) {
        const at = turnPoint(corner, centre, node.geometry.rotation);
        left = Math.max(left, origin.x - at.x);
        top = Math.max(top, origin.y - at.y);
      }
    }
  }
  return { left: Math.ceil(toUnit(left)), top: Math.ceil(toUnit(top)) };
}

/**
 * The frame of a one-frame page that is cut at its own edge. A frame at the corner of its page has nothing above or
 * left of it, so what it paints outside itself would show right of and below it only, in a window larger than the frame.
 * None where the frame stands away from the corner or does not clip. The page is given as it is exported.
 */
function cutAtItsEdge(page: Page): string | null {
  const ids = new Set(page.ordered_root_ids.map((id) => id.value));
  const roots = page.nodes.filter((node) => ids.has(node.id.value) && everShown(node));
  const [frame] = roots;
  if (roots.length !== 1 || !frame || !clipsContent(frame) || outside(frame).length === 0) return null;
  const { x, y, rotation } = frame.geometry;
  return x === 0 && y === 0 && rotation === 0 ? frame.id.value : null;
}

/** The layers of a document that are cut at their own edge, at most one for a page. */
export function framesCutAtTheirEdge(document: Document): ReadonlySet<string> {
  return new Set(document.manifest.pages.map(cutAtItsEdge).filter((id) => id !== null));
}

/** Where a layer of the page's own stands on the exported page. */
export function onPage(node: Node, origin: { x: number; y: number }): { x: number; y: number } {
  return { x: toUnit(node.geometry.x - origin.x), y: toUnit(node.geometry.y - origin.y) };
}

/**
 * A document that holds a part of the pages of `whole` under a look, its roots moved as those of `whole` are: a part
 * alone would begin elsewhere.
 */
export function lookFromPageOrigin(whole: Document, part: Document): Document {
  const origins = new Map(whole.manifest.pages.map((page) => [page.id.value, pageOrigin(page)]));
  const pages = part.manifest.pages.map((page) => {
    const origin = origins.get(page.id.value);
    if (!origin || (origin.x === 0 && origin.y === 0)) return page;
    const ids = new Set(page.ordered_root_ids.map((id) => id.value));
    return { ...page, nodes: page.nodes.map((node) => (ids.has(node.id.value) ? { ...node, geometry: { ...node.geometry, ...onPage(node, origin) } } : node)) };
  });
  return { ...part, manifest: { ...part.manifest, pages } };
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
