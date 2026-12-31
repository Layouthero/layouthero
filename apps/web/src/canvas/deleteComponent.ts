// V5-F10 (0.3.7, C012): delete a component with everything that holds it. The plan lists what
// holds it, so the dialog can refuse before anything moves; the core refuses the same places again.
import { componentSource, componentsInUse, findComponentProperty, parsePropertyPath, swapValues, type Document, type Operation } from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";
import { translateNow, type MessageKey } from "../i18n/index.ts";

/** A place that names the component, with the words for it in each language. */
export type DeletePlace =
  | { kind: "inside"; by: string }
  | { kind: "property"; by: string; property: string }
  | { kind: "slot"; by: string; slot: string }
  | { kind: "value"; layer: string; scope: "page"; page: string }
  | { kind: "value"; layer: string; scope: "component"; component: string }
  | { kind: "variant"; by: string }
  | { kind: "set"; set: string };

export type DeleteComponentPlan =
  | { kind: "missing" }
  | { kind: "pinned-only" }
  | { kind: "refused"; places: DeletePlace[] }
  | { kind: "ready"; instanceIds: string[]; variantLinks: number; hasSource: boolean };

/** The refusal in words, one line per place, each with what to do about it. */
export function describeDeletePlace(place: DeletePlace, name: string, translate: (key: MessageKey, params?: Record<string, string | number>) => string): string {
  switch (place.kind) {
    case "inside": return translate("delete.place.inside", { name, by: place.by });
    case "property": return translate("delete.place.property", { name, by: place.by, property: place.property });
    case "slot": return translate("delete.place.slot", { name, by: place.by, slot: place.slot });
    case "value": return place.scope === "page"
      ? translate("delete.place.valuePage", { name, layer: place.layer, page: place.page })
      : translate("delete.place.valueComponent", { name, layer: place.layer, component: place.component });
    case "variant": return translate("delete.place.variant", { name, by: place.by });
    case "set": return translate("delete.place.set", { name, set: place.set });
  }
}

/** The places, in the order first seen, grouped by kind, duplicates dropped. */
export function groupDeletePlaces(places: DeletePlace[]): Array<{ kind: DeletePlace["kind"]; places: DeletePlace[] }> {
  const groups: Array<{ kind: DeletePlace["kind"]; places: DeletePlace[] }> = [];
  const seen = new Set<string>();
  for (const place of places) {
    const key = JSON.stringify(place);
    if (seen.has(key)) continue;
    seen.add(key);
    const group = groups.find((item) => item.kind === place.kind);
    if (group) group.places.push(place);
    else groups.push({ kind: place.kind, places: [place] });
  }
  return groups;
}

/** One heading for a kind of place, then the short places themselves. */
export function describeDeletePlaceGroup(kind: DeletePlace["kind"], places: DeletePlace[], name: string, translate: (key: MessageKey, params?: Record<string, string | number>) => string): { heading: string; items: string[] } {
  const heading = translate(`delete.placeGroup.${kind}` as MessageKey, { name });
  const items = places.map((place) => {
    switch (place.kind) {
      case "inside": return translate("delete.placeItem.inside", { by: place.by });
      case "property": return translate("delete.placeItem.property", { by: place.by, property: place.property });
      case "slot": return translate("delete.placeItem.slot", { by: place.by, slot: place.slot });
      case "value": return place.scope === "page"
        ? translate("delete.placeItem.valuePage", { layer: place.layer, page: place.page })
        : translate("delete.placeItem.valueComponent", { layer: place.layer, component: place.component });
      case "variant": return translate("delete.placeItem.variant", { by: place.by });
      case "set": return translate("delete.placeItem.set", { set: place.set });
    }
  });
  return { heading, items };
}

export type DeleteComponentResult =
  | { ok: true; batch: CanvasBatch }
  | { ok: false; message: string };

const batch = (document: Document, operations: Operation[]): CanvasBatch => ({ expected_revision: document.manifest.revision, operations });

