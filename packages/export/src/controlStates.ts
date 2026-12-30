// 0.3.8: the looks of controls in an export. A look is not worked out again here: the instance is switched as
// Preview switches it (`applyControlLooks`), expanded as every export expands it, and written by the same writers.
// This file holds the trees: the page as it stands at rest, the same page under each look, and one tree that has
// every layer any look has, matched by the rule of `matchLayer`.
import {
  applyControlLooks,
  controlsOfInstance,
  cutId,
  documentInUse,
  matchLayers,
  parseId,
  withBoundValues,
  type Component,
  type ControlLook,
  type Document,
  type InstanceControl,
  type Node,
  type Page,
  type WidthChoice,
} from "@layouthero/core";
import { expandInstances, type ExpandedDocument } from "./expandInstances";
import { expandForExport } from "./widthCopies";

/** The looks a control can draw, in the order their rules are written: a later one wins. */
export const STATES = ["hover", "focus", "pressed", "disabled"] as const;
export type ControlState = (typeof STATES)[number];

export interface ExportControl {
  /** The element the control is written as: a layer of the merged document. */
  id: string;
  /** The looks it can draw. None for one that stands on its disabled value. */
  states: ControlState[];
  /** It stands on the value of the disabled look: a disabled element. */
  disabled: boolean;
  role: "button" | "link" | null;
}

/** A layer as one look has it: in its own ids, in the document it can be read from. */
export interface LookLayer {
  node: Node;
  parent: Node | null;
  document: Document;
}

export interface Selection {
  control: string;
  state: ControlState;
}

/** The page instance that holds controls: its own tree, and what each look makes of it. */
export interface Family {
  /** The element of the page instance. */
  root: string;
  /** Outer controls first. */
  controls: ExportControl[];
  /** The layers under `looks` by their id in the merged tree; a layer the look does not have is not there. */
  look: (looks: readonly Selection[]) => ReadonlyMap<string, LookLayer>;
  /** The elements from `id` down, itself first, as the merged tree has them now. */
  elements: (id: string) => string[];
}

export interface StatePlan {
  /** The document given, with a hidden layer for every layer that only a look has. */
  document: () => Document;
  families: Family[];
  controls: ReadonlyMap<string, ExportControl>;
  /** Every layer of every look that was asked for, with ids of their own: what else the looks use. */
  lookNodes: Node[];
  /** Layers added to the merged tree, by id: the layer in the component behind each, and its page instance. */
  templates: Map<string, string>;
  templateLayers: Map<string, Node["id"]>;
}

/** Whether any set of the document draws a look for a control; without one an export is as it always was. */
export const hasControlStates = (document: Document): boolean =>
  (document.component_sets ?? []).some((set) => set.axes.some((axis) => axis.states !== undefined && Object.keys(axis.states).length > 0));

/** The member of the set that draws `state` for a control on these values, when the set and the document have it. */
function lookMember(document: Document, control: InstanceControl, state: ControlState): string | null {
  const at = control.set.axes.findIndex((axis) => axis.states !== undefined);
  const value = control.set.axes[at]?.states?.[state];
  if (value === undefined) return null;
  const member = control.set.members.find((item) => item.values.every((own, index) => own === (index === at ? value : control.values[index])));
  // A member a private layer takes away is not in the document: the control has no such look.
  return member && document.components.some((component) => component.id.value === member.component_id.value) ? member.component_id.value : null;
}

/** The components that the layers can come to show, under any look: theirs, their sets' and what those hold. */
function componentsFor(document: Document, nodes: readonly Node[]): Component[] {
  const byId = new Map(document.components.map((component) => [component.id.value, component]));
  const found = new Set<string>();
  const waiting: string[] = [];
  const take = (id: string) => {
    if (!byId.has(id) || found.has(id)) return;
    found.add(id);
    waiting.push(id);
  };
  const read = (node: Node) => {
    if (node.component_ref) take(node.component_ref.value);
    // A slot or a swap property names a component in a value.
    for (const value of Object.values(node.overrides ?? {})) if (typeof value === "string") take(value);
  };
  nodes.forEach(read);
  while (waiting.length > 0) {
    const id = waiting.pop()!;
    const component = byId.get(id)!;
    component.nodes.forEach(read);
    for (const property of component.properties ?? []) if (typeof property.default === "string") take(property.default);
    for (const set of document.component_sets ?? []) {
      if (set.members.some((member) => member.component_id.value === id)) for (const member of set.members) take(member.component_id.value);
    }
  }
  return document.components.filter((component) => found.has(component.id.value));
}

