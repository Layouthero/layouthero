import { canonicalJson, type Document, type Node } from "@layouthero/core";

export interface LayerDifference {
  id: string;
  name: string;
  change: "added" | "removed" | "changed";
  /** Document field names that differ, for "changed". */
  fields: string[];
}

function layers(document: Document): Map<string, Node> {
  const map = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) map.set(node.id.value, node);
  for (const component of document.components) for (const node of component.nodes) map.set(node.id.value, node);
  return map;
}

/** What differs between two documents, per layer. */
export function layerDifferences(before: Document, after: Document): LayerDifference[] {
  const from = layers(before);
  const to = layers(after);
  const out: LayerDifference[] = [];
  for (const [id, node] of to) {
    const old = from.get(id);
    if (!old) {
      out.push({ id, name: node.name, change: "added", fields: [] });
      continue;
    }
    const a = old as unknown as Record<string, unknown>;
    const b = node as unknown as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((key) => canonicalJson(a[key] ?? null) !== canonicalJson(b[key] ?? null))
      .sort();
    if (fields.length > 0) out.push({ id, name: node.name, change: "changed", fields });
  }
  for (const [id, node] of from) {
    if (!to.has(id)) out.push({ id, name: node.name, change: "removed", fields: [] });
  }
  return out;
}
