import type { Document, Node } from "@layouthero/core";

/** One layer that reads an asset: its own `asset_ref` or an image fill anywhere inside it. */
export interface AssetUsage {
  nodeId: string;
  nodeName: string;
  /** Page of the layer; null for a layer inside a component definition. */
  pageId: string | null;
  /** Page or component name. */
  container: string;
}

function refsIn(value: unknown, refs: Set<string>): void {
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "asset_ref" && typeof child === "string" && child) refs.add(child);
    else refsIn(child, refs);
  }
}

/** Layers of the document that use each asset, keyed by SHA-256. A layer counts once per asset. */
export function assetUsages(document: Document): ReadonlyMap<string, AssetUsage[]> {
  const usages = new Map<string, AssetUsage[]>();
  const add = (nodes: readonly Node[], pageId: string | null, container: string) => {
    for (const node of nodes) {
      const refs = new Set<string>();
      refsIn(node, refs);
      for (const sha of refs) {
        const list = usages.get(sha) ?? [];
        list.push({ nodeId: node.id.value, nodeName: node.name, pageId, container });
        usages.set(sha, list);
      }
    }
  };
  for (const page of document.manifest.pages) add(page.nodes, page.id.value, page.name);
  for (const component of document.components) add(component.nodes, null, component.name);
  return usages;
}
