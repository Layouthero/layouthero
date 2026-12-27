// V5-F05: a value typed, dragged or toggled by hand on a field that a token gives detaches the token in
// the same undo step. Every edit of the editor passes here. The editor shows and builds its edits from
// the values that are seen (`shownDocument`), so a value that differs from the seen one was made by hand.
// Fill and corner radius detach where they are edited, as before.

import {
  boundNode,
  boundTokenId,
  effectiveArtworkTheme,
  resolveNodeLayout,
  type Document,
  type Node,
  type NodePatch,
  type Operation,
  type TextBody,
  type TokenBindingProperty,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

const SIDES = [
  ["padding_top", "top"],
  ["padding_right", "right"],
  ["padding_bottom", "bottom"],
  ["padding_left", "left"],
] as const;

/**
 * What `patch` does to the bound properties of `node`: those it gives another value than the one that is seen
 * were changed by hand. For the others the patch carries the seen value back only because the editor builds its
 * edits from what is seen; `patch` then gets the stored value again, so that a token is never written into a layer.
 * `current` is the layer as the earlier operations of the batch leave it: what is stored, or what the hand set there.
 */
function changedByHand(
  document: Document,
  node: Node,
  current: Node,
  patch: NodePatch,
  own: (property: TokenBindingProperty) => boolean,
): { changed: TokenBindingProperty[]; patch: NodePatch } {
  const theme = effectiveArtworkTheme(document);
  const seen = boundNode(document, node, theme);
  const changed: TokenBindingProperty[] = [];
  const out: NodePatch = { ...patch };
  /** `keep` puts the current value back when the hand did not change it. */
  const check = (property: TokenBindingProperty, differs: () => boolean, keep?: () => void): void => {
    // What the batch binds or detaches itself stays as it says.
    if (!boundTokenId(node, property) || own(property)) return;
    if (differs()) changed.push(property);
    else keep?.();
  };

  check(
    "visible",
    () => patch.visible !== undefined && patch.visible !== seen.visible,
    () => {
      if (patch.visible !== undefined) out.visible = current.visible;
    },
  );
  for (const [property, axis] of [["width", 0], ["height", 1]] as const) {
    check(
      property,
      () =>
        (patch.geometry !== undefined && patch.geometry[property] !== seen.geometry[property]) ||
        // A side that no longer is fixed does not take the value of the token.
        (patch.size_mode !== undefined && patch.size_mode[axis] !== "fixed" && current.size_mode[axis] === "fixed"),
      () => {
        if (out.geometry) out.geometry = { ...out.geometry, [property]: current.geometry[property] };
      },
    );
  }
  for (const [property, limit, axis] of [
    ["min_width", "min", 0],
    ["min_height", "min", 1],
    ["max_width", "max", 0],
    ["max_height", "max", 1],
  ] as const) {
    check(
      property,
      () => patch[limit] !== undefined && patch[limit][axis] !== seen[limit][axis],
      () => {
        const value = out[limit];
        if (value) out[limit] = axis === 0 ? [current[limit][0], value[1]] : [value[0], current[limit][1]];
      },
    );
  }

  const text = patch.text;
  const before = seen.text;
  const stored = current.text;
  if (text && before && stored) {
    const kept: TextBody = { ...text };
    const restore = (key: keyof TextBody): void => {
      if (stored[key] === undefined) delete kept[key];
      else Object.assign(kept, { [key]: stored[key] });
    };
    check("characters", () => text.characters !== before.characters, () => {
      // The ranges and the list belong to the stored characters.
      for (const key of ["characters", "runs", "list_items"] as const) restore(key);
    });
    for (const property of ["font_size", "line_height", "letter_spacing"] as const) {
      check(property, () => text[property] !== before[property], () => restore(property));
    }
    for (const property of ["paragraph_spacing", "paragraph_indent"] as const) {
      check(property, () => (text[property] ?? 0) !== (before[property] ?? 0), () => restore(property));
    }
    for (const property of ["font_family", "font_weight"] as const) {
      check(property, () => text.font_id !== before.font_id, () => restore("font_id"));
    }
    out.text = kept;
  }

  const layout = patch.layout;
  const shown = layout ? resolveNodeLayout(document, node, theme) : null;
  if (layout && shown && layout.kind !== "none" && shown.kind !== "none" && current.layout.kind !== "none") {
    const kept = { ...layout, padding: { ...layout.padding } };
    const stays = current.layout;
    check("gap", () => layout.gap !== shown.gap, () => (kept.gap = stays.gap));
    check(
      "row_gap",
      () => "row_gap" in layout && "row_gap" in shown && layout.row_gap !== shown.row_gap,
      () => {
        if ("row_gap" in kept && "row_gap" in stays) kept.row_gap = stays.row_gap;
      },
    );
    for (const [property, side] of SIDES) {
      check(property, () => layout.padding[side] !== shown.padding[side], () => (kept.padding[side] = stays.padding[side]));
    }
    // The token of the whole padding sets the sides that have none of their own.
    check(
      "padding",
      () => SIDES.some(([, side]) => layout.padding[side] !== shown.padding[side]),
      () => {
        for (const [property, side] of SIDES) if (!boundTokenId(node, property)) kept.padding[side] = stays.padding[side];
      },
    );
    out.layout = kept;
  }
  return { changed, patch: out };
}

export interface HandDetach {
  batch: CanvasBatch;
  /** Names of the tokens that were let go, each once. */
  detached: string[];
}

export function withHandDetach(document: Document, batch: CanvasBatch): HandDetach {
  const nodes = new Map<string, Node>();
  for (const owner of [...document.manifest.pages, ...document.components]) {
    for (const node of owner.nodes) if (node.token_bindings) nodes.set(node.id.value, node);
  }
  if (nodes.size === 0) return { batch, detached: [] };

  const names = new Set<string>();
  const done = new Set<string>();
  const operations: Operation[] = [];
  /** The operations that let go of the tokens of `properties`, each layer and property once. */
  const detach = (node: Node, properties: readonly TokenBindingProperty[]): Operation[] =>
    properties.flatMap((property) => {
      const key = `${node.id.value} ${property}`;
      // What the batch binds or detaches itself stays as it says.
      const own = batch.operations.some(
        (operation) => operation.kind === "BindToken" && operation.node_id.value === node.id.value && operation.property === property,
      );
      if (own || done.has(key)) return [];
      done.add(key);
      const id = boundTokenId(node, property)!;
      names.add(document.tokens.find((token) => token.id.value === id.value)?.name ?? id.value);
      return [{ kind: "BindToken" as const, node_id: node.id, property, token_id: null }];
    });
  const owned = (node: Node) => (property: TokenBindingProperty): boolean =>
    batch.operations.some((operation) => operation.kind === "BindToken" && operation.node_id.value === node.id.value && operation.property === property);
  let restored = false;
  /** The layers as the operations so far leave them. */
  const current = new Map(nodes);
  /** Adds what lets go of the changed tokens, and gives the patch that is to be applied. */
  const patched = (id: string, patch: NodePatch): NodePatch => {
    const node = nodes.get(id);
    if (!node) return patch;
    const hand = changedByHand(document, node, current.get(id)!, patch, owned(node));
    operations.push(...detach(node, hand.changed));
    current.set(id, { ...current.get(id)!, ...hand.patch } as Node);
    restored = true;
    return hand.patch;
  };

  for (const operation of batch.operations) {
    switch (operation.kind) {
      case "UpdateNode":
        operations.push({ ...operation, patch: patched(operation.id.value, operation.patch) });
        continue;
      case "SetLayout": {
        const patch = patched(operation.id.value, { layout: operation.layout });
        operations.push({ ...operation, layout: patch.layout! });
        continue;
      }
      case "UpdateComponent": {
        const { node_patches } = operation.patch;
        if (!node_patches) break;
        const kept = node_patches.map((entry) => ({ ...entry, patch: patched(entry.id.value, entry.patch) }));
        operations.push({ ...operation, patch: { ...operation.patch, node_patches: kept } });
        continue;
      }
      case "SetIconStyle": {
        // The command lets go of the color token by itself; named here, so that the editor says it did.
        const node = nodes.get(operation.id.value);
        if (node && operation.style.color !== undefined && boundTokenId(node, "fill")) operations.push(...detach(node, ["fill"]));
        break;
      }
      case "FormatText":
      case "FormatList":
      case "SetTextRuns": {
        // A part of a variable cannot be styled: what is seen becomes the text of the layer first.
        const node = nodes.get(operation.id.value);
        if (!node || !boundTokenId(node, "characters")) break;
        const seen = boundNode(document, node, effectiveArtworkTheme(document));
        const added = detach(node, ["characters"]);
        if (added.length > 0 && seen.text) added.push({ kind: "UpdateNode", id: node.id, patch: { text: seen.text } });
        operations.push(...added);
        break;
      }
    }
    operations.push(operation);
  }
  if (operations.length === batch.operations.length && !restored) return { batch, detached: [] };
  return { batch: { ...batch, operations }, detached: [...names] };
}
