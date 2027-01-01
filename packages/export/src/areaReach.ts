// What reaches into an export area. A picture of one grows to keep shadows whole, and that room is for them:
// a layer of which nothing reaches into the area itself is not to appear there.
import { shadowExportBounds, stretchedSurface, turnedBounds, type Document, type Node } from "@layouthero/core";
import { expandInstances, pageLayerOf } from "./expandInstances";
import type { InkBox } from "./shadowBounds";

export type Size = { width: number; height: number };
type Box = { x: number; y: number; width: number; height: number };

/** The engine's miter limit (surface_path.rs): an outer stroke reaches this many widths past a sharp corner. */
const MITER_LIMIT = 4;

/**
 * How far the points of a drawn path, the handles of its curves included, leave a box of this size. They keep their
 * places when the box is resized, so a path can be drawn well outside it.
 */
function pathOverhang(node: Node, { width, height }: Size): number {
  const surface = node.surface && stretchedSurface(node.surface, width, height);
  let [x, y] = [0, 0];
  const take = (point: { x: number; y: number }) => {
    x = Math.max(x, -point.x, point.x - width);
    y = Math.max(y, -point.y, point.y - height);
  };
  for (const curve of surface?.curves ?? []) [curve.p0, curve.c1, curve.c2, curve.p1].forEach(take);
  surface?.network?.vertices.forEach(take);
  return Math.hypot(x, y); // In any direction, so that a turned layer is covered too.
}

/** How far the effects of one layer can reach past its box, in px of the page. */
export function ownReach(node: Node, size: Size): number {
  const margin = shadowExportBounds({ x: 0, y: 0, width: 0, height: 0 }, node.surface?.shadows ?? []);
  const shadow = Math.hypot(Math.max(-margin.x, margin.x + margin.width), Math.max(-margin.y, margin.y + margin.height));
  const stroke = MITER_LIMIT * Math.max(0, ...(node.surface?.strokes ?? []).map((item) => (item.visible ? item.thickness : 0)));
  // Letters may reach past the box of their text.
  const ranged = (node.width_overrides ?? []).map((entry) => entry.set.text?.font_size ?? 0);
  const letters = node.kind === "text" ? Math.max(node.text?.font_size ?? 16, ...ranged) : 0;
  // Blurs follow one another, so their reaches add up; a progressive one is widest at one of its two ends.
  const blurs = [node.surface?.blur, ...(node.surface?.more_blur ?? [])].reduce((sum, blur) => sum + (blur ? Math.max(blur.radius, blur.progressive?.start ?? 0) : 0), 0);
  return shadow + stroke + letters + blurs + pathOverhang(node, size);
}

/**
 * The layers of the page of which nothing reaches into the area: neither the layer with its shadows, strokes and
 * blurs, nor anything in it. A layer that shapes one that does (a mask or a boolean shape) stays.
 */
export function layersOutside(document: Document, scene: readonly (InkBox & { spill?: Box })[], area: Size): Set<string> {
  const nodes = document.manifest.pages[0]!.nodes;
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const layerOf = pageLayerOf(nodes);
  // What an instance holds has a node of its own only in the expanded document.
  const expanded = new Map(expandInstances(document).document.manifest.pages[0]!.nodes.map((node) => [node.id.value, node]));
  const reaching = new Set<string>();
  const keep = (id: string): void => {
    for (let at: string | undefined = id; at && !reaching.has(at); at = byId.get(at)?.parent_id?.value) reaching.add(at);
  };
  for (const item of scene) {
    // What is not painted reaches nowhere: a hidden layer, and what is in a grey box.
    if (item.painted === false) continue;
    const node = expanded.get(item.id);
    const reach = node ? ownReach(node, item) : 0;
    for (const found of [turnedBounds(item), ...(item.spill ? [item.spill] : [])]) {
      const x = found.x - reach;
      const y = found.y - reach;
      if (x < area.width && y < area.height && found.x + found.width + reach > 0 && found.y + found.height + reach > 0) keep(layerOf(item.id));
    }
  }
  for (let grew = true; grew; ) {
    const before = reaching.size;
    for (const node of nodes) {
      if (!reaching.has(node.id.value)) continue;
      const mask = node.surface?.mask?.mask_id;
      if (mask && byId.has(mask)) keep(mask);
      for (const id of node.surface?.boolean?.argument_ids ?? []) if (byId.has(id)) keep(id);
    }
    grew = reaching.size > before;
  }
  return new Set(nodes.map((node) => node.id.value).filter((id) => !reaching.has(id)));
}

/** The same page with these layers not to be seen. They keep their places, so the rest lies as it did. */
export function seeThrough(document: Document, ids: ReadonlySet<string>): Document {
  if (ids.size === 0) return document;
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map((node) => (ids.has(node.id.value) ? { ...node, opacity: 0 } : node)) }));
  return { ...document, manifest: { ...document.manifest, pages } };
}
