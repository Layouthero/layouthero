import type { Document } from "@layouthero/core";

/**
 * The links that go with a deletion: the ones that start at, open or change one of the deleted layers or their
 * children. Links the same step removes by name (`handled`) are told by whoever removes them. The document is
 * the one *before* the deletion. `firstSourceId` is the first layer that lost a link and stays.
 */
export function linksRemovedBy(
  document: Document,
  pageId: string,
  deletedIds: readonly string[],
  handled: ReadonlySet<string>,
): { count: number; firstSourceId: string | null } | null {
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
  const removed = (page.prototype?.links ?? []).filter((link) =>
    !handled.has(link.id.value) && [link.source_node_id, link.target_frame_id, link.variant_change?.instance_node_id].some((end) => end !== undefined && gone.has(end.value)));
  if (removed.length === 0) return null;
  const staying = removed.find((link) => !gone.has(link.source_node_id.value));
  return { count: removed.length, firstSourceId: staying?.source_node_id.value ?? null };
}
