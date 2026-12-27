// V5-F10: what a change of the properties of a component does to its layers and to the values instances have.
// Mirrors `component_property_change.rs`.
import { MAX_CHOICE_LENGTH, MAX_CHOICES, propertyKey, propertyTargets, parseTarget, tokenValueId, type PropertyField } from "./componentProperties";
import {
  applyPropertyToNode,
  chosenComponentId,
  componentAtPath,
  nestedValues,
  resolveInstance,
  swapCycleIssue,
  swapLayer,
  swapPropertyOf,
  validateOverrideEntry,
  validateComponentPropertyValue,
  type ComponentProperty,
} from "./components";
import { restsFor, siblingsOf } from "./componentSets";
import type { ComponentLoss, ComponentLossPlace } from "./componentSource";
import type { Component, Document, Node } from "./index";

/** What happens to the values of one instance; keys are as the instance writes them. */
export interface PropertyValueChange {
  node_id: Node["id"];
  set: Record<string, unknown>;
  remove: string[];
}

/** A choice of a property gets a new word: instances that have the old one get the new one. */
export interface RenamedChoice {
  property: string;
  from: string;
  to: string;
}

/** A rename takes the old word out of the list of choices and has the new one in it. */
export function renamedChoicesIssue(component: Component, renames: unknown): string | null {
  if (!Array.isArray(renames)) return "renamed choices must be a list";
  for (const item of renames as Array<Partial<RenamedChoice> | null>) {
    if (!item || typeof item.property !== "string" || typeof item.from !== "string" || typeof item.to !== "string") {
      return "every renamed choice needs a property, an old word and a new one";
    }
    const property = (component.properties ?? []).find((known) => propertyKey(known) === item.property);
    if (property?.type !== "select" || !property.options?.includes(item.to) || property.options.includes(item.from)) {
      return `renamed choice '${item.from}' to '${item.to}' does not fit the choices of '${item.property}'`;
    }
  }
  return null;
}

export interface PropertyChangePlan {
  instances: PropertyValueChange[];
  losses: ComponentLoss[];
}

/** The keys that set the same layer value as `target` does, without a property. */
export function directKeys(component: Component, target: string): { value: string[]; bound: string[]; body: string[] } {
  const parsed = parseTarget(component, target);
  if (!parsed || parsed.field === "component") return { value: [], bound: [], body: [] };
  const slot = parsed.field === "visible" ? "visible" : "characters";
  const layer = parsed.layer.id.value;
  const written = (field: string) => (layer === component.root_node_id.value ? [`${layer}.${field}`, field] : [`${layer}.${field}`]);
  return {
    value: written(parsed.field),
    bound: written(`token_bindings.${slot}`),
    body: slot === "characters" ? written("text") : [],
  };
}

/**
 * Takes the direct values of the layers of `property` out of `values`, so that the property shows. `given` is the
 * value the property gets; `undefined` resets it.
 */
export function dropDirectValues(
  component: Component,
  property: ComponentProperty,
  values: Record<string, unknown>,
  prefix: string,
  given?: unknown
): void {
  if (property.id === undefined) return;
  for (const target of propertyTargets(property)) {
    const keys = directKeys(component, target);
    for (const key of [...keys.value, ...keys.bound]) delete values[prefix + key];
    for (const key of keys.body) {
      const body = values[prefix + key];
      if (body === undefined) continue;
      // A whole text of the layer keeps its font and size; only its words are those of the property.
      if (typeof given === "string") values[prefix + key] = { ...(body as object), characters: given };
      else delete values[prefix + key];
    }
  }
}

const layerValue = (layer: Node, field: PropertyField): unknown =>
  field === "text.characters" ? layer.text?.characters : field === "visible" ? layer.visible : layer.component_ref?.value;

/** A word that a choice does not have yet and can take. */
const isNewChoice = (property: ComponentProperty, value: unknown): value is string =>
  typeof value === "string" &&
  value.trim() !== "" &&
  [...value].length <= MAX_CHOICE_LENGTH &&
  property.options !== undefined &&
  property.options.length < MAX_CHOICES &&
  !property.options.includes(value);

