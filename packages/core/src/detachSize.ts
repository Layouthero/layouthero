// How many layers "Detach with everything inside" would make of an instance, before anything is changed (C029).
// The Rust twin is `benchmarks/native/core/src/detach_size.rs`.
import { chosenComponentId, levelValues } from "./components";
import type { Component, Node } from "./index";
import { slotPlacement } from "./slots";

/** The engine's limit of layers one instance expands to. */
export const MAX_DETACHED_LAYERS = 10_000;

/**
 * The layers under `root` of a page, itself included, once it and every instance inside is detached. `layers` are the
 * layers of its page by id. The count stops growing where it is past the limit.
 */
export function detachedLayerCount(components: readonly Component[], layers: ReadonlyMap<string, Node>, root: Node): number {
  const byId = new Map(components.map((component) => [component.id.value, component]));
  const plain = new Map<string, number>();
  const open = new Set<string>();
  /** The layers a component brings, without content from a page. */
  const ofComponent = (component: Component, values: Record<string, unknown>, content: readonly Node[]): number => {
    const id = component.id.value;
    const reusable = content.length === 0 && Object.keys(values).length === 0;
    const known = reusable ? plain.get(id) : undefined;
    if (known !== undefined) return known;
    open.add(id);
    const hidden = slotPlacement(component, content).hidden;
    const inside = new Map(component.nodes.map((node) => [node.id.value, node]));
    let count = 0;
    for (const layer of component.nodes) {
      if (hidden.has(layer.id.value)) continue;
      const nested = layer.kind === "instance" && layer.id.value !== component.root_node_id.value;
      const next = nested ? byId.get(chosenComponentId(component, layer, values, components) ?? "") : undefined;
      count += next && !open.has(next.id.value)
        ? ofComponent(next, levelValues(layer, values), layer.children.flatMap(({ value }) => inside.get(value) ?? []))
        : 1;
      if (count > MAX_DETACHED_LAYERS) break;
    }
    open.delete(id);
    if (reusable) plain.set(id, count);
    return count;
  };
  let total = 0;
  const stack = [root];
  while (stack.length > 0 && total <= MAX_DETACHED_LAYERS) {
    const node = stack.pop()!;
    const content = node.children.flatMap(({ value }) => layers.get(value) ?? []);
    const component = node.kind === "instance" ? byId.get(node.component_ref?.value ?? "") : undefined;
    total += component ? ofComponent(component, node.overrides, content) : 1;
    stack.push(...content);
  }
  return total;
}
