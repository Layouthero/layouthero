// V5-F10 (0.3.5): slots that have an id. Mirrors `slots.rs`.
//
// A slot without an id behaves as it did before: its content is drawn after the layers of the component, and
// its limits refuse a document. A slot with an id draws its content inside its frame, and its limits are rules for
// new content: what is already there stays and is marked.
import type { ComponentSlot } from "./components";
import type { Component, Node } from "./index";

export const COMPONENT_SLOTS_2_FEATURE = "components.slots.2";
export const MAX_SLOTS = 8;
export const MAX_SLOT_LIMIT = 200;
export const MAX_SLOT_NAME = 64;
export const MAX_SLOT_DESCRIPTION = 1000;
export const MAX_SLOT_PREFERRED = 50;
export const MAX_SLOT_ALLOWED = 100;

/** The form of the id of a slot, and of the `slot` of a layer. */
export const isSlotId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);

export const hasSlotIds = (component: Pick<Component, "slots">): boolean => (component.slots ?? []).some((slot) => slot.id !== undefined);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a raw document holds a field of this release, also in a release of its library. */
export function documentUsesSlotIds(document: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const layer = (node: unknown) => isRecord(node) && node.slot !== undefined && node.slot !== null;
  const component = (value: unknown) =>
    isRecord(value) &&
    (list(value.slots).some((slot) => isRecord(slot) && [slot.id, slot.description, slot.preferred].some((field) => field !== undefined && field !== null)) ||
      list(value.nodes).some(layer));
  const holds = (value: unknown) => isRecord(value) && list(value.components).some(component);
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  return (
    holds(document) ||
    list(manifest.pages).some((page) => isRecord(page) && list(page.nodes).some(layer)) ||
    (isRecord(document.library) && list(document.library.releases).some(holds))
  );
}

/** What is wrong with the slots of a component by the rules of this release, or null. */
export function slotDefinitionIssue(component: Component): string | null {
  const slots = component.slots ?? [];
  const at = `component ${component.id.value}`;
  if (slots.length > 1 && slots.some((slot) => slot.id === undefined)) {
    return `${at} declares ${slots.length} slots; at most one content slot per component is supported, unless every one of them has an id`;
  }
  if (slots.length > MAX_SLOTS) return `${at} declares ${slots.length} slots; at most ${MAX_SLOTS}`;
  const ids = new Set<string>();
  const hosts = new Set(slots.map((slot) => slot.node_id?.value));
  const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
  for (const slot of slots) {
    const where = `${at} slot '${slot.name}'`;
    if (slot.id === undefined) {
      if (slot.description !== undefined || slot.preferred !== undefined) return `${where} needs an id for a description or preferred components`;
      continue;
    }
    if (!isSlotId(slot.id)) return `${where} has an id that is not 1 to 64 letters, digits, '_' or '-'`;
    if (ids.has(slot.id)) return `${at} has the slot id '${slot.id}' twice`;
    ids.add(slot.id);
    if ([...slot.name].length > MAX_SLOT_NAME) return `${where} has a name of more than ${MAX_SLOT_NAME} characters`;
    if (slot.description !== undefined && (typeof slot.description !== "string" || [...slot.description].length > MAX_SLOT_DESCRIPTION)) {
      return `${where} needs a description of up to ${MAX_SLOT_DESCRIPTION} characters`;
    }
    if ((slot.preferred?.length ?? 0) > MAX_SLOT_PREFERRED) return `${where} has more than ${MAX_SLOT_PREFERRED} preferred components`;
    if ((slot.preferred ?? []).some((id) => typeof id?.value !== "string" || !isSlotTarget(id.value))) return `${where} has an invalid preferred component id`;
    if ((slot.allowed_components?.length ?? 0) > MAX_SLOT_ALLOWED) return `${where} allows more than ${MAX_SLOT_ALLOWED} components`;
    if ((slot.min ?? 0) > MAX_SLOT_LIMIT || (slot.max ?? 0) > MAX_SLOT_LIMIT) return `${where}: a limit is at most ${MAX_SLOT_LIMIT}`;
    const host = byId.get(slot.node_id?.value);
    if (!host) continue;
    if (host.kind !== "frame" && host.kind !== "group") return `${where} needs a frame or a group, not a ${host.kind} layer`;
    const seen = new Set<string>();
    for (let parent = host.parent_id?.value; parent !== undefined && !seen.has(parent); parent = byId.get(parent)?.parent_id?.value) {
      if (hosts.has(parent)) return `${where} is inside another slot frame`;
      seen.add(parent);
    }
    if (slots.some((other) => other !== slot && other.node_id?.value === slot.node_id.value)) return `${where} is on the same frame as another slot`;
  }
  return null;
}

