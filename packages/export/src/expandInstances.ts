// Component instances as ordinary layers, the tree the engine renders (DS07). Mirrors the instance
// expansion in benchmarks/native/adapter/src/projection.rs. Export-only: the document is not changed.
import {
  combinedOpacity,
  instanceRootOverrides, instanceSizeMode, instanceSizeRel,
  ownsSide,
  instanceSurface,
  mergedElement,
  documentInUse,
  effectiveArtworkTheme,
  isPrivateLayer,
  keptAccessibility,
  mergedAccessibility,
  normalizedLayerLink,
  cutId,
  parseId,
  resolveInstance,
  nestedValues,
  slotPlacement,
  keepModes,
  instanceForWidth,
  widthRanges,
  widthSets,
  withBoundValues,
  type ComponentSet,
  type SlotRekey,
  type WidthChoice,
  type Component,
  type ComponentDiagnosticCode,
  type Document,
  type Id,
  type Node,
  type ResolvedInstance,
} from "@layouthero/core";
import type { ExportDiagnostic } from "./types";

// Same limits as the engine.
const MAX_INSTANCE_DEPTH = 16;
const MAX_EXPANDED_NODES = 10_000;

/** Shared by all levels of one page instance. */
interface Expansion {
  used: Set<string>;
  /** Components from the page instance down to the level being expanded. */
  chain: string[];
  nodes: number;
  out: Node[];
  /** The component's layer behind every layer that got an id of its own here. */
  templates: Map<string, string>;
  /** The page instance; a layer inside it does not exist in the document, so findings point here. */
  pageInstance: Id;
  diagnostics: ExportDiagnostic[];
  /** Content drawn inside a slot frame: the layer, and the layer that takes it. */
  adopted: Map<string, Id>;
  /** The width range of the frame, and the sets that follow it: for the variants of nested instances. */
  width?: { range: string; sets: ComponentSet[] };
  /** Layers that stand for a private component: what a screen reader hears of them stays out. */
  secret: Set<string>;
}

/** Content with the slots it takes in the variant drawn at this width. */
function inSlots(content: readonly Node[], slots: readonly SlotRekey[]): Node[] {
  return content.map((node) => {
    const found = slots.find(([layer]) => layer.id.value === node.id.value);
    if (!found) return node;
    const { slot: _slot, ...rest } = node;
    return found[1] === undefined || found[1] === null ? rest : { ...rest, slot: found[1] };
  });
}

const RESOLVE_RULES: Partial<Record<ComponentDiagnosticCode, string>> = {
  missing_source: "INSTANCE_SOURCE_MISSING",
  invalid_variant: "INSTANCE_VARIANT_INVALID",
  invalid_override: "INSTANCE_OVERRIDE_IGNORED",
  orphaned_override: "INSTANCE_OVERRIDE_IGNORED",
};

/** What the instance asks for and does not get, as the engine reports it. */
function reportResolution(instance: Node, resolved: ResolvedInstance, state: Expansion): void {
  if (instance.variant_tokens) {
    state.diagnostics.push({
      ruleId: "VARIANT_WRITTEN_AS_CHOSEN",
      severity: "info",
      nodeId: state.pageInstance,
      message: `A variable chooses the variant of instance ${instance.id.value}; the export writes the variant chosen now.`,
    });
  }
  for (const item of resolved.diagnostics) {
    state.diagnostics.push({
      ruleId: RESOLVE_RULES[item.code] ?? "INSTANCE_INVALID",
      severity: "warning",
      nodeId: state.pageInstance,
      message:
        item.code === "invalid_override" || item.code === "orphaned_override"
          ? `The change ${item.key} on instance ${resolved.instance_id.value} is ignored, in the export as in the editor: ${item.message}.`
          : `${item.message}.`,
    });
  }
}

function synthId(instanceId: string, templateId: string, used: Set<string>): Id {
  const base = `${instanceId}__${templateId}`;
  let candidate = cutId(base);
  for (let suffix = 1; used.has(candidate); suffix += 1) {
    const tag = `_${suffix}`;
    candidate = `${cutId(base, 128 - tag.length)}${tag}`;
  }
  used.add(candidate);
  return parseId(candidate);
}

const PLACED = ["visible", "width", "height"] as const;

