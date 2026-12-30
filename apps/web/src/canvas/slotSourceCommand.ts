import {
  createId,
  DocumentStore,
  MAX_SLOT_NAME,
  MAX_SLOTS,
  resolveInstanceSlots,
  sourceLayers,
  type Component,
  type ComponentSlot,
  type Document,
  type Node,
  type NodeKind,
  type Operation,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { sourcesAt, updateFromSourceCommand, type SourceOf } from "./componentSourceCommand.ts";
import { templateLayerOf } from "./componentPropertyEdits.ts";
import { findPage, groupSelectionCommand, hasAutoLayout } from "./hierarchyCommand.ts";
import { layoutLike } from "./autoLayout.ts";
import type { SceneBox } from "./types.ts";

/** Every kind of layer a slot can be told to take. A new slot takes all of them. */
export const SLOT_KINDS: readonly NodeKind[] = ["frame", "group", "rect", "ellipse", "text", "image", "instance"];

/** The component made from the layers around `ids`, when all of them stand inside its one source. */
export function sourcesAround(document: Document, pageId: string, ids: readonly string[]): SourceOf[] {
  const [first, ...rest] = ids;
  if (first === undefined) return [];
  return sourcesAt(document, pageId, first).filter(({ component }) =>
    rest.every((id) => sourcesAt(document, pageId, id).some((other) => other.component.id.value === component.id.value)),
  );
}

/** The slot that `component` has on the layer its source layer `nodeId` stands for. */
export function slotOfLayer(document: Document, component: Component, nodeId: string): { slot: ComponentSlot; index: number } | null {
  const template = templateLayerOf(document, component, nodeId);
  if (!template) return null;
  const index = (component.slots ?? []).findIndex((slot) => slot.node_id.value === template.id.value);
  return index < 0 ? null : { slot: component.slots![index]!, index };
}

export const slotsOperation = (component: Component, slots: ComponentSlot[]): Operation => ({
  kind: "UpdateComponent",
  id: component.id,
  patch: { slots: slots.length > 0 ? slots : null },
});

export const newSlotId = (): string => `slot-${createId().value.replace(/[^A-Za-z0-9]/g, "").slice(-12)}`;

/** `name`, or `name 2` and so on when a slot of the component has it. */
function freeName(slots: readonly ComponentSlot[], name: string): string {
  const base = [...name].slice(0, MAX_SLOT_NAME - 3).join("");
  const taken = new Set(slots.map((slot) => slot.name));
  if (!taken.has(base)) return base;
  let number = 2;
  while (taken.has(`${base} ${number}`)) number += 1;
  return `${base} ${number}`;
}

export type MakeSlot =
  | { ok: true; operations: Operation[]; name: string; frameId: string }
  | { ok: false; message: string };

/**
 * C061: a slot from a frame or group of a source, or from layers of it that are first wrapped in a frame. The batch
 * changes the source, updates the component from it and adds the slot, so one undo takes all of it back.
 */
export function makeSlotCommand(input: {
  document: Document;
  pageId: string;
  componentId: string;
  ids: readonly string[];
  wrap: boolean;
  sceneNodes?: readonly SceneBox[] | null;
}): MakeSlot {
  const operations: Operation[] = [];
  const store = new DocumentStore({ document: input.document });
  const applied = (next: readonly Operation[]): string | null => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [...next] });
    if (!result.ok) return result.error.message;
    operations.push(...next);
    return null;
  };
  const component = () => store.getDocument().components.find(({ id }) => id.value === input.componentId);
  if ((component()?.slots?.length ?? 0) >= MAX_SLOTS) return { ok: false, message: translateNow("slotsrc.tooMany", { max: MAX_SLOTS }) };

  let frameId = input.ids[0]!;
  if (input.wrap) {
    const page = findPage(input.document, input.pageId);
    const first = page?.nodes.find((node) => node.id.value === input.ids[0]);
    const parent = page?.nodes.find((node) => node.id.value === first?.parent_id?.value);
    const grouped = groupSelectionCommand({
      document: input.document,
      pageId: input.pageId,
      selection: input.ids,
      sceneNodes: input.sceneNodes,
      // The wrapper lays its layers out as their parent did, so that they stay where they are.
      into: (rects) => {
        if (!parent || !hasAutoLayout(parent)) return layoutLike(rects, null);
        const layout = parent.layout;
        const kind = layout.kind === "column" ? "column" : "row";
        const gap = "gap" in layout ? layout.gap : 0;
        return { order: rects.map((_, index) => index), layout: { kind, gap, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } };
      },
    });
    if (!grouped.ok) return grouped;
    const failed = applied(grouped.batch.operations);
    if (failed) return { ok: false, message: failed };
    frameId = grouped.selection[0]!;
  }

  // The slot needs its frame in the component, so a source that is ahead of it is taken over first.
  const inComponent = templateLayerOf(store.getDocument(), component()!, frameId);
  const behind = !inComponent || input.wrap;
  if (behind) {
    const update = updateFromSourceCommand(store.getDocument(), [input.componentId]);
    if (!update.ok) return update;
    // What the update takes away is asked about like any other change, so no yes is given here.
    const next = update.batch.operations.map((operation) => {
      if (operation.kind !== "UpdateComponent" || update.losses.length === 0) return operation;
      const { confirm: _, ...asked } = operation;
      return asked;
    });
    const failed = update.losses.length > 0 ? null : applied(next);
    if (failed) return { ok: false, message: failed };
    if (update.losses.length > 0) return { ok: false, message: translateNow("slotsrc.updateFirst") };
  }
  const current = component()!;
  const frame = templateLayerOf(store.getDocument(), current, frameId);
  if (!frame) return { ok: false, message: translateNow("compsrc.noSource") };

  const slots = (current.slots ?? []).map((slot): ComponentSlot => (slot.id === undefined ? { ...slot, id: newSlotId() } : slot));
  const name = freeName(slots, frame.name.trim() ? frame.name : "Slot");
  const slot: ComponentSlot = { id: newSlotId(), name, node_id: frame.id, allowed_kinds: [...SLOT_KINDS] };
  const failed = applied([slotsOperation(current, [...slots, slot])]);
  if (failed === null) return { ok: true, operations, name, frameId };
  // An older slot moves its content into the frame only after a yes: the caller's dialog asks for it.
  if ((current.slots ?? []).some((item) => item.id === undefined)) {
    return { ok: true, operations: [...operations, slotsOperation(current, [...slots, slot])], name, frameId };
  }
  return { ok: false, message: failed };
}