const isSlotTarget = (id: string): boolean => id.length > 0 && id.length <= 128;

/** Which slot a layer of content is in: the one it names, else the first. */
export function slotIndexOf(slots: readonly ComponentSlot[], key: string | null | undefined): number {
  if (key === undefined || key === null) return 0;
  const at = slots.findIndex((slot) => slot.id === key);
  return at < 0 ? 0 : at;
}

/** What `slot` of a layer says when it is in the slot at `index`: nothing in the first. */
export const slotKey = (slots: readonly ComponentSlot[], index: number): string | undefined => (index <= 0 ? undefined : slots[index]?.id);

/** The content of each slot, in the order of the slots; the layers keep their order. */
export function contentBySlot<T extends { slot?: string | null }>(slots: readonly ComponentSlot[], content: readonly T[]): T[][] {
  const out: T[][] = slots.map(() => []);
  for (const layer of content) out[slotIndexOf(slots, layer.slot)]?.push(layer);
  return out;
}

export interface SlotPlacement {
  /** The example layers of the slots that have content, by their id inside the component. */
  hidden: Set<string>;
  /** The content that is drawn inside a slot frame, by the id of the frame inside the component. The rest stays at the root. */
  into: Map<string, string[]>;
}

/** Where an instance draws its content, and which example layers it leaves out for it. */
export function slotPlacement(component: Component, content: readonly Pick<Node, "id" | "slot">[]): SlotPlacement {
  const out: SlotPlacement = { hidden: new Set(), into: new Map() };
  const slots = component.slots ?? [];
  if (content.length === 0 || slots.length === 0) return out;
  const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
  const groups = contentBySlot(slots, content);
  for (const [index, slot] of slots.entries()) {
    const layers = groups[index]!;
    if (layers.length === 0) continue;
    const host = byId.get(slot.node_id.value);
    if (!host) continue;
    const stack = [...host.children];
    while (stack.length > 0) {
      const id = stack.pop()!.value;
      if (out.hidden.has(id)) continue;
      out.hidden.add(id);
      stack.push(...(byId.get(id)?.children ?? []));
    }
    if (slot.id !== undefined && slot.node_id.value !== component.root_node_id.value) out.into.set(slot.node_id.value, layers.map((layer) => layer.id.value));
  }
  return out;
}