/** The default of a property is what its first layer draws; this follows a change of that layer. */
export function followDefaults(component: Component, components: readonly Component[]): void {
  for (const property of component.properties ?? []) {
    if (property.id === undefined) continue;
    const first = propertyTargets(property)[0];
    const target = first === undefined ? null : parseTarget(component, first);
    if (!target) continue;
    const value = layerValue(target.layer, target.field);
    if (value === undefined || value === property.default) continue;
    // A new word on the layer is a new choice: it is what the component draws.
    if (property.type === "select" && isNewChoice(property, value)) property.options = [...property.options!, value];
    if (!validateComponentPropertyValue(property, value).ok) continue;
    if (property.type === "instance" && !components.some((item) => item.id.value === value)) continue;
    property.default = value as string | boolean;
  }
}

/** Writes a new default, and the default of a newly attached layer, into the layers. */
export function writeDefaults(component: Component, before: Component, components: readonly Component[]): void {
  for (const property of component.properties ?? []) {
    if (property.id === undefined) continue;
    const old = (before.properties ?? []).find((item) => propertyKey(item) === propertyKey(property));
    const changed = !old || old.default !== property.default;
    const attached = old ? propertyTargets(old) : [];
    for (const path of propertyTargets(property)) {
      if (!changed && attached.includes(path)) continue;
      const target = parseTarget(component, path);
      if (!target) continue;
      if (target.field === "component") {
        const next = components.find((item) => item.id.value === property.default);
        if (next && target.layer.component_ref?.value !== next.id.value) swapLayer(target.layer, next, components);
        continue;
      }
      if (layerValue(target.layer, target.field) === property.default) continue;
      applyPropertyToNode(target.layer, target.field, property.default);
      // A variable on the layer would hide the new default.
      const slot = target.field === "visible" ? "visible" : "characters";
      if (target.layer.token_bindings?.[slot]) applyPropertyToNode(target.layer, `token_bindings.${slot}`, null);
    }
  }
}

/** A component named by a swap property has to be there and may not contain the component of the property. */
export function propertyReferenceIssue(component: Component, before: Component, components: readonly Component[]): string | null {
  for (const property of component.properties ?? []) {
    if (property.type !== "instance" || property.id === undefined) continue;
    const old = (before.properties ?? []).find((item) => propertyKey(item) === property.id);
    const known = new Set([old?.default, ...(old?.preferred ?? [])]);
    for (const id of [property.default as string, ...(property.preferred ?? [])]) {
      if (!components.some((item) => item.id.value === id)) {
        if (!known.has(id)) return `property '${property.name}' names component '${id}', which is not there`;
        continue;
      }
      const cycle = swapCycleIssue(component.id.value, { [property.id]: id }, components);
      if (cycle) return `property '${property.name}': ${cycle}`;
    }
  }
  return null;
}

/** The values one instance has for one component: its own, or those it gives a nested one by path. */
interface Scope {
  place: ComponentLossPlace;
  node: Node;
  prefix: string;
  values: Record<string, unknown>;
}

/** Everything that can hold an instance: the pages and the components. */
function holdersOf(document: Document): Array<{ page_id: Node["id"] | null; container: string; nodes: Node[] }> {
  return [
    ...document.manifest.pages.map((page) => ({ page_id: page.id as Node["id"] | null, container: page.name, nodes: page.nodes })),
    ...document.components.map((item) => ({ page_id: null, container: item.name, nodes: item.nodes })),
  ];
}

/**
 * Whether the last part on the way can be swapped and the value set on it is one of this component, which is not shown
 * there now: it waits for the person to choose the component again.
 */