/** The layer and everything under it, parents before children. */
function subtree(byId: ReadonlyMap<string, Node>, id: string, out: Node[] = []): Node[] {
  const node = byId.get(id);
  if (!node) return out;
  out.push(node);
  for (const child of node.children) subtree(byId, child.value, out);
  return out;
}

const asTree = (root: string, nodes: Node[]): Component => ({ id: parseId("tree"), name: "tree", root_node_id: parseId(root), nodes, overrides_whitelist: [] }) as unknown as Component;

/**
 * The plan of the looks of `source`, or null when nothing in it draws one. `expanded` is the document an export
 * writes at rest; `prepare` does to another expanded document what was done to that one.
 */
export function statePlan(
  source: Document,
  expanded: ExpandedDocument,
  rest: Document,
  prepare: (document: Document) => Document,
  /** What `expanded` was asked for, so that a look is drawn in the same variants (`components.width-variant.1`). */
  choice: WidthChoice = {},
): StatePlan | null {
  if (!hasControlStates(source)) return null;
  const base = withBoundValues(documentInUse(source));
  const pages = rest.manifest.pages.map((page) => ({ ...page, nodes: [...page.nodes] }));
  const where = new Map<string, { page: (typeof pages)[number]; at: number }>();
  for (const page of pages) page.nodes.forEach((node, at) => where.set(node.id.value, { page, at }));
  const node = (id: string): Node | undefined => {
    const found = where.get(id);
    return found && found.page.nodes[found.at];
  };
  const templates = new Map<string, string>();
  const templateLayers = new Map<string, Node["id"]>();
  const lookNodes: Node[] = [];
  const controls = new Map<string, ExportControl>();
  const families: Family[] = [];
  let merged: Document | null = null;

  for (const page of base.manifest.pages) {
    const byId = new Map(page.nodes.map((item) => [item.id.value, item]));
    // The page instances that hold controls, by the outermost instance they stand in.
    const holders = new Map<string, Node[]>();
    for (const item of page.nodes) {
      if (item.kind !== "instance") continue;
      let outer = item;
      for (let at: Node | undefined = item, left = page.nodes.length; at && left > 0; left -= 1) {
        at = at.parent_id ? byId.get(at.parent_id.value) : undefined;
        if (at?.kind === "instance") outer = at;
      }
      if (controlsOfInstance(base, item).length === 0) continue;
      holders.set(outer.id.value, [...(holders.get(outer.id.value) ?? []), item]);
    }

    for (const [root, instances] of holders) {
      if (!node(root)) continue;
      const above: Node[] = [];
      for (let at = byId.get(root), left = page.nodes.length; at?.parent_id && left > 0; left -= 1) {
        const parent = byId.get(at.parent_id.value);
        if (!parent) break;
        above.unshift({ ...parent, children: [at.id] });
        at = parent;
      }
      const own = subtree(byId, root);
      const layers = [...above, ...own];
      const mini: Document = {
        ...base,
        manifest: { ...base.manifest, pages: [{ ...page, nodes: layers, ordered_root_ids: [layers[0]!.id], prototype: undefined } as unknown as Page] },
        components: componentsFor(base, layers),
      };

      const mergedChildren = (id: string) => (node(id)?.children ?? []).flatMap((child) => node(child.value) ?? []);
      const elements = (id: string): string[] => [id, ...mergedChildren(id).flatMap((child) => elements(child.id.value))];
      /** The element of the layer at `path` in the instance `id`: the ids expansion gives follow the way there. */
      const elementAt = (id: string, path: readonly string[]): string | null => {
        let at = id;
        for (const segment of path) {
          const direct = `${at}__${segment}`;
          const found = node(direct) ? direct : elements(at).find((item) => item !== at && expanded.templates.get(item) === segment);
          if (!found) return null;
          at = found;
        }
        return node(at) ? at : null;
      };

      const found: Array<ExportControl & { control: InstanceControl; members: Partial<Record<ControlState, string>> }> = [];
      for (const instance of instances) {
        for (const control of controlsOfInstance(base, instance)) {
          const id = elementAt(instance.id.value, control.path);
          if (!id) continue;
          const members: Partial<Record<ControlState, string>> = {};
          if (!control.disabled) {
            for (const state of STATES) {
              const member = lookMember(base, control, state);
              if (member !== null) members[state] = member;
            }
          }
          const entry = { id, states: STATES.filter((state) => members[state] !== undefined), disabled: control.disabled, role: control.role, control, members };
          found.push(entry);
          controls.set(id, entry);
        }
      }
      found.sort((a, b) => a.control.path.length - b.control.path.length);

      const cache = new Map<string, ReadonlyMap<string, LookLayer>>();
      const look = (selection: readonly Selection[]): ReadonlyMap<string, LookLayer> => {
        const looks: ControlLook[] = found.flatMap((entry) =>
          selection
            .filter((item) => item.control === entry.id)
            .map((item) => ({ instanceId: entry.control.instanceId, path: entry.control.path, componentId: entry.members[item.state]! })),
        );
        const key = JSON.stringify(looks);
        const known = cache.get(key);
        if (known) return known;
        const switched = expandInstances(applyControlLooks(mini, looks).document, choice);
        const document = prepare(switched.document);
        const theirs = new Map(document.manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
        const out = new Map<string, LookLayer>();
        const taken = (id: string) => out.has(id);
        const keep = (id: string, layer: Node) => {
          const parent = layer.parent_id ? (theirs.get(layer.parent_id.value) ?? null) : null;
          out.set(id, { node: layer, parent, document });
          lookNodes.push({ ...layer, id: parseId(cutId(`${cutId(id, 116)}~${lookNodes.length}`)) });
        };
        /** A layer no look had yet, hidden, with all under it. */
        const add = (parent: string, layer: Node, after: number): string => {
          const template = switched.templates.get(layer.id.value) ?? layer.id.value;
          let id = cutId(`${root}__${template}`, 120);
          for (let n = 2; where.has(id); n += 1) id = `${`${root}__${template}`.slice(0, 116)}_${n}`;
          const spot = where.get(parent)!;
          const added: Node = { ...layer, id: parseId(id), parent_id: parseId(parent), visible: false, children: [] };
          where.set(id, { page: spot.page, at: spot.page.nodes.length });
          spot.page.nodes.push(added);
          const holder = node(parent)!;
          const children = [...holder.children];
          children.splice(after, 0, parseId(id));
          spot.page.nodes[spot.at] = { ...holder, children };
          templates.set(id, template);
          const instance = expanded.templateLayers.get(parent) ?? templateLayers.get(parent);
          if (instance) templateLayers.set(id, instance);
          merged = null;
          keep(id, layer);
          let at = 0;
          for (const child of layer.children) {
            const next = theirs.get(child.value);
            if (next) add(id, next, at++);
          }
          return id;
        };
        const walk = (id: string, layer: Node) => {
          keep(id, layer);
          const mine = mergedChildren(id);
          const children = layer.children.flatMap((child) => theirs.get(child.value) ?? []);
          // Children pair by name and kind, as `matchLayer` decides it.
          const pairs = matchLayers(
            asTree(layer.id.value, [layer, ...children.map((child) => ({ ...child, children: [] }))]),
            asTree(id, [node(id)!, ...mine.map((child) => ({ ...child, children: [] }))]),
          );
          let last = -1;
          let inserted = 0;
          for (const child of children) {
            const match = pairs.get(child.id.value);
            const at = match === undefined ? -1 : mine.findIndex((item) => item.id.value === match);
            // A layer that stands in another order in this look is another element: the page cannot move it.
            if (at > last && !taken(match!)) {
              last = at;
              walk(match!, child);
            } else {
              add(id, child, last + 1 + inserted);
              inserted += 1;
            }
          }
        };
        const top = theirs.get(root);
        if (top) walk(root, top);
        cache.set(key, out);
        return out;
      };
      families.push({ root, controls: found, look, elements });
    }
  }

  // What each single look brings is there from the start: the fonts, the modes and the variables it uses.
  for (const family of families) {
    family.look([]);
    for (const control of family.controls) for (const state of control.states) family.look([{ control: control.id, state }]);
  }
  return {
    document: () => (merged ??= { ...rest, manifest: { ...rest.manifest, pages: pages.map((page) => ({ ...page, nodes: [...page.nodes] })) } }),
    families,
    controls,
    lookNodes,
    templates,
    templateLayers,
  };
}

/** `document` with the layers of every look beside its own, for a writer that asks what a page uses. */
export function withLookNodes(document: Document, nodes: readonly Node[]): Document {
  if (nodes.length === 0) return document;
  const [first, ...others] = document.manifest.pages;
  if (!first) return document;
  return { ...document, manifest: { ...document.manifest, pages: [{ ...first, nodes: [...first.nodes, ...nodes] }, ...others] } };
}

/** The layers of `source` as an export expands them, with those that only a look has. */
export function expandWithLooks(source: Document): ExpandedDocument {
  const expanded = expandForExport(source);
  const plan = statePlan(expanded.source, expanded, expanded.document, (document) => document, expanded.choice);
  return plan ? { ...expanded, document: withLookNodes(expanded.document, plan.lookNodes) } : expanded;
}
