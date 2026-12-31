// A file written before removing a layer took its links with it: the layer is gone, its links are not.
import type { Document } from "./index";

export function withoutLayer(document: Document, id: string): Document {
  const copy = structuredClone(document);
  for (const page of copy.manifest.pages) {
    const gone = new Set([id]);
    for (const node of page.nodes) if (node.parent_id && gone.has(node.parent_id.value)) gone.add(node.id.value);
    page.nodes = page.nodes.filter((node) => !gone.has(node.id.value));
    for (const node of page.nodes) node.children = node.children.filter((child) => !gone.has(child.value));
    page.ordered_root_ids = page.ordered_root_ids.filter((root) => !gone.has(root.value));
  }
  return copy;
}
