// V5-F10 (0.3.5): the slots of components and of their instances in the form tools and agents read.
import { resolveInstanceSlots, slotComponent } from "./components";
import type { ComponentSlot } from "./components";
import type { Document, Node } from "./index";

/** A slot with its limits, and nothing that is not written on it. */
export function describeSlot(slot: ComponentSlot) {
  return {
    name: slot.name,
    ...(slot.id === undefined ? {} : { id: slot.id }),
    ...(slot.description === undefined ? {} : { description: slot.description }),
    allowed_kinds: [...slot.allowed_kinds],
    ...(slot.allowed_components ? { allowed_components: slot.allowed_components.map((id) => id.value) } : {}),
    ...(slot.preferred ? { preferred: slot.preferred.map((id) => id.value) } : {}),
    ...(slot.min === undefined ? {} : { min: slot.min }),
    ...(slot.max === undefined ? {} : { max: slot.max }),
  };
}

/**
 * What each slot of an instance holds, with what is not as the slot asks. Hidden layers are counted, not named.
 * Null for an instance of a component without slots.
 */
export function instanceSlotReport(document: Document, instance: Node, nodes: ReadonlyMap<string, Node>) {
  const component = instance.component_ref ? slotComponent(document, instance.component_ref.value) : undefined;
  if (!component?.slots?.length) return null;
  // A layer the caller did not hand over is not shown: counting it as hidden, never as content.
  const shown = (id: string) => nodes.get(id)?.visible === true;
  return resolveInstanceSlots(document, instance).slots.map((slot) => {
    const content = slot.fill_node_ids.map((id) => id.value);
    const hidden = content.filter((id) => !shown(id)).length;
    const refused = slot.marks?.not_allowed?.filter(shown) ?? [];
    const marks = { ...slot.marks, not_allowed: refused };
    if (refused.length === 0) delete (marks as { not_allowed?: string[] }).not_allowed;
    return {
      slot: slot.name,
      ...(slot.id === undefined ? {} : { id: slot.id }),
      content: content.filter(shown),
      ...(hidden > 0 ? { hidden } : {}),
      ...(Object.keys(marks).length > 0 ? { marks } : {}),
    };
  });
}
