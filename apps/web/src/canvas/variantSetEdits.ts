// V5-F10 (0.3.4): what the editor does with sets of variants, as commands. Nothing here is applied: each function
// reads the document and says which operations a step would be.
import {
  componentLayerChanges,
  componentLayerId,
  componentLayersFromSource,
  componentSetsIssue,
  componentSource,
  componentWithUsableText,
  copyComponent,
  createId,
  documentInUse,
  isRestingValue,
  LayerPaths,
  MAX_SET_AXES,
  MAX_SET_LAYERS,
  MAX_SET_MEMBERS,
  MAX_SET_NAME,
  matchLayers,
  nearestMember,
  ownsKey,
  setComponents,
  setOfComponent,
  setsForInstance,
  sourceLayers,
  type Component,
  type ComponentSet,
  type ComponentSetAxis,
  type ComponentSetMember,
  type ComponentSetStates,
  type Document,
  type Node,
  type Operation,
  type Page,
  withheldLayerIds,
} from "@layouthero/core";
import type { SourceOf } from "./componentSourceCommand.ts";
import { selectionBlock } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";

/** Room between two variants that are put side by side, and between them and what was there before. */
export const VARIANT_GAP = 48;
const BESIDE = 80;

export const variantWord = (text: string): string => text.normalize("NFC").trim();

/** The parts of "Button / Dark / Hover"; spaces around a slash do not count. */
export const nameParts = (name: string): string[] => name.split("/").map(variantWord).filter(Boolean);

export interface CombineRow {
  componentId: string;
  name: string;
  /** One for every axis; empty until a person writes it. */
  values: string[];
}

export interface CombineDraft {
  name: string;
  axes: string[];
  rows: CombineRow[];
}

/**
 * What the names say: the first part names the set, the others are values. Where the first parts differ they tell the
 * variants apart too, and stay as values.
 */
export function proposeCombine(components: readonly Component[], axisName: (position: number) => string): CombineDraft {
  const parts = components.map((component) => nameParts(component.name));
  const shared = parts.every((item) => item[0] === parts[0]?.[0]);
  const values = shared ? parts.map((item) => item.slice(1)) : parts;
  const count = Math.min(MAX_SET_AXES, Math.max(1, ...values.map((item) => item.length)));
  return {
    name: parts[0]?.[0] ?? "",
    axes: Array.from({ length: count }, (_, at) => axisName(at + 1)),
    rows: components.map((component, at) => ({
      componentId: component.id.value,
      name: component.name,
      // More parts than there can be axes stay together in the last one.
      values: Array.from({ length: count }, (_, axis) => (axis === count - 1 ? values[at]!.slice(axis).join("/") : (values[at]![axis] ?? ""))),
    })),
  };
}

export type CombineProblem =
  | { kind: "few" }
  | { kind: "setName" }
  | { kind: "axisName"; axis: number }
  | { kind: "axisTwice"; name: string }
  | { kind: "value"; row: number; axis: number }
  | { kind: "long" }
  | { kind: "same"; first: string; second: string }
  | { kind: "ruleAxis"; component: string; axis: string }
  | { kind: "variants"; max: number }
  | { kind: "layers"; max: number }
  | { kind: "other"; message: string };

const tooLong = (text: string) => [...text].length > MAX_SET_NAME;

/** The set a draft describes. The values of an axis stand in the order they are first used in. */
export function draftSet(draft: CombineDraft, id: string): ComponentSet {
  const axes = draft.axes.map((name, at) => ({ name: variantWord(name), values: [...new Set(draft.rows.map((row) => variantWord(row.values[at] ?? "")))] }));
  return {
    id: { value: id },
    name: variantWord(draft.name),
    axes,
    members: draft.rows.map((row) => ({ component_id: { value: row.componentId }, values: draft.axes.map((_, at) => variantWord(row.values[at] ?? "")) })),
  };
}

