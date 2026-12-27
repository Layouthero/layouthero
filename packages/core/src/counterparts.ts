// V5-F11: the same layer in another screen or in another variant of a component. One rule for both.
//
// A layer's address below a root is, for each step, the name and the place among the siblings of that name.
// The last step also has the kind of the layer, and counts only the siblings of that name and kind, so that
// a shape of the same name added beside it does not move it. An instance is one layer: nothing inside it has
// an address.

import type { Node, NodeKind, Page } from "./index";

export interface LayerStep {
  name: string;
  /** From 0, among the siblings of this name (in the last step: of this name and kind), in document order. */
  place: number;
}

export interface LayerAddress {
  steps: LayerStep[];
  kind: NodeKind;
}

type PathNode = Pick<Node, "id" | "kind" | "name" | "parent_id" | "children">;

/** The children of one layer by name, and by kind and name; each list in document order. */
interface Children {
  named: Map<string, PathNode[]>;
  kinds: Map<string, PathNode[]>;
}

/** No kind has a space in it, so two different pairs never make one key. */
const ofKind = (kind: NodeKind, name: string): string => `${kind} ${name}`;

/** Addresses in one set of layers (a page, or the layers of a component). Each parent is read once. */
export class LayerPaths {
  private readonly byId: ReadonlyMap<string, PathNode>;
  private readonly children = new Map<string, Children>();
  /** Where each layer stands among its siblings of one name, filled as parents are read. */
  private readonly places = new Map<string, { name: number; kind: number }>();

  constructor(nodes: readonly PathNode[]) {
    this.byId = new Map(nodes.map((node) => [node.id.value, node]));
  }

  private childrenOf(parent: PathNode): Children {
    let children = this.children.get(parent.id.value);
    if (children) return children;
    children = { named: new Map(), kinds: new Map() };
    const add = (lists: Map<string, PathNode[]>, key: string, child: PathNode): number => {
      const same = lists.get(key);
      if (!same) lists.set(key, [child]);
      else same.push(child);
      return same ? same.length - 1 : 0;
    };
    for (const childId of parent.children) {
      const child = this.byId.get(childId.value);
      if (child) this.places.set(child.id.value, { name: add(children.named, child.name, child), kind: add(children.kinds, ofKind(child.kind, child.name), child) });
    }
    this.children.set(parent.id.value, children);
    return children;
  }

  /** The address of `nodeId` below `rootId`; null when it is not below it, or stands inside an instance. */
  address(rootId: string, nodeId: string): LayerAddress | null {
    const target = this.byId.get(nodeId);
    if (!target || nodeId === rootId) return null;
    const steps: LayerStep[] = [];
    const seen = new Set<string>();
    for (let node = target; node.id.value !== rootId; ) {
      const parent = node.parent_id ? this.byId.get(node.parent_id.value) : undefined;
      if (!parent || parent.kind === "instance" || seen.has(parent.id.value)) return null;
      seen.add(parent.id.value);
      this.childrenOf(parent);
      const place = this.places.get(node.id.value);
      if (!place) return null;
      steps.push({ name: node.name, place: node === target ? place.kind : place.name });
      node = parent;
    }
    return { steps: steps.reverse(), kind: target.kind };
  }

  /** The layer at this address below `rootId`, or null. */
  at(rootId: string, address: LayerAddress): string | null {
    let node = this.byId.get(rootId);
    for (const [index, step] of address.steps.entries()) {
      if (!node || node.kind === "instance") return null;
      const { named, kinds } = this.childrenOf(node);
      // The last step is also of a kind: asked of an index, since a parent may have thousands of one name.
      const same: PathNode[] | undefined = index < address.steps.length - 1 ? named.get(step.name) : kinds.get(ofKind(address.kind, step.name));
      node = same?.[step.place];
    }
    return node && node.id.value !== rootId ? node.id.value : null;
  }
}

export interface ScreenCounterparts {
  /** The chosen layers and their counterparts: screen by screen for each chosen layer in turn. */
  ids: string[];
  /** Screens in which something was found. */
  screens: number;
  /** Screens of the page: its top frames. */
  total: number;
}

/**
 * The counterparts of the chosen layers in every screen of the page. A screen itself, and a layer that stands in no
 * screen, have none and stay chosen as they are. Hidden and locked layers are not left out here.
 */
export function screenCounterparts(page: Page, chosen: readonly string[]): ScreenCounterparts {
  const paths = new LayerPaths(page.nodes);
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const screens = page.ordered_root_ids.map((id) => id.value).filter((id) => byId.get(id)?.kind === "frame");
  const isScreen = new Set(screens);
  const ids = new Set<string>();
  const found = new Set<string>();
  // Layers chosen together often share an address, which is asked of the screens only once.
  const asked = new Set<string>();
  for (const id of chosen) {
    let root = id;
    const seen = new Set<string>();
    for (let parent = byId.get(root)?.parent_id; parent && !seen.has(parent.value); parent = byId.get(root)?.parent_id) {
      seen.add(parent.value);
      root = parent.value;
    }
    const address = isScreen.has(root) ? paths.address(root, id) : null;
    if (!address) {
      ids.add(id);
      continue;
    }
    const key = JSON.stringify(address);
    if (asked.has(key)) continue;
    asked.add(key);
    for (const screen of screens) {
      const counterpart = paths.at(screen, address);
      if (counterpart === null) continue;
      ids.add(counterpart);
      found.add(screen);
    }
  }
  return { ids: [...ids], screens: found.size, total: screens.length };
}
