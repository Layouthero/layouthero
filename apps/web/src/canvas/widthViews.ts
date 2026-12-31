// M2-05.01: the design shown at another width. Everything here derives a throw-away copy of one
// screen for the renderer; the user's document is never written and the camera never moves.
import type { BreakpointRange, Document, Node, Page } from "@layouthero/core";

export const SYNC_WIDTHS = [390, 768, 1440] as const;
const PRESETS = [390, 768, 1440, 320] as const;
export const MAX_VIEW_EDGE = 4096;

/** A width inside the half-open range [min, max): a common device width when one fits. */
export function widthForRange(range: Pick<BreakpointRange, "min_width" | "max_width">): number {
  const max = range.max_width ?? Number.POSITIVE_INFINITY;
  const preset = PRESETS.find((w) => w >= range.min_width && w < max);
  const width = preset ?? (range.min_width >= 1 ? range.min_width : Math.max(1, Math.ceil(max) - 1));
  return Math.min(width, MAX_VIEW_EDGE);
}

/** The root frame that holds `nodeId`, else the first root frame of the page. */
export function screenRootId(page: Page, nodeId: string | undefined): string | null {
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  let current = nodeId ? byId.get(nodeId) : undefined;
  for (let i = 0; current?.parent_id && i < page.nodes.length; i++) current = byId.get(current.parent_id.value);
  if (current) return current.id.value;
  const roots = page.ordered_root_ids.map((id) => byId.get(id.value)).filter((n): n is Node => Boolean(n));
  return (roots.find((n) => n.kind === "frame") ?? roots[0])?.id.value ?? null;
}

/**
 * A one-screen copy of the page with the root frame `width` wide at 0,0. The engine picks the width
 * range from the root's width, so this shows what the design does at that width.
 */
export function widthViewDocument(document: Document, pageId: string, rootId: string, width: number): Document | null {
  const page = document.manifest.pages.find((p) => p.id.value === pageId);
  if (!page) return null;
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  if (!byId.has(rootId)) return null;
  const nodes: Node[] = [];
  const pending = [rootId];
  const seen = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    const node = byId.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    const { layout_grids: _lg, baseline_grid: _bg, guides: _g, ...clean } = node;
    nodes.push(
      id === rootId
        // In a group it is the screen of this picture all the same: what holds it is not in the copy.
        ? { ...clean, parent_id: null, size_mode: ["fixed", node.size_mode[1]], geometry: { ...node.geometry, x: 0, y: 0, width } }
        : clean,
    );
    pending.push(...node.children.map((child) => child.value));
  }
  const { sections: _s, export_areas: _ea, guides: _pg, prototype: _pr, ...rest } = page;
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: [{ ...rest, ordered_root_ids: [byId.get(rootId)!.id], nodes }],
    },
  };
}