/** Everything that stands between a draft and a set, for the dialog to say before anything happens. */
export function combineProblems(document: Document, draft: CombineDraft): CombineProblem[] {
  const problems: CombineProblem[] = [];
  if (draft.rows.length < 2) return [{ kind: "few" }];
  if (!variantWord(draft.name)) problems.push({ kind: "setName" });
  const names = draft.axes.map(variantWord);
  for (const [axis, name] of names.entries()) {
    if (!name) problems.push({ kind: "axisName", axis });
    else if (names.indexOf(name) !== axis) problems.push({ kind: "axisTwice", name });
  }
  for (const [row, { values }] of draft.rows.entries()) {
    for (let axis = 0; axis < names.length; axis += 1) if (!variantWord(values[axis] ?? "")) problems.push({ kind: "value", row, axis });
  }
  if ([draft.name, ...draft.axes, ...draft.rows.flatMap((row) => row.values)].some((text) => tooLong(variantWord(text)))) problems.push({ kind: "long" });
  const seen = new Map<string, string>();
  for (const row of draft.rows) {
    const values = names.map((_, at) => variantWord(row.values[at] ?? ""));
    if (values.some((value) => !value)) continue;
    const key = JSON.stringify(values);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, row.name);
    else problems.push({ kind: "same", first, second: row.name });
  }
  if (problems.length > 0) return problems;
  // What the check of the core would refuse and a person can meet, said so that the interface can word it.
  const chosen = draft.rows.flatMap((row) => document.components.find((component) => component.id.value === row.componentId) ?? []);
  for (const component of chosen) {
    const clash = (component.variant_axes ?? []).find((axis) => names.includes(axis.name));
    if (clash) problems.push({ kind: "ruleAxis", component: component.name, axis: clash.name });
  }
  if (draft.rows.length > MAX_SET_MEMBERS) problems.push({ kind: "variants", max: MAX_SET_MEMBERS });
  if (chosen.reduce((sum, component) => sum + component.nodes.length, 0) > MAX_SET_LAYERS) problems.push({ kind: "layers", max: MAX_SET_LAYERS });
  if (problems.length === 0) {
    const issue = componentSetsIssue([...(document.component_sets ?? []), draftSet(draft, "draft")], document.components);
    if (issue) problems.push({ kind: "other", message: issue });
  }
  return problems;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export interface FrameMoves {
  /** Source frames that get a new place. */
  frames: number;
  /** Names of the pages they are on. */
  pages: string[];
  /** Source frames that stay: inside another frame, or locked. */
  stay: number;
  operations: Operation[];
}

/**
 * The source frames of the variants of one page as a grid: the last axis across, the others down. It goes where it
 * covers nothing: where the frames are now, or else right of all the other content.
 */
export function gridMoves(document: Document, set: ComponentSet): FrameMoves {
  const components = setComponents(set, document.components);
  const byPage = new Map<Page, Array<{ root: Node; values: string[] }>>();
  let stay = 0;
  for (const component of components) {
    const source = componentSource(document, component);
    if (!source) continue;
    if (source.root.parent_id || source.root.locked) {
      stay += 1;
      continue;
    }
    const values = set.members.find((member) => member.component_id.value === component.id.value)!.values;
    byPage.set(source.page, [...(byPage.get(source.page) ?? []), { root: source.root, values }]);
  }
  const operations: Operation[] = [];
  const pages: string[] = [];
  let frames = 0;
  const last = set.axes.length - 1;
  for (const [page, items] of byPage) {
    if (items.length < 2) continue;
    const order = (axis: number, value: string) => set.axes[axis]!.values.indexOf(value);
    const columns = [...new Set(items.map((item) => item.values[last]!))].sort((a, b) => order(last, a) - order(last, b));
    const rowKey = (values: string[]) => JSON.stringify(values.slice(0, last).map((value, axis) => order(axis, value)));
    const rows = [...new Set(items.map((item) => rowKey(item.values)))].sort((a, b) => {
      const [left, right] = [JSON.parse(a) as number[], JSON.parse(b) as number[]];
      const at = left.findIndex((value, index) => value !== right[index]);
      return at < 0 ? 0 : left[at]! - right[at]!;
    });
    const widths = columns.map((column) => Math.max(...items.filter((item) => item.values[last] === column).map((item) => item.root.geometry.width)));
    const heights = rows.map((row) => Math.max(...items.filter((item) => rowKey(item.values) === row).map((item) => item.root.geometry.height)));
    const before = (sizes: number[], at: number) => sizes.slice(0, at).reduce((sum, size) => sum + size + VARIANT_GAP, 0);
    const size = { width: before(widths, widths.length) - VARIANT_GAP, height: before(heights, heights.length) - VARIANT_GAP };

    const moving = new Set(items.map((item) => item.root.id.value));
    const others: Rect[] = page.nodes.filter((node) => !node.parent_id && !moving.has(node.id.value)).map((node) => node.geometry);
    let origin = { x: Math.min(...items.map((item) => item.root.geometry.x)), y: Math.min(...items.map((item) => item.root.geometry.y)) };
    if (others.some((other) => overlaps({ ...origin, ...size }, other))) {
      origin = { x: Math.round(Math.max(...others.map((other) => other.x + other.width)) + BESIDE), y: origin.y };
    }

    let moved = 0;
    for (const { root, values } of items) {
      const x = origin.x + before(widths, columns.indexOf(values[last]!));
      const y = origin.y + before(heights, rows.indexOf(rowKey(values)));
      if (x === root.geometry.x && y === root.geometry.y) continue;
      moved += 1;
      operations.push({ kind: "UpdateNode", id: root.id, patch: { geometry: { ...root.geometry, x, y } } });
    }
    if (moved > 0) pages.push(page.name);
    frames += moved;
  }
  return { frames, pages, stay, operations };
}

