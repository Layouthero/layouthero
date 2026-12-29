import type { Node } from "@layouthero/core";

/** Whether a layer stands inside an instance: any ancestor in the page's layers is an instance. */
export function insideInstance(pageNodes: readonly Node[], node: Node): boolean {
  const byId = new Map(pageNodes.map((item) => [item.id.value, item]));
  const seen = new Set<string>([node.id.value]);
  let parent = node.parent_id;
  while (parent && !seen.has(parent.value)) {
    seen.add(parent.value);
    const ancestor = byId.get(parent.value);
    if (!ancestor) return false;
    if (ancestor.kind === "instance") return true;
    parent = ancestor.parent_id;
  }
  return false;
}
