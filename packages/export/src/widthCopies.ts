// `components.width-variant.1` in the exports. A page instance that is drawn otherwise in a width range is either
// written once, with the other styles in the media rules of that range, or, where words, pictures or layers
// differ, a second time: its copy stands beside it, each is shown in its own ranges, and the copy's ids carry the
// range. Only below a frame that fills the width, which is where the values of a range are written at all.
import {
  percentsOfNothing,
  controlsOfInstance,
  documentInUse,
  instanceForWidth,
  instanceSizeMode,
  nodeForRange,
  parseId,
  setOverrideValues,
  widthSets,
  type ComponentSet,
  type Document,
  type Id,
  type Node,
  type Page,
  type WidthChoice,
} from "@layouthero/core";
import { expandInstances, type ExpandedDocument } from "./expandInstances";
import { escapeCssIdent } from "./html";

export interface ExportExpansion extends ExpandedDocument {
  /** The document with the second copies, from which `document` was expanded. */
  source: Document;
  /** What every expansion of that document is asked for. */
  choice: WidthChoice;
  /** By range and layer id: the layer as that range draws it, where one set of elements takes both. */
  alternatives: Map<string, Map<string, Node>>;
}

/** Fields of a layer that a media rule can say otherwise. */
const STYLE_FIELDS = new Set(["id", "parent_id", "children", "geometry", "size_mode", "min", "max", "layout", "paint", "opacity", "visible", "token_bindings", "width_overrides", "slot"]);
/** Kinds written as a plain box or words; the others are drawings, whose markup holds their sizes and colours. */
const STYLED_KINDS = new Set(["frame", "rect", "group", "text"]);

/** The layers of one page instance, in the order of their tree. */
function walk(byId: ReadonlyMap<string, Node>, id: string, out: Node[] = []): Node[] {
  const node = byId.get(id);
  if (!node) return out;
  out.push(node);
  for (const child of node.children) walk(byId, child.value, out);
  return out;
}

function contentOf(node: Node, root: boolean): string {
  const styled = STYLED_KINDS.has(node.kind) && (node.surface?.fills?.length ?? 0) === 0;
  const rest = Object.entries(node).filter(([key]) => !(styled ? STYLE_FIELDS.has(key) : key === "id" || key === "parent_id" || key === "children") && !(root && key === "name"));
  return JSON.stringify([rest.sort(([a], [b]) => (a < b ? -1 : 1)), node.children.length]);
}

/** Whether two expansions of one instance differ in styles only. */
const stylesOnly = (base: readonly Node[], other: readonly Node[]): boolean =>
  base.length === other.length && base.every((node, at) => contentOf(node, at === 0) === contentOf(other[at]!, at === 0));

interface Looked {
  /** The layers of the instance as expanded, root first. */
  layers: Node[];
  signature: string;
}

/** The page without the other page instances, so that one is expanded with the modes of its place. */
function alone(source: Document, page: Page, wanted: ReadonlySet<string>, others: ReadonlySet<string>): Document {
  const nodes = page.nodes.filter((node) => wanted.has(node.id.value) || !others.has(node.id.value));
  return { ...source, manifest: { ...source.manifest, pages: [{ ...page, nodes }] } };
}

interface Candidate {
  page: Page;
  node: Node;
  /** The instance and the layers of the page inside it. */
  subtree: Node[];
  /** The frame follows the window, so its ranges are written. */
  fluid: boolean;
  /** The ranges, in the order of the document, where it is drawn otherwise. */
  changes: Array<{ range: string; looked: Looked }>;
  base: Looked;
}