/** Making the set, and putting its source frames side by side, as one step. */
export function combineOperations(document: Document, draft: CombineDraft, move: boolean): { set: ComponentSet; operations: Operation[] } {
  const set = draftSet(draft, createId().value);
  return { set, operations: [{ kind: "CreateComponentSet", set }, ...(move ? gridMoves(document, set).operations : [])] };
}

/** The looks a control can draw, in the order they win. */
export const CONTROL_LOOKS = ["hover", "focus", "pressed", "disabled"] as const;
export type ControlLook = (typeof CONTROL_LOOKS)[number];

/** Axis names that already say the axis is the state of a control. */
const STATE_AXIS_NAMES = new Set(["state", "stan", "status", "interaction"]);
export const isStateAxisName = (name: string): boolean => STATE_AXIS_NAMES.has(name.trim().toLowerCase());

const LOOK_NAMES: Record<ControlLook, readonly string[]> = {
  hover: ["Hover", "Najazd"],
  focus: ["Focus", "Fokus"],
  pressed: ["Pressed", "Active", "Down", "Wciśnięty"],
  disabled: ["Disabled", "Off", "Wyłączony"],
};

/** The looks guessed from the names of the values; nothing is guessed that is not one of them, and never the rest value. */
export function guessStates(axis: ComponentSetAxis, restValue: string): ComponentSetStates {
  const guessed: ComponentSetStates = {};
  for (const look of CONTROL_LOOKS) {
    const found = axis.values.find(
      (value) => value !== restValue && LOOK_NAMES[look].some((name) => name.toLowerCase() === value.toLowerCase()),
    );
    if (found !== undefined) guessed[look] = found;
  }
  return guessed;
}

const rootOf = (component: Component): Node | undefined => component.nodes.find((node) => node.id.value === component.root_node_id.value);

/** The role a root keeps for itself: private and confidential roots are never re-roled. */
const keptRole = (component: Component | undefined): string | null => {
  const role = component ? rootOf(component)?.semantic_role : undefined;
  return role === "private" || role === "confidential" ? role : null;
};

/** How many members keep their own role, and why. */
export function roleKeptBy(set: ComponentSet, document: Document): { private: number; confidential: number; total: number } {
  const kept = { private: 0, confidential: 0 };
  for (const member of set.members) {
    const role = keptRole(document.components.find((item) => item.id.value === member.component_id.value));
    if (role === "private" || role === "confidential") kept[role] += 1;
  }
  return { ...kept, total: kept.private + kept.confidential };
}

/**
 * The role to write when an axis turns on: the one every root already shares when it is button or
 * link, Button when no root has a role, and nothing when they differ or a role is neither.
 * Members that keep their own role are left out of the count.
 */
