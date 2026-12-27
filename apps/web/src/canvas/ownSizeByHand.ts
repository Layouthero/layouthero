// 0.3.6 (C020): a size typed or dragged by hand becomes the instance's own (`own_size`), whatever the
// component says. Runs at the places where `withHandDetach` runs, on the batch that comes out of it. A side
// that is already own stays own; `fill` belongs to the place, so choosing it makes nothing own. A batch
// without such a change comes back as the same object.

import { boundNode, effectiveArtworkTheme, type Document, type Node, type NodePatch, type Operation } from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

const SIZE: readonly (keyof Node["geometry"])[] = ["width", "height"];

/** The layers as the operations so far leave them, by id. */
function indexOf(document: Document): Map<string, Node> {
  const nodes = new Map<string, Node>();
  for (const owner of [...document.manifest.pages, ...document.components]) {
    for (const node of owner.nodes) nodes.set(node.id.value, node);
  }
  return nodes;
}

export function withOwnSize(document: Document, batch: CanvasBatch): CanvasBatch {
  const theme = effectiveArtworkTheme(document);
  const stored = indexOf(document);
  /** The node as the operations so far leave it, cloned on first use. */
  const current = new Map<string, Node>();
  const asOfNow = (id: string): Node | undefined => {
    const known = current.get(id);
    if (known) return known;
    const node = stored.get(id);
    if (!node) return undefined;
    const clone = { ...node };
    current.set(id, clone);
    return clone;
  };
  const applyPatch = (node: Node, patch: NodePatch): void => {
    if (patch.geometry) node.geometry = { ...node.geometry, ...patch.geometry };
    if (patch.size_mode) node.size_mode = [...patch.size_mode];
    if (patch.own_size !== undefined) {
      if (patch.own_size) node.own_size = [...patch.own_size];
      else delete node.own_size;
    }
  };

  let changed = false;
  const operations: Operation[] = [];
  for (const operation of batch.operations) {
    if (operation.kind !== "UpdateNode") {
      operations.push(operation);
      continue;
    }
    const node = asOfNow(operation.id.value);
    if (!node || node.kind !== "instance" || operation.patch.own_size !== undefined) {
      if (node) applyPatch(node, operation.patch);
      operations.push(operation);
      continue;
    }
    // What the editor showed: a variable can give the size, so the seen one is the bound one.
    const seen = boundNode(document, node, theme);
    const own: [boolean, boolean] = [node.own_size?.[0] === true, node.own_size?.[1] === true];
    let becameOwn = false;
    for (const axis of [0, 1] as const) {
      const size = operation.patch.geometry?.[SIZE[axis]];
      const mode = operation.patch.size_mode?.[axis];
      if ((size !== undefined && size !== seen.geometry[SIZE[axis]]) || (mode !== undefined && mode !== node.size_mode[axis] && mode !== "fill")) {
        own[axis] = true;
        becameOwn = true;
      }
    }
    if (!becameOwn) {
      applyPatch(node, operation.patch);
      operations.push(operation);
      continue;
    }
    changed = true;
    const patch: NodePatch = { ...operation.patch, own_size: own };
    applyPatch(node, patch);
    operations.push({ ...operation, patch });
  }
  return changed ? { ...batch, operations } : batch;
}