/** The outermost page instances that some range draws otherwise. */
function candidates(source: Document): Candidate[] {
  const used = documentInUse(source);
  if (widthSets(used).length === 0) return [];
  const ranges = source.manifest.breakpoints ?? [];
  const found: Candidate[] = [];
  for (const page of source.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const chain = (node: Node): Node[] => {
      const out = [node];
      for (let left = byId.size; out.at(-1)!.parent_id && left > 0; left -= 1) {
        const parent = byId.get(out.at(-1)!.parent_id!.value);
        if (!parent) break;
        out.push(parent);
      }
      return out;
    };
    const outermost = page.nodes.filter((node) => node.kind === "instance" && chain(node).slice(1).every((parent) => parent.kind !== "instance"));
    const subtrees = new Map(outermost.map((node) => [node.id.value, walk(byId, node.id.value)]));
    const inInstances = new Set([...subtrees.values()].flatMap((list) => list.map((node) => node.id.value)));
    for (const node of outermost) {
      const subtree = subtrees.get(node.id.value)!;
      const wanted = new Set(subtree.map((item) => item.id.value));
      const mini = alone(source, page, wanted, inInstances);
      const look = (range: string | null): Looked => {
        const expanded = expandInstances(mini, { range: null, ...(range === null ? {} : { instances: new Map(subtree.map((item) => [item.id.value, range])) }) });
        const layers = walk(new Map(expanded.document.manifest.pages[0]!.nodes.map((item) => [item.id.value, item])), node.id.value);
        return { layers, signature: JSON.stringify(layers) };
      };
      const base = look(null);
      const changes = ranges.map((range) => ({ range: range.id.value, looked: look(range.id.value) })).filter((change) => change.looked.signature !== base.signature);
      if (changes.length === 0) continue;
      const frame = chain(node).at(-1)!;
      const component = frame.kind === "instance" ? used.components.find((item) => item.id.value === frame.component_ref?.value) : undefined;
      const template = component?.nodes.find((item) => item.id.value === component.root_node_id.value);
      const mode = template ? instanceSizeMode(template, frame) : frame.size_mode;
      found.push({ page, node, subtree, fluid: mode[0] === "fill", changes, base });
    }
  }
  return found;
}

/** The ranges in which a frame of the page holds an instance that is drawn otherwise, by frame id. */
export function switchingRanges(source: Document): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { page, node, changes } of candidates(source)) {
    const byId = new Map(page.nodes.map((item) => [item.id.value, item]));
    let frame = node;
    for (let left = byId.size; frame.parent_id && left > 0; left -= 1) frame = byId.get(frame.parent_id.value) ?? frame;
    const ranges = out.get(frame.id.value) ?? new Set<string>();
    for (const change of changes) ranges.add(change.range);
    out.set(frame.id.value, ranges);
  }
  return out;
}

/**
 * The id of a layer in the copy for a range. A class name is the id with its other signs made into hyphens, so
 * no layer of the document and no other copy may read the same that way.
 */
function copyId(id: string, range: string, taken: Set<string>): string {
  const tag = `~at-${range}`.slice(0, 64);
  let found = `${id.slice(0, 128 - tag.length)}${tag}`;
  for (let at = 2; taken.has(escapeCssIdent(found)); at += 1) found = `${id.slice(0, 122 - tag.length)}${tag}~${at}`;
  taken.add(escapeCssIdent(found));
  return found;
}

/** Whether the looks of a control stand in the instance, in either variant: their rules are per element. */
function hasControls(document: Document, node: Node): boolean {
  return controlsOfInstance(document, node).length > 0;
}