/** How many instances `operations` would newly mark: narrower rules take nothing away, they only mark. */
export function newlyMarked(document: Document, componentId: string, operations: readonly Operation[]): number {
  const marked = (at: Document) => {
    const found = new Set<string>();
    for (const page of at.manifest.pages) {
      for (const node of page.nodes) {
        if (node.component_ref?.value !== componentId) continue;
        for (const slot of resolveInstanceSlots(at, node).slots) {
          if (Object.keys(slot.marks ?? {}).length > 0) found.add(`${node.id.value} ${slot.id}`);
        }
      }
    }
    return found;
  };
  const store = new DocumentStore({ document });
  if (!store.applyBatch({ expected_revision: document.manifest.revision, operations: [...operations] }).ok) return 0;
  const before = marked(document);
  return new Set([...marked(store.getDocument())].filter((key) => !before.has(key)).map((key) => key.split(" ")[0])).size;
}

/** The layer of the page of which `ids` are all direct children or the layers themselves: none of them may be the source. */
export function canWrap(document: Document, pageId: string, source: SourceOf, ids: readonly string[]): boolean {
  const byId = new Map<string, Node>(findPage(document, pageId)?.nodes.map((node) => [node.id.value, node]));
  const parents = new Set(ids.map((id) => byId.get(id)?.parent_id?.value));
  return ids.every((id) => id !== source.source.root.id.value) && parents.size === 1;
}

export type SlotOffer = { source: SourceOf } & ({ kind: "edit"; index: number } | { kind: "make" | "wrap" });

/** What the selected layers of a source can be for the slots of its component. */
export function slotOffers(document: Document, pageId: string, ids: readonly string[]): SlotOffer[] {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const byId = new Map(page?.nodes.map((node) => [node.id.value, node]));
  const node = ids.length === 1 ? byId.get(ids[0]!) : undefined;
  return sourcesAround(document, pageId, ids).flatMap((source): SlotOffer[] => {
    const { component } = source;
    const slots = component.slots ?? [];
    if (node) {
      const own = slotOfLayer(document, component, node.id.value);
      if (own) return [{ source, kind: "edit", index: own.index }];
    }
    // No slot goes inside another one, and the root holds the other slots' frames.
    const framed = new Set(slots.map((slot) => slot.node_id.value));
    const within = ids.some((id) => {
      for (let at = byId.get(id)?.parent_id?.value; at !== undefined; at = byId.get(at)?.parent_id?.value) {
        const template = templateLayerOf(document, component, at);
        if (template && framed.has(template.id.value)) return true;
      }
      return false;
    });
    if (within) return [];
    if (node && (node.kind === "frame" || node.kind === "group")) {
      return node.id.value === source.source.root.id.value && slots.length > 0 ? [] : [{ source, kind: "make" }];
    }
    return canWrap(document, pageId, source, ids) ? [{ source, kind: "wrap" }] : [];
  });
}

/** The layers of the page that are slot frames of a component, with the names of their slots. */
export function slotFrames(document: Document, pageId: string, sources: ReadonlyMap<string, readonly Component[]>): Map<string, string> {
  const found = new Map<string, string>();
  const page = findPage(document, pageId);
  if (!page) return found;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  for (const [rootId, components] of sources) {
    const root = byId.get(rootId);
    if (!root) continue;
    for (const component of components) {
      if (!component.slots?.length) continue;
      const layers = sourceLayers(component, { page, root });
      for (const slot of component.slots) {
        const layer = layers.get(slot.node_id.value);
        if (layer) found.set(layer.id.value, slot.name);
      }
    }
  }
  return found;
}