/** The bindings of an expanded root: the template's, with those of the instance layer for its place. */
function placedBindings(template: Node, instance: Node): Node["token_bindings"] {
  const bindings = { ...template.token_bindings };
  for (const key of PLACED) {
    // A side the instance leaves at zero keeps the size of the component, and its variable.
    const size = key === "visible" ? 1 : instance.geometry[key];
    const own = instance.token_bindings?.[key];
    if (own) bindings[key] = own;
    else if (size > 0 || (key !== "visible" && ownsSide(instance, key === "width" ? 0 : 1))) delete bindings[key];
  }
  // The variable that fades the instance names the opacity of the layer, where the component does not fade itself.
  const faded = instance.token_bindings?.opacity;
  if (faded && template.opacity == null && !bindings.opacity) bindings.opacity = faded;
  return Object.keys(bindings).length > 0 ? bindings : null;
}

/** The layer with this record, or without one. */
function say(layer: Node, record: Node["accessibility"]): void {
  if (record) layer.accessibility = record;
  else delete layer.accessibility;
}

/** Marks private layers, instances of private components, and all layers inside them for checks. */
function collectPrivateLayers(nodes: readonly Node[], secret: ReadonlySet<string>, privateLayers: Set<string>): void {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const stack = nodes.filter((node) => isPrivateLayer(node) || secret.has(node.id.value));
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (privateLayers.has(node.id.value)) continue;
    privateLayers.add(node.id.value);
    for (const child of node.children) {
      const found = byId.get(child.value);
      if (found) stack.push(found);
    }
  }
}

/** The content of an instance that stands in a template, under the ids this expansion gives it. */
function nestedContent(resolved: ResolvedInstance, placed: Node, ids: ReadonlyMap<string, Id>): Node[] {
  return placed.children.flatMap((child) => {
    const node = resolved.resolved_nodes.find((item) => item.template_node_id.value === child.value)?.node;
    const id = ids.get(child.value);
    return node && id ? [{ ...node, id }] : [];
  });
}

/**
 * Appends the layers of `instance` to `state.out`, the root first; false when it has nothing to expand. `content`
 * is what the instance holds.
 */
function expand(document: Document, instance: Node, content: readonly Node[], resolved: ResolvedInstance, state: Expansion): boolean {
  const component = document.components.find((c) => c.id.value === resolved.component_id?.value);
  if (!component || resolved.resolved_nodes.length === 0) return false;
  const rootTemplate = component.root_node_id.value;
  const placement = slotPlacement(component, content);
  const fallback = placement.hidden;
  const inFrame = new Set([...placement.into.values()].flat());
  state.chain.push(component.id.value);
  state.nodes += resolved.resolved_nodes.length;

  const ids = new Map<string, Id>([[rootTemplate, instance.id]]);
  for (const item of resolved.resolved_nodes) {
    const template = item.template_node_id.value;
    if (template === rootTemplate) continue;
    const id = synthId(instance.id.value, template, state.used);
    ids.set(template, id);
    state.templates.set(id.value, template);
  }

  // The root goes first: callers rely on it, and a parent precedes its children.
  const ordered = [...resolved.resolved_nodes].sort(
    (a, b) => Number(b.template_node_id.value === rootTemplate) - Number(a.template_node_id.value === rootTemplate),
  );
  for (const item of ordered) {
    const template = item.template_node_id.value;
    if (fallback.has(template)) continue;
    const layer: Node = {
      ...item.node,
      id: ids.get(template)!,
      layout: item.effective_layout,
      paint: item.effective_paint,
      children: item.node.children.filter((c) => !fallback.has(c.value)).flatMap((c) => ids.get(c.value) ?? []),
      parent_id: item.node.parent_id ? (ids.get(item.node.parent_id.value) ?? null) : null,
    };
    const held = placement.into.get(template);
    if (held) {
      layer.children = [...layer.children, ...held.map((value) => ({ value }))];
      for (const value of held) state.adopted.set(value, layer.id);
    }
    // A nested instance is resolved before its layer stands in a page: the modes in force go with it.
    keepModes(item.node, layer);
    // A layer that shows another picture than the component's takes no description along.
    const ownNode = component.nodes.find((node) => node.id.value === template);
    say(layer, ownNode ? keptAccessibility(item.node, ownNode) : layer.accessibility);
    if (template === rootTemplate) {
      if (isPrivateLayer(item.node)) state.secret.add(instance.id.value);
      say(layer, mergedAccessibility(instance.accessibility, layer.accessibility));
      // The instance, not the template root, is the layer placed in its parent.
      const { width, height } = instance.geometry;
      Object.assign(layer, {
        name: instance.name,
        locked: instance.locked,
        semantic_role: instance.semantic_role ?? layer.semantic_role,
        element: mergedElement(instance.element, layer.element),
        parent_id: instance.parent_id,
        // A hidden main layer hides the copy.
        visible: instance.visible && item.node.visible,
        placement: instance.placement,
        grid_span: instance.grid_span,
        grid_cell: instance.grid_cell,
        size_mode: instanceSizeMode(item.node, instance),
        width_overrides: instanceRootOverrides(item.node, instance),
        geometry: {
          ...instance.geometry,
          width: width > 0 ? width : layer.geometry.width,
          height: height > 0 ? height : layer.geometry.height,
        },
      });
      // A percent size is a size: the instance says its own.
      const sizeRel = instanceSizeRel(item.node, instance);
      if (sizeRel) layer.size_rel = sizeRel;
      else delete layer.size_rel;
      // Whether the instance is shown and how large it is come from the instance layer, and so do their variables.
      layer.token_bindings = placedBindings(item.node, instance);
      // Slot fill layers placed inside the instance on the page stay its children.
      const own = new Set(layer.children.map((c) => c.value));
      layer.children = [...layer.children, ...instance.children.filter((c) => !own.has(c.value) && !inFrame.has(c.value))];
      // The instance's own link, when it has one, wins over the component's or its override.
      if (instance.link !== undefined) {
        const link = normalizedLayerLink(instance.link);
        if (link) layer.link = link;
        else delete layer.link;
      }
      // The instance fades its component's picture, whatever the component says itself.
      const opacity = combinedOpacity(instance, item.node);
      if (opacity !== undefined) layer.opacity = opacity;
      // And mixes it, when the instance says which way.
      if (instance.surface?.on_content) layer.surface = instanceSurface(instance, layer);
      // What no width shows is left out of the file: a hidden copy has nothing to tell.
      if (!item.node.visible && !layer.width_overrides?.some((entry) => entry.set.visible === true)) {
        Object.assign(layer, { paint: { kind: "none" }, token_bindings: placedBindings({ ...item.node, token_bindings: null }, instance), surface: null, text: null, children: [] });
        // Nothing is shown, so there is nothing to describe.
        say(layer, undefined);
      }
    } else if (layer.kind === "instance" && expandNested(document, component, instance, resolved, template, layer, nestedContent(resolved, item.node, ids), state)) {
      continue; // The nested component's root took the place of the instance layer.
    }
    state.out.push(layer);
  }
  state.chain.pop();
  return true;
}