/** Puts a second copy of an instance beside it, shown in `ranges` only. */
function withCopy(page: Page, used: Document, sets: ComponentSet[], candidate: Candidate, ranges: string[], rangeNames: ReadonlyMap<string, string>, taken: Set<string>): { page: Page; ids: Map<string, string>; rootId: string } {
  const range = ranges[0]!;
  const ids = new Map(candidate.subtree.map((node) => [node.id.value, copyId(node.id.value, range, taken)]));
  const original = page.nodes.find((node) => node.id.value === candidate.node.id.value)!;
  const content = candidate.subtree.filter((node) => node.parent_id?.value === candidate.node.id.value);
  // Named by its variant, so that the looks of its controls are those of that variant.
  const switched = instanceForWidth(used, sets, original, rangeNames.get(range)!, content);
  const slots = new Map(switched?.slots.map(([layer, slot]) => [layer.id.value, slot]) ?? []);
  const copies = candidate.subtree.map((stored): Node => {
    const node = stored.id.value === original.id.value ? (switched?.node ?? original) : stored;
    const slot = slots.has(stored.id.value) ? slots.get(stored.id.value) : node.slot;
    const copy: Node = {
      ...node,
      id: parseId(ids.get(stored.id.value)!),
      children: node.children.map((child) => parseId(ids.get(child.value) ?? child.value)),
      ...(stored.id.value !== original.id.value && node.parent_id ? { parent_id: parseId(ids.get(node.parent_id.value) ?? node.parent_id.value) } : {}),
    };
    if (slot === undefined) delete copy.slot;
    else copy.slot = slot;
    return copy;
  });
  const rootId = ids.get(original.id.value)!;
  const shown = ranges.map((id) => ({ id: parseId(id), visible: nodeForRange(original, id).visible }));
  let copyOverrides = copies[0]!.width_overrides;
  let ownOverrides = original.width_overrides;
  for (const { id, visible } of shown) {
    copyOverrides = setOverrideValues(copyOverrides, [id], { visible });
    ownOverrides = setOverrideValues(ownOverrides, [id], { visible: false });
  }
  copies[0] = { ...copies[0]!, visible: false, width_overrides: copyOverrides };
  const beside = (list: Id[]) => list.flatMap((id) => (id.value === original.id.value ? [id, parseId(rootId)] : [id]));
  const nodes = page.nodes.flatMap((node) => {
    if (node.id.value === original.id.value) return [{ ...node, width_overrides: ownOverrides }, ...copies];
    return [node.id.value === original.parent_id?.value ? { ...node, children: beside(node.children) } : node];
  });
  return { page: { ...page, nodes, ordered_root_ids: beside(page.ordered_root_ids) }, ids, rootId };
}

/** `size_rel` without its height; `null` when nothing is left of it. */
const withoutHeight = (rel: NonNullable<Node["size_rel"]>): Node["size_rel"] | null => (rel.width ? { width: rel.width } : null);

/** A percent of rows nothing gives a height is left out, for every width: the layer is written with its own height. */
function withKnownPercents(expansion: ExportExpansion): ExportExpansion {
  const ranges = expansion.document.manifest.breakpoints ?? [];
  const asks = (rel: Node["size_rel"]): boolean => rel?.height?.of === "parent";
  let changed = false;
  const pages = expansion.document.manifest.pages.map((page) => {
    if (!page.nodes.some((node) => asks(node.size_rel) || node.width_overrides?.some(({ set }) => asks(set.size_rel ?? undefined)))) return page;
    const unknown = percentsOfNothing(page.nodes);
    const inRanges = ranges.map((range) => ({ id: range.id, unknown: percentsOfNothing(page.nodes.map((node) => nodeForRange(node, range.id.value))) }));
    if (unknown.size === 0 && inRanges.every((range) => range.unknown.size === 0)) return page;
    changed = true;
    return {
      ...page,
      nodes: page.nodes.map((node) => {
        const id = node.id.value;
        const base = unknown.has(id) ? withoutHeight(node.size_rel!) : (node.size_rel ?? null);
        let overrides = node.width_overrides;
        for (const range of inRanges) {
          const form = nodeForRange(node, range.id.value).size_rel ?? null;
          const wanted = range.unknown.has(id) ? withoutHeight(form!) : form;
          // Written only where the range would else take the wrong one from the usual values.
          if (wanted !== form || (unknown.has(id) && form === (node.size_rel ?? null))) overrides = setOverrideValues(overrides, [range.id], { size_rel: wanted ?? null });
        }
        if (overrides === node.width_overrides && !unknown.has(id)) return node;
        const { size_rel: _rel, width_overrides: _overrides, ...bare } = node;
        return { ...bare, ...(base ? { size_rel: base } : {}), ...(overrides ? { width_overrides: overrides } : {}) };
      }),
    };
  });
  return changed ? { ...expansion, document: { ...expansion.document, manifest: { ...expansion.document.manifest, pages } } } : expansion;
}

