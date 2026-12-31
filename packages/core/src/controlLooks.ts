// 0.3.8: the controls of an instance and the looks they can draw, without a screen. Preview and the exports read
// these, so they switch a control by the same rules. `applyControlLooks` draws a copy of the document: a page
// instance goes through `variantSwitch`; a nested one through copies of the components on the way, so only that
// one outer instance reacts. The stored document is never changed.
import { rewriteComponentKeys } from "./clipboard";
import { propertyKey } from "./componentProperties";
import { componentAtPath, swapPropertyOf } from "./components";
import {
  carriedChoices,
  carryInnerValues,
  innerChoices,
  memberFor,
  setOfComponent,
  variantSwitch,
  type ComponentSet,
} from "./componentSets";
import { controlRole } from "./elements";
import { parseId, type Component, type Document, type Node } from "./index";

export interface InstanceControl {
  /** The instance on the page that shows this control. */
  instanceId: string;
  /** The way of layer ids from the page instance to the control; empty for the page instance itself. */
  path: string[];
  /** The member component the instance stands on. */
  componentId: string;
  set: ComponentSet;
  /** The values the control stands on, one per axis of the set. */
  values: string[];
  /** The role of the member's root: button, link, or nothing said. */
  role: "button" | "link" | null;
  /** It stands on the value of the disabled look. */
  disabled: boolean;
}

/** One look to draw: a control, and the member component to draw instead of the one standing. */
export interface ControlLook {
  instanceId: string;
  path: string[];
  componentId: string;
}

/** The key of a control: its page instance and the way to it. */
export const controlKey = (control: { instanceId: string; path: readonly string[] }): string => `${control.instanceId}/${control.path.join("/")}`;

const rootOf = (component: Component): Node | undefined => component.nodes.find((node) => node.id.value === component.root_node_id.value);

const hasStateAxis = (set: ComponentSet): boolean => set.axes.some((axis) => axis.states !== undefined);

const isDisabled = (set: ComponentSet, values: readonly string[]): boolean => {
  const at = set.axes.findIndex((axis) => axis.states !== undefined);
  return at >= 0 && set.axes[at]!.states?.disabled === values[at];
};

const roleOf = (component: Component): "button" | "link" | null => {
  const root = rootOf(component);
  const role = root ? controlRole(root) : null;
  return role === "button" || role === "link" ? role : null;
};

/**
 * The controls of one page instance, itself and those inside it, in layer order. `selection` is what a session
 * chose on top of the instance's stored variant. `top`, `chosen` and `fallback` are what a name is read from.
 */
export function controlsOfInstance(
  doc: Document,
  pageInstance: Node,
  selection?: Readonly<Record<string, string>>,
): Array<InstanceControl & { top: Component; chosen: Component; fallback: string }> {
  const out: Array<InstanceControl & { top: Component; chosen: Component; fallback: string }> = [];
  const top = doc.components.find((item) => item.id.value === pageInstance.component_ref?.value);
  if (!top) return out;
  const values = pageInstance.overrides;
  const walk = (owner: Component, path: string[], fallback: string): void => {
    const place = setOfComponent(doc.component_sets, owner.id.value);
    if (place && hasStateAxis(place.set)) {
      let member = place.member;
      if (path.length === 0) {
        // The instance's stored choice first, then the session's variant values on top of it.
        const stored = pageInstance.variant;
        if (stored && Object.keys(stored).length > 0) {
          const found = memberFor(place.set, owner.id.value, stored);
          if (found.ok) member = found.member;
        }
        if (selection && Object.keys(selection).length > 0) {
          const found = memberFor(place.set, member.component_id.value, selection);
          if (found.ok) member = found.member;
        }
      }
      const chosen = doc.components.find((item) => item.id.value === member.component_id.value) ?? owner;
      out.push({
        instanceId: pageInstance.id.value,
        path: [...path],
        componentId: member.component_id.value,
        set: place.set,
        values: [...member.values],
        role: roleOf(chosen),
        disabled: isDisabled(place.set, member.values),
        top,
        chosen,
        fallback,
      });
    }
    const visit = (node: Node, at: string[]): void => {
      if (node.kind === "instance" && node.visible) {
        const nextPath = [...at, node.id.value];
        const next = componentAtPath(top, nextPath, doc.components, values);
        if (next) walk(next, nextPath, node.name);
      }
      for (const childId of node.children) {
        const child = owner.nodes.find((entry) => entry.id.value === childId.value);
        if (child) visit(child, at);
      }
    };
    const root = rootOf(owner);
    if (root) visit(root, path);
  };
  walk(top, [], pageInstance.name);
  return out;
}