export function initialRole(set: ComponentSet, document: Document): "button" | "link" | undefined {
  const roles: string[] = [];
  for (const member of set.members) {
    const component = document.components.find((item) => item.id.value === member.component_id.value);
    if (!component || keptRole(component)) continue;
    roles.push(rootOf(component)?.semantic_role ?? "");
  }
  if (roles.length === 0 || !roles.every((role) => role === roles[0])) return undefined;
  return roles[0] === "button" || roles[0] === "link" ? roles[0] : roles[0] === "" ? "button" : undefined;
}

/** The role every member's root has, when they agree and none keeps its own; else null. */
export function commonRole(set: ComponentSet, document: Document): string | null {
  const roles = new Set<string | null>();
  for (const member of set.members) {
    const component = document.components.find((item) => item.id.value === member.component_id.value);
    if (!component || keptRole(component)) return null;
    roles.add(rootOf(component)?.semantic_role ?? null);
  }
  return roles.size === 1 ? [...roles][0]! : null;
}

/**
 * Turning an axis into the state of a control, or taking it away. The states go in one
 * `UpdateComponentSet`; a role, when given, goes with them in the same batch, on the root of
 * every member whose root does not keep its own role.
 */
export function setAxisStates(
  document: Document,
  set: ComponentSet,
  axis: number,
  states: ComponentSetStates | null,
  role?: "button" | "link" | null,
): Operation[] {
  const axes = set.axes.map((item, at) =>
    at === axis ? { ...item, ...(states === null ? { states: {} } : { states }) } : item,
  );
  const operations: Operation[] = [{ kind: "UpdateComponentSet", id: set.id, patch: { axes } }];
  return role !== undefined ? [...operations, ...roleOperations(document, set, role)] : operations;
}

/** The role on the root of every member whose root does not keep its own role. */
export function roleOperations(document: Document, set: ComponentSet, role: "button" | "link" | null): Operation[] {
  const operations: Operation[] = [];
  for (const member of set.members) {
    const component = document.components.find((item) => item.id.value === member.component_id.value);
    const root = component ? rootOf(component) : undefined;
    if (!component || !root || keptRole(component) || root.semantic_role === role) continue;
    operations.push({ kind: "UpdateNode", id: root.id, patch: { semantic_role: role } });
  }
  return operations;
}

/** One value takes a look, or gives its look up. Taking a look moves it from the value that had it. */
export function assignLook(set: ComponentSet, axis: number, value: string, look: ControlLook | null): Operation {
  const next: ComponentSetStates = {};
  for (const [name, held] of Object.entries(set.axes[axis]?.states ?? {})) {
    if (held !== value) next[name as ControlLook] = held;
  }
  if (look !== null) next[look] = value;
  return update(set, {
    axes: set.axes.map((item, at) => (at === axis ? { ...item, ...(Object.keys(next).length > 0 ? { states: next } : { states: {} }) } : item)),
  });
}

/** Layers of `state` that match none at rest, by the path of names and kinds from the root. One walk matches every layer. */
export function separateLayers(rest: Component, state: Component): Array<{ id: string; path: string }> {
  const byId = new Map(state.nodes.map((node) => [node.id.value, node]));
  const matched = matchLayers(state, rest);
  return state.nodes.flatMap((node) => {
    if (node.id.value === state.root_node_id.value || matched.has(node.id.value)) return [];
    const parts: string[] = [];
    for (let at: Node | undefined = node; at && at.id.value !== state.root_node_id.value; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
      parts.unshift(`${at.name} (${at.kind})`);
    }
    return [{ id: node.id.value, path: parts.join(" / ") }];
  });
}

/** The values that some variant has, in the order the set knew them, new ones last. A switch needs two. */
function axesFor(set: ComponentSet, members: readonly ComponentSetMember[]): ComponentSetAxis[] {
  return set.axes.map((axis, at) => {
    const used = new Set(members.map((member) => member.values[at]!));
    const values = [...axis.values.filter((value) => used.has(value)), ...[...used].filter((value) => !axis.values.includes(value))];
    const { switch_on: on, ...rest } = axis;
    return { ...rest, values, ...(on !== undefined && values.length === 2 && values.includes(on) ? { switch_on: on } : {}) };
  });
}