function waits(document: Document, own: Component, way: string[], values: Record<string, unknown>, before: Component, key: string): boolean {
  if (way.length === 0) return false;
  const parent = componentAtPath(own, way.slice(0, -1), document.components, values);
  const layer = parent?.nodes.find((node) => node.id.value === way[way.length - 1]);
  if (!parent || !layer || !swapPropertyOf(parent, layer.id.value)) return false;
  const property = (before.properties ?? []).find((item) => propertyKey(item) === key);
  // A property without an id is known by its name, which another component can have too.
  if (property) return property.id !== undefined || layer.component_ref?.value === before.id.value;
  return before.nodes.some(({ id }) => key.startsWith(`${id.value}.`));
}

function scopesOf(document: Document, component: Component, before: Component): Scope[] {
  const out: Scope[] = [];
  for (const holder of holdersOf(document)) {
    for (const node of holder.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      const own = document.components.find((item) => item.id.value === node.component_ref!.value);
      if (!own) continue;
      const byPrefix = new Map<string, Record<string, unknown>>();
      for (const [key, value] of Object.entries(node.overrides)) {
        const cut = key.lastIndexOf("/") + 1;
        const prefix = key.slice(0, cut);
        const way = cut === 0 ? [] : prefix.slice(0, -1).split("/");
        const shown = componentAtPath(own, way, document.components, node.overrides)?.id.value === component.id.value;
        if (!shown && !waits(document, own, way, node.overrides, before, key.slice(cut))) continue;
        byPrefix.set(prefix, { ...(byPrefix.get(prefix) ?? {}), [key.slice(cut)]: value });
      }
      const place: ComponentLossPlace = { node_id: node.id, node_name: node.name, page_id: holder.page_id, container: holder.container };
      for (const [prefix, values] of byPrefix) out.push({ place, node, prefix, values });
    }
  }
  return out;
}

/** What the layers of the component look like with these values. */
function drawing(document: Document, component: Component, scope: Scope, values: Record<string, unknown>): string {
  const instance: Node = {
    ...scope.node,
    component_ref: { value: component.id.value },
    variant: scope.prefix === "" ? scope.node.variant : {},
    overrides: values,
  };
  return JSON.stringify(
    resolveInstance(document, instance).resolved_nodes.map(({ node }) => [
      node.id.value,
      node.visible,
      node.text ?? null,
      node.token_bindings ?? null,
      node.component_ref?.value ?? null,
    ])
  );
}

/**
 * An older property is one value among the others: of it and a direct value of its layer, the later key is drawn.
 * With an id it is below every direct value, so those that lost until now go.
 */
function dropLostDirectValues(component: Component, before: Component, values: Record<string, unknown>): void {
  for (const property of component.properties ?? []) {
    const id = property.id;
    if (id === undefined || !Object.hasOwn(values, id)) continue;
    const old = (before.properties ?? []).find((item) => propertyKey(item) === id);
    if (!old || old.id !== undefined) continue;
    const earlier = Object.fromEntries(Object.entries(values).filter(([key]) => key < id));
    const kept = { ...earlier };
    dropDirectValues(component, property, kept, "", values[id]);
    for (const key of Object.keys(earlier)) {
      if (Object.hasOwn(kept, key)) values[key] = kept[key];
      else delete values[key];
    }
  }
}

/**
 * What follows for the values of instances when `before` becomes the component `document` now has. Nothing is changed
 * here: the same plan is shown to a person and then done by `UpdateComponent`.
 */
