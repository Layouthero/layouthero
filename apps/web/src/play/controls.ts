// 0.3.8 part 3: the controls of a frame, without a screen. Pure functions, no DOM.
//
// `controlsOfFrame` finds every instance shown in a frame that stands on a member of a set with a
// state axis, inside other instances at any depth, in layer order, and names it. Finding them and
// drawing a look (`applyControlLooks`) are in the core, which the exports read as well.
import {
  applyControlLooks,
  documentAtWidth,
  chosenComponentId,
  componentById,
  controlKey,
  controlsOfInstance,
  documentInUse,
  levelValues,
  resolveInstance,
  siblingDrawOrder,
  standingIn,
  withBoundValues,
  type Component,
  type ControlLook,
  type Document,
  type InstanceControl,
  type Node,
} from "@layouthero/core";
import { applyPlayVariants } from "./hotspots.ts";
import type { PlayVariants } from "./playNavigation.ts";

export interface PlayControl extends InstanceControl {
  /** The words seen in it, else the layer's name. */
  name: string;
}

export { applyControlLooks, controlKey, type ControlLook };

/** The layer order of a frame's page nodes: depth first, from the roots in their stored order. */
export function layerOrderOf(document: Document, frameId: string): Map<string, number> {
  const page = document.manifest.pages.find((entry) => entry.nodes.some((node) => node.id.value === frameId));
  if (!page) return new Map();
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const order = new Map<string, number>();
  const visit = (node: Node): void => {
    order.set(node.id.value, order.size);
    for (const childId of node.children) {
      const child = byId.get(childId.value);
      if (child) visit(child);
    }
  };
  for (const rootId of page.ordered_root_ids ?? []) {
    const root = byId.get(rootId.value);
    if (root) visit(root);
  }
  for (const node of page.nodes) if (!node.parent_id && !order.has(node.id.value)) visit(node);
  return order;
}

/** The paint order of a frame's page nodes, as `layerOrderOf` but drawing the children of an auto
 * layout by `stack_order` and `first_on_top`. Which overlapping hotspot takes the click follows
 * this; Tab still walks `layerOrderOf`, the order a person reads the layers in. */
export function paintOrderOf(document: Document, frameId: string): Map<string, number> {
  const page = document.manifest.pages.find((entry) => entry.nodes.some((node) => node.id.value === frameId));
  if (!page) return new Map();
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const order = new Map<string, number>();
  const visit = (node: Node): void => {
    order.set(node.id.value, order.size);
    const children = node.children.map((child) => byId.get(child.value)).filter((c): c is Node => c !== undefined);
    const draw = siblingDrawOrder(
      children,
      node.layout.kind !== "none" ? (node.layout.stacking as "first_on_top" | undefined) : undefined,
      node.layout.kind !== "none",
    );
    for (const index of draw) visit(children[index]!);
  };
  for (const rootId of page.ordered_root_ids ?? []) {
    const root = byId.get(rootId.value);
    if (root) visit(root);
  }
  for (const node of page.nodes) if (!node.parent_id && !order.has(node.id.value)) visit(node);
  return order;
}

/** The instance of `component` with these values, seen where `place` is: the modes in force there hold for it. */
function instanceAt(document: Document, place: Node, component: Component, overrides: Record<string, unknown>): Node {
  return standingIn(document, { ...place, component_ref: { value: component.id.value }, overrides }, place);
}

/** The component inside a resolved instance at one of its layers, with the values and the modes it has there. */
function innerInstance(document: Document, owner: Component, drawn: Node, values: Record<string, unknown>): { component: Component; instance: Node } | null {
  const stored = owner.nodes.find((node) => node.id.value === drawn.id.value);
  const next = stored && componentById(document.components, chosenComponentId(owner, stored, values, document.components));
  return next ? { component: next, instance: instanceAt(document, drawn, next, levelValues(stored, values)) } : null;
}

/**
 * The words seen in a control, in layer order: every instance on the way to it and inside it is resolved by the
 * core, so its values, its variables and the modes of its place count as they do on the canvas. Hidden texts do
 * not count. The fallback when there are none to read.
 */
