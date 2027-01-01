// V5-F10 (0.3.7, C209): replace chosen layers with an instance of a component, in one batch.
// The instance takes the parent, the place in the order, the top left corner, the pins and the grid
// cell of the layer, and keeps the component's size. Prototype links on the layer move to the
// instance; links on what is inside it go with it. Links of the site that led to the layer lead to the
// instance. On an instance this is today's swap.
import {
  componentsBySource,
  componentsInUse,
  createId,
  DocumentStore,
  fittedElement,
  layerReasons,
  linksOfComponent,
  linksOfNode,
  linkActionFields,
  normalizedAccessibility,
  owningFrame,
  parseId,
  planInstanceSwap,
  retargetLinks,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";
import { translateNow, type MessageKey } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";

export interface ReplaceSummary {
  layers: number;
  texts: number;
  /** Links on the layers themselves, moved to the instance. */
  links: number;
  /** Links from elsewhere that lead to a layer, removed: a link's target must be a frame. */
  incoming: number;
}

export type ReplaceResult =
  | { ok: true; batch: CanvasBatch; instanceIds: string[]; skipped: string[]; summary: ReplaceSummary }
  | { ok: false; message: string; needsConfirm?: true };

interface Located {
  node: Node;
  /** The nodes of the page or component the layer stands in. */
  nodes: Node[];
  /** The page or component the layer stands in. */
  container: { kind: "page"; index: number } | { kind: "component"; index: number };
}

function locate(document: Document, id: string): Located | null {
  for (let index = 0; index < document.manifest.pages.length; index++) {
    const node = document.manifest.pages[index]!.nodes.find((item) => item.id.value === id);
    if (node) return { node, nodes: document.manifest.pages[index]!.nodes, container: { kind: "page", index } };
  }
  for (let index = 0; index < document.components.length; index++) {
    const node = document.components[index]!.nodes.find((item) => item.id.value === id);
    if (node) return { node, nodes: document.components[index]!.nodes, container: { kind: "component", index } };
  }
  return null;
}

const byId = (nodes: readonly Node[]) => new Map(nodes.map((node) => [node.id.value, node]));

function subtreeIds(nodes: readonly Node[], root: Node): string[] {
  const map = byId(nodes);
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
    for (const child of map.get(id)?.children ?? []) walk(child.value);
  };
  walk(root.id.value);
  return out;
}

function isDescendantOf(nodes: readonly Node[], node: Node, ancestorId: string): boolean {
  const map = byId(nodes);
  const seen = new Set<string>();
  let at: Node | undefined = node;
  while (at?.parent_id && !seen.has(at.id.value)) {
    seen.add(at.id.value);
    if (at.parent_id.value === ancestorId) return true;
    at = map.get(at.parent_id.value);
  }
  return false;
}

function isLocked(nodes: readonly Node[], root: Node): boolean {
  const map = byId(nodes);
  if (subtreeIds(nodes, root).some((id) => map.get(id)?.locked)) return true;
  let at: Node | undefined = root;
  const seen = new Set<string>();
  while (at?.parent_id && !seen.has(at.id.value)) {
    seen.add(at.id.value);
    at = map.get(at.parent_id.value);
    if (at?.locked) return true;
  }
  return false;
}

/** The components a component contains, through all levels, and itself. */
function contains(document: Document, component: Component): Set<string> {
  const all = new Map(componentsInUse(document).map((item) => [item.id.value, item]));
  const found = new Set<string>();
  const walk = (id: string) => {
    if (found.has(id)) return;
    found.add(id);
    for (const node of all.get(id)?.nodes ?? []) {
      if (node.kind === "instance" && node.component_ref) walk(node.component_ref.value);
    }
  };
  walk(component.id.value);
  return found;
}

/** The components whose source this layer stands in, by root or by being inside a component. */
function sourcesOf(document: Document, located: Located): Component[] {
  if (located.container.kind === "component") return [document.components[located.container.index]!];
  const out: Component[] = [];
  for (const [rootId, components] of componentsBySource(document)) {
    const root = located.nodes.find((node) => node.id.value === rootId);
    if (root && (located.node.id.value === rootId || isDescendantOf(located.nodes, located.node, rootId))) out.push(...components);
  }
  return out;
}

/** Whether replacing this layer would change a component's source or a slot frame. */
export function replaceNeedsConfirm(document: Document, nodeIds: readonly string[]): boolean {
  return nodeIds.some((id) => {
    const located = locate(document, id);
    if (!located) return false;
    if (located.container.kind === "component") return true;
    if (sourcesOf(document, located).length > 0) return true;
    // A slot frame is a template node; a page layer is a slot frame only through a component source.
    return located.nodes.some((node) => node.id.value === located.node.id.value && node.slot !== undefined && node.parent_id !== null);
  });
}