export function deleteComponentPlan(document: Document, componentId: string): DeleteComponentPlan {
  const component = document.components.find((item) => item.id.value === componentId);
  if (!component) return componentsInUse(document).some((item) => item.id.value === componentId) ? { kind: "pinned-only" } : { kind: "missing" };
  const places: DeletePlace[] = [];
  for (const other of document.components) {
    if (other.id.value === componentId) continue;
    for (const property of other.properties ?? []) {
      if (typeof property.default === "string" && property.default === componentId) places.push({ kind: "property", by: other.name, property: property.name });
    }
    for (const slot of other.slots ?? []) {
      if (slot.allowed_components?.some((item) => item.value === componentId)) places.push({ kind: "slot", by: other.name, slot: slot.name });
    }
    if (other.nodes.some((node) => node.kind === "instance" && node.component_ref?.value === componentId)) places.push({ kind: "inside", by: other.name });
  }
  // Values on instances that name this component: swap properties, nested swaps, variant rules.
  const all = componentsInUse(document);
  const namesByValue = (values: Record<string, unknown>, ownerId: string) =>
    swapValues(ownerId, values, all).some((swap) => swap.componentId === componentId);
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind === "instance" && node.component_ref && namesByValue(node.overrides, node.component_ref.value)) {
        places.push({ kind: "value", layer: node.name, scope: "page", page: page.name });
      }
    }
  }
  for (const other of document.components) {
    if (other.id.value === componentId) continue;
    for (const node of other.nodes) {
      if (node.kind === "instance" && node.component_ref && namesByValue(node.overrides, node.component_ref.value)) {
        places.push({ kind: "value", layer: node.name, scope: "component", component: other.name });
      }
    }
    for (const variant of other.variants ?? []) {
      for (const [key, value] of Object.entries(variant.properties)) {
        const parsed = parsePropertyPath(other, key);
        const isSwap = (parsed.ok && parsed.propName === "component") || findComponentProperty(other, key)?.type === "instance";
        if (isSwap && value === componentId) places.push({ kind: "variant", by: other.name });
      }
    }
  }
  for (const set of document.component_sets ?? []) {
    if (set.members.some((member) => member.component_id.value === componentId)) places.push({ kind: "set", set: set.name });
  }
  if (places.length > 0) return { kind: "refused", places };
  const instanceIds = document.manifest.pages.flatMap((page) =>
    page.nodes.filter((node) => node.kind === "instance" && node.component_ref?.value === componentId).map((node) => node.id.value),
  );
  // Only links that change the variant of an instance stop working when it becomes a layer, also those of another layer.
  const variantLinks = document.manifest.pages.reduce(
    (count, page) => count + (page.prototype?.links ?? []).filter((link) => link.action === "set_variant" && instanceIds.includes(link.variant_change!.instance_node_id.value)).length,
    0,
  );
  return { kind: "ready", instanceIds, variantLinks, hasSource: componentSource(document, component) !== null };
}

const fault = (key: MessageKey, params?: Record<string, string | number>): DeleteComponentResult => ({ ok: false, message: translateNow(key, params) });

export function deleteComponentCommand(input: {
  document: Document;
  componentId: string;
  action: "detach-and-delete" | "detach-only" | "replace";
  targetComponentId?: string;
}): DeleteComponentResult {
  const plan = deleteComponentPlan(input.document, input.componentId);
  if (plan.kind === "missing") return fault("delete.fault.missing", { componentId: input.componentId });
  if (plan.kind === "pinned-only") return fault("delete.fault.pinned");
  if (plan.kind === "refused") {
    const name = input.document.components.find((item) => item.id.value === input.componentId)?.name ?? input.componentId;
    return { ok: false, message: plan.places.map((place) => describeDeletePlace(place, name, translateNow)).join(" ") };
  }
  if (input.action === "detach-only") {
    if (plan.instanceIds.length === 0) return fault("delete.fault.noInstances");
    return { ok: true, batch: batch(input.document, plan.instanceIds.map((id) => ({ kind: "DetachInstance", instance_id: { value: id } }))) };
  }
  if (input.action === "replace") {
    if (!input.targetComponentId) return fault("delete.fault.noTarget");
    if (plan.instanceIds.length === 0) return fault("delete.fault.noInstances");
    return {
      ok: true,
      batch: batch(input.document, [
        ...plan.instanceIds.map((id) => ({ kind: "SwapInstance" as const, instance_id: { value: id }, target_component_id: { value: input.targetComponentId! }, confirm: true as const })),
        { kind: "DeleteComponent" as const, id: { value: input.componentId } },
      ]),
    };
  }
  return { ok: true, batch: batch(input.document, [{ kind: "DeleteComponent", id: { value: input.componentId }, detach_instances: true }]) };
}
