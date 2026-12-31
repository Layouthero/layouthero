// V5-F11, 0.4.10: "Paste to replace". Each chosen layer gives way to a copy of what is on the clipboard, which takes
// its parent, place in the order, top left corner, pins and grid cell and keeps its own size. One batch.

import {
  componentsBySource, sourceLayers,
  type ClipboardPagePlace, type Document, type Geometry, type Id, type Node, type Operation, type Page, type Placement, type PrototypeLink,
} from "@layouthero/core";
import { byId } from "./byId.ts";
import { ChildOrder, round } from "./hierarchyCommand.ts";
import { inBox } from "./pastePlace.ts";
import { topmostIds } from "./selection.ts";

/** Each of `ids` and all layers in it, mapped to the one of `ids` it goes with. */
function replacedBy(page: Page, ids: readonly string[]): Map<string, string> {
  const nodes = byId(page.nodes);
  const gone = new Map<string, string>();
  for (const root of ids) {
    const waiting = [root];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      const node = nodes.get(id);
      if (!node || gone.has(id)) continue;
      gone.set(id, root);
      for (const child of node.children) waiting.push(child.value);
    }
  }
  return gone;
}

/** A component that loses its tie to a layer which is replaced. */
export interface ReplaceRisk {
  /** "source": the component is made from the layer. "slot" and "property": a part of it is bound to the layer. */
  kind: "source" | "slot" | "property";
  component: string;
  /** Of a slot or a property. */
  name?: string;
  instances: number;
  /** Of a slot: the instances that have content in it. */
  filled?: number;
}

export interface ReplaceFacts {
  layers: number;
  /** The layers inside them, which go too. */
  inside: number;
  /** Links that start or end at a replaced layer or in one. */
  links: number;
  risks: ReplaceRisk[];
}

const touches = (link: PrototypeLink, gone: ReadonlyMap<string, string>): boolean =>
  gone.has(link.source_node_id.value) || gone.has(link.target_frame_id.value) || (link.variant_change !== undefined && gone.has(link.variant_change.instance_node_id.value));

function risksOf(document: Document, page: Page, gone: ReadonlyMap<string, string>): ReplaceRisk[] {
  const nodes = byId(page.nodes);
  // A component is touched when its source goes, or holds a layer that goes.
  const above = new Set<string>();
  for (const root of new Set(gone.values())) {
    for (let parent = nodes.get(root)?.parent_id?.value; parent !== undefined && !above.has(parent); parent = nodes.get(parent)?.parent_id?.value) above.add(parent);
  }
  const risks: ReplaceRisk[] = [];
  // One walk over the document for all components.
  for (const [sourceId, components] of componentsBySource(document)) {
    const root = nodes.get(sourceId);
    if (!root || (!gone.has(sourceId) && !above.has(sourceId))) continue;
    for (const component of components) {
      const instances = document.manifest.pages.flatMap((each) => each.nodes.filter((node) => node.kind === "instance" && node.component_ref?.value === component.id.value));
      const of = { component: component.name, instances: instances.length };
      // With the root gone nothing leads to the source any more: one line says it.
      if (gone.has(sourceId)) {
        risks.push({ kind: "source", ...of });
        continue;
      }
      const layers = sourceLayers(component, { page, root });
      const replaced = (componentLayer: string): boolean => gone.has(layers.get(componentLayer)?.id.value ?? "");
      for (const slot of component.slots ?? []) {
        if (replaced(slot.node_id.value)) risks.push({ kind: "slot", name: slot.name, ...of, filled: instances.filter((node) => node.children.length > 0).length });
      }
      for (const property of component.properties ?? []) {
        // The path names the layers on the way, each before the first dot of its part.
        if (property.target?.split("/").some((part) => replaced(part.split(".")[0]!))) risks.push({ kind: "property", name: property.name, ...of });
      }
    }
  }
  return risks;
}

export function replaceFacts(document: Document, page: Page, targets: readonly string[]): ReplaceFacts {
  const roots = topmostIds(page, [...targets]);
  const gone = replacedBy(page, roots);
  return {
    layers: roots.length,
    inside: gone.size - roots.length,
    links: (page.prototype?.links ?? []).filter((link) => touches(link, gone)).length,
    risks: risksOf(document, page, gone),
  };
}

export interface ReplaceInput {
  page: Page;
  /** The layers to replace; none of them inside another. */
  targets: readonly string[];
  /** A paste plan with one copy for each target. */
  operations: readonly Operation[];
  /** The roots of the copies, copy by copy, in the order of the targets. */
  rootIds: readonly string[];
  /** The layers on the clipboard: how they lie to each other. */
  layers: ReadonlyArray<{ geometry: Geometry; drawn?: ClipboardPagePlace }>;
  newId: () => Id;
}

export interface ReplacePlan {
  operations: Operation[];
  rootIds: string[];
  linksMoved: number;
  linksRemoved: number;
}