/** 'Buy', 'Save' and 1 hidden layer: what is hidden is counted, not named. */
export function layerNames(layers: readonly Pick<Node, "name" | "visible">[]): string {
  const shown = layers.filter((layer) => layer.visible).map((layer) => `'${layer.name}'`);
  const hidden = layers.length - shown.length;
  if (hidden > 0) shown.push(`${hidden} hidden ${hidden === 1 ? "layer" : "layers"}`);
  return shown.length < 2 ? (shown[0] ?? "nothing") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/**
 * Why content does not go into a slot, in parts: the error texts of this file are for whoever works with the
 * commands, and a screen says the same in the language of its reader.
 */
export type SlotProblem =
  /** `component` has no slot for the layers; `slot` is the name of the one they are in, when it has others. */
  | { why: "no_slot"; component: string; slot?: string; layers: string[]; hidden: number }
  | { why: "full"; slot: string; max: number; layers: string[]; hidden: number }
  | { why: "not_taken"; slot: string; name: string };

/** The names of the layers that show, and how many are hidden: as in `layerNames`, the hidden are not named. */
const saidLayers = (layers: readonly Pick<Node, "name" | "visible">[]): { layers: string[]; hidden: number } => {
  const shown = layers.filter((layer) => layer.visible).map((layer) => layer.name);
  return { layers: shown, hidden: layers.length - shown.length };
};

/** The problem of content that no slot of `to` takes. */
export const noSlotFor = (to: Pick<Component, "name">, layers: readonly Pick<Node, "name" | "visible">[], slot?: string): SlotProblem => ({
  why: "no_slot",
  component: to.name,
  ...(slot === undefined ? {} : { slot }),
  ...saidLayers(layers),
});

/** Whether a slot takes a layer of this kind, and an instance of its component. */
export function slotTakes(slot: ComponentSlot, layer: Pick<Node, "kind" | "component_ref">): boolean {
  if (!slot.allowed_kinds.includes(layer.kind)) return false;
  if (layer.kind !== "instance" || slot.allowed_components === undefined) return true;
  return slot.allowed_components.some((id) => id.value === layer.component_ref?.value);
}

/**
 * Why new content cannot go into a slot that has `existing`, or null. The text names the slot, the limit and what is
 * in it, so that whoever reads it knows what to do.
 */
export function slotAddIssue(
  component: Component,
  slot: ComponentSlot,
  existing: readonly Node[],
  added: Node,
  components: readonly Component[],
): string | null {
  const where = `slot '${slot.name}' of '${component.name}'`;
  const nameOf = (id: string | undefined) => components.find((item) => item.id.value === id)?.name ?? id ?? "none";
  if (!slot.allowed_kinds.includes(added.kind)) return `${where} does not take a ${added.kind} layer; it takes ${slot.allowed_kinds.join(", ")}`;
  if (!slotTakes(slot, added)) {
    const taken = slot.allowed_components!.map((id) => `'${nameOf(id.value)}'`).join(", ");
    return `${where} does not take the component '${nameOf(added.component_ref?.value)}'; it takes ${taken || "no component"}`;
  }
  if (slot.max !== undefined && existing.length + 1 > slot.max) return `${where} holds at most ${slot.max}; it has ${layerNames(existing)}`;
  return null;
}

/** The reason of `slotAddIssue` in parts, or null. */
export function slotAddProblem(slot: ComponentSlot, existing: readonly Node[], added: Node, components: readonly Component[]): SlotProblem | null {
  if (!slotTakes(slot, added)) {
    const component = added.kind === "instance" ? components.find((item) => item.id.value === added.component_ref?.value) : undefined;
    return { why: "not_taken", slot: slot.name, name: component?.name ?? added.name };
  }
  if (slot.max !== undefined && existing.length + 1 > slot.max) return { why: "full", slot: slot.name, max: slot.max, ...saidLayers(existing) };
  return null;
}

/** What is not as the slot asks. Nothing is refused for it: the slot is marked. */
export interface SlotMarks {
  /** How many layers there are over the maximum. */
  over?: number;
  /** The layers of a kind or component that the slot does not take. */
  not_allowed?: string[];
  /** How many layers the minimum still asks for. */
  needs?: number;
}

/** `shown` is how many layers the slot shows: its content, or its example while it has none. */
export function slotMarks(slot: ComponentSlot, content: readonly Node[], shown: number): SlotMarks {
  const out: SlotMarks = {};
  if (slot.max !== undefined && content.length > slot.max) out.over = content.length - slot.max;
  const refused = content.filter((layer) => !slotTakes(slot, layer)).map((layer) => layer.id.value);
  if (refused.length > 0) out.not_allowed = refused;
  if (slot.min !== undefined && shown < slot.min) out.needs = slot.min - shown;
  return out;
}

/** A change of the `slot` of a layer of content; `undefined` takes the field away. */
export type SlotRekey = [layer: Node, slot: string | undefined];

export type SlotCarry = { ok: true; keys: SlotRekey[] } | { ok: false; error: string; problem: SlotProblem };

const rekeyed = (slots: readonly ComponentSlot[], layers: readonly Node[], index: number): SlotRekey[] => {
  const next = slotKey(slots, index);
  return layers.flatMap((layer): SlotRekey[] => ((layer.slot ?? undefined) === next ? [] : [[layer, next]]));
};

/**
 * Where the content of an instance goes when it changes from `from` to `to`: each slot's content to the slot with
 * the same id, else the same name. With no such slot the change is refused, so that nothing is lost.
 */
export function carrySlotContent(from: Component, to: Component, content: readonly Node[]): SlotCarry {
  if (content.length === 0) return { ok: true, keys: [] };
  const source = from.slots ?? [];
  const target = to.slots ?? [];
  if (target.length === 0) return { ok: false, error: `it has no slot, and ${layerNames(content)} are in one`, problem: noSlotFor(to, content) };
  // Two components from before this release have one slot each, whatever it is called.
  if (!hasSlotIds(from) && !hasSlotIds(to)) return { ok: true, keys: [] };
  const groups = contentBySlot(source.length > 0 ? source : target, content);
  const keys: SlotRekey[] = [];
  for (const [index, layers] of groups.entries()) {
    if (layers.length === 0) continue;
    const slot = source[index] ?? target[0]!;
    let at = slot.id === undefined ? -1 : target.findIndex((other) => other.id === slot.id);
    if (at < 0) at = target.findIndex((other) => other.name === slot.name);
    if (at < 0) return { ok: false, error: `it has no slot '${slot.name}', which holds ${layerNames(layers)}; move or remove them first`, problem: noSlotFor(to, layers, slot.name) };
    keys.push(...rekeyed(target, layers, at));
  }
  return { ok: true, keys };
}

/**
 * Where content goes when the component it is drawn with changes under it: another pin, another copy of the
 * component. Unlike `carrySlotContent` it never refuses. A layer goes to the slot with the same id, else the same
 * name; with no such slot it names the one it was in, so that it is there again when that component is back.
 */
export function followSlots(from: Pick<Component, "slots">, to: Pick<Component, "slots">, content: readonly Node[]): SlotRekey[] {
  const source = from.slots ?? [];
  const target = to.slots ?? [];
  if (source.length === 0 || target.length === 0) return [];
  // The same slots in the same order: every layer already says where it is.
  if (source.length === target.length && source.every((slot, at) => slot.id === target[at]!.id)) return [];
  return content.flatMap((layer): SlotRekey[] => {
    const key = layer.slot ?? undefined;
    // A key that `from` does not know is one that was remembered before.
    const slot = key === undefined ? source[0] : source.find((item) => item.id === key);
    const id = slot ? slot.id : key;
    let at = id === undefined ? -1 : target.findIndex((item) => item.id === id);
    if (at < 0 && slot) at = target.findIndex((item) => item.name === slot.name);
    const next = at < 0 ? id : slotKey(target, at);
    return next === key ? [] : [[layer, next]];
  });
}

export interface SlotChange {
  /** The content of slots that are gone, with the slot it was in. */
  gone: Array<{ slot: ComponentSlot; layers: Node[] }>;
  /** Content of a slot that changes from the end of the component to its frame, or back. */
  moved: Node[];
  keys: SlotRekey[];
}

/** The slot of `after` that stands for `slot` of `before`. */
function sameSlot(slot: ComponentSlot, before: Component, after: Component): number {
  const slots = after.slots ?? [];
  if (slot.id !== undefined) return slots.findIndex((other) => other.id === slot.id);
  // A slot from before this release is the only one, so a rename of it, or a new frame, keeps its content.
  if ((before.slots?.length ?? 0) === 1 && slots.length === 1) return 0;
  const byFrame = slots.findIndex((other) => other.node_id.value === slot.node_id.value);
  return byFrame >= 0 ? byFrame : slots.findIndex((other) => other.name === slot.name);
}

/** Where the content of a slot is drawn: in its frame when it has an id, else at the root. */
const drawnIn = (component: Component, slot: ComponentSlot): string => (slot.id === undefined ? component.root_node_id.value : slot.node_id.value);

/** What a change of the slots, or of the layers under them, does to the content of one instance. */
export function planSlotContent(before: Component, after: Component, content: readonly Node[]): SlotChange {
  const out: SlotChange = { gone: [], moved: [], keys: [] };
  const slots = before.slots ?? [];
  if (content.length === 0 || slots.length === 0) return out;
  const kept = new Set(after.nodes.map((node) => node.id.value));
  for (const [index, layers] of contentBySlot(slots, content).entries()) {
    if (layers.length === 0) continue;
    const slot = slots[index]!;
    const at = sameSlot(slot, before, after);
    const next = at < 0 ? undefined : after.slots![at]!;
    if (!next || !kept.has(next.node_id.value)) {
      out.gone.push({ slot, layers });
      continue;
    }
    // Between the end of the component and a frame of it, the content changes its place.
    if ((slot.id === undefined) !== (next.id === undefined) && drawnIn(before, slot) !== drawnIn(after, next)) out.moved.push(...layers);
    out.keys.push(...rekeyed(after.slots!, layers, at));
  }
  return out;
}

/** The sum of the positions from the root of the component down to `id`: where a slot frame is drawn. */
export function frameOffset(component: Component, id: string): { x: number; y: number } {
  const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
  const offset = { x: 0, y: 0 };
  const seen = new Set<string>();
  for (let node = byId.get(id); node && node.id.value !== component.root_node_id.value && !seen.has(node.id.value); node = byId.get(node.parent_id?.value ?? "")) {
    seen.add(node.id.value);
    offset.x += node.geometry.x;
    offset.y += node.geometry.y;
  }
  return offset;
}
