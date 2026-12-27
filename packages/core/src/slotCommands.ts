// V5-F10 (0.3.5): what commands do about slots. Mirrors `slot_commands.rs`.
import { resolveInstance, slotComponent, validateSlotInsertion } from "./components";
import { componentsInUse } from "./library";
import { followSlots, frameOffset, hasSlotIds, layerNames, noSlotFor, planSlotContent, slotAddProblem, slotIndexOf, slotKey, type SlotProblem, type SlotRekey } from "./slots";
import type { Component, Document, Id, Node, Page } from "./index";

const setSlot = (node: Node, slot: string | undefined): void => {
  if (slot === undefined) delete node.slot;
  else node.slot = slot;
};

/** Writes the changes of `slot` that a change of component or slots asks for. */
export function applySlotKeys(keys: readonly SlotRekey[]): void {
  for (const [layer, slot] of keys) setSlot(layer, slot);
}

/**
 * A layer goes into an instance, or from one of its slots to another: it gets its `slot`, and new content has to
 * fit. `stays` is content that is not new: what comes with a copy of its instance, or a change of order in its slot.
 * Returns why it cannot, or null; `added` is changed only when it can.
 */
export function placeInSlot(
  document: Document,
  instance: Node,
  existing: readonly Node[],
  added: Node,
  asked: string | undefined,
  stays: boolean,
): string | null {
  const component = instance.component_ref ? slotComponent(document, instance.component_ref.value) : undefined;
  if (!component) return null;
  const slots = component.slots ?? [];
  const unknown = () => {
    const named = slots.flatMap((slot) => (slot.id === undefined ? [] : [`'${slot.name}' (${slot.id})`]));
    return `component '${component.name}' has no slot '${asked}'${named.length > 0 ? `; it has ${named.join(", ")}` : ""}`;
  };
  if (!hasSlotIds(component)) {
    if (asked !== undefined && !stays) return unknown();
    const fits = validateSlotInsertion(document, instance, existing, [added]);
    if (!fits.ok) return fits.error;
    delete added.slot;
    return null;
  }
  if (stays) return null;
  if (asked !== undefined && !slots.some((slot) => slot.id === asked)) return unknown();
  const candidate: Node = { ...added };
  setSlot(candidate, slotKey(slots, slotIndexOf(slots, asked)));
  const fits = validateSlotInsertion(document, instance, existing, [candidate]);
  if (!fits.ok) return fits.error;
  setSlot(added, candidate.slot);
  return null;
}

/** The reason `placeInSlot` refused `added`, in parts, for the details of the error; empty when it has no part to name. */
export function slotRefusalDetails(document: Document, instance: Node, existing: readonly Node[], added: Node, asked: string | undefined): { slot_problem?: SlotProblem } {
  const component = instance.component_ref ? slotComponent(document, instance.component_ref.value) : undefined;
  if (!component) return {};
  const slots = component.slots ?? [];
  if (slots.length === 0) return { slot_problem: noSlotFor(component, [added]) };
  const at = hasSlotIds(component) ? slotIndexOf(slots, asked) : 0;
  const held = existing.filter((layer) => !hasSlotIds(component) || slotIndexOf(slots, layer.slot) === at);
  const problem = slotAddProblem(slots[at]!, held, added, document.components);
  return problem ? { slot_problem: problem } : {};
}

/** Whether moving `node` within its instance changes only its place among the content of its slot. */
export function sameSlotOf(document: Document, instance: Node, node: Node, asked: string): boolean {
  const slots = (instance.component_ref && slotComponent(document, instance.component_ref.value)?.slots) || [];
  return slots.some((slot) => slot.id === asked) && slotIndexOf(slots, node.slot) === slotIndexOf(slots, asked);
}

/**
 * Runs `change`, which changes which components are drawn, and takes the content of the instances on the pages
 * along: each layer goes to the slot that stands for its own. Returns the layers that say another slot now.
 */
export function followingSlots(document: Document, change: () => void): Id[] {
  const drawn = new Map<string, Component | undefined>();
  const filled = document.manifest.pages.flatMap((page) => {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    return page.nodes.flatMap((instance) => {
      const ref = instance.component_ref?.value;
      if (instance.kind !== "instance" || ref === undefined || instance.children.length === 0) return [];
      if (!drawn.has(ref)) drawn.set(ref, slotComponent(document, ref));
      return [{ ref, content: instance.children.flatMap((child) => byId.get(child.value) ?? []) }];
    });
  });
  change();
  const after = new Map<string, Component | undefined>();
  const changed: Id[] = [];
  for (const { ref, content } of filled) {
    if (!after.has(ref)) after.set(ref, slotComponent(document, ref));
    const [from, to] = [drawn.get(ref), after.get(ref)];
    if (!from || !to) continue;
    const keys = followSlots(from, to, content);
    applySlotKeys(keys);
    changed.push(...keys.map(([layer]) => ({ value: layer.id.value })));
  }
  return changed;
}

/** Where the layers of one instance are: a page, or a component. */
export interface SlotHolder {
  page: Page | null;
  nodes: Node[];
}

interface SettlePlace {
  holder: SlotHolder;
  instance: Node;
  gone: ReturnType<typeof planSlotContent>["gone"];
  moved: Node[];
  keys: SlotRekey[];
}

export type SlotSettle =
  | { ok: true; places: SettlePlace[] }
  | { ok: false; message: string; details: Record<string, unknown> };

