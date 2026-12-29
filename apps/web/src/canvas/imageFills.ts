import { imagePaints, instanceValueUses, overrideProperty, type Document, type Node, type Page, documentInUse } from "@layouthero/core";
import type { SceneBox } from "./types.ts";

/** One visible image fill on a node, with the node's projected box (D06). */
export interface ImageFillRef {
  nodeId: string;
  name: string;
  sha256: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function nodeIsVisible(node: Node, byId: ReadonlyMap<string, Node>): boolean {
  const seen = new Set<string>();
  let current: Node | undefined = node;
  while (current) {
    if (seen.has(current.id.value)) break;
    seen.add(current.id.value);
    if (!current.visible) return false;
    current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
  }
  return true;
}

/** Asset refs of every non-broken image fill in the document, pages and component sources. */
export function documentImageFillAssets(document: Document): Set<string> {
  const refs = new Set<string>();
  /** An instance or a variant may paint a layer with a picture nothing else has, straight or by a saved style. */
  const given = (values: Record<string, unknown>): void => {
    const uses = instanceValueUses(Object.fromEntries(Object.entries(values).filter(([key]) => overrideProperty(key) !== "asset_ref")));
    for (const ref of uses.assets) refs.add(ref);
    for (const id of uses.styles) {
      const style = document.styles?.find((item) => item.id.value === id);
      if (style) for (const paint of imagePaints(style)) if (paint.status !== "broken" && paint.asset_ref) refs.add(paint.asset_ref);
    }
  };
  const scan = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      for (const paint of imagePaints(node.surface)) {
        if (paint.status !== "broken" && paint.asset_ref) refs.add(paint.asset_ref);
      }
      if (node.kind === "instance") given(node.overrides);
    }
  };
  for (const page of document.manifest.pages) scan(page.nodes);
  // Instances show the components of a pinned library release, which may paint with other images.
  for (const component of [...document.components, ...documentInUse(document).components]) {
    scan(component.nodes);
    for (const variant of component.variants ?? []) given(variant.properties);
  }
  return refs;
}

/**
 * Visible, non-broken image fills on a page. Broken fills are skipped: the inspector already
 * shows their repair state and the renderer does not paint them.
 */
export function collectImageFills(page: Page, sceneNodes: readonly SceneBox[] | null): ImageFillRef[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const out: ImageFillRef[] = [];
  for (const node of page.nodes) {
    // Pictures of fill layers, and of strokes painted with one.
    const paints = [
      ...(node.surface?.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0).map((fill) => fill.paint),
      ...(node.surface?.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0).flatMap((stroke) => stroke.paint ?? []),
    ];
    if (paints.length === 0 || !nodeIsVisible(node, byId)) continue;
    const seen = new Set<string>();
    for (const paint of paints) {
      if (paint.kind !== "image" || paint.status === "broken" || !paint.asset_ref) continue;
      if (seen.has(paint.asset_ref)) continue;
      seen.add(paint.asset_ref);
      const box = sceneById.get(node.id.value) ?? node.geometry;
      out.push({
        nodeId: node.id.value,
        name: node.name,
        sha256: paint.asset_ref,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      });
    }
  }
  return out;
}