/** A fresh id for a session copy of a component, not taken in `components`. */
function sessionId(components: readonly Component[], base: string): string {
  let candidate = `play-${base}`;
  for (let at = 2; components.some((item) => item.id.value === candidate); at += 1) candidate = `play-${base}-${at}`;
  return candidate;
}

function findNode(document: Document, nodeId: string): Node | undefined {
  for (const page of document.manifest.pages) {
    const found = page.nodes.find((node) => node.id.value === nodeId);
    if (found) return found;
  }
  for (const component of document.components) {
    const found = component.nodes.find((node) => node.id.value === nodeId);
    if (found) return found;
  }
  return undefined;
}

/** A page instance on another member, with its values, follow and slot content carried. */
function switchPageInstance(document: Document, node: Node, to: Component): void {
  if (!node.component_ref) return;
  const place = setOfComponent(document.component_sets, node.component_ref.value);
  if (!place) return;
  const switched = variantSwitch(document, node, place.set, to);
  if (!switched.ok) return;
  const from = document.components.find((item) => item.id.value === node.component_ref?.value);
  if (from && node.variant) {
    const choices = carriedChoices(from, to, node.variant);
    if (Object.keys(choices).length > 0) node.variant = choices;
    else delete node.variant;
  }
  for (const [layer, slot] of switched.value.slots) {
    const own = findNode(document, layer.id.value);
    if (!own) continue;
    if (slot === undefined) delete own.slot;
    else own.slot = slot;
  }
  node.component_ref = { value: to.id.value };
  node.overrides = switched.value.overrides;
  Object.assign(node, switched.value.follow);
}

/**
 * A nested control on another member: copies of the components on the way, with session ids, in
 * which that one layer stands on the other member. The outer instance's values for layers inside
 * it are carried with `carryInnerValues`; a swap property is set to the look as well.
 */
function switchNested(document: Document, pageInstance: Node, path: string[], to: Component, sessionIds: ReadonlyMap<string, string>): Map<string, string> {
  const sets = document.component_sets ?? [];
  const before = innerChoices(document, sets, document.components);
  const top = document.components.find((item) => item.id.value === pageInstance.component_ref?.value);
  if (!top) return new Map();
  // A look drawn before has renamed the ids on the way it copied; follow the session ids it left
  // where the owner on the way still carries them, the stored ids where it does not.
  const sessionPath = path.map((segment) => sessionIds.get(segment) ?? segment);
  const owners: Component[] = [top];
  const effectivePath: string[] = [];
  for (let depth = 0; depth < sessionPath.length; depth += 1) {
    const owner = owners[owners.length - 1]!;
    const node = owner.nodes.find((entry) => entry.id.value === sessionPath[depth]) ?? owner.nodes.find((entry) => entry.id.value === path[depth]!);
    if (!node || node.kind !== "instance") return new Map();
    effectivePath.push(node.id.value);
    if (depth === sessionPath.length - 1) break;
    const next = componentAtPath(top, effectivePath, document.components, pageInstance.overrides);
    if (!next) return new Map();
    owners.push(next);
  }
  const owner = owners[owners.length - 1]!;
  const lastLayer = owner.nodes.find((node) => node.id.value === effectivePath[effectivePath.length - 1]!);
  if (!lastLayer) return new Map();
  const copies = owners.map((item) => {
    const copy = structuredClone(item);
    copy.id = parseId(sessionId(document.components, item.id.value));
    return copy;
  });
  for (const copy of copies) document.components.push(copy);
  pageInstance.component_ref = { value: copies[0]!.id.value };
  for (let at = 0; at < copies.length - 1; at += 1) {
    const layer = copies[at]!.nodes.find((node) => node.id.value === effectivePath[at]);
    if (layer) layer.component_ref = { value: copies[at + 1]!.id.value };
  }
  const targetLayer = copies[copies.length - 1]!.nodes.find((node) => node.id.value === effectivePath[effectivePath.length - 1]!);
  if (targetLayer) targetLayer.component_ref = { value: to.id.value };
  const swap = swapPropertyOf(owner, lastLayer.id.value);
  if (swap) {
    const key = [...effectivePath.slice(0, -1), propertyKey(swap)].join("/");
    if (pageInstance.overrides[key] !== undefined) pageInstance.overrides[key] = to.id.value;
  }
  carryInnerValues(document, sets, document.components, before);
  return remapCopyIds(pageInstance, copies);
}

