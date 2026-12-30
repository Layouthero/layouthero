/**
 * The document as an edit would leave it, for the picture during a gesture. Nothing is stored or checked here:
 * the edit itself still goes through the document commands when the gesture ends.
 *
 * It keeps every untouched layer as the same object, so the engine is sent only what changed. It knows the
 * operations that a drag, a resize and the fields of the inspector are made of; for any other it answers null, and
 * the picture waits.
 */
import { withHandDetach } from "./handDetach.ts";
import { withOwnSize } from "./ownSizeByHand.ts";
import { withReleasedPercents } from "./percentByHand.ts";
import { sizeModesForPlacement, type Document, type Id, type Node, type Operation } from "@layouthero/core";

/** The fields of a layer that an edit replaces as a whole. */
const SHOWN_FIELDS: ReadonlySet<string> = new Set(["geometry", "size_mode", "layout", "min", "max", "paint", "text", "surface"]);

export function previewDocument(document: Document, pageId: string, operations: readonly Operation[]): Document | null {
  const pageIndex = document.manifest.pages.findIndex((page) => page.id.value === pageId);
  const page = document.manifest.pages[pageIndex];
  if (!page) return null;
  const nodes = [...page.nodes];
  const places = new Map(nodes.map((node, index) => [node.id.value, index]));
  let roots: Id[] = page.ordered_root_ids;
  const nodeOf = (id: string): Node | undefined => {
    const index = places.get(id);
    return index === undefined ? undefined : nodes[index];
  };
  const change = (id: string, patch: Partial<Node>): void => {
    const index = places.get(id);
    if (index !== undefined) nodes[index] = { ...nodes[index]!, ...patch };
  };
  const childrenOf = (parentId: string | null): Id[] => (parentId === null ? roots : (nodeOf(parentId)?.children ?? []));
  const setChildren = (parentId: string | null, children: Id[]): void => {
    if (parentId === null) roots = children;
    else change(parentId, { children });
  };

  // A value that is being changed by hand lets go of its token, so that the change is seen.
  const shown = withOwnSize(document, withReleasedPercents(document, withHandDetach(document, { expected_revision: document.manifest.revision, operations: [...operations] }).batch)).operations;
  for (const operation of shown) {
    if (operation.kind === "CreateNode") {
      const { node } = operation;
      places.set(node.id.value, nodes.length);
      nodes.push(node);
      const parentId = node.parent_id?.value ?? null;
      const siblings = childrenOf(parentId);
      if (!siblings.some((id) => id.value === node.id.value)) setChildren(parentId, [...siblings, node.id]);
    } else if (operation.kind === "MoveNode") {
      const id = operation.id.value;
      const node = nodeOf(id);
      if (!node) return null;
      const from = node.parent_id?.value ?? null;
      const to = operation.parent_id?.value ?? null;
      setChildren(from, childrenOf(from).filter((child) => child.value !== id));
      const next = [...childrenOf(to)];
      next.splice(operation.index ?? next.length, 0, node.id);
      setChildren(to, next);
      if (from !== to) change(id, { parent_id: operation.parent_id });
    } else if (operation.kind === "SetPlacement") {
      const node = nodeOf(operation.id.value);
      if (!node) return null;
      const { placement: _old, ...rest } = node;
      const next: Node = { ...rest, size_mode: sizeModesForPlacement(operation.placement, node.size_mode) };
      if (operation.placement) next.placement = operation.placement;
      if (operation.position) next.geometry = { ...node.geometry, ...operation.position };
      nodes[places.get(operation.id.value)!] = next;
    } else if (operation.kind === "UpdateNode" && (operation.patch.style === null || operation.patch.effect_style === null)) {
      // A saved style that a hand change takes off: the layer holds the values from here on.
      const node = nodeOf(operation.id.value);
      if (!node) return null;
      const next = { ...node, ...operation.patch } as unknown as Record<string, unknown>;
      for (const [field, value] of Object.entries(operation.patch)) if (value === null) delete next[field];
      nodes[places.get(operation.id.value)!] = next as unknown as Node;
    } else if (operation.kind === "UpdateNode") {
      const { patch } = operation;
      if (Object.keys(patch).some((field) => !SHOWN_FIELDS.has(field))) return null;
      // Every field left is one of the shown ones, and none of those is removed with null.
      change(operation.id.value, patch as Partial<Node>);
    } else if (operation.kind === "SetStyle") {
      change(operation.id.value, { paint: operation.paint });
    } else if (operation.kind === "SetLayout") {
      change(operation.id.value, { layout: operation.layout });
    } else if (operation.kind === "BindToken" && operation.token_id === null && !operation.override_key) {
      const { [operation.property]: _freed, ...bindings } = nodeOf(operation.node_id.value)?.token_bindings ?? {};
      change(operation.node_id.value, { token_bindings: bindings });
    } else {
      return null;
    }
  }
  const pages = [...document.manifest.pages];
  pages[pageIndex] = { ...page, nodes, ordered_root_ids: roots };
  return { ...document, manifest: { ...document.manifest, pages } };
}