export function replaceSummary(document: Document, nodeIds: readonly string[]): ReplaceSummary {
  const located = nodeIds.flatMap((id) => {
    const found = locate(document, id);
    return found ? [found] : [];
  });
  const inChosen = new Set<string>();
  for (const { node, nodes } of located) for (const id of subtreeIds(nodes, node)) inChosen.add(id);
  // Several chosen layers of one page: its links are counted once.
  const pages = new Set(located.flatMap(({ container }) => (container.kind === "page" ? [container.index] : [])));
  const pageLinks = [...pages].flatMap((index) => document.manifest.pages[index]!.prototype?.links ?? []);
  return {
    layers: located.length,
    texts: [...new Set(located.flatMap(({ node, nodes }) => subtreeIds(nodes, node)))].filter((id) =>
      located.some(({ nodes }) => nodes.some((node) => node.id.value === id && node.kind === "text")),
    ).length,
    links: pageLinks.filter((link) => inChosen.has(link.source_node_id.value)).length,
    incoming: pageLinks.filter((link) => inChosen.has(link.target_frame_id.value) && !inChosen.has(link.source_node_id.value)).length,
  };
}

/**
 * The links of the site (`node:<id>`) that led to a replaced layer or to one inside it lead to its instance: the layers' own, those in
 * text, the values of instances and of component variants. They are read from the document as `operations` leave it,
 * so the replaced layers are gone and a swapped instance has the values it keeps. A locked layer stays as it is.
 */
function repointedLinks(document: Document, operations: Operation[], targets: ReadonlyMap<string, string>): Operation[] {
  const retarget = (target: string) => targets.get(target) ?? target;
  // The instance took the link of its layer, which may be the layer itself.
  const own = operations.map((operation): Operation =>
    operation.kind === "UpdateNode" && operation.patch.link
      ? { ...operation, patch: { ...operation.patch, link: { ...operation.patch.link, to: retarget(operation.patch.link.to) } } }
      : operation,
  );
  // Most layers are led to by nothing, and then the document is not worked through.
  const led =
    document.components.some((component) => linksOfComponent(component).some((link) => targets.has(link.target))) ||
    document.manifest.pages.some((page) => page.nodes.some((node) => linksOfNode(node).some((link) => targets.has(link.target))));
  if (!led) return own;
  const store = new DocumentStore({ document });
  // A batch that is refused is refused again, with its message, when it is applied.
  if (!store.applyBatch({ expected_revision: document.manifest.revision, operations: own }).ok) return own;
  const after = store.getDocument();

  const patches = (nodes: readonly Node[]) => {
    const reason = layerReasons(nodes, new Set());
    return nodes.flatMap((node) => {
      if (reason(node.id.value) === "locked" || !linksOfNode(node).some((link) => targets.has(link.target))) return [];
      const copy = structuredClone(node);
      retargetLinks(copy, retarget);
      const patch: NonNullable<Extract<Operation, { kind: "UpdateNode" }>["patch"]> = {};
      if (JSON.stringify(copy.link) !== JSON.stringify(node.link)) patch.link = copy.link;
      if (JSON.stringify(copy.text) !== JSON.stringify(node.text)) patch.text = copy.text;
      if (JSON.stringify(copy.overrides) !== JSON.stringify(node.overrides)) patch.overrides = copy.overrides;
      return [{ id: node.id, patch }];
    });
  };

  for (const page of after.manifest.pages) {
    for (const { id, patch } of patches(page.nodes)) own.push({ kind: "UpdateNode", id, patch });
  }
  for (const component of after.components) {
    const node_patches = patches(component.nodes);
    let moved = false;
    const variants = component.variants?.map((variant) => {
      const holder = { overrides: structuredClone(variant.properties) } as unknown as Node;
      if (!linksOfNode(holder).some((link) => targets.has(link.target))) return variant;
      moved = true;
      retargetLinks(holder, retarget);
      return { ...variant, properties: holder.overrides as typeof variant.properties };
    });
    if (node_patches.length === 0 && !moved) continue;
    own.push({ kind: "UpdateComponent", id: component.id, patch: { ...(node_patches.length > 0 ? { node_patches } : {}), ...(moved ? { variants } : {}) } });
  }
  return own;
}

const fault = (key: MessageKey, params?: Record<string, string | number>): ReplaceResult => ({ ok: false, message: translateNow(key, params) });