/** The pins of the replaced layer for one of another size: the same corner, and no pin that would set the size. */
function pinned(placement: Placement, was: Geometry, is: Geometry): Placement {
  const axis = (anchor: Placement["x"], before: number, after: number): Placement["x"] => {
    if (anchor.kind === "stretch") return { kind: "start", offset: anchor.start };
    if (anchor.kind === "end") return { kind: "end", offset: round(anchor.offset + before - after) };
    if (anchor.kind === "center") return { kind: "center", offset: round(anchor.offset + (after - before) / 2) };
    return anchor;
  };
  return { x: axis(placement.x, was.width, is.width), y: axis(placement.y, was.height, is.height) };
}

/**
 * Where the copied layers lay to each other. Layers of one frame are measured in it: a turn of that frame is not theirs,
 * and the frame that takes them may give them its own. Layers from several places are measured on the page.
 */
function arrangement(layers: ReplaceInput["layers"]): ReadonlyArray<{ x: number; y: number; width: number; height: number }> {
  const frame = layers[0]?.drawn?.parent;
  const together = frame && layers.every(({ drawn }) => JSON.stringify(drawn?.parent) === JSON.stringify(frame));
  // The size a layer was drawn with, not the number it stored: a layout sizes its children, so the stored
  // geometry of a fill child is only a placeholder.
  return layers.map(({ geometry, drawn }) => (!drawn ? geometry : together ? inBox(frame, drawn.box) : drawn.box));
}

/** The copy where the target was. `offset` is its place among the copied layers. */
function inPlaceOf(copy: Node, target: Node, parent: Node | undefined, offset: { x: number; y: number }, alone: boolean, gone: ReadonlyMap<string, string>, drawn?: { width: number; height: number }): Node {
  const geometry = { ...copy.geometry, x: round(target.geometry.x + offset.x), y: round(target.geometry.y + offset.y), ...(drawn ? { width: round(drawn.width), height: round(drawn.height) } : {}) };
  const next: Node = { ...copy, parent_id: target.parent_id, geometry, locked: false };
  delete next.placement;
  delete next.grid_span;
  delete next.grid_cell;
  // Its pins and cell at other widths were a place where it was copied from; its size there is its own.
  if (next.width_overrides) {
    const kept = next.width_overrides.map(({ set: { placement: _placement, grid_span: _span, grid_cell: _cell, ...set }, ...rest }) => ({ ...rest, set })).filter(({ set }) => Object.keys(set).length > 0);
    if (kept.length > 0) next.width_overrides = kept;
    else delete next.width_overrides;
  }
  // A copy that was cut by a layer which it replaces is cut by nothing.
  if (next.surface?.mask && gone.has(next.surface.mask.mask_id)) {
    const { mask: _mask, ...surface } = next.surface;
    next.surface = surface;
  }
  // Several layers cannot share one set of pins or one cell.
  if (alone && target.placement) next.placement = pinned(target.placement, target.geometry, geometry);
  if (alone && target.grid_span) next.grid_span = target.grid_span;
  if (alone && target.grid_cell) next.grid_cell = target.grid_cell;
  const flows = parent !== undefined && parent.layout.kind !== "none" && !next.placement;
  if (!flows) {
    // A size that came from an auto layout has here nothing that could give it.
    const [across, down] = next.size_mode;
    if (across === "fill" || down === "fill") next.size_mode = [across === "fill" ? "fixed" : across, down === "fill" ? "fixed" : down];
    if (!parent) delete next.size_rel;
  }
  return next;
}