const update = (set: ComponentSet, patch: { name?: string; axes?: ComponentSetAxis[]; members?: ComponentSetMember[] }, confirm?: boolean): Operation => ({
  kind: "UpdateComponentSet",
  id: set.id,
  patch,
  ...(confirm ? { confirm } : {}),
});

export const renameSet = (set: ComponentSet, name: string): Operation => update(set, { name: variantWord(name) });

export const renameAxis = (set: ComponentSet, axis: number, name: string): Operation =>
  update(set, { axes: set.axes.map((item, at) => (at === axis ? { ...item, name: variantWord(name) } : item)) });

/** Another word for a value, in the axis and in every variant that has it. */
export function renameValue(set: ComponentSet, axis: number, from: string, to: string): Operation {
  const next = variantWord(to);
  const word = (value: string) => (value === from ? next : value);
  return update(set, {
    axes: set.axes.map((item, at) => {
      if (at !== axis) return item;
      return {
        ...item,
        values: item.values.map(word),
        ...(item.switch_on === from ? { switch_on: next } : {}),
        ...(item.states
          ? { states: Object.fromEntries(Object.entries(item.states).map(([look, value]) => [look, word(value)])) }
          : {}),
      };
    }),
    members: set.members.map((member) => ({ ...member, values: member.values.map((value, at) => (at === axis ? word(value) : value)) })),
  });
}

/** Whether an axis of two values is shown as a switch, and which of them means yes. */
export function switchAxis(set: ComponentSet, axis: number, on: string | null): Operation {
  return update(set, {
    axes: set.axes.map((item, at) => {
      if (at !== axis) return item;
      const { switch_on: _, ...rest } = item;
      return on === null ? rest : { ...rest, switch_on: on };
    }),
  });
}

/** Other values for one variant. */
export function setMemberValues(set: ComponentSet, componentId: string, values: readonly string[]): Operation {
  const members = set.members.map((member) => (member.component_id.value === componentId ? { ...member, values: values.map(variantWord) } : member));
  return update(set, { members, axes: axesFor(set, members) });
}

/** The component stays, but is no variant any more; the set goes with its last one. */
export function takeOutOfSet(set: ComponentSet, componentId: string, confirm?: boolean): Operation {
  const members = set.members.filter((member) => member.component_id.value !== componentId);
  if (members.length === 0) return { kind: "DeleteComponentSet", id: set.id, ...(confirm ? { confirm } : {}) };
  return update(set, { members, axes: axesFor(set, members) }, confirm);
}

export interface NewVariant {
  componentId: string;
  /** The frame on the page the new variant is made from, when the copied one had such a frame. */
  rootId: string | null;
  operations: Operation[];
}

/**
 * A copy of one variant with other values, as a further variant. When the copied one has a source frame on a page,
 * the new one gets its own beside it, so that it can be drawn on at once.
 */
export function addVariant(document: Document, set: ComponentSet, fromId: string, values: readonly string[]): NewVariant | null {
  const from = document.components.find((component) => component.id.value === fromId);
  if (!from) return null;
  const id = createId();
  const words = values.map(variantWord);
  const source = componentSource(document, from);
  const beside = source && !source.root.parent_id ? source : null;
  // With a frame on the page, a layer of the component is tied to its layer there by id.
  const onPage = new Map<string, string>();
  const nextId = () => {
    if (!beside) return createId();
    const page = createId().value;
    const layer = componentLayerId(id.value, page);
    onPage.set(layer, page);
    return { value: layer };
  };
  const copied = copyComponent(document, fromId, id, [set.name, ...words].join("/"), nextId)!;
  const members = [...set.members, { component_id: id, values: words }];
  const operations: Operation[] = [
    { kind: "CreateComponent", component: componentWithUsableText(copied.component) },
    update(set, { members, axes: axesFor(set, members) }),
  ];
  if (!beside) return { componentId: id.value, rootId: null, operations };

  const place = placeInGrid(document, set, beside, words);
  const pageLayer = (layerId: string) => ({ value: onPage.get(layerId)! });
  for (const node of parentsFirst(copied.component)) {
    const root = node.id.value === copied.component.root_node_id.value;
    operations.push({
      kind: "CreateNode",
      page_id: beside.page.id,
      node: {
        ...node,
        id: pageLayer(node.id.value),
        parent_id: root ? null : pageLayer(node.parent_id!.value),
        children: [],
        locked: false,
        ...(root ? { name: copied.component.name, visible: true, geometry: { ...node.geometry, ...place } } : {}),
      },
    });
  }
  return { componentId: id.value, rootId: onPage.get(copied.component.root_node_id.value)!, operations };
}

