import type { Document } from "@layouthero/core";

/**
 * Links that a deletion is about to leave pointing nowhere: links whose target is one of the
 * deleted layers (with their children), whose source stays, and whose target existed before.
 * Links that start at a deleted layer are not counted: they go with the layer. Links that
 * already led nowhere are not counted either. The document is the one *before* the deletion.
 */
export function linksMadeDangling(
  document: Document,
  pageId: string,
  deletedIds: readonly string[],
): { count: number; firstSourceId: string } | null {
  if (deletedIds.length === 0) return null;
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return null;
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  const gone = new Set<string>();
  const collect = (id: string) => {
    if (gone.has(id)) return;
    gone.add(id);
    byId.get(id)?.children.forEach((child) => collect(child.value));
  };
  deletedIds.forEach(collect);
  if (gone.size === 0) return null;
  let count = 0;
  let firstSourceId: string | null = null;
  for (const link of page.prototype?.links ?? []) {
    if (gone.has(link.source_node_id.value)) continue;
    if (!gone.has(link.target_frame_id.value)) continue;
    if (!byId.has(link.target_frame_id.value)) continue;
    count += 1;
    firstSourceId ??= link.source_node_id.value;
  }
  return count > 0 && firstSourceId !== null ? { count, firstSourceId } : null;
}