function controlName(doc: Document, pageInstance: Node, top: Component, path: readonly string[], member: Component, fallback: string): string {
  const words: string[] = [];
  const collect = (component: Component, instance: Node): void => {
    const drawn = new Map(resolveInstance(doc, instance).resolved_nodes.map((entry) => [entry.template_node_id.value, entry.node]));
    const visit = (node: Node): void => {
      // Only what the core resolved counts: a value the component does not allow is refused
      // there, and the canvas draws the component's own words, so the name must say those.
      if (!node.visible) return;
      if (node.kind === "text" && node.text && typeof node.text.characters === "string") {
        const spoken = node.text.characters.trim();
        if (spoken) words.push(spoken);
      }
      const inner = node.kind === "instance" ? innerInstance(doc, component, node, instance.overrides) : null;
      if (inner) collect(inner.component, inner.instance);
      for (const child of node.children) {
        const next = drawn.get(child.value);
        if (next) visit(next);
      }
    };
    const root = drawn.get(component.root_node_id.value);
    if (root) visit(root);
  };

  let at: { component: Component; instance: Node } | null = { component: top, instance: pageInstance };
  for (const segment of path) {
    const drawn: Node | null | undefined = at && resolveInstance(doc, at.instance).resolved_nodes.find((entry) => entry.template_node_id.value === segment)?.node;
    at = at && drawn ? innerInstance(doc, at.component, drawn, at.instance.overrides) : null;
  }
  if (at) collect(member, instanceAt(doc, at.instance, member, at.instance.overrides));
  return words.join(" ") || fallback;
}

/** Every control shown by `frameId`, in layer order. */
export function controlsOfFrame(document: Document, frameId: string, variants: PlayVariants = {}): PlayControl[] {
  const doc = documentInUse(shownDocument(document, variants));
  const page = doc.manifest.pages.find((entry) => entry.nodes.some((node) => node.id.value === frameId));
  if (!page) return [];
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const out: PlayControl[] = [];

  const visitPage = (node: Node, inside: boolean): void => {
    const here = inside || node.id.value === frameId;
    if (here && node.visible && node.kind === "instance") {
      for (const { top, chosen, fallback, ...control } of controlsOfInstance(doc, node, variants[node.id.value])) {
        out.push({ ...control, name: controlName(doc, node, top, control.path, chosen, fallback) });
      }
    }
    for (const childId of node.children) {
      const child = byId.get(childId.value);
      if (child) visitPage(child, here);
    }
  };
  const roots = (page.ordered_root_ids ?? []).flatMap((rootId) => byId.get(rootId.value) ?? []);
  for (const root of roots) visitPage(root, false);
  if (roots.length === 0) for (const node of page.nodes) if (!node.parent_id) visitPage(node, false);
  return out;
}

/** The looks to draw, from control keys to the member component ids. */
export function looksFromKeys(looks: Readonly<Record<string, string>>): ControlLook[] {
  return Object.entries(looks).flatMap(([key, componentId]) => {
    const slash = key.indexOf("/");
    if (slash < 0) return [];
    return [{ instanceId: key.slice(0, slash), path: key.slice(slash + 1).split("/").filter(Boolean), componentId }];
  });
}

/** `shownDocument` with the session ids that stand for the layers a look renamed. */
export function lookedDocument(stored: Document, variants: PlayVariants, looks: Readonly<Record<string, string>>): ReturnType<typeof applyControlLooks> {
  return applyControlLooks(documentAtWidth(applyPlayVariants(withBoundValues(stored), variants)), looksFromKeys(looks));
}

/**
 * The document as Preview shows it, in the one order every picture and the list of controls use: the
 * values of the variables, then the session's variant values, then the looks. The stored document is
 * never changed.
 */
export function shownDocument(stored: Document, variants: PlayVariants = {}, looks: Readonly<Record<string, string>> = {}): Document {
  return lookedDocument(stored, variants, looks).document;
}
