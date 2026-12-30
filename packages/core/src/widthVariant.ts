// `components.width-variant.1`: which variant each instance is drawn with at the width of its frame. The
// engine decides it in `adapter/src/projection/width_variant.rs`; this is the same answer for what reads the
// document without the engine.
import { carriedChoices, carryWidthAxis, memberForWidth, setOfComponent, variantSwitch, type ComponentSet } from "./componentSets";
import type { Operation } from "./commands";
import { documentInUse, setsForValues } from "./library";
import { instanceSizeMode } from "./ownSize";
import type { SlotRekey } from "./slots";
import type { BreakpointRange } from "./widthOverrides";
import type { Component, Document, Node } from "./index";
import { activeRange } from "./widthOverrides";

/** What chooses the range of each frame. */
export interface WidthChoice {
  /** One range for every frame, or none with null: a media query of an export. Absent: each frame's own. */
  range?: string | null;
  /** The width of the window a filling frame takes; else its own width. */
  viewport?: number;
  /** Layers that are in another range than their frame, by layer id. */
  instances?: ReadonlyMap<string, string>;
}

/** The sets that follow the width; empty for a document where nothing changes with it. */
export function widthSets(document: Document): ComponentSet[] {
  const sets = setsForValues(document);
  return (document.manifest.breakpoints?.length ?? 0) > 0 && sets.some((set) => set.width_axis !== undefined) ? sets : [];
}

/**
 * The width that chooses the range of a frame. The engine measures a frame that hugs its content; here it
 * has its stored width.
 */
function frameWidth(document: Document, frame: Node, viewport: number | undefined): number {
  const component = frame.kind === "instance" ? document.components.find((item) => item.id.value === frame.component_ref?.value) : undefined;
  const template = component?.nodes.find((node) => node.id.value === component.root_node_id.value);
  const mode = (template ? instanceSizeMode(template, frame) : frame.size_mode)[0];
  const own = frame.geometry.width > 0 || !template ? frame.geometry.width : template.geometry.width;
  const limits = template ?? frame;
  const width = mode === "fill" ? (viewport ?? own) : own;
  return mode === "hug" ? width : Math.min(Math.max(width, limits.min[0]), Math.max(limits.max[0], limits.min[0]));
}

/** The range of every layer of the pages that stands under a frame in one, by layer id. */
export function widthRanges(document: Document, at: WidthChoice = {}): Map<string, BreakpointRange> {
  const out = new Map<string, BreakpointRange>();
  const breakpoints = document.manifest.breakpoints ?? [];
  if (breakpoints.length === 0 || (at.range === null && !at.instances)) return out;
  const named = (id: string | null | undefined) => breakpoints.find((range) => range.id.value === id);
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const ofFrame = new Map<string, BreakpointRange | undefined>();
    for (const node of page.nodes) {
      let frame = node;
      // Bounded: a stored cycle of parents must not hang the export.
      for (let left = byId.size; frame.parent_id && left > 0; left -= 1) {
        const parent = byId.get(frame.parent_id.value);
        if (!parent) break;
        frame = parent;
      }
      if (!ofFrame.has(frame.id.value)) {
        const range = at.range !== undefined ? named(at.range) : (activeRange(breakpoints, frameWidth(document, frame, at.viewport)) ?? undefined);
        ofFrame.set(frame.id.value, range);
      }
      const own = at.instances?.get(node.id.value);
      const range = own === undefined ? ofFrame.get(frame.id.value) : named(own);
      if (range) out.set(node.id.value, range);
    }
  }
  return out;
}

export interface WidthSwitch {
  /** The instance as it is drawn. */
  node: Node;
  /** The content that stands in another slot of that variant. */
  slots: SlotRekey[];
}

/**
 * The instance as a range of this name draws it, or null when it stays as it is. `content` is what stands in
 * its slots. It carries values, size and content as a switch by hand does; content the other variant cannot
 * take keeps the instance as it is.
 */
export function instanceForWidth(document: Document, sets: readonly ComponentSet[], node: Node, rangeName: string, content: readonly Node[]): WidthSwitch | null {
  const id = node.component_ref?.value;
  const set = id === undefined ? undefined : setOfComponent(sets, id)?.set;
  const member = set && memberForWidth(set, id!, rangeName);
  const from: Component | undefined = member ? document.components.find((item) => item.id.value === id) : undefined;
  const to = member ? document.components.find((item) => item.id.value === member) : undefined;
  if (!set || !from || !to) return null;
  const switched = variantSwitch(document, node, set, to, content);
  if (!switched.ok) return null;
  const { overrides, follow, slots } = switched.value;
  const next: Node = { ...node, component_ref: { value: to.id.value }, overrides, ...follow };
  if (node.variant) {
    const choices = carriedChoices(from, to, node.variant);
    if (Object.keys(choices).length > 0) next.variant = choices;
    else delete next.variant;
  }
  return { node: next, slots };
}