export function planPropertyChange(document: Document, before: Component, renames: readonly RenamedChoice[] = []): PropertyChangePlan {
  const component = document.components.find((item) => item.id.value === before.id.value)!;
  const layerName = (target: string) => parseTarget(component, target)?.layer.name ?? target.slice(0, target.lastIndexOf("."));
  const losses = new Map<string, ComponentLoss>();
  const lose = (property: ComponentProperty, target: string | undefined, place: ComponentLossPlace, kept: boolean) => {
    const layer = target === undefined ? "" : layerName(target);
    const id = `${propertyKey(property)}\n${layer}`;
    const loss = losses.get(id) ?? { kind: "property" as const, key: property.name, layer, instances: [], kept: true };
    loss.instances.push(place);
    loss.kept = loss.kept && kept;
    losses.set(id, loss);
  };
  const instances: PropertyValueChange[] = [];
  for (const scope of scopesOf(document, component, before)) {
    const next = { ...scope.values };
    for (const [key, value] of Object.entries(next)) {
      const renamed = renames.find((item) => item.property === key && item.from === value);
      if (renamed) next[key] = renamed.to;
    }
    dropLostDirectValues(component, before, next);
    for (const [key, value] of Object.entries(next)) {
      const old = (before.properties ?? []).find((item) => propertyKey(item) === key);
      if (!old) continue;
      const now = (component.properties ?? []).find((item) => propertyKey(item) === key);
      const valid = now && validateOverrideEntry(component, key, value, document.tokens, document.components).ok;
      const targets = propertyTargets(old);
      const gone = valid ? targets.filter((target) => !propertyTargets(now!).includes(target)) : targets;
      if (!valid) delete next[key];
      // A value that has no layer left is lost even where the property stays.
      if (valid && gone.length === 0) continue;
      for (const target of gone) {
        const parsed = parseTarget(component, target);
        const keys = directKeys(component, target);
        const written = (tokenValueId(value) ? keys.bound : keys.value).find(
          (key) => component.overrides_whitelist.includes(key) && validateOverrideEntry(component, key, value, document.tokens).ok
        );
        const taken = [...keys.value, ...keys.bound, ...keys.body].some((key) => key in scope.values);
        if (parsed && written && !taken) next[written] = value;
        lose(old, target, scope.place, parsed !== null && (written !== undefined || taken));
      }
      if (gone.length === 0) lose(old, undefined, scope.place, false);
    }
    // A layer that a property now drives: its direct value moves to the property where the drawing stays the same.
    for (const property of component.properties ?? []) {
      if (property.id === undefined || property.id in next) continue;
      const old = (before.properties ?? []).find((item) => propertyKey(item) === property.id);
      const attached = propertyTargets(property).filter((target) => !(old && propertyTargets(old).includes(target)));
      const direct = attached
        .flatMap((target) => {
          const keys = directKeys(component, target);
          return [...keys.value, ...keys.bound];
        })
        .filter((key) => key in next);
      if (direct.length === 0) continue;
      const value = next[direct[0]!];
      if (!validateComponentPropertyValue(property, value, document.tokens).ok) continue;
      const moved: Record<string, unknown> = { ...next, [property.id]: value };
      for (const key of direct) delete moved[key];
      if (drawing(document, component, scope, next) !== drawing(document, component, scope, moved)) continue;
      for (const key of direct) delete next[key];
      next[property.id] = value;
    }
    const change: PropertyValueChange = { node_id: scope.node.id, set: {}, remove: [] };
    for (const key of Object.keys(scope.values)) if (!(key in next)) change.remove.push(scope.prefix + key);
    for (const [key, value] of Object.entries(next)) if (scope.values[key] !== value) change.set[scope.prefix + key] = value;
    if (change.remove.length > 0 || Object.keys(change.set).length > 0) instances.push(change);
  }
  // Instances showing another variant of the set may keep values of these properties that wait for this one.
  const siblings = siblingsOf(document.component_sets, component.id.value, document.components);
  for (const sibling of siblings) {
    const others = [component, ...siblings.filter((item) => item !== sibling)];
    for (const scope of scopesOf(document, sibling, sibling)) {
      const change: PropertyValueChange = { node_id: scope.node.id, set: {}, remove: [] };
      for (const [key, value] of Object.entries(scope.values)) {
        const old = (before.properties ?? []).find((item) => propertyKey(item) === key);
        if (!old || restsFor(document, [sibling], key, value, scope.values) || !restsFor(document, [before], key, value, scope.values)) continue;
        const renamed = renames.find((item) => item.property === key && item.from === value);
        const next = renamed ? renamed.to : value;
        if (!restsFor(document, others, key, next, scope.values)) {
          change.remove.push(scope.prefix + key);
          lose(old, undefined, scope.place, false);
        } else if (next !== value) change.set[scope.prefix + key] = next;
      }
      if (change.remove.length > 0 || Object.keys(change.set).length > 0) instances.push(change);
    }
  }
  keepTakenOver(document, before, renames, instances, lose);
  return { instances, losses: [...losses.values()] };
}

