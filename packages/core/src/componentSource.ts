/**
 * The layers a component is made from are its source. The link is not stored: it follows from the ids, so a file
 * written before this module has it too and the format has no new field.
 *
 * - a component made from layers names its own `tpl-<component>-<layer>`;
 * - an editable copy put on a page names its layers `src-<component layer>`.
 *
 * A layer whose id fits neither is new, and gets the first form. Nothing is guessed from names or places.
 */
import { isIconLayer } from "./icons";
import { cutId, type Component, type Document, type Id, type Node, type Page } from "./index";
import {
  detectComponentCycles,
  parsePropertyPath,
  validateOverrideEntry,
  followed,
  type ComponentCycle,
  type ComponentProperty,
  type ComponentVariant,
  seenLayer,
} from "./components";
import { restsFor, siblingsOf } from "./componentSets";
import { planSlotContent } from "./slots";
import { propertyKey, propertyTargets, targetIssue } from "./componentProperties";
import { withUsableText } from "./textParagraph";
import { clearOverrideValues } from "./widthOverrides";

const MAX_ID = 128;
/** More than one, because a layer of an earlier copy can still be in use somewhere else. */
const COPY_PREFIXES = ["src-", "src2-", "src3-", "src4-", "src5-", "src6-", "src7-", "src8-", "src9-"];
const COPY_ID = /^src[2-9]?-([^]+)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function copyOf<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** An id that is too long keeps its beginning and gets a mark of the whole, so two of them do not become one. */
function fit(id: string): string {
  if (id.length <= MAX_ID) return id;
  let a = 0x811c9dc5;
  let b = 0x9dc5811c;
  for (let i = 0; i < id.length; i += 1) {
    a = Math.imul(a ^ id.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ id.charCodeAt(id.length - 1 - i), 0x01000193) >>> 0;
  }
  const mark = `-${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
  return `${cutId(id, MAX_ID - mark.length)}${mark}`;
}

/** Ids made elsewhere can begin alike ("button-small", "button-large"), so only a UUID is shortened. */
const templatePrefix = (componentId: string): string => `tpl-${UUID.test(componentId) ? componentId.slice(0, 8) : componentId}-`;

/** The id a page layer gets inside the component. */
export function componentLayerId(componentId: string, layerId: string): string {
  return fit(`${templatePrefix(componentId)}${layerId}`);
}

/** The component layer that `layerId` is an editable copy of. */
function copiedFrom(component: Component, templates: ReadonlySet<string>, layerId: string): string | null {
  const plain = COPY_ID.exec(layerId)?.[1];
  if (plain !== undefined && templates.has(plain)) return plain;
  if (layerId.length !== MAX_ID || plain === undefined) return null;
  return component.nodes.find(({ id }) => COPY_PREFIXES.some((prefix) => fit(`${prefix}${id.value}`) === layerId))?.id.value ?? null;
}

export interface ComponentSource {
  page: Page;
  root: Node;
  /** The layers of the page by their id, when many components are asked about at once. */
  byId?: ReadonlyMap<string, Node>;
}

function sourceIn(component: Component, layers: ReadonlyMap<string, ComponentSource>): ComponentSource | null {
  const root = component.root_node_id.value;
  for (const prefix of COPY_PREFIXES) {
    const copy = layers.get(fit(`${prefix}${root}`));
    if (copy) return copy;
  }
  const prefix = templatePrefix(component.id.value);
  if (!root.startsWith(prefix)) return null;
  const own = layers.get(root.slice(prefix.length));
  if (own && componentLayerId(component.id.value, own.root.id.value) === root) return own;
  if (root.length !== MAX_ID) return null;
  for (const [id, layer] of layers) if (componentLayerId(component.id.value, id) === root) return layer;
  return null;
}

function pageLayers(document: Document): Map<string, ComponentSource> {
  const layers = new Map<string, ComponentSource>();
  for (const page of document.manifest.pages) for (const root of page.nodes) layers.set(root.id.value, { page, root });
  return layers;
}

/** The page layer that `component` is made from; null when the document does not have it. */
export function componentSource(document: Document, component: Component): ComponentSource | null {
  return sourceIn(component, pageLayers(document));
}

const layersById = (page: Pick<Page, "nodes">): Map<string, Node> => new Map(page.nodes.map((node) => [node.id.value, node]));

/** `componentSource` for many components of one document that does not change meanwhile: the page layers are gone through once. */
export function componentSources(document: Document): (component: Component) => ComponentSource | null {
  const layers = pageLayers(document);
  const byPage = new Map<Page, ReadonlyMap<string, Node>>();
  return (component) => {
    const source = sourceIn(component, layers);
    if (!source) return null;
    let byId = byPage.get(source.page);
    if (!byId) byPage.set(source.page, (byId = layersById(source.page)));
    return { ...source, byId };
  };
}

/** The components made from each layer that is a source, by the id of that layer. */
export function componentsBySource(document: Document): Map<string, Component[]> {
  const found = new Map<string, Component[]>();
  if (document.components.length === 0) return found;
  const layers = pageLayers(document);
  for (const component of document.components) {
    const source = sourceIn(component, layers);
    if (source) found.set(source.root.id.value, [...(found.get(source.root.id.value) ?? []), component]);
  }
  return found;
}

/** `root` and all layers in it, each after its parent. */
function layersIn(page: Pick<Page, "nodes">, root: Node, byId: ReadonlyMap<string, Node> = layersById(page)): Node[] {
  const layers = [root];
  const seen = new Set([root.id.value]);
  for (let i = 0; i < layers.length; i += 1) {
    for (const { value } of layers[i]!.children) {
      const child = byId.get(value);
      if (child && !seen.has(value)) {
        seen.add(value);
        layers.push(child);
      }
    }
  }
  return layers;
}

/** Copies of `layers`, the root first, with other ids and links that follow them. */
function renamed(layers: readonly Node[], ids: ReadonlyMap<string, string>): Node[] {
  return layers.map((layer, index) => {
    const copy = copyOf(layer);
    // A mask or a boolean shape names its layers by id: those follow the rename too.
    if (copy.surface?.mask && ids.has(copy.surface.mask.mask_id)) {
      copy.surface = { ...copy.surface, mask: { ...copy.surface.mask, mask_id: ids.get(copy.surface.mask.mask_id)! } };
    }
    if (copy.surface?.boolean) {
      copy.surface = { ...copy.surface, boolean: { ...copy.surface.boolean, argument_ids: copy.surface.boolean.argument_ids.map((arg) => ids.get(arg) ?? arg) } };
    }
    return {
      ...copy,
      id: { value: ids.get(layer.id.value)! },
      parent_id: index === 0 ? null : { value: ids.get(layer.parent_id!.value)! },
      children: layer.children.flatMap(({ value }) => (ids.has(value) ? [{ value: ids.get(value)! }] : [])),
    };
  });
}

/** What the frame around a layer says of its place. The root of a component has no frame around it. */
const OF_THE_PLACE = ["placement", "grid_span", "grid_cell"] as const;

/** `layer` without its place, at any width. */
function withoutPlace(layer: Node): Node {
  const { placement: _placement, grid_span: _span, grid_cell: _cell, width_overrides, ...rest } = layer;
  const overrides = clearOverrideValues(width_overrides, (width_overrides ?? []).flatMap(({ range_ids }) => range_ids), OF_THE_PLACE);
  return { ...rest, ...(overrides ? { width_overrides: overrides } : {}) };
}

/** Page layers as the layers of a component: a nested instance stays one, every other layer is plain. */
function asComponentLayers(layers: readonly Node[], ids: ReadonlyMap<string, string>): Node[] {
  return renamed(layers, ids).map((copy, index) => {
    const layer = index === 0 ? withoutPlace(copy) : copy;
    if (layer.kind !== "instance") {
      layer.component_ref = null;
      layer.overrides = {};
      delete layer.variant;
    }
    if (index === 0) layer.geometry = { ...layer.geometry, x: 0, y: 0 };
    return withUsableText(layer);
  });
}

/**
 * The size of a component's root where the layer fills its frame or is as large as its content: what it stores there
 * says nothing, so the size is one that was seen.
 */
function withSizeSeen(root: Node, seen: { width: number; height: number }, own: readonly [boolean, boolean]): void {
  root.geometry = { ...root.geometry, ...(own[0] ? {} : { width: seen.width }), ...(own[1] ? {} : { height: seen.height }) };
}

/** The layers of a new component made from `root` and what is in it. `drawn` is how large `root` is on the page. */
export function componentLayersFrom(componentId: string, page: Pick<Page, "nodes">, root: Node, drawn?: { width: number; height: number }): Node[] {
  const layers = layersIn(page, root);
  const nodes = asComponentLayers(layers, new Map(layers.map(({ id }) => [id.value, componentLayerId(componentId, id.value)])));
  if (drawn) withSizeSeen(nodes[0]!, drawn, [root.size_mode[0] === "fixed", root.size_mode[1] === "fixed"]);
  return nodes;
}

/** An instance may change a value that a variable sets, as it may a colour that one sets. */
const variableKeys = ({ token_bindings }: Node, prefix = ""): string[] =>
  Object.keys(token_bindings ?? {})
    .filter((key) => key !== "fill" && key !== "typography" && key !== "gap" && key !== "padding" && key !== "radius")
    .map((key) => `${prefix}token_bindings.${key}`);

/** The values of a text besides its words that an instance may change when nobody said otherwise. */
const TEXT_LOOK_KEYS: readonly string[] = ["text.font_size", "text.align", "text.line_height", "text.letter_spacing", "text.language"];

const layerOverrideKeys = (node: Node): string[] => [
  ...(node.kind === "text" ? ["text.characters", ...TEXT_LOOK_KEYS].map((key) => `${node.id.value}.${key}`) : []),
  `${node.id.value}.paint`,
  `${node.id.value}.token_bindings.fill`,
  ...variableKeys(node, `${node.id.value}.`),
  ...(node.token_bindings?.visible ? [`${node.id.value}.visible`] : []),
  ...(isIconLayer(node) ? [`${node.id.value}.icon`] : []),
];

const SET_ON_THE_INSTANCE: readonly string[] = ["token_bindings.width", "token_bindings.height", "token_bindings.visible"];

/** What an instance may change when nobody said otherwise: the colours, the texts and whether it is shown. */
export function defaultOverrideKeys(nodes: readonly Node[], rootId: string): string[] {
  return [
    "paint",
    "token_bindings.fill",
    "visible",
    ...nodes.flatMap((node) => {
      if (node.id.value !== rootId) return layerOverrideKeys(node);
      // Whether an instance is shown and how large it is are set on the instance layer itself, so an
      // override of those on the root would do nothing.
      const own = variableKeys(node).filter((key) => !SET_ON_THE_INSTANCE.includes(key));
      if (isIconLayer(node)) return ["icon", ...own];
      return [...(node.kind === "text" ? ["text.characters", ...TEXT_LOOK_KEYS, "token_bindings.typography"] : []), ...own];
    }),
  ];
}

/** The id each source layer has inside the component. */
function layerIds(component: Component, layers: readonly Node[]): Map<string, string> {
  const templates = new Set(component.nodes.map(({ id }) => id.value));
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const give = (layer: Node, id: string) => {
    ids.set(layer.id.value, id);
    taken.add(id);
  };
  give(layers[0]!, component.root_node_id.value);
  for (const layer of layers.slice(1)) {
    const known = copiedFrom(component, templates, layer.id.value);
    if (known && !taken.has(known)) give(layer, known);
  }
  for (const layer of layers) {
    if (ids.has(layer.id.value)) continue;
    const id = componentLayerId(component.id.value, layer.id.value);
    // A copy of the same component layer has the id already.
    give(layer, taken.has(id) ? fit(`${templatePrefix(component.id.value)}${layer.id.value}-own`) : id);
  }
  return ids;
}

/** The layer of the source that each layer of the component is made from, by the id inside the component. */
export function sourceLayers(component: Component, source: ComponentSource): Map<string, Node> {
  const layers = layersIn(source.page, source.root, source.byId);
  const ids = layerIds(component, layers);
  return new Map(layers.map((layer) => [ids.get(layer.id.value)!, layer]));
}

/**
 * The layers `component` has after an update from its source. Where the source lies, whether it is shown or locked
 * and what it is called are its own matter on the page: the component keeps its values. So it does with a size that
 * the source has only from its frame or its content.
 */
export function componentLayersFromSource(component: Component, source: ComponentSource): Node[] {
  const layers = layersIn(source.page, source.root, source.byId);
  const nodes = asComponentLayers(layers, layerIds(component, layers));
  const before = component.nodes.find(({ id }) => id.value === component.root_node_id.value);
  const root = nodes[0]!;
  if (!before) return nodes;
  root.name = before.name;
  root.visible = before.visible;
  root.locked = before.locked;
  root.geometry = { ...root.geometry, x: before.geometry.x, y: before.geometry.y };
  // A side that was fixed until now has just stored the size it is seen with.
  const own = (side: 0 | 1) => root.size_mode[side] === "fixed" || before.size_mode[side] === "fixed";
  withSizeSeen(root, before.geometry, [own(0), own(1)]);
  for (const key of OF_THE_PLACE) {
    if (before[key] == null) delete root[key];
    else Object.assign(root, { [key]: copyOf(before[key]) });
  }
  return nodes;
}

/** The same text for the same layer: the order of keys and an absent value written as null do not count. */
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item != null)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, comparable(item)]),
  );
}

/** Whether two values of a layer mean the same. */
export function sameLayerValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(comparable(a ?? null)) === JSON.stringify(comparable(b ?? null));
}

/** Where the source lies and what it is called on the page is not the component's matter. */
const OF_THE_PAGE = new Set(["name", "visible", "locked", "geometry"]);

/** Whether the layer or one around it is locked. */
function locked(page: Page, layer: Node): boolean {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const seen = new Set<string>();
  for (let at: Node | undefined = layer; at && !seen.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
    if (at.locked) return true;
    seen.add(at.id.value);
  }
  return false;
}

/**
 * The patches of `component`'s layers as patches of its source, so that the next update from it does not take the
 * change back. A value that the source already has different is left: that is work of the user which waits for an
 * update. `component` is as it was before the change.
 */
export function sourcePatches(
  document: Document,
  component: Component,
  patches: ReadonlyArray<{ id: Id; patch: object }>,
): Array<{ id: Id; patch: Record<string, unknown> }> {
  const source = patches.length > 0 ? componentSource(document, component) : null;
  if (!source) return [];
  const layers = sourceLayers(component, source);
  return patches.flatMap(({ id, patch }) => {
    const layer = layers.get(id.value);
    const template = component.nodes.find((node) => node.id.value === id.value);
    if (!layer || !template || locked(source.page, layer)) return [];
    const kept = Object.entries(patch).filter(
      ([key]) => !(layer === source.root && OF_THE_PAGE.has(key)) && sameLayerValue(layer[key as keyof Node], template[key as keyof Node]),
    );
    return kept.length > 0 ? [{ id: layer.id, patch: Object.fromEntries(kept) }] : [];
  });
}

/**
 * Whether the source layer of `after` says something else than the component in a field that changed: writing there
 * would take a waiting change away, so the component must be updated from its source first.
 */
export function sourceWaits(document: Document, component: Component, after: Node): boolean {
  const before = component.nodes.find((node) => node.id.value === after.id.value);
  const source = before && componentSource(document, component);
  const layer = source && sourceLayers(component, source).get(after.id.value);
  if (!before || !layer) return false;
  return changedFields(before, after).some((key) => !(layer === source.root && OF_THE_PAGE.has(key)) && !sameLayerValue(layer[key], before[key]));
}

/** The fields in which the two states of a layer differ. */
export function changedFields(before: Node, after: Node): (keyof Node)[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Node>;
  return [...keys].filter((key) => !sameLayerValue(before[key], after[key]));
}

/** What a new default can change on a layer. */
const WRITTEN = ["text", "visible", "component_ref", "geometry", "token_bindings", "size_mode", "min", "max", "variant"] as const;

/** Writes into the source what a change of the definition wrote into the layers. Returns the page layers that changed. */
export function writeIntoSource(document: Document, before: Component, after: Component, fields: readonly (keyof Node)[] = WRITTEN): Id[] {
  const patches = after.nodes.flatMap((node) => {
    const old = before.nodes.find((item) => item.id.value === node.id.value);
    if (!old) return [];
    const keys = fields.filter((key) => JSON.stringify(old[key]) !== JSON.stringify(node[key]));
    return keys.length === 0 ? [] : [{ id: node.id, patch: Object.fromEntries(keys.map((key) => [key, node[key] ?? null])) }];
  });
  const byId = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  return sourcePatches(document, before, patches).map(({ id, patch }) => {
    const layer = byId.get(id.value) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete layer[key];
      else layer[key] = copyOf(value);
    }
    // The layer always says what it points at, also when that is nothing.
    if (!("component_ref" in layer)) layer.component_ref = null;
    return id;
  });
}

export interface ComponentSourceChanges {
  /** Names of the layers that an update adds, changes and removes. */
  added: string[];
  changed: string[];
  removed: string[];
}

export function componentLayerChanges(component: Component, nodes: readonly Node[]): ComponentSourceChanges {
  const before = new Map(component.nodes.map((node) => [node.id.value, node]));
  const after = new Set(nodes.map(({ id }) => id.value));
  const same = (a: Node, b: Node) => sameLayerValue(withUsableText(a), withUsableText(b));
  return {
    added: nodes.filter(({ id }) => !before.has(id.value)).map(({ name }) => name),
    changed: nodes.filter((node) => before.has(node.id.value) && !same(before.get(node.id.value)!, node)).map(({ name }) => name),
    removed: component.nodes.filter(({ id }) => !after.has(id.value)).map(({ name }) => name),
  };
}

/**
 * An editable copy of the component's layers for a page: the root first, at 0, 0. An update from it gives the
 * component layers their old ids back, so what instances changed stays. Null when every form of the ids is taken.
 */
export function editableComponentCopy(document: Document, component: Component): Node[] | null {
  const root = component.nodes.find(({ id }) => id.value === component.root_node_id.value);
  if (!root) return null;
  const layers = layersIn(component, root);
  const used = new Set([...document.manifest.pages, ...document.components].flatMap(({ nodes }) => nodes.map(({ id }) => id.value)));
  for (const prefix of COPY_PREFIXES) {
    const ids = new Map(layers.map(({ id }) => [id.value, fit(`${prefix}${id.value}`)]));
    if ([...ids.values()].some((id) => used.has(id))) continue;
    const nodes = renamed(layers, ids);
    const copy = nodes[0]!;
    copy.name = component.name;
    copy.visible = true;
    copy.locked = false;
    copy.geometry = { ...copy.geometry, x: 0, y: 0 };
    delete copy.placement;
    delete copy.grid_span;
    delete copy.grid_cell;
    return nodes;
  }
  return null;
}

export interface ComponentLossPlace {
  node_id: Id;
  node_name: string;
  page_id: Id | null;
  /** The page, or the component whose own layers have the instance. */
  container: string;
}

/** Something that pointed to a layer the component no longer has, and goes with it. */
export interface ComponentLoss {
  kind: "override" | "variant_rule" | "property" | "slot";
  /** The override key, the key of the rule, or the name of the property or slot. */
  key: string;
  /** The name of the layer that is gone. */
  layer: string;
  /** Instances with a value or content of their own there. */
  instances: ComponentLossPlace[];
  /** For a rule: the variants that have it. */
  variants?: Array<Record<string, string>>;
  /** The instances keep their look: the value stays as a value of the layer. */
  kept?: boolean;
}

export interface ComponentInstanceChange {
  node_id: Id;
  removed_keys: string[];
  /** Layers in a slot that is gone. */
  removed_children: Id[];
  /** Values of the instance that were those of the component's root, and follow it. */
  follow: Partial<Pick<Node, "geometry" | "size_mode" | "min" | "max">>;
}

export interface ComponentLayersPlan {
  component: Component;
  instances: ComponentInstanceChange[];
  losses: ComponentLoss[];
}

export type ComponentLayersPlanResult =
  | { ok: true; plan: ComponentLayersPlan }
  | { ok: false; message: string; cycle?: ComponentCycle };

/**
 * What follows when `nodes` take the place of the layers of a component. Nothing is changed here: the same plan is
 * shown to a person and then done by `UpdateComponent`.
 */
export function planComponentLayers(document: Document, componentId: Id, nodes: readonly Node[]): ComponentLayersPlanResult {
  const before = document.components.find(({ id }) => id.value === componentId.value);
  if (!before) return { ok: false, message: `Component ${componentId.value} not found` };
  const rootId = before.root_node_id.value;
  const root = nodes.find(({ id }) => id.value === rootId);
  if (!root || root.parent_id !== null) return { ok: false, message: `The layers of component ${componentId.value} must keep its root ${rootId}` };
  const oldRoot = before.nodes.find(({ id }) => id.value === rootId)!;

  const component: Component = { ...copyOf(before), nodes: copyOf([...nodes]) };
  const known = new Set(before.nodes.map(({ id }) => id.value));
  const found = (key: string) => parsePropertyPath(component, key).ok;
  const kept = new Set(component.nodes.map(({ id }) => id.value));
  /** The name of the layer that `key` was about: the one on its way that is gone. */
  const layerOf = (key: string): string => {
    const ids = key.split("/").map((part) => part.split(".")[0]!);
    const layers = before.nodes.filter(({ id }) => ids.includes(id.value));
    return (layers.find(({ id }) => !kept.has(id.value)) ?? layers[0])?.name ?? ids[0]!;
  };

  component.overrides_whitelist = [
    ...new Set([
      ...before.overrides_whitelist.filter(found),
      ...component.nodes.filter(({ id }) => !known.has(id.value)).flatMap(layerOverrideKeys),
    ]),
  ];

  const losses: ComponentLoss[] = [];
  const rules = new Map<string, Array<Record<string, string>>>();
  if (before.variants) {
    component.variants = before.variants.map((variant): ComponentVariant => ({
      combination: { ...variant.combination },
      properties: Object.fromEntries(
        Object.entries(variant.properties).filter(([key]) => {
          if (found(key)) return true;
          rules.set(key, [...(rules.get(key) ?? []), variant.combination]);
          return false;
        }),
      ),
    }));
  }
  for (const [key, variants] of rules) losses.push({ kind: "variant_rule", key, layer: layerOf(key), instances: [], variants });

  // A property goes with the last layer it drives. One that loses some of them keeps the rest.
  const goneProperties: ComponentProperty[] = [];
  const keptProperties = (before.properties ?? []).flatMap((property): ComponentProperty[] => {
    const targets = propertyTargets(property);
    // An older property keeps the rule it was made with: its layer has to be there.
    const left = targets.filter((target) => (property.targets ? !targetIssue(component, property.type, target) : found(target)));
    if (targets.length > 0 && left.length === 0) {
      goneProperties.push(property);
      return [];
    }
    return [property.targets ? { ...property, targets: left } : property];
  });
  // An empty list would be written to the file, so the field goes with its last entry.
  if (before.properties) component.properties = keptProperties;
  if (before.nested_properties) {
    // A part that was detached keeps its id and is not a component any more.
    const parts = new Set(component.nodes.flatMap((node) => (node.kind === "instance" ? [node.id.value] : [])));
    component.nested_properties = before.nested_properties.filter((path) => parts.has(path.split("/")[0]!));
    if (component.nested_properties.length === 0) delete component.nested_properties;
  }
  const goneSlots = (before.slots ?? []).filter(({ node_id }) => !kept.has(node_id.value));
  if (goneSlots.length > 0) component.slots = before.slots!.filter((slot) => !goneSlots.includes(slot));

  if (component.properties?.length === 0) delete component.properties;
  if (component.slots?.length === 0) delete component.slots;

  const components = document.components.map((item) => (item === before ? component : item));
  const cycle = detectComponentCycles(components)[0];
  if (cycle) return { ok: false, message: cycle.message, cycle };

  const overrides = new Map<string, ComponentLoss>();
  const properties = goneProperties.map(
    (property): ComponentLoss => ({ kind: "property", key: property.name, layer: layerOf(propertyTargets(property)[0]!), instances: [] })
  );
  const slots = goneSlots.map(({ name, node_id }): ComponentLoss => ({
    kind: "slot",
    key: name,
    layer: before.nodes.find(({ id }) => id.value === node_id.value)?.name ?? node_id.value,
    instances: [],
  }));
  const instances: ComponentInstanceChange[] = [];
  const holders = [
    ...document.manifest.pages.map((page) => ({ page_id: page.id as Id | null, container: page.name, nodes: page.nodes })),
    ...components.map((item) => ({ page_id: null as Id | null, container: item.name, nodes: item.nodes })),
  ];
  // Instances showing another variant of the set may keep values that wait for this one.
  const siblings = siblingsOf(document.component_sets, before.id.value, document.components);
  const waiting = siblings.length > 0 ? [component, ...siblings] : [];
  for (const holder of holders) {
    for (const node of holder.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      const own = node.component_ref.value === before.id.value;
      const place: ComponentLossPlace = { node_id: node.id, node_name: node.name, page_id: holder.page_id, container: holder.container };
      const change: ComponentInstanceChange = { node_id: node.id, removed_keys: [], removed_children: [], follow: own ? followed(node, seenLayer(document, oldRoot), seenLayer(document, root)) : {} };
      const was = own ? before : document.components.find(({ id }) => id.value === node.component_ref!.value);
      const is = components.find(({ id }) => id.value === node.component_ref!.value);
      const sibling = siblings.some(({ id }) => id.value === node.component_ref!.value);
      for (const [key, value] of Object.entries(node.overrides)) {
        if (!was || !is) continue;
        // A value that had no layer before this change is not a loss of this change.
        const used = validateOverrideEntry(was, key, value, document.tokens, document.components).ok;
        if (used && !own && !key.includes("/")) continue;
        if (used && validateOverrideEntry(is, key, value, document.tokens, components, node.overrides).ok) continue;
        if (!used) {
          if (!sibling || !restsFor(document, [before], key, value, node.overrides)) continue;
          if (restsFor({ tokens: document.tokens, components }, waiting.filter((item) => item.id.value !== is.id.value), key, value, node.overrides)) continue;
        }
        change.removed_keys.push(key);
        const gone = own ? goneProperties.findIndex((item) => propertyKey(item) === key) : -1;
        const property = gone < 0 ? undefined : properties[gone];
        if (property) {
          property.instances.push(place);
          continue;
        }
        const loss = overrides.get(key) ?? { kind: "override", key, layer: layerOf(key), instances: [] };
        loss.instances.push(place);
        overrides.set(key, loss);
      }
      if (own && slots.length > 0 && node.children.length > 0) {
        const byId = new Map(holder.nodes.map((item) => [item.id.value, item]));
        const content = node.children.flatMap(({ value }) => byId.get(value) ?? []);
        for (const gone of planSlotContent(before, component, content).gone) {
          change.removed_children.push(...gone.layers.map(({ id }) => ({ value: id.value })));
          slots[goneSlots.indexOf(gone.slot)]?.instances.push(place);
        }
      }
      if (change.removed_keys.length > 0 || change.removed_children.length > 0 || Object.keys(change.follow).length > 0) instances.push(change);
    }
  }
  return { ok: true, plan: { component, instances, losses: [...overrides.values(), ...losses, ...properties, ...slots] } };
}
