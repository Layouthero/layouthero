// The two numbers a push tells: how many other instances change, and how many keep a value of their own.
// The Rust twin is `benchmarks/native/core/src/push_impact.rs`; both are held to `__fixtures__/push-cases.json`.
import { chosenComponentId, levelValues } from "./components";
import { componentSource } from "./componentSource";
import { componentsInUse } from "./library";
import { slotPlacement } from "./slots";
import type { Component, Document, Id, Node } from "./index";

/** One pushed value, as the count needs it. */
export interface ImpactTarget {
  componentId: string;
  /** The keys under which an instance of the component holds its own value of this. */
  ownKeys: readonly string[];
  /** Whether the component shows something else once the value is written. */
  differs: boolean;
}

/** `[changes, keeps its own]` */
type Count = [number, number];

/**
 * A place is an instance as it stands on a page: a page instance, or an instance layer of a component on the way down
 * from one. Every place counts once, whatever the number of values. The pushing instance with what it is made of, and
 * the layers on the canvas that are the source of a component written to or of the pushing instance, are not others.
 */
export function pushImpact(doc: Document, targets: readonly ImpactTarget[], pushingInstanceId: Id, ofSources: readonly Component[]): { changes: number; keepsOwn: number } {
  const components = componentsInUse(doc);
  const byId = new Map(components.map((component) => [component.id.value, component]));
  const wanted = new Map<string, ImpactTarget[]>();
  for (const target of targets) {
    const list = wanted.get(target.componentId);
    if (list) list.push(target);
    else wanted.set(target.componentId, [target]);
  }
  const skipped = new Set([pushingInstanceId.value]);
  for (const component of ofSources) {
    const source = componentSource(doc, component);
    if (!source) continue;
    const layers = new Map(source.page.nodes.map((node) => [node.id.value, node]));
    const stack = [source.root.id.value];
    while (stack.length > 0) {
      const id = stack.pop()!;
      skipped.add(id);
      for (const child of layers.get(id)?.children ?? []) stack.push(child.value);
    }
  }
  // Without values from outside and without content, a component counts the same wherever it stands.
  const plain = new Map<string, Count>();
  const open = new Set<string>();
  // How often a cycle was cut: a count made with a cut in it holds only where it was made.
  let cuts = 0;
  const visit = (component: Component, values: Record<string, unknown>, content: readonly Node[]): Count => {
    const id = component.id.value;
    const reusable = content.length === 0 && Object.keys(values).length === 0;
    const known = reusable ? plain.get(id) : undefined;
    if (known) return known;
    const count: Count = [0, 0];
    const here = wanted.get(id);
    if (here) {
      const own = (target: ImpactTarget) => target.ownKeys.some((key) => Object.prototype.hasOwnProperty.call(values, key));
      if (here.some((target) => target.differs && !own(target))) count[0] = 1;
      if (here.some(own)) count[1] = 1;
    }
    // A component that stands inside itself is counted once.
    open.add(id);
    const before = cuts;
    const hidden = slotPlacement(component, content).hidden;
    const inside = new Map(component.nodes.map((node) => [node.id.value, node]));
    for (const layer of component.nodes) {
      if (layer.kind !== "instance" || hidden.has(layer.id.value)) continue;
      const next = byId.get(chosenComponentId(component, layer, values, components) ?? "");
      if (!next) continue;
      if (open.has(next.id.value)) {
        cuts += 1;
        continue;
      }
      const below = visit(next, levelValues(layer, values), layer.children.flatMap(({ value }) => inside.get(value) ?? []));
      count[0] += below[0];
      count[1] += below[1];
    }
    open.delete(id);
    if (reusable && cuts === before) plain.set(id, count);
    return count;
  };
  let changes = 0;
  let keepsOwn = 0;
  for (const page of doc.manifest.pages) {
    const layers = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const node of page.nodes) {
      if (node.kind !== "instance" || !node.component_ref || skipped.has(node.id.value)) continue;
      const component = byId.get(node.component_ref.value);
      if (!component) continue;
      const count = visit(component, node.overrides, node.children.flatMap(({ value }) => layers.get(value) ?? []));
      changes += count[0];
      keepsOwn += count[1];
    }
  }
  return { changes, keepsOwn };
}