/**
 * The document with its page instances on the variants they are drawn with, for what looks into an instance by
 * the layers of its component (Preview). Only below frames of one fixed width: the engine measures the others,
 * and it keeps what is chosen here as a value chosen by hand. The stored document is not changed.
 */
export function documentAtWidth(document: Document): Document {
  const used = documentInUse(document);
  const sets = widthSets(used);
  if (sets.length === 0) return document;
  const ranges = widthRanges(used);
  let changed = false;
  const pages = document.manifest.pages.map((page) => {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const next = new Map<string, Node>();
    for (const node of page.nodes) {
      const range = ranges.get(node.id.value);
      if (node.kind !== "instance" || !range) continue;
      let frame = node;
      for (let left = byId.size; frame.parent_id && left > 0; left -= 1) frame = byId.get(frame.parent_id.value) ?? frame;
      if (frame.kind === "instance" || frame.size_mode[0] !== "fixed") continue;
      const content = node.children.flatMap((child) => byId.get(child.value) ?? []);
      const switched = instanceForWidth(used, sets, node, range.name, content);
      if (!switched) continue;
      changed = true;
      next.set(node.id.value, { ...switched.node, ...(next.has(node.id.value) ? { slot: next.get(node.id.value)!.slot } : {}) });
      for (const [layer, slot] of switched.slots) {
        if (layer.slot === slot) continue;
        const own = next.get(layer.id.value) ?? layer;
        const { slot: _slot, ...rest } = own;
        next.set(layer.id.value, slot === undefined ? rest : { ...rest, slot });
      }
    }
    return next.size === 0 ? page : { ...page, nodes: page.nodes.map((node) => next.get(node.id.value) ?? node) };
  });
  return changed ? { ...document, manifest: { ...document.manifest, pages } } : document;
}

/** The ranges in which instances of the set are drawn with another variant than the usual one. */
export function widthSwitchRanges(set: ComponentSet, ranges: readonly BreakpointRange[]): BreakpointRange[] {
  return ranges.filter((range) => set.members.some((member) => memberForWidth(set, member.component_id.value, range.name) !== null));
}

/** The sets after a step that changes one of them, as far as which variants they have is concerned. */
export function setsAfter(sets: readonly ComponentSet[], operation: Operation): ComponentSet[] {
  if (operation.kind === "DeleteComponentSet") return sets.filter((set) => set.id.value !== operation.id.value);
  if (operation.kind === "DeleteComponent") {
    return sets.map((set) => ({ ...set, members: set.members.filter((member) => member.component_id.value !== operation.id.value) }));
  }
  if (operation.kind !== "UpdateComponentSet") return [...sets];
  const { patch } = operation;
  return sets.map((set) => {
    if (set.id.value !== operation.id.value) return set;
    const axis = patch.width_axis !== undefined ? (patch.width_axis ?? undefined) : patch.axes ? carryWidthAxis(set, patch.axes, patch.members) : set.width_axis;
    const { width_axis: _axis, ...rest } = set;
    return { ...rest, axes: patch.axes ?? set.axes, members: patch.members ?? set.members, ...(axis === undefined ? {} : { width_axis: axis }) };
  });
}

/** The sets that stop changing in some range, with the names of those ranges as they were. */
export function widthLosses(
  before: { sets: readonly ComponentSet[]; ranges: readonly BreakpointRange[] },
  after: { sets: readonly ComponentSet[]; ranges: readonly BreakpointRange[] },
): Array<{ set: string; ranges: string[] }> {
  return before.sets.flatMap((set) => {
    const next = after.sets.find((item) => item.id.value === set.id.value);
    const left = new Set(next ? widthSwitchRanges(next, after.ranges).map((range) => range.id.value) : []);
    const lost = widthSwitchRanges(set, before.ranges).filter((range) => !left.has(range.id.value));
    return lost.length > 0 ? [{ set: set.name, ranges: lost.map((range) => range.name) }] : [];
  });
}