/**
 * Expand the instance layer `placed` of `owner`'s template. It carries its template's own overrides;
 * path overrides the outer instance accepted (`template-id/...`) win over them.
 */
function expandNested(
  document: Document,
  owner: Component,
  outer: Node,
  outerResolved: ResolvedInstance,
  templateId: string,
  placed: Node,
  content: readonly Node[],
  state: Expansion,
): boolean {
  const own = placed.component_ref?.value;
  if (!own) return false;
  const overrides = nestedValues(owner, templateId, own, outer.overrides, outerResolved.overridden_keys, document.tokens, document.components,
    outerResolved.resolved_nodes.find((item) => item.template_node_id.value === templateId)?.node);
  let instance: Node = { ...placed, overrides };
  let held = content;
  const switched = state.width && instanceForWidth(document, state.width.sets, instance, state.width.range, content);
  if (switched) {
    instance = switched.node;
    held = inSlots(content, switched.slots);
  }
  const componentId = instance.component_ref!.value;
  const cycle = state.chain.includes(componentId);
  if (cycle || state.chain.length >= MAX_INSTANCE_DEPTH || state.nodes >= MAX_EXPANDED_NODES) {
    state.diagnostics.push({
      ruleId: "COMPONENT_CYCLE",
      severity: "warning",
      nodeId: placed.id,
      message: cycle
        ? `Component cycle through nested instance ${placed.id.value}; it is exported empty.`
        : `Nested instance ${placed.id.value} exceeds the expansion limit; it is exported empty.`,
    });
    return false;
  }
  keepModes(placed, instance);
  // What the component says of its own drawing does not hold for the one put in its place from outside.
  const swap = `${templateId}/icon`;
  if (swap in outer.overrides && outerResolved.overridden_keys.includes(swap)) {
    say(instance, placed.accessibility?.selected ? { selected: true } : undefined);
  }
  const resolved = resolveInstance(document, instance, effectiveArtworkTheme(document));
  reportResolution(instance, resolved, state);
  return expand(document, instance, held, resolved, state);
}

export interface ExpandedDocument {
  document: Document;
  diagnostics: ExportDiagnostic[];
  /** Page instance of every layer that comes from a component, by layer id. */
  templateLayers: Map<string, Id>;
  /** The layer in the component behind each of those that got an id of its own, by that id. */
  templates: Map<string, string>;
  /** Ids, after expansion, of the layers whose name and words for a screen reader are private. */
  privateLayers: Set<string>;
}