/**
 * Where the frame of a further variant goes: in its column and row of the grid, a new column right of the grid and a
 * new row under it, so that the set keeps its names on the canvas. A place that is taken is left alone: the frame
 * then goes past all the content, on the side where it starts a new column or row.
 */
function placeInGrid(document: Document, set: ComponentSet, beside: NonNullable<ReturnType<typeof componentSource>>, values: readonly string[]): { x: number; y: number } {
  const cells = setComponents(set, document.components).flatMap((component) => {
    const source = componentSource(document, component);
    if (!source || source.page !== beside.page || source.root.parent_id) return [];
    return [{ box: source.root.geometry, values: set.members.find((member) => member.component_id.value === component.id.value)!.values }];
  });
  const last = set.axes.length - 1;
  const column = cells.find((cell) => cell.values[last] === values[last])?.box.x;
  const row = cells.find((cell) => values.slice(0, last).every((value, axis) => cell.values[axis] === value))?.box.y;
  const past = (boxes: readonly Rect[], side: "x" | "y") => Math.round(Math.max(...boxes.map((box) => box[side] + (side === "x" ? box.width : box.height))) + VARIANT_GAP);
  const own = cells.map((cell) => cell.box);
  const place = { x: column ?? past(own, "x"), y: row ?? past(own, "y") };
  const roots = beside.page.nodes.filter((node) => !node.parent_id).map((node) => node.geometry);
  const { width, height } = beside.root.geometry;
  if (!roots.some((other) => overlaps({ ...place, width, height }, other))) return place;
  return row === undefined ? { ...place, y: past(roots, "y") } : { ...place, x: past(roots, "x") };
}

/** The layers of a component from its root down, so that each is made after the one that holds it. */
function parentsFirst(component: Component): Node[] {
  const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
  const layers = [byId.get(component.root_node_id.value)!];
  for (let at = 0; at < layers.length; at += 1) layers.push(...layers[at]!.children.flatMap((child) => byId.get(child.value) ?? []));
  return layers;
}

/** Why an edit of a layer in every variant does not reach one of them, or what to know about it there. */
export type VariantNote = "missing" | "locked" | "hidden" | "private" | "elsewhere" | "noFrame";
const VARIANT_NOTES: readonly VariantNote[] = ["missing", "locked", "hidden", "private", "elsewhere", "noFrame"];

export interface VariantLayers {
  set: ComponentSet;
  /** The same layer in the source of every variant on this page where it can be selected, the asked one among them. */
  ids: string[];
  /** Variants in which the layer was found on this page, of all the set has. */
  found: number;
  total: number;
  /** The variants to name, by their values, under what there is to say about them. */
  notes: Array<{ why: VariantNote; names: string[] }>;
  /** The components of the set with the source frame of each, on whatever page it is. */
  sources: Array<{ component: Component; pageId: string; rootId: string }>;
}

