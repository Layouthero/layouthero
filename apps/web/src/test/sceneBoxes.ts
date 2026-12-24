import type { Node } from "@layouthero/core";
import type { SceneBox } from "../canvas/types.ts";

/** Boxes on the page for layers without a turn; a row puts its layers side by side. */
export function boxesOf(nodes: readonly Node[]): SceneBox[] {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const at = new Map<string, SceneBox>();
  const put = (id: string, x: number, y: number) => {
    const node = byId.get(id)!;
    const { width, height, rotation } = node.geometry;
    at.set(id, { id, kind: node.kind, x, y, width, height, ...(rotation ? { rotation } : {}) } as SceneBox);
    let next = x + 10;
    for (const { value } of node.children) {
      const child = byId.get(value)!;
      if (node.layout.kind === "row" && !child.placement) {
        put(value, next, y + 10);
        next += child.geometry.width + 10;
      } else {
        const offset = child.placement && child.placement.x.kind === "end" ? width - child.geometry.width - child.placement.x.offset : child.geometry.x;
        put(value, x + offset, y + child.geometry.y);
      }
    }
  };
  for (const node of nodes) if (!node.parent_id) put(node.id.value, node.geometry.x, node.geometry.y);
  return nodes.map((node) => at.get(node.id.value)!);
}