/**
 * The same remarks in ids of the stored document: a layer that exists only in the export is reported on the instance
 * on the page, and the text names the component's layer.
 */
export function inStoredIds(diagnostics: readonly ExportDiagnostic[], { templateLayers, templates }: ExpandedDocument): ExportDiagnostic[] {
  // An id is any text of 1 to 128 characters: one with a space is not a single word of the message.
  const spaced = [...templates.keys()].filter((id) => /[^\w.:-]/.test(id)).sort((a, b) => b.length - a.length);
  const named = (message: string) => spaced.reduce((text, id) => (text.includes(id) ? text.replaceAll(id, () => templates.get(id)!) : text), message);
  return diagnostics.map((item) => ({
    ...item,
    ...(item.nodeId && templates.has(item.nodeId.value) ? { nodeId: templateLayers.get(item.nodeId.value) ?? item.nodeId } : {}),
    message: named(item.message).replace(/[\w.:-]*__[\w.:-]*\w/g, (word) => templates.get(word) ?? word),
  }));
}

/** `document` with every page instance replaced by the layers the engine renders for it. */
export function expandInstances(stored: Document, at: WidthChoice = {}): ExpandedDocument {
  // Page layers carry the values of their variables from here on; `resolveInstance` does it for the rest.
  const document = withBoundValues(documentInUse(stored));
  const diagnostics: ExportDiagnostic[] = [];
  const templateLayers = new Map<string, Id>();
  const templates = new Map<string, string>();
  const secret = new Set<string>();
  const privateLayers = new Set<string>();
  const sets = widthSets(document);
  const ranges = sets.length > 0 ? widthRanges(document, at) : new Map<string, never>();
  const pages = document.manifest.pages.map((page) => {
    const nodes: Node[] = [];
    const adopted = new Map<string, Id>();
    // Page layers that stand in another slot of the variant drawn.
    const rekeyed = new Map<string, string | undefined>();
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const node of page.nodes) {
      if (node.kind === "instance") {
        const range = ranges.get(node.id.value)?.name;
        const state: Expansion = { used: new Set([node.id.value]), chain: [], nodes: 0, out: [], templates, pageInstance: node.id, diagnostics, adopted, secret, ...(range === undefined ? {} : { width: { range, sets } }) };
        let content = node.children.flatMap((child) => byId.get(child.value) ?? []);
        const switched = range === undefined ? null : instanceForWidth(document, sets, node, range, content);
        const drawn = switched?.node ?? node;
        if (switched) {
          content = inSlots(content, switched.slots);
          for (const [layer, slot] of switched.slots) if (layer.slot !== slot) rekeyed.set(layer.id.value, slot);
        }
        const resolved = resolveInstance(document, drawn, effectiveArtworkTheme(document));
        reportResolution(drawn, resolved, state);
        if (expand(document, drawn, content, resolved, state)) {
          for (const layer of state.out) {
            templateLayers.set(layer.id.value, node.id);
            nodes.push(layer);
          }
          continue;
        }
      }
      nodes.push(node);
    }
    // Layers in a slot frame stand in it, not in their instance.
    const slotted = rekeyed.size === 0 ? nodes : nodes.map((node) => (rekeyed.has(node.id.value) ? inSlots([node], [[node, rekeyed.get(node.id.value)]])[0]! : node));
    const placed = adopted.size === 0 ? slotted : slotted.map((node) => (adopted.has(node.id.value) ? { ...node, parent_id: adopted.get(node.id.value)! } : node));
    collectPrivateLayers(placed, secret, privateLayers);
    return { ...page, nodes: placed };
  });
  return { document: { ...document, manifest: { ...document.manifest, pages } }, diagnostics, templateLayers, templates, privateLayers };
}

/**
 * The layer of the page that a diagnostic of the engine is about. The engine names a layer inside an instance
 * `{instance}__{layer}`, as `expandInstances` does, and such a layer counts as its instance.
 */
export function pageLayerOf(nodes: readonly Node[]): (id: string) => string {
  const layers = new Set(nodes.map((node) => node.id.value));
  // The longest first: the name of one instance can begin with the name of another.
  const instances = nodes.filter((node) => node.kind === "instance").map((node) => node.id.value).sort((a, b) => b.length - a.length);
  return (id) => (layers.has(id) ? id : (instances.find((instance) => id.startsWith(`${instance}__`)) ?? id));
}
