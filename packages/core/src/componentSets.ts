// V5-F10 (0.3.4): sets of variants. A set groups components and each variant is one of them, so an instance points
// at its variant through `component_ref`. Mirrors `component_sets.rs`.
import { parseTarget, propertyKey, propertyTargets } from "./componentProperties";
import {
  componentAtPath,
  followed,
  swapCycleIssue,
  validateOverrideEntry,
  validateSlotInsertion,
  type ComponentProperty,
} from "./components";
import { carrySlotContent, hasSlotIds, slotAddProblem, type SlotProblem, type SlotRekey } from "./slots";
import type { Component, Document, Id, Node } from "./index";

export const COMPONENT_SETS_FEATURE = "components.sets.1";
export const MAX_SET_MEMBERS = 500;
export const MAX_SET_LAYERS = 4_000;
export const MAX_SET_AXES = 6;
export const MAX_SET_NAME = 64;

/** One way the variants of a set differ. The order of axes and values is the author's. */
export interface ComponentSetAxis {
  name: string;
  values: string[];
  /** On an axis of two values: the one that means yes. The instance then shows a switch. */
  switch_on?: string;
}

/** One variant: a component with one value for every axis. */
export interface ComponentSetMember {
  component_id: Id;
  values: string[];
}

export interface ComponentSet {
  id: Id;
  name: string;
  axes: ComponentSetAxis[];
  /** In the order of the author; the first is the default. */
  members: ComponentSetMember[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** Whether a raw document holds a set, live or recorded in a release of its library. */
export function documentUsesComponentSets(document: Record<string, unknown>): boolean {
  const has = (value: unknown) => isRecord(value) && Array.isArray(value.component_sets) && value.component_sets.length > 0;
  const releases = isRecord(document.library) && Array.isArray(document.library.releases) ? document.library.releases : [];
  return has(document) || releases.some(has);
}

const isWord = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value === value.trim() && [...value].length <= MAX_SET_NAME;

/** What is wrong with the sets of a document, or null. It takes any value: a command can hold anything. */
export function componentSetsIssue(sets: unknown, components: readonly Component[]): string | null {
  if (sets === undefined || sets === null) return null;
  if (!Array.isArray(sets)) return "component sets must be a list";
  if (sets.length === 0) return null;
  // The components may be unread data too (a release snapshot), so nothing is taken for granted about them.
  const known = new Map(
    (components as readonly unknown[]).flatMap((component) =>
      isRecord(component) && isRecord(component.id) && typeof component.id.value === "string" ? [[component.id.value, component] as const] : [],
    ),
  );
  const ids = new Set<string>();
  const taken = new Set<string>();
  for (const set of sets as unknown[]) {
    if (!isRecord(set) || !isRecord(set.id) || typeof set.id.value !== "string" || set.id.value.length === 0) return "every set needs an id";
    const id = set.id.value;
    const at = `set '${id}'`;
    if (ids.has(id)) return `${at} is there twice`;
    ids.add(id);
    if (!isWord(set.name)) return `${at} needs a name of up to ${MAX_SET_NAME} characters, without spaces around it`;
    const axes = set.axes;
    if (!Array.isArray(axes) || axes.length === 0 || axes.length > MAX_SET_AXES) return `${at} needs 1 to ${MAX_SET_AXES} axes`;
    const names = new Set<string>();
    for (const axis of axes as unknown[]) {
      if (!isRecord(axis) || !isWord(axis.name)) return `${at} has an axis without a name`;
      if (names.has(axis.name)) return `${at} has the axis '${axis.name}' twice`;
      names.add(axis.name);
      const values = axis.values;
      if (!Array.isArray(values) || values.length === 0 || values.length > MAX_SET_MEMBERS || !values.every(isWord)) {
        return `${at}: axis '${axis.name}' needs values of up to ${MAX_SET_NAME} characters, without spaces around them`;
      }
      if (new Set(values).size !== values.length) return `${at}: axis '${axis.name}' has a value twice`;
      if (axis.switch_on !== undefined && (values.length !== 2 || !values.includes(axis.switch_on as string))) {
        return `${at}: axis '${axis.name}' is a switch only with exactly two values, one of them on`;
      }
    }
    const members = set.members;
    if (!Array.isArray(members) || members.length === 0) return `${at} needs a variant`;
    if (members.length > MAX_SET_MEMBERS) return `${at} has more than ${MAX_SET_MEMBERS} variants`;
    const combinations = new Set<string>();
    let layers = 0;
    for (const member of members as unknown[]) {
      if (!isRecord(member) || !isRecord(member.component_id) || typeof member.component_id.value !== "string") return `${at} has a variant without a component`;
      const component = known.get(member.component_id.value);
      if (!component) return `${at} names the component '${member.component_id.value}', which is not there`;
      if (taken.has(member.component_id.value)) return `component '${component.name}' is in a set twice`;
      taken.add(member.component_id.value);
      const values = member.values;
      if (!Array.isArray(values) || values.length !== axes.length) return `${at}: '${component.name}' needs one value for every axis`;
      for (const [index, value] of values.entries()) {
        const axis = axes[index] as ComponentSetAxis;
        if (!axis.values.includes(value as string)) return `${at}: '${component.name}' has a value that axis '${axis.name}' does not have`;
      }
      const combination = JSON.stringify(values);
      if (combinations.has(combination)) return `${at} has two variants with the same values: ${(values as string[]).join(", ")}`;
      combinations.add(combination);
      const rules = Array.isArray(component.variant_axes) ? (component.variant_axes as unknown[]).filter(isRecord) : [];
      const clash = rules.find((axis) => names.has(axis.name as string));
      if (clash) return `${at}: '${component.name}' has a variant rule axis '${clash.name}', which is also an axis of the set`;
      layers += Array.isArray(component.nodes) ? component.nodes.length : 0;
    }
    if (layers > MAX_SET_LAYERS) return `${at} has more than ${MAX_SET_LAYERS} layers`;
  }
  return null;
}

export interface SetPlace {
  set: ComponentSet;
  member: ComponentSetMember;
}

export function setOfComponent(sets: readonly ComponentSet[] | undefined, componentId: string): SetPlace | null {
  for (const set of sets ?? []) {
    const member = set.members.find((item) => item.component_id.value === componentId);
    if (member) return { set, member };
  }
  return null;
}

/** The components of a set, in its order. */
export function setComponents(set: ComponentSet, components: readonly Component[]): Component[] {
  const known = new Map(components.map((component) => [component.id.value, component]));
  return set.members.flatMap((member) => known.get(member.component_id.value) ?? []);
}

/**
 * The other variants of the set of `componentId`; empty when it is in none. Under a pin a component can be in the set
 * of the release and in the one as it is now: see `setsForValues`.
 */
export function siblingsOf(sets: readonly ComponentSet[] | undefined, componentId: string, components: readonly Component[]): Component[] {
  const found = (sets ?? [])
    .filter((set) => set.members.some((member) => member.component_id.value === componentId))
    .flatMap((set) => setComponents(set, components));
  return [...new Map(found.map((component) => [component.id.value, component])).values()].filter((component) => component.id.value !== componentId);
}

/** Whether a key of an instance speaks of this component: of a layer it has, or of a property or allowed value. */
export function ownsKey(component: Component, key: string): boolean {
  if (component.overrides_whitelist.includes(key)) return true;
  if ((component.properties ?? []).some((property) => propertyKey(property) === key)) return true;
  return component.nodes.some(({ id }) => key.startsWith(`${id.value}.`) || key.startsWith(`${id.value}/`));
}

/** Whether the component takes this value of an instance. */
export function acceptsValue(
  document: Pick<Document, "tokens" | "components">,
  component: Component,
  key: string,
  value: unknown,
  values: Record<string, unknown>,
): boolean {
  if (!validateOverrideEntry(component, key, value, document.tokens, document.components, values).ok) return false;
  return swapCycleIssue(component.id.value, { [key]: value }, document.components) === null;
}

/**
 * Whether a value the instance's own component does not take is one it keeps for another variant. Such a value is
 * never an error: it waits until a variant that takes it is chosen again.
 */
export function restsFor(document: Pick<Document, "tokens" | "components">, siblings: readonly Component[], key: string, value: unknown, values: Record<string, unknown>): boolean {
  return siblings.some((sibling) => ownsKey(sibling, key) && validateOverrideEntry(sibling, key, value, document.tokens, document.components, values).ok);
}

/** {@link restsFor} for a key of an instance of `component`, also one that reaches into an instance inside it. */
export function isRestingValue(
  document: Pick<Document, "tokens" | "components">,
  sets: readonly ComponentSet[] | undefined,
  component: Component,
  key: string,
  value: unknown,
  values: Record<string, unknown>,
): boolean {
  if (!sets?.length) return false;
  const parts = key.split("/");
  return parts.some((_, depth) => {
    const owner = depth === 0 ? component : componentAtPath(component, parts.slice(0, depth), document.components, values);
    return owner !== null && restsFor(document, siblingsOf(sets, owner.id.value, document.components), parts.slice(depth).join("/"), value, values);
  });
}

/** The rule choices an instance keeps on another variant: a default of the old one that the new one lacks goes. */
export function carriedChoices(from: Component, to: Component, choices: Record<string, string>): Record<string, string> {
  const axes = (component: Component) => new Map((component.variant_axes ?? []).map((axis) => [axis.name, axis]));
  const [old, next] = [axes(from), axes(to)];
  return Object.fromEntries(Object.entries(choices).filter(([name, value]) => next.has(name) || old.get(name)?.default_value !== value));
}

/** The choices of rule variants an instance has for its own component; those of other variants rest. */
export function ownRuleChoices(component: Component, siblings: readonly Component[], choices: Record<string, string>): Record<string, string> {
  if (siblings.length === 0 || Object.keys(choices).length === 0) return choices;
  const axisOf = (owner: Component, name: string) => (owner.variant_axes ?? []).find((axis) => axis.name === name);
  return Object.fromEntries(
    Object.entries(choices).filter(([name, value]) => {
      const axis = axisOf(component, name);
      return axis !== undefined && (axis.values.includes(value) || !siblings.some((sibling) => axisOf(sibling, name)?.values.includes(value)));
    }),
  );
}

const rootOf = (component: Component): Node | undefined => component.nodes.find((node) => node.id.value === component.root_node_id.value);

/** The layer of `to` that stands where `layerId` stands in `from`: the same names and kinds from below the root. */
export function matchLayer(from: Component, layerId: string, to: Component): string | null {
  if (layerId === from.root_node_id.value) return to.root_node_id.value;
  const index = (component: Component) => new Map(component.nodes.map((node) => [node.id.value, node]));
  const [source, target] = [index(from), index(to)];
  const alike = (nodes: Map<string, Node>, parent: Node, name: string, kind: Node["kind"]) =>
    parent.children.flatMap((child) => nodes.get(child.value) ?? []).filter((node) => node.name === name && node.kind === kind);
  const steps: Array<{ name: string; kind: Node["kind"]; nth: number }> = [];
  for (let node = source.get(layerId); node && node.id.value !== from.root_node_id.value; node = source.get(node.parent_id?.value ?? "")) {
    const parent = source.get(node.parent_id?.value ?? "");
    if (!parent || steps.length > source.size) return null;
    steps.unshift({ name: node.name, kind: node.kind, nth: alike(source, parent, node.name, node.kind).indexOf(node) });
  }
  if (steps.length === 0) return null;
  let at = target.get(to.root_node_id.value);
  for (const step of steps) at = at && alike(target, at, step.name, step.kind)[step.nth];
  return at?.id.value ?? null;
}

/** The property of `to` that stands for `property`: with its key, else the first with its name and kind. */
function sameProperty(to: Component, property: ComponentProperty): ComponentProperty | undefined {
  const list = to.properties ?? [];
  const key = propertyKey(property);
  return (
    list.find((item) => propertyKey(item) === key && item.type === property.type) ??
    list.find((item) => item.name === property.name && item.type === property.type)
  );
}

/** The key under which `to` takes the value that `from` has under `key`, or null when it has no place for it. */
function mapKey(
  document: Pick<Document, "tokens" | "components">,
  from: Component,
  to: Component,
  key: string,
  value: unknown,
  values: Record<string, unknown>,
): string | null {
  const taken = (candidate: string) => acceptsValue(document, to, candidate, value, values);
  const cut = key.indexOf("/");
  if (cut >= 0) {
    const [head, rest] = [key.slice(0, cut), key.slice(cut + 1)];
    const there = matchLayer(from, head, to);
    if (there === null) return null;
    if (taken(`${there}/${rest}`)) return `${there}/${rest}`;
    if (rest.includes("/")) return null;
    // A property of the component inside may have another key there.
    const inner = componentAtPath(from, [head], document.components, values);
    const next = componentAtPath(to, [there], document.components, values);
    const property = inner?.properties?.find((item) => propertyKey(item) === rest);
    const twin = property && next ? sameProperty(next, property) : undefined;
    return twin && taken(`${there}/${propertyKey(twin)}`) ? `${there}/${propertyKey(twin)}` : null;
  }
  const property = (from.properties ?? []).find((item) => propertyKey(item) === key);
  if (property) {
    const twin = sameProperty(to, property);
    return twin && taken(propertyKey(twin)) ? propertyKey(twin) : null;
  }
  const layer = from.nodes.find(({ id }) => key.startsWith(`${id.value}.`))?.id.value;
  const field = layer === undefined ? key : key.slice(layer.length + 1);
  const there = matchLayer(from, layer ?? from.root_node_id.value, to);
  if (there === null) return null;
  const candidates = [`${there}.${field}`, ...(there === to.root_node_id.value ? [field] : [])];
  const direct = candidates.find(taken);
  if (direct !== undefined) return direct;
  const driving = (to.properties ?? []).find((item) => propertyTargets(item).some((target) => {
    const parsed = parseTarget(to, target);
    return parsed !== null && parsed.layer.id.value === there && parsed.field === field;
  }));
  return driving && taken(propertyKey(driving)) ? propertyKey(driving) : null;
}

export interface CarriedValues {
  overrides: Record<string, unknown>;
  /** Keys of values that wait for another variant. */
  resting: string[];
}

/**
 * The values of an instance when it changes from `from` to `to`. A value that has a place moves to it; one that has
 * none stays under its key and comes back with a variant that has it. A value in use wins over a resting one.
 */
export function carryValues(
  document: Pick<Document, "tokens" | "components">,
  values: Record<string, unknown>,
  set: ComponentSet,
  from: Component,
  to: Component,
): CarriedValues {
  const members = setComponents(set, document.components);
  const owner = (key: string) => (ownsKey(from, key) ? from : members.find((member) => member !== from && ownsKey(member, key)));
  const rank = (key: string) => {
    const found = owner(key);
    return found === from ? -1 : found ? members.indexOf(found) : members.length;
  };
  const keys = Object.keys(values).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const out: Record<string, unknown> = {};
  const claimed = new Set<string>();
  const resting: string[] = [];
  for (const key of keys) {
    const value = values[key];
    if (ownsKey(to, key) && acceptsValue(document, to, key, value, values)) {
      if (!claimed.has(key)) out[key] = value;
      claimed.add(key);
      continue;
    }
    const source = owner(key);
    const next = source ? mapKey(document, source, to, key, value, values) : null;
    if (next !== null && !claimed.has(next)) {
      out[next] = value;
      claimed.add(next);
      continue;
    }
    if (!claimed.has(key)) out[key] = value;
    resting.push(key);
  }
  return { overrides: out, resting };
}

/**
 * The variant that has the wanted values: it must have one of them, keeps as many of the other values as it can,
 * an earlier axis counting before a later one, and among equals is the first of the set. Null when no variant has
 * any of the wanted values.
 */
export function nearestMember(
  set: ComponentSet,
  current: readonly string[],
  wanted: Readonly<Record<string, string>>,
  among: readonly ComponentSetMember[] = set.members,
): ComponentSetMember | null {
  const score = (member: ComponentSetMember): number[] => {
    const asked = set.axes.map((axis, at) => (axis.name in wanted ? Number(member.values[at] === wanted[axis.name]) : 0));
    const kept = set.axes.map((axis, at) => (axis.name in wanted ? 0 : Number(member.values[at] === current[at])));
    const sum = (list: number[]) => list.reduce((total, item) => total + item, 0);
    return [sum(asked), ...asked, sum(kept), ...kept];
  };
  let best: { member: ComponentSetMember; score: number[] } | null = null;
  for (const member of among) {
    const found = score(member);
    const better = !best || found.some((value, at) => value > best!.score[at]! && found.slice(0, at).every((item, index) => item === best!.score[index]));
    if (better) best = { member, score: found };
  }
  if (!best || (Object.keys(wanted).length > 0 && best.score[0] === 0)) return null;
  return best.member;
}

export interface VariantSwitch {
  component: Component;
  overrides: Record<string, unknown>;
  /** What the instance takes from the size of the new variant, where it had the size of the old one. */
  follow: Partial<Pick<Node, "geometry" | "size_mode" | "min" | "max">>;
  resting: string[];
  /** The content that goes into another slot, or another key of the same one. */
  slots: SlotRekey[];
}

/** What an instance becomes on another variant, or why it cannot. `document` holds the components in use. */
export function variantSwitch(
  document: Document,
  node: Node,
  set: ComponentSet,
  to: Component,
): { ok: true; value: VariantSwitch } | { ok: false; error: string; problem?: SlotProblem } {
  const from = document.components.find((item) => item.id.value === node.component_ref?.value);
  if (!from) return { ok: false, error: `instance ${node.id.value} has no component` };
  const carried = carryValues(document, node.overrides, set, from, to);
  const [before, after] = [rootOf(from), rootOf(to)];
  const follow = before && after ? followed(node, before, after) : {};
  let slots: SlotRekey[] = [];
  if (node.children.length > 0) {
    const page = document.manifest.pages.find((item) => item.nodes.some((other) => other.id.value === node.id.value));
    const nodes = page?.nodes ?? document.components.find((item) => item.nodes.some((other) => other.id.value === node.id.value))?.nodes ?? [];
    const children = node.children.flatMap((child) => nodes.find((item) => item.id.value === child.value) ?? []);
    const content = carrySlotContent(from, to, children);
    if (!content.ok) return { ok: false, error: `variant '${to.name}' cannot take the content of the slot: ${content.error}`, problem: content.problem };
    slots = content.keys;
    // A slot with an id keeps what it is given and marks what is over; an older one refuses it.
    if (!hasSlotIds(to)) {
      const moved = { ...node, component_ref: { value: to.id.value }, overrides: carried.overrides };
      const fits = validateSlotInsertion(document, moved, [], children);
      if (!fits.ok) {
        const slot = to.slots?.[0];
        const problem = slot && children.map((child, at) => slotAddProblem(slot, children.slice(0, at), child, document.components)).find((item) => item !== null);
        return { ok: false, error: `variant '${to.name}' cannot take the content of the slot: ${fits.error}`, ...(problem ? { problem } : {}) };
      }
    }
  }
  return { ok: true, value: { component: to, overrides: carried.overrides, follow, resting: carried.resting, slots } };
}

/** The variant of an instance that a change of some values of its set asks for. */
export function memberFor(
  set: ComponentSet,
  componentId: string,
  selection: Readonly<Record<string, string>>,
): { ok: true; member: ComponentSetMember } | { ok: false; error: string } {
  const member = set.members.find((item) => item.component_id.value === componentId)!;
  const wanted: Record<string, string> = {};
  for (const [name, value] of Object.entries(selection)) {
    const at = set.axes.findIndex((axis) => axis.name === name);
    if (at < 0) continue;
    if (!set.axes[at]!.values.includes(value)) return { ok: false, error: `'${value}' is not a value of '${name}' in the set '${set.name}'` };
    if (member.values[at] !== value) wanted[name] = value;
  }
  if (Object.keys(wanted).length === 0) return { ok: true, member };
  const found = nearestMember(set, member.values, wanted);
  if (!found) return { ok: false, error: `the set '${set.name}' has no variant with ${Object.entries(wanted).map(([name, value]) => `${name}=${value}`).join(", ")}` };
  return { ok: true, member: found };
}

export interface RestingDrop {
  node: Node;
  keys: string[];
  /** Names of rule choices that no variant has any more. */
  choices: string[];
}

export interface SetsAndComponents {
  sets: readonly ComponentSet[] | undefined;
  components: readonly Component[];
}

/**
 * What no variant takes any more once `after` stands where `before` stood: an instance of a variant has a value or
 * a rule choice that was kept for a sibling, and no sibling takes it now.
 */
export function orphanedResting(
  document: Pick<Document, "tokens" | "components" | "manifest">,
  before: SetsAndComponents,
  after: SetsAndComponents,
): RestingDrop[] {
  const drops: RestingDrop[] = [];
  const now = { tokens: document.tokens, components: after.components as Component[] };
  const was = { tokens: document.tokens, components: before.components as Component[] };
  const nodes = [...document.manifest.pages.flatMap((page) => page.nodes), ...now.components.flatMap((component) => component.nodes)];
  for (const node of nodes) {
    const id = node.kind === "instance" ? node.component_ref?.value : undefined;
    const own = id === undefined ? undefined : after.components.find((item) => item.id.value === id);
    if (!own) continue;
    const held = siblingsOf(before.sets, own.id.value, before.components);
    if (held.length === 0) continue;
    const left = siblingsOf(after.sets, own.id.value, after.components);
    const keys = Object.entries(node.overrides)
      .filter(
        ([key, value]) =>
          restsFor(was, held, key, value, node.overrides) &&
          !restsFor(now, left, key, value, node.overrides) &&
          !acceptsValue(now, own, key, value, node.overrides),
      )
      .map(([key]) => key);
    // A choice of the default says nothing, so it is never counted.
    const said = (name: string, value: string) => !held.some((component) => (component.variant_axes ?? []).some((axis) => axis.name === name && axis.default_value === value));
    const has = (components: readonly Component[], name: string, value: string) =>
      components.some((component) => (component.variant_axes ?? []).some((axis) => axis.name === name && axis.values.includes(value)));
    const choices = Object.entries(node.variant ?? {})
      .filter(([name, value]) => said(name, value) && has(held, name, value) && !has([own, ...left], name, value))
      .map(([name]) => name);
    // The variable on a choice nobody has any more goes with it.
    const hasAxis = (components: readonly Component[], name: string) => components.some((component) => (component.variant_axes ?? []).some((axis) => axis.name === name));
    for (const name of Object.keys(node.variant_tokens ?? {})) {
      if (!choices.includes(name) && node.variant?.[name] === undefined && hasAxis(held, name) && !hasAxis([own, ...left], name)) choices.push(name);
    }
    if (keys.length > 0 || choices.length > 0) drops.push({ node, keys, choices });
  }
  return drops;
}

export function dropResting(drops: readonly RestingDrop[]): void {
  for (const { node, keys, choices } of drops) {
    for (const key of keys) delete node.overrides[key];
    for (const name of choices) delete node.variant?.[name];
    if (node.variant && Object.keys(node.variant).length === 0) delete node.variant;
    if (!node.variant_tokens) continue;
    for (const name of choices) delete node.variant_tokens[name];
    if (Object.keys(node.variant_tokens).length === 0) delete node.variant_tokens;
  }
}

/** "3 values kept for other variants, in 2 instances" */
export function restingText(drops: readonly RestingDrop[]): string {
  const values = drops.reduce((total, drop) => total + drop.keys.length + drop.choices.length, 0);
  return `${values} ${values === 1 ? "value" : "values"} kept for other variants, in ${drops.length} ${drops.length === 1 ? "instance" : "instances"}`;
}

/** Which variant each instance has at every place inside it that it has a value for. */
export type InnerChoices = Array<{ node: Node; path: string[]; component: string }>;

const everyNode = (document: Pick<Document, "manifest">, components: readonly Component[]): Node[] => [
  ...document.manifest.pages.flatMap((page) => page.nodes),
  ...components.flatMap((component) => component.nodes),
];

export function innerChoices(document: Pick<Document, "manifest">, sets: readonly ComponentSet[], components: readonly Component[]): InnerChoices {
  const found: InnerChoices = [];
  for (const node of everyNode(document, components)) {
    const own = node.kind === "instance" ? components.find((item) => item.id.value === node.component_ref?.value) : undefined;
    if (!own) continue;
    const seen = new Set<string>();
    for (const key of Object.keys(node.overrides)) {
      const parts = key.split("/");
      for (let depth = 1; depth < parts.length; depth += 1) {
        const path = parts.slice(0, depth);
        if (seen.has(path.join("/"))) continue;
        seen.add(path.join("/"));
        const chosen = componentAtPath(own, path, components, node.overrides);
        if (chosen && setOfComponent(sets, chosen.id.value)) found.push({ node, path, component: chosen.id.value });
      }
    }
  }
  return found.sort((a, b) => a.path.length - b.path.length);
}

/**
 * The values of outer instances follow a layer inside them that went to another variant: by a change of the
 * component around it, or by a swap property.
 */
export function carryInnerValues(document: Document, sets: readonly ComponentSet[], components: readonly Component[], before: InnerChoices): Node[] {
  const changed: Node[] = [];
  for (const { node, path, component } of before) {
    const own = components.find((item) => item.id.value === node.component_ref?.value);
    const now = own ? componentAtPath(own, path, components, node.overrides) : null;
    if (!now || now.id.value === component) continue;
    const set = sets.find((item) => [component, now.id.value].every((id) => item.members.some((member) => member.component_id.value === id)));
    const from = components.find((item) => item.id.value === component);
    if (!set || !from) continue;
    const prefix = `${path.join("/")}/`;
    const inner = Object.entries(node.overrides).filter(([key]) => key.startsWith(prefix));
    if (inner.length === 0) continue;
    const carried = carryValues({ tokens: document.tokens, components: components as Component[] }, Object.fromEntries(inner.map(([key, value]) => [key.slice(prefix.length), value])), set, from, now);
    for (const [key] of inner) delete node.overrides[key];
    for (const [key, value] of Object.entries(carried.overrides)) node.overrides[prefix + key] = value;
    changed.push(node);
  }
  return changed;
}