/** The layer and its counterparts in the other variants, when it stands in the source of a variant; else null. */
export function variantLayers(document: Document, pageId: string, nodeId: string): VariantLayers | null {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page || !document.component_sets?.length) return null;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const around = new Set<string>();
  for (let at = byId.get(nodeId); at && !around.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) around.add(at.id.value);
  for (const set of document.component_sets) {
    const variants = setComponents(set, document.components).map((component) => ({ component, source: componentSource(document, component) }));
    const own = variants.find(({ source }) => source?.page === page && around.has(source.root.id.value))?.source?.root.id.value;
    if (own === undefined) continue;
    const paths = new LayerPaths(page.nodes);
    const address = own === nodeId ? null : paths.address(own, nodeId);
    const withheld = new Set(withheldLayerIds(document, { includeHidden: true }));
    const ids: string[] = [];
    const names = new Map<VariantNote, string[]>();
    let found = 0;
    for (const { component, source } of variants) {
      const note = (why: VariantNote) => {
        const values = set.members.find((member) => member.component_id.value === component.id.value)!.values;
        names.set(why, [...(names.get(why) ?? []), values.join(" / ")]);
      };
      if (!source) note("noFrame");
      else if (source.page !== page) note("elsewhere");
      else {
        const rootId = source.root.id.value;
        // A layer with no address, one inside an instance, is only itself.
        const id = own === nodeId ? rootId : address ? paths.at(rootId, address) : rootId === own ? nodeId : null;
        if (id === null) {
          note("missing");
          continue;
        }
        found += 1;
        const block = selectionBlock(shownPage(document, page), id);
        if (!block.ok) note(block.reason === "locked" || block.reason === "locked-ancestor" ? "locked" : "hidden");
        else {
          ids.push(id);
          if (withheld.has(id)) note("private");
        }
      }
    }
    return {
      set,
      ids,
      found,
      total: set.members.length,
      notes: VARIANT_NOTES.flatMap((why) => (names.has(why) ? [{ why, names: names.get(why)! }] : [])),
      sources: variants.flatMap(({ component, source }) => (source ? [{ component, pageId: source.page.id.value, rootId: source.root.id.value }] : [])),
    };
  }
  return null;
}

export interface WaitingInVariant {
  /** The variant, by its values. */
  variant: string;
  changed: string[];
  added: string[];
  removed: string[];
}

/**
 * What waits in the sources besides the layers the person chose, variant by variant: an update publishes all of it,
 * so it is said before.
 */
export function waitingBesides(set: ComponentSet, behind: readonly SourceOf[], chosen: ReadonlySet<string>): WaitingInVariant[] {
  return behind.flatMap(({ component, source }) => {
    const own = new Set([...sourceLayers(component, source)].flatMap(([id, layer]) => (chosen.has(layer.id.value) ? [id] : [])));
    const others = (nodes: readonly Node[]) => nodes.filter((node) => !own.has(node.id.value));
    const changes = componentLayerChanges({ ...component, nodes: others(component.nodes) }, others(componentLayersFromSource(component, source)));
    if (changes.changed.length + changes.added.length + changes.removed.length === 0) return [];
    return [{ variant: set.members.find((member) => member.component_id.value === component.id.value)!.values.join(" / "), ...changes }];
  });
}

export interface VariantChoice {
  value: string;
  /** The values of the variant that stands in, when the asked combination is not there. */
  standsIn: string[] | null;
}

export interface VariantAxisState {
  name: string;
  value: string;
  switchOn: string | null;
  choices: VariantChoice[];
}

export interface InstanceSetState {
  set: ComponentSet;
  component: Component;
  axes: VariantAxisState[];
  /** Keys of values that wait for another variant. */
  resting: string[];
}

/** What an instance of a variant can be switched to; null when its component is in no set. */
export function instanceSetState(document: Document, node: Node): InstanceSetState | null {
  const id = node.kind === "instance" ? node.component_ref?.value : undefined;
  // Under a pin the instance has the variants of the release (DS11).
  const shown = documentInUse(document);
  const component = id === undefined ? undefined : shown.components.find((item) => item.id.value === id);
  if (!component) return null;
  const sets = setsForInstance(document, component.id.value);
  const place = setOfComponent(sets, component.id.value);
  if (!place) return null;
  const { set, member } = place;
  const has = (values: readonly string[]) => set.members.some((item) => item.values.every((value, at) => value === values[at]));
  const axes = set.axes.map((axis, at): VariantAxisState => ({
    name: axis.name,
    value: member.values[at]!,
    switchOn: axis.switch_on ?? null,
    choices: axis.values.map((value) => {
      const asked = member.values.map((current, index) => (index === at ? value : current));
      const standsIn = has(asked) ? null : (nearestMember(set, member.values, { [axis.name]: value })?.values ?? null);
      return { value, standsIn };
    }),
  }));
  const resting = Object.entries(node.overrides)
    .filter(([key, value]) => !ownsKey(component, key) && isRestingValue(shown, sets, component, key, value, node.overrides))
    .map(([key]) => key);
  return { set, component, axes, resting };
}