/** `source` expanded as the exports write it: the usual variants, and what the ranges need beside them. */
export function expandForExport(source: Document): ExportExpansion {
  const found = candidates(source);
  const alternatives = new Map<string, Map<string, Node>>();
  if (found.length === 0) return withKnownPercents({ ...expandInstances(source, { range: null }), source, choice: { range: null }, alternatives });
  const used = documentInUse(source);
  const sets = widthSets(used);
  const rangeNames = new Map((source.manifest.breakpoints ?? []).map((range) => [range.id.value, range.name]));
  const instances = new Map<string, string>();
  const copied: Array<{ rootId: string; original: string }> = [];
  let pages = source.manifest.pages;
  const taken = new Set(pages.flatMap((page) => page.nodes.map((node) => escapeCssIdent(node.id.value))));
  for (const candidate of found) {
    if (!candidate.fluid) continue;
    // Ranges that draw it alike share one copy.
    const groups = new Map<string, { ranges: string[]; layers: Node[] }>();
    for (const { range, looked } of candidate.changes) {
      const group = groups.get(looked.signature) ?? { ranges: [], layers: looked.layers };
      group.ranges.push(range);
      groups.set(looked.signature, group);
    }
    for (const group of groups.values()) {
      const index = pages.findIndex((page) => page.id.value === candidate.page.id.value);
      if (stylesOnly(candidate.base.layers, group.layers) && !hasControls(used, candidate.node)) {
        for (const range of group.ranges) {
          const byLayer = alternatives.get(range) ?? new Map<string, Node>();
          candidate.base.layers.forEach((base, at) => {
            const { id, parent_id, children } = base;
            byLayer.set(id.value, { ...group.layers[at]!, id, parent_id, children });
          });
          alternatives.set(range, byLayer);
        }
        continue;
      }
      const copy = withCopy(pages[index]!, used, sets, candidate, group.ranges, rangeNames, taken);
      pages = pages.map((page, at) => (at === index ? copy.page : page));
      for (const id of copy.ids.values()) instances.set(id, group.ranges[0]!);
      copied.push({ rootId: copy.rootId, original: candidate.node.id.value });
    }
  }
  const augmented = pages === source.manifest.pages ? source : { ...source, manifest: { ...source.manifest, pages } };
  const choice: WidthChoice = { range: null, instances };
  const expanded = expandInstances(augmented, choice);
  // A remark about a copy is one about the instance it copies.
  for (const { rootId, original } of copied) {
    for (const [layer, instance] of expanded.templateLayers) if (instance.value === rootId) expanded.templateLayers.set(layer, parseId(original));
    expanded.templates.set(rootId, original);
    expanded.templateLayers.set(rootId, parseId(original));
  }
  const diagnostics = found.some((candidate) => !candidate.fluid)
    ? [...expanded.diagnostics, ...found.filter((candidate) => !candidate.fluid).map((candidate) => ({
        ruleId: "WIDTH_OVERRIDES_ROOT_NOT_FILL",
        severity: "warning" as const,
        nodeId: candidate.node.id,
        message: `Instance "${candidate.node.name}" stands in a frame that does not fill the width, so it is exported with its usual variant: a media query follows the window, not this frame.`,
        suggestion: "Set the width of the root frame to Fill.",
      }))]
    : expanded.diagnostics;
  return withKnownPercents({ ...expanded, diagnostics, source: augmented, choice, alternatives });
}