/**
 * A part that shows another component than its first one takes values over by the names of properties. Where the
 * change would keep such a value from arriving, the shown component gets it under its own key; where it cannot take
 * it, that is a loss.
 */
function keepTakenOver(
  document: Document,
  before: Component,
  renames: readonly RenamedChoice[],
  instances: PropertyValueChange[],
  lose: (property: ComponentProperty, target: undefined, place: ComponentLossPlace, kept: boolean) => void
): void {
  const changed = before.id.value;
  if (!document.components.some((item) => item.properties?.some((property) => property.type === "instance"))) return;
  const was = new Map(document.components.map((item) => [item.id.value, item.id.value === changed ? before : item]));
  const componentsWas = [...was.values()];
  // The values as they will be, so that what the plan already moves is taken into account.
  const planned = (node: Node): Record<string, unknown> => {
    const values = { ...node.overrides };
    for (const change of instances) {
      if (change.node_id.value !== node.id.value) continue;
      for (const key of change.remove) delete values[key];
      Object.assign(values, change.set);
    }
    return values;
  };
  const now = new Map(
    document.components.map((item) => [item.id.value, { ...item, nodes: item.nodes.map((node) => (node.component_ref ? { ...node, overrides: planned(node) } : node)) }])
  );
  const extra: PropertyValueChange[] = [];
  for (const holder of holdersOf(document)) {
    for (const node of holder.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      const place: ComponentLossPlace = { node_id: node.id, node_name: node.name, page_id: holder.page_id, container: holder.container };
      const set: Record<string, unknown> = {};
      const walk = (ownerId: string, valuesWas: Record<string, unknown>, valuesNow: Record<string, unknown>, prefix: string, depth: number): void => {
        const ownerWas = was.get(ownerId);
        const ownerNow = now.get(ownerId);
        if (!ownerWas || !ownerNow || depth > 8) return;
        for (const layer of ownerWas.nodes) {
          const first = layer.component_ref?.value;
          const chosen = first === undefined ? undefined : chosenComponentId(ownerWas, layer, valuesWas, componentsWas);
          if (chosen === undefined) continue;
          const id = layer.id.value;
          const innerWas = nestedValues(ownerWas, id, chosen, valuesWas, Object.keys(valuesWas), document.tokens, componentsWas);
          const innerNow = nestedValues(ownerNow, id, chosen, valuesNow, Object.keys(valuesNow), document.tokens, [...now.values()]);
          const way = `${prefix}${id}/`;
          const shown = now.get(chosen);
          if (shown && chosen !== first && swapPropertyOf(ownerWas, id) && (chosen === changed || first === changed)) {
            for (const property of was.get(chosen)!.properties ?? []) {
              const key = propertyKey(property);
              const value = innerWas[key];
              // A value stored under the shown component's own key is one the plan has read.
              if (value === undefined || way + key in node.overrides || key in layer.overrides) continue;
              const renamed = chosen === changed ? renames.find((item) => item.property === key && item.from === value) : undefined;
              const wanted = renamed ? renamed.to : value;
              if (JSON.stringify(innerNow[key]) === JSON.stringify(wanted)) continue;
              const takes = (shown.properties ?? []).some((item) => propertyKey(item) === key) && validateOverrideEntry(shown, key, wanted, document.tokens, document.components).ok;
              if (takes) set[way + key] = wanted;
              else lose(property, undefined, place, false);
            }
          }
          walk(chosen, innerWas, innerNow, way, depth + 1);
        }
      };
      walk(node.component_ref.value, node.overrides, planned(node), "", 0);
      if (Object.keys(set).length > 0) extra.push({ node_id: node.id, set, remove: [] });
    }
  }
  instances.push(...extra);
}