export function replaceWithComponentCommand(input: {
  document: Document;
  nodeIds: readonly string[];
  componentId: string;
  confirm?: boolean;
}): ReplaceResult {
  const { document, confirm } = input;
  const target = componentsInUse(document).find((item) => item.id.value === input.componentId);
  if (!target) return fault("replace.fault.missing", { componentId: input.componentId });
  const rootTpl = target.nodes.find((node) => node.id.value === target.root_node_id.value);
  if (!rootTpl) return fault("replace.fault.missing", { componentId: input.componentId });

  const locatedList: Located[] = [];
  for (const id of input.nodeIds) {
    const located = locate(document, id);
    if (!located) return fault("replace.fault.missingLayer", { id });
    locatedList.push(located);
  }
  if (locatedList.length === 0) return fault("replace.fault.none");

  // A cycle would be made when the new component is the source's component, or contains it: then the
  // source would hold, through the new instance, a copy of itself.
  for (const located of locatedList) {
    for (const source of sourcesOf(document, located)) {
      if (contains(document, target).has(source.id.value)) {
        return fault("replace.fault.cycle", { component: target.name, source: source.name });
      }
    }
  }

  // One inside another chosen one is left out; a locked layer is left out and named.
  const kept: Located[] = [];
  const skipped: string[] = [];
  for (const located of locatedList) {
    if (locatedList.some((other) => other !== located && other.node.id.value !== located.node.id.value && isDescendantOf(located.nodes, located.node, other.node.id.value))) {
      skipped.push(layerWord(located.node.name));
      continue;
    }
    if (isLocked(located.nodes, located.node)) {
      skipped.push(layerWord(located.node.name));
      continue;
    }
    kept.push(located);
  }
  if (kept.length === 0) return fault("replace.fault.locked", { names: skipped.join(", ") });

  if (!confirm && (replaceNeedsConfirm(document, kept.map((item) => item.node.id.value)) || kept.some((item) => item.container.kind === "component"))) {
    return { ok: false, message: translateNow("replace.fault.confirm"), needsConfirm: true };
  }

  const operations: Operation[] = [];
  const instanceIds: string[] = [];
  const replaced: { located: Located; instanceId: string }[] = [];
  for (const located of kept) {
    const { node, nodes, container } = located;
    if (node.kind === "instance") {
      if (!node.component_ref) return fault("replace.fault.missingLayer", { id: node.id.value });
      if (!confirm) {
        const plan = planInstanceSwap(document, node, parseId(target.id.value));
        if (!plan.ok) return { ok: false, message: translateNow("replace.fault.swap") };
        if (plan.value.requires_confirmation) return { ok: false, message: translateNow("replace.fault.confirm"), needsConfirm: true };
      }
      operations.push({ kind: "SwapInstance", instance_id: { value: node.id.value }, target_component_id: { value: target.id.value }, ...(confirm ? { confirm: true } : {}) });
      instanceIds.push(node.id.value);
      continue;
    }
    if (container.kind === "component" && document.components[container.index]!.root_node_id.value === node.id.value) {
      return fault("replace.fault.root");
    }
    const instanceId = createId();
    instanceIds.push(instanceId.value);
    replaced.push({ located, instanceId: instanceId.value });
    const index = node.parent_id
      ? (nodes.find((item) => item.id.value === node.parent_id!.value)?.children.findIndex((child) => child.value === node.id.value) ?? -1)
      : document.manifest.pages[container.index]!.ordered_root_ids.findIndex((id) => id.value === node.id.value);
    // The layer goes first: a slot that takes only so many layers has no room for both.
    operations.push({ kind: "DeleteNode", id: { value: node.id.value } });
    operations.push({
      kind: "CreateInstance",
      id: instanceId,
      component_id: { value: target.id.value },
      ...(node.parent_id ? { parent_id: { value: node.parent_id.value } } : container.kind === "page" ? { page_id: { value: document.manifest.pages[container.index]!.id.value } } : {}),
      ...(node.slot !== undefined && node.parent_id ? { slot: node.slot } : {}),
      geometry: { x: node.geometry.x, y: node.geometry.y, width: rootTpl.geometry.width, height: rootTpl.geometry.height, rotation: node.geometry.rotation },
    });
    if (index >= 0) {
      operations.push({ kind: "MoveNode", id: { value: instanceId.value }, parent_id: node.parent_id ? { value: node.parent_id.value } : null, index });
    }
    if (node.placement) operations.push({ kind: "SetPlacement", id: { value: instanceId.value }, placement: node.placement });
    if (node.grid_span) operations.push({ kind: "SetGridSpan", id: { value: instanceId.value }, grid_span: node.grid_span });
    if (node.grid_cell) operations.push({ kind: "SetGridCell", id: { value: instanceId.value }, grid_cell: node.grid_cell });
    // What the layer has as a place, not as a look, goes to the instance: hidden, the role whatever
    // it is (private and confidential alike), and the variable that chooses visibility. The paint
    // and the rest of the bindings are the component's own.
    const patch: NonNullable<Extract<Operation, { kind: "UpdateNode" }>["patch"]> = {};
    if (!node.visible) patch.visible = false;
    if (node.semantic_role) patch.semantic_role = node.semantic_role;
    if (node.token_bindings?.visible) patch.token_bindings = { visible: node.token_bindings.visible };
    // What it is for and what it is called stay too. The words for its picture do not: the component shows another one.
    const element = fittedElement(rootTpl.kind, node.element);
    if (element) patch.element = element;
    const { label, selected } = node.accessibility ?? {};
    const accessibility = normalizedAccessibility({ ...(label ? { label } : {}), ...(selected ? { selected } : {}) });
    if (accessibility) patch.accessibility = accessibility;
    // Where the layer led, the instance leads.
    if (node.link) patch.link = node.link;
    if (Object.keys(patch).length > 0) operations.push({ kind: "UpdateNode", id: { value: instanceId.value }, patch });
    // For a range of widths too: how large it is and how its content lies are the component's own.
    for (const override of node.width_overrides ?? []) {
      const { visible, placement, grid_span, grid_cell } = override.set;
      const set = { ...(visible !== undefined ? { visible } : {}), ...(placement !== undefined ? { placement } : {}), ...(grid_span !== undefined ? { grid_span } : {}), ...(grid_cell !== undefined ? { grid_cell } : {}) };
      if (Object.keys(set).length > 0) operations.push({ kind: "SetWidthOverride", id: { value: instanceId.value }, range_ids: override.range_ids, set });
    }
  }

  // Links are decided once per page, from the original document: a link from a replaced layer moves
  // to its instance when its target survives; every other link touching a replaced layer, or what
  // is inside it, goes once. Deciding per layer would move or delete a link twice when both ends
  // are chosen, or when a link leads from one chosen layer to another.
  const byPage = new Map<number, { instanceByRoot: Map<string, string>; inside: Set<string> }>();
  for (const { located, instanceId } of replaced) {
    if (located.container.kind !== "page") continue;
    const entry = byPage.get(located.container.index) ?? { instanceByRoot: new Map(), inside: new Set<string>() };
    entry.instanceByRoot.set(located.node.id.value, instanceId);
    for (const id of subtreeIds(located.nodes, located.node)) entry.inside.add(id);
    byPage.set(located.container.index, entry);
  }
  for (const [index, entry] of byPage) {
    const page = document.manifest.pages[index]!;
    const nodes = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const link of page.prototype?.links ?? []) {
      const instanceId = entry.instanceByRoot.get(link.source_node_id.value);
      // A link moves only when its target survives: a link's target must be a frame, and the
      // instance is not one, so a link into a replaced layer or its inside (itself included) is lost.
      // The same holds for the instance a link changes. A link that acts on the screen around it belongs to the
      // screen around the new instance, also where the layer was a frame itself.
      const parentId = nodes.get(link.source_node_id.value)?.parent_id?.value;
      const parent = parentId ? nodes.get(parentId) : undefined;
      const ownFrame = link.action === "close_overlay" || link.action === "set_variant";
      const target = ownFrame ? (parent && owningFrame(page, parent)?.id) : link.target_frame_id;
      const changed = link.variant_change?.instance_node_id.value;
      if (instanceId && target && !entry.inside.has(target.value) && !(changed && entry.inside.has(changed))) {
        operations.push({
          kind: "CreatePrototypeLink",
          page_id: { value: page.id.value },
          id: { value: createId().value },
          source_node_id: { value: instanceId },
          trigger: link.trigger,
          target_frame_id: { value: target.value },
          ...(link.delay_ms !== undefined ? { delay_ms: link.delay_ms } : {}),
          ...linkActionFields(link),
        });
      }
      // The original goes once, whether it moved above or not.
      if (entry.inside.has(link.source_node_id.value) || entry.inside.has(link.target_frame_id.value)) {
        operations.push({ kind: "DeletePrototypeLink", page_id: { value: page.id.value }, id: { value: link.id.value } });
      }
    }
  }

  const targets = new Map(replaced.flatMap(({ located, instanceId }) => subtreeIds(located.nodes, located.node).map((id) => [`node:${id}`, `node:${instanceId}`] as const)));

  return {
    ok: true,
    batch: { expected_revision: document.manifest.revision, operations: targets.size > 0 ? repointedLinks(document, operations, targets) : operations },
    instanceIds,
    skipped,
    summary: replaceSummary(document, kept.map((item) => item.node.id.value)),
  };
}