/**
 * The copies keep their own node ids: the drawn document refuses a node id twice, and the original
 * components still stand on the rest look. References from inside a copy, and the page instance's
 * override keys, follow the new ids.
 */
function remapCopyIds(pageInstance: Node, copies: readonly Component[]): Map<string, string> {
  const nodeRemap = new Map<string, string>();
  const slotRemap = new Map<string, string>();
  for (const copy of copies) {
    for (const node of copy.nodes) nodeRemap.set(node.id.value, `${copy.id.value}:${node.id.value}`);
    for (const slot of copy.slots ?? []) if (slot.id) slotRemap.set(slot.id, `${copy.id.value}:${slot.id}`);
  }
  const renamed = (value: string | undefined, remap: ReadonlyMap<string, string>): string | undefined => (value ? (remap.get(value) ?? value) : value);
  const byId = Object.fromEntries(nodeRemap);
  for (const copy of copies) {
    for (const node of copy.nodes) {
      node.id = parseId(nodeRemap.get(node.id.value)!);
      if (node.parent_id) node.parent_id = parseId(renamed(node.parent_id.value, nodeRemap)!);
      node.children = node.children.map((child) => parseId(renamed(child.value, nodeRemap)!));
      if (node.slot) node.slot = renamed(node.slot, slotRemap) ?? node.slot;
    }
    copy.root_node_id = parseId(renamed(copy.root_node_id.value, nodeRemap)!);
    for (const slot of copy.slots ?? []) {
      if (slot.id) slot.id = slotRemap.get(slot.id)!;
      slot.node_id = parseId(renamed(slot.node_id.value, nodeRemap)!);
    }
    for (const property of copy.properties ?? []) {
      if (property.target !== undefined) property.target = rewriteComponentKeys([property.target], byId)[0]!;
      if (property.targets) property.targets = rewriteComponentKeys(property.targets, byId);
    }
    copy.overrides_whitelist = rewriteComponentKeys(copy.overrides_whitelist, byId);
  }
  pageInstance.overrides = Object.fromEntries(
    Object.entries(pageInstance.overrides).map(([key, value]) => [
      key.split("/").map((segment) => byId[segment] ?? rewriteComponentKeys([segment], byId)[0]!).join("/"),
      value,
    ]),
  );
  return nodeRemap;
}

/**
 * The document as drawn for `looks`, with the session id that stands for each stored node id a
 * nested look renamed. A second look in the same page instance renames the copy the first one
 * left, so the map chains: follow it until it stops. A copy: the stored document is never changed.
 * `applyPlayVariants` goes first, the looks after it.
 */
export function applyControlLooks(
  document: Document,
  looks: readonly ControlLook[],
): { document: Document; sessionIds: Map<string, string> } {
  if (looks.length === 0) return { document, sessionIds: new Map() };
  const out = structuredClone(document);
  const sessionIds = new Map<string, string>();
  for (const look of looks) {
    const pageInstance = findNode(out, look.instanceId);
    if (!pageInstance || pageInstance.kind !== "instance") continue;
    const to = out.components.find((item) => item.id.value === look.componentId);
    if (!to) continue;
    if (look.path.length === 0) switchPageInstance(out, pageInstance, to);
    else {
      for (const [stored, session] of switchNested(out, pageInstance, look.path, to, sessionIds)) sessionIds.set(stored, session);
    }
  }
  return { document: out, sessionIds };
}