/**
 * What a change of a component from `before` to the component now in `document` does to the content of its
 * instances. Under a pin that draws the release, the content belongs to the release and is left alone.
 */
export function planSlotSettle(document: Document, before: Component, confirmed: boolean, keep: boolean): SlotSettle {
  const places: SettlePlace[] = [];
  const after = document.components.find((item) => item.id.value === before.id.value);
  if (!after || componentsInUse(document).find((item) => item.id.value === before.id.value) !== after) return { ok: true, places };
  const holders: SlotHolder[] = [
    ...document.manifest.pages.map((page) => ({ page, nodes: page.nodes })),
    ...document.components.map((component) => ({ page: null, nodes: component.nodes })),
  ];
  for (const holder of holders) {
    let byId: Map<string, Node> | undefined;
    for (const instance of holder.nodes) {
      if (instance.kind !== "instance" || instance.component_ref?.value !== before.id.value || instance.children.length === 0) continue;
      byId ??= new Map(holder.nodes.map((node) => [node.id.value, node]));
      const content = instance.children.flatMap((child) => byId!.get(child.value) ?? []);
      const plan = planSlotContent(before, after, content);
      if (plan.gone.length + plan.moved.length + plan.keys.length > 0) places.push({ holder, instance, ...plan });
    }
  }
  if (confirmed) return { ok: true, places };
  const parts: string[] = [];
  const listed: Array<{ instance_id: string; name: string; change: "removed" | "moved"; slot?: string; layers: string[] }> = [];
  for (const { instance, gone, moved } of places) {
    for (const { slot, layers } of keep ? [] : gone) {
      parts.push(`'${instance.name}' loses ${layerNames(layers)} in slot '${slot.name}'`);
      listed.push({ instance_id: instance.id.value, name: instance.name, change: "removed", slot: slot.name, layers: layers.map((layer) => layer.id.value) });
    }
    if (moved.length > 0) {
      parts.push(`in '${instance.name}' ${layerNames(moved)} move into the slot frame`);
      listed.push({ instance_id: instance.id.value, name: instance.name, change: "moved", layers: moved.map((layer) => layer.id.value) });
    }
  }
  if (parts.length === 0) return { ok: true, places };
  return {
    ok: false,
    message: `Changing the slots of '${after.name}' changes what is in its instances: ${parts.join("; ")}; confirm to go on`,
    details: { componentId: before.id.value, slot_content: listed },
  };
}

/** Whether the instance drew the layer `id` of its component: neither it nor a layer around it was hidden. */
function drawnIn(document: Document, before: Component, instance: Node): (id: string) => boolean {
  const components = document.components.map((item) => (item.id.value === before.id.value ? before : item));
  const drawn = resolveInstance({ ...document, components }, instance).resolved_nodes;
  const byId = new Map(drawn.map((item) => [item.template_node_id.value, item.node]));
  return (id) => {
    const seen = new Set<string>();
    for (let node = byId.get(id); node && !seen.has(node.id.value); node = byId.get(node.parent_id?.value ?? "")) {
      if (!node.visible) return false;
      seen.add(node.id.value);
    }
    return true;
  };
}

/** A layer that leaves an instance stays as hidden, and as private, as the instance had it. */
function keepConcealed(layer: Node, instance: Node, drawn: boolean): void {
  const variable = instance.token_bindings?.visible;
  const own = layer.token_bindings?.visible;
  // Where the two say different variables, or nothing was drawn, hidden is the answer that shows nothing new.
  if (!instance.visible || !drawn || (variable && own && own.value !== variable.value)) {
    layer.visible = false;
    if (own) delete layer.token_bindings!.visible;
  } else if (variable) {
    layer.token_bindings = { ...layer.token_bindings, visible: { value: variable.value } };
  }
  if (instance.semantic_role === "private") layer.semantic_role = "private";
}

/**
 * The content of a slot that is gone, next to its instance and where it was drawn. False when the instance is the
 * root of a component: nothing can stand next to it.
 */
export function keepBeside(document: Document, holder: SlotHolder, instance: Node, before: Component, place: SettlePlace["gone"]): boolean {
  const parent = instance.parent_id ? holder.nodes.find((node) => node.id.value === instance.parent_id!.value) : undefined;
  if (!parent && !holder.page) return false;
  const drawn = drawnIn(document, before, instance);
  let after: string = instance.id.value;
  for (const { slot, layers } of place) {
    const offset = slot.id === undefined ? { x: 0, y: 0 } : frameOffset(before, slot.node_id.value);
    const shown = drawn(slot.id === undefined ? before.root_node_id.value : slot.node_id.value);
    for (const layer of layers) {
      instance.children = instance.children.filter((child) => child.value !== layer.id.value);
      layer.geometry = { ...layer.geometry, x: instance.geometry.x + offset.x + layer.geometry.x, y: instance.geometry.y + offset.y + layer.geometry.y };
      layer.parent_id = parent ? { value: parent.id.value } : null;
      // Next to an instance that is content itself, the layer is content of the same slot.
      setSlot(layer, instance.slot);
      keepConcealed(layer, instance, shown);
      const list: Id[] = parent ? parent.children : holder.page!.ordered_root_ids;
      const at = list.findIndex((child) => child.value === after);
      list.splice(at < 0 ? list.length : at + 1, 0, { value: layer.id.value });
      after = layer.id.value;
    }
  }
  return true;
}