export function planReplace({ page, targets, operations, rootIds, layers, newId }: ReplaceInput): ReplacePlan {
  const nodes = byId(page.nodes);
  const each = layers.length;
  const boxes = arrangement(layers);
  const corner = { x: Math.min(...boxes.map((box) => box.x)), y: Math.min(...boxes.map((box) => box.y)) };
  const copiesOf = new Map(targets.map((target, index) => [target, rootIds.slice(index * each, (index + 1) * each)]));
  const places = new Map<string, { target: Node; offset: { x: number; y: number }; drawn: { width: number; height: number } }>();
  for (const [target, copies] of copiesOf) {
    copies.forEach((id, index) => places.set(id, { target: nodes.get(target)!, offset: { x: boxes[index]!.x - corner.x, y: boxes[index]!.y - corner.y }, drawn: { width: boxes[index]!.width, height: boxes[index]!.height } }));
  }

  const gone = replacedBy(page, targets);
  const made = new Map<string, Node>();
  const before: Operation[] = [];
  const created: Operation[] = [];
  for (const operation of operations) {
    if (operation.kind !== "CreateNode") {
      before.push(operation);
      continue;
    }
    const place = places.get(operation.node.id.value);
    if (!place) {
      created.push(operation);
      continue;
    }
    const parent = place.target.parent_id ? nodes.get(place.target.parent_id.value) : undefined;
    made.set(operation.node.id.value, operation.node);
    created.push({ ...operation, node: inPlaceOf(operation.node, place.target, parent, place.offset, each === 1, gone, place.drawn) });
  }

  // Each copy goes to the place of its target among the others.
  const order = new ChildOrder(page);
  const moves: Operation[] = [];
  const parents = new Set(targets.map((target) => nodes.get(target)!.parent_id?.value ?? null));
  for (const parent of parents) {
    const now = order.listOf(parent);
    const wanted = now.flatMap((id) => copiesOf.get(id) ?? [id]);
    // As the list is after the targets are gone and the copies are appended, in the order they are made.
    const list = [...now.filter((id) => !copiesOf.has(id)), ...rootIds.filter((id) => (places.get(id)!.target.parent_id?.value ?? null) === parent)];
    wanted.forEach((id, index) => {
      if (list[index] === id) return;
      list.splice(list.indexOf(id), 1);
      list.splice(index, 0, id);
      moves.push({ kind: "MoveNode", id: { value: id }, parent_id: parent === null ? null : { value: parent }, index });
    });
  }

  /** The first copy that stands for a replaced layer itself and can do what it did; undefined for a layer that only goes. */
  const successor = (id: string, fits: (copy: Node) => boolean = () => true): string | undefined => copiesOf.get(id)?.find((copy) => fits(made.get(copy)!));
  const isFrame = (copy: Node): boolean => copy.kind === "frame";
  const after: Operation[] = [];
  for (const id of rootIds) if (places.get(id) && made.get(id)?.locked) after.push({ kind: "UpdateNode", id: { value: id }, patch: { locked: true } });
  for (const node of page.nodes) {
    if (gone.has(node.id.value)) continue;
    const mask = node.surface?.mask;
    const boolean = node.surface?.boolean;
    const cut = mask && successor(mask.mask_id);
    const parts = boolean?.argument_ids.flatMap((id) => (gone.has(id) ? (copiesOf.get(id) ?? []) : [id]));
    const reshaped = parts !== undefined && boolean!.argument_ids.some((id) => gone.has(id));
    if (!cut && !reshaped) continue;
    after.push({
      kind: "UpdateNode", id: node.id,
      patch: { surface: { ...node.surface, ...(cut ? { mask: { ...mask!, mask_id: cut } } : {}), ...(reshaped ? { boolean: { ...boolean!, argument_ids: parts! } } : {}) } },
    });
  }

  let linksMoved = 0;
  let linksRemoved = 0;
  for (const link of page.prototype?.links ?? []) {
    if (!touches(link, gone)) continue;
    after.push({ kind: "DeletePrototypeLink", page_id: page.id, id: link.id });
    const follow = (id: string, fits: (copy: Node) => boolean): string | null => {
      if (!gone.has(id)) return id;
      return successor(id, fits) ?? null;
    };
    const source = follow(link.source_node_id.value, () => true);
    const target = follow(link.target_frame_id.value, isFrame);
    const change = link.variant_change;
    const instance = change ? follow(change.instance_node_id.value, (copy) => copy.component_ref?.value === nodes.get(change.instance_node_id.value)?.component_ref?.value) : undefined;
    if (source === null || target === null || instance === null) {
      linksRemoved += 1;
      continue;
    }
    linksMoved += 1;
    const { id: _old, source_node_id: _source, target_frame_id: _target, variant_change: _change, ...rest } = link;
    after.push({
      kind: "CreatePrototypeLink", page_id: page.id, id: newId(), ...rest,
      source_node_id: { value: source }, target_frame_id: { value: target },
      ...(change ? { variant_change: { ...change, instance_node_id: { value: instance! } } } : {}),
    });
  }

  const start = page.prototype?.start_frame_id?.value;
  if (start !== undefined && gone.has(start)) {
    const copy = successor(start, isFrame);
    after.push({ kind: "SetPrototypeStartFrame", page_id: page.id, frame_id: copy !== undefined ? { value: copy } : null });
  }
  for (const section of page.sections ?? []) {
    if (!section.frame_ids.some((id) => copiesOf.has(id.value))) continue;
    const frames = section.frame_ids.flatMap(({ value }) => {
      if (!copiesOf.has(value)) return [value];
      return copiesOf.get(value)!.filter((copy) => made.get(copy)!.kind === "frame" && !nodes.get(value)!.parent_id);
    });
    after.push({ kind: "SetSectionFrames", page_id: page.id, id: section.id, frame_ids: frames.map((value) => ({ value })) });
  }

  const removals: Operation[] = targets.map((id) => ({ kind: "DeleteNode", id: { value: id } }));
  return { operations: [...before, ...removals, ...created, ...moves, ...after], rootIds: [...rootIds], linksMoved, linksRemoved };
}
