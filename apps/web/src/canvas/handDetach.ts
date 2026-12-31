// V5-F05: a value typed, dragged or toggled by hand on a field that a token gives detaches the token in
// the same undo step. Every edit of the editor passes here. The editor shows and builds its edits from
// the values that are seen (`shownDocument`), so a value that differs from the seen one was made by hand.
// Fill and corner radius detach where they are edited, as before. A saved style (0.3.2) is let go the same
// way when a value it gives is changed: the layer first takes what is seen, then the change.

import {
  boundNode,
  boundTokenId,
  detachedStylePatch,
  effectiveArtworkTheme,
  formatRuns,
  resolveNodeLayout,
  runsOf,
  storedValues,
  styledNode,
  itemTokenUses,
  surfaceSlots,
  type Document,
  type NodeSurface,
  type ShadowEffect,
  type StyleField,
  type SurfaceItemRef,
  type Node,
  type NodePatch,
  type Operation,
  type TextBody,
  type TextCase,
  type TokenBindingProperty,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

const SIDES = [
  ["padding_top", "top"],
  ["padding_right", "right"],
  ["padding_bottom", "bottom"],
  ["padding_left", "left"],
] as const;

/** Whether every letter has the case that a token gives: `null` is as typed. */
function casedAs(body: TextBody, value: TextCase | null): boolean {
  const runs = runsOf(body);
  if (value === null) return runs.every((run) => !run.case);
  const cased = runs.reduce((count, run) => count + (run.case === value ? run.end - run.start : 0), 0);
  return cased === [...body.characters].length;
}

/**
 * The letters of `body` with the case that the layer stores, not the one a token gives over it. The stored
 * ranges fit only the stored characters.
 */
function withStoredCase(body: TextBody, stored: TextBody): TextBody {
  let runs = formatRuns(body.characters, runsOf(body), 0, [...body.characters].length, { case: null });
  if (body.characters === stored.characters) {
    for (const run of runsOf(stored)) {
      if (run.case) runs = formatRuns(body.characters, runs, run.start, run.end, { case: run.case });
    }
  }
  const out: TextBody = { ...body, runs };
  if (runs.length === 0) delete out.runs;
  return out;
}

const placeOf = (slot: SurfaceItemRef & { property: string }): string => `${slot.list} ${slot.item} ${slot.stop ?? ""} ${slot.property}`;

/**
 * The same rule for the references on the items of a surface: an item whose color or width was not changed
 * keeps what it stores; one that got another value lets its token go and keeps that value. `patched` is the
 * surface of the edit, `seen` what the editor showed, `stored` what the layer holds.
 */
function handItems(patched: NodeSurface, seen: NodeSurface | null | undefined, stored: NodeSurface | null | undefined): { surface: NodeSurface; released: string[] } {
  const surface = structuredClone(patched);
  const shownAt = new Map(surfaceSlots(seen).map((slot) => [placeOf(slot), slot.holder]));
  const storedAt = new Map(surfaceSlots(stored).map((slot) => [placeOf(slot), slot.holder]));
  const released: string[] = [];
  for (const slot of surfaceSlots(surface)) {
    const holder = slot.holder;
    const ref = slot.property === "color" ? ("color_token" as const) : ("width_token" as const);
    const value = slot.property === "color" ? ("color" as const) : ("thickness" as const);
    const id = holder[ref];
    const shown = shownAt.get(placeOf(slot));
    const kept = storedAt.get(placeOf(slot));
    if (id === undefined || !shown || !kept) continue;
    if (same(holder[value], shown[value])) {
      Object.assign(holder, { [value]: structuredClone(kept[value]) });
    } else if (kept[ref] === id) {
      delete holder[ref];
      if (slot.property === "color") delete holder.color_opacity;
      released.push(id);
    }
  }
  return { surface, released };
}

/** The same value, whatever the order of the keys. */
function same(a: unknown, b: unknown): boolean {
  const ordered = (value: unknown): string =>
    JSON.stringify(value, (_key, item: unknown) =>
      item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([x], [y]) => x.localeCompare(y))) : item);
  return ordered(a) === ordered(b);
}

/**
 * The shadows to store on a layer with a shadow variable after an edit that changed at most `behind`: the
 * stored ones, with the tick where the hand set or cleared it. A position the layer stores nothing for, or
 * an inner shadow, takes what was seen there.
 */
function withBehind(stored: ShadowEffect[], seen: ShadowEffect[], written: ShadowEffect[]): ShadowEffect[] {
  const out = [...stored];
  written.forEach((shadow, index) => {
    if ((shadow.behind === true) === (seen[index]?.behind === true)) return;
    while (out.length <= index) out.push(seen[out.length]!);
    const { behind: _behind, ...own } = out[index]!.kind === "outer" ? out[index]! : seen[index]!;
    out[index] = shadow.behind === true ? { ...own, behind: true } : own;
  });
  return out;
}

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
): { changed: TokenBindingProperty[]; patch: NodePatch; released: string[] } {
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
  check(
    "rotation",
    () => patch.geometry !== undefined && patch.geometry.rotation !== seen.geometry.rotation,
    () => {
      if (out.geometry) out.geometry = { ...out.geometry, rotation: current.geometry.rotation };
    },
  );
  check(
    "opacity",
    () => patch.opacity !== undefined && (patch.opacity ?? 1) !== (seen.opacity ?? 1),
    () => {
      if (patch.opacity !== undefined) out.opacity = current.opacity ?? null;
    },
  );
  // An edit of the appearance carries the whole of it: the items with references, and the shadows.
  let released: string[] = [];
  if (patch.surface && itemTokenUses(patch.surface).length > 0) {
    const items = handItems(patch.surface, seen.surface, current.surface);
    out.surface = items.surface;
    released = items.released;
  }
  check(
    "shadow",
    // `behind` alone is not a change of the shadow variable: it is the layer's own.
    () => patch.surface !== undefined && !same(storedValues(patch, "shadow"), storedValues(seen, "shadow")),
    () => {
      if (patch.surface === undefined) return;
      const surface = { ...out.surface };
      const shadows = withBehind(current.surface?.shadows ?? [], seen.surface?.shadows ?? [], patch.surface?.shadows ?? []);
      if (shadows.length > 0) surface.shadows = shadows;
      else delete surface.shadows;
      out.surface = Object.keys(surface).length > 0 ? surface : null;
    },
  );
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
    let kept: TextBody = { ...text };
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
    // Over the characters that stay, after those of a text variable are put back.
    const given = runsOf(before)[0]?.case ?? null;
    check("text_case", () => !casedAs(text, given), () => {
      if (kept.characters !== stored.characters || !same(kept.runs, stored.runs)) kept = withStoredCase(kept, stored);
    });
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
  return { changed, patch: out, released };
}

/** The lists and values of an appearance that a saved style gives, and what stands for none of each. */
const APPEARANCE = { fills: [], strokes: [], shadows: [], blur: null, more_blur: [], corners: null, on_content: false } as const;
type Given = keyof typeof APPEARANCE;

const isGiven = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value != null);
const given = (surface: NodeSurface | null | undefined, key: Given): unknown => surface?.[key] ?? APPEARANCE[key];

/**
 * The keys of a surface that the styles of a layer give, each with the fields that have to go before a value of its
 * own counts. An effect style stands over an appearance, so both go for a shadow or a blur.
 */
function covered(document: Document, node: Node): Partial<Record<Given, StyleField[]>> {
  const has = (field: StyleField, kind: "appearance" | "effects") => document.styles?.some((style) => style.id.value === node[field] && style.kind === kind);
  const appearance = has("style", "appearance");
  const out: Partial<Record<Given, StyleField[]>> = {};
  if (appearance) for (const key of Object.keys(APPEARANCE) as Given[]) out[key] = ["style"];
  if (has("effect_style", "effects")) out.shadows = out.blur = out.more_blur = appearance ? ["effect_style", "style"] : ["effect_style"];
  return out;
}

/** The styles of `node` that an operation changes a value of by hand. */
function styleChangedBy(document: Document, node: Node, seen: Node, operation: Operation): StyleField[] {
  const by = covered(document, node);
  const appearance = by.fills !== undefined;
  const fields = new Set<StyleField>();
  if (operation.kind === "SetStyle") {
    if (appearance && !same(operation.paint, seen.paint)) fields.add("style");
  } else if (operation.kind === "BindToken") {
    if (operation.token_id !== null && operation.property === "fill" && appearance) fields.add("style");
    if (operation.token_id !== null && operation.property === "shadow") for (const field of by.shadows ?? []) fields.add(field);
  } else if (operation.kind === "UpdateNode") {
    const { patch } = operation;
    // What the batch says about a style itself stays as it says.
    if (appearance && patch.paint !== undefined && !same(patch.paint, seen.paint)) fields.add("style");
    if (appearance && patch.fill_color_opacity !== undefined && patch.fill_color_opacity !== (seen.fill_color_opacity ?? null)) fields.add("style");
    if (patch.surface !== undefined) {
      for (const [key, holders] of Object.entries(by) as Array<[Given, StyleField[]]>) {
        if (!same(given(patch.surface, key), given(seen.surface, key))) for (const field of holders) fields.add(field);
      }
    }
    for (const field of [...fields]) if (patch[field] !== undefined) fields.delete(field);
  }
  return [...fields];
}

/**
 * A patch built from what is seen carries the values of the styles back. Those the layer keeps are not written
 * into it: the layer gets its own values again.
 */
function withoutStyleValues(document: Document, node: Node, seen: Node, patch: NodePatch): NodePatch {
  const by = covered(document, node);
  const keys = Object.keys(by) as Given[];
  // What the batch says about a style itself stays as it says.
  if (keys.length === 0 || patch.style !== undefined || patch.effect_style !== undefined) return patch;
  const out: NodePatch = { ...patch };
  // A patch with all the tokens of the layer was built without those a style covers: they were not seen there.
  if (patch.token_bindings) {
    const shown = styledNode(document, node).token_bindings ?? {};
    const hidden = Object.entries(node.token_bindings ?? {}).filter(([property]) => !(property in shown));
    out.token_bindings = { ...Object.fromEntries(hidden), ...patch.token_bindings };
  }
  if (by.fills) {
    if (patch.paint !== undefined && same(patch.paint, seen.paint)) out.paint = node.paint;
    if (patch.fill_color_opacity !== undefined) out.fill_color_opacity = node.fill_color_opacity ?? null;
  }
  if (patch.surface !== undefined) {
    const surface: Record<string, unknown> = { ...patch.surface };
    // Of what an unmarked text stores nothing is drawn, and a style marks it only while it is seen. It gets a mark of
    // its own with the first thing of its own to draw; what it stored before and nobody saw then stays out.
    const unmarked = node.kind === "text" && node.surface?.on_content !== true;
    const marks = unmarked && patch.surface?.on_content === true && (["fills", "strokes", "blend"] as const).some((key) => !(key in by) && isGiven(surface[key]));
    for (const key of keys) {
      if (marks || node.surface?.[key] === undefined) delete surface[key];
      else surface[key] = node.surface[key];
    }
    if (marks) surface.on_content = true;
    else if (unmarked) delete surface.on_content;
    out.surface = Object.keys(surface).length > 0 ? (surface as NodeSurface) : null;
  }
  return out;
}

/** The layer as a patch leaves it: a `null` takes a field away. */
function after(node: Node, patch: NodePatch): Node {
  const out = { ...node, ...patch } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) if (value === null) delete out[key];
  if (patch.paint === null) out.paint = node.paint;
  return out as unknown as Node;
}

export interface HandDetach {
  batch: CanvasBatch;
  /** Names of the tokens that were let go, each once. */
  detached: string[];
  /** Names of the saved styles that were taken off layers, each once. */
  styles: string[];
}

export function withHandDetach(document: Document, batch: CanvasBatch): HandDetach {
  // Deleting a token writes its values into what the layers store, also under a saved style: nothing there was
  // set by hand, so no style and no other token comes off.
  if (batch.operations.some((operation) => operation.kind === "DeleteToken")) return { batch, detached: [], styles: [] };
  const nodes = new Map<string, Node>();
  for (const owner of [...document.manifest.pages, ...document.components]) {
    for (const node of owner.nodes) if (node.token_bindings || node.style || node.effect_style || itemTokenUses(node.surface).length > 0) nodes.set(node.id.value, node);
  }
  if (nodes.size === 0) return { batch, detached: [], styles: [] };

  // The styles come off first: what follows is then compared with a layer that holds the values itself.
  const styleNames = new Set<string>();
  const offStyles = new Map<string, Operation>();
  const theme = effectiveArtworkTheme(document);
  for (const operation of batch.operations) {
    if (operation.kind !== "UpdateNode" && operation.kind !== "SetStyle" && operation.kind !== "BindToken") continue;
    const id = operation.kind === "BindToken" ? operation.node_id.value : operation.id.value;
    const node = nodes.get(id);
    if (!node || offStyles.has(id) || !(node.style || node.effect_style)) continue;
    const fields = styleChangedBy(document, node, boundNode(document, node, theme), operation);
    if (fields.length === 0) continue;
    for (const field of fields) styleNames.add(document.styles?.find((style) => style.id.value === node[field])?.name ?? node[field]!);
    const patch = detachedStylePatch(document, node, fields);
    offStyles.set(id, { kind: "UpdateNode", id: node.id, patch });
    nodes.set(id, after(node, patch));
  }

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
  const patched = (id: string, raw: NodePatch): NodePatch => {
    const node = nodes.get(id);
    if (!node) return raw;
    const patch = node.style || node.effect_style ? withoutStyleValues(document, node, boundNode(document, node, theme), raw) : raw;
    if (patch !== raw) restored = true;
    const hand = changedByHand(document, node, current.get(id)!, patch, owned(node));
    operations.push(...detach(node, hand.changed));
    for (const tokenId of hand.released) names.add(document.tokens.find((token) => token.id.value === tokenId)?.name ?? tokenId);
    current.set(id, { ...current.get(id)!, ...hand.patch } as Node);
    restored = true;
    return hand.patch;
  };

  operations.push(...offStyles.values());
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
        // A part of a variable cannot be styled, and neither can some letters take another case than the
        // one a variable gives the whole text: what is seen becomes what the layer stores first.
        const node = nodes.get(operation.id.value);
        if (!node) break;
        const words = Boolean(boundTokenId(node, "characters"));
        const cased = Boolean(boundTokenId(node, "text_case")) &&
          (operation.kind === "SetTextRuns" || (operation.kind === "FormatText" && operation.format.case !== undefined));
        if (!words && !cased) break;
        const seen = boundNode(document, node, effectiveArtworkTheme(document)).text;
        const stored = current.get(node.id.value)!.text;
        const added = detach(node, [...(words ? ["characters" as const] : []), ...(cased ? ["text_case" as const] : [])]);
        if (added.length > 0 && seen && stored) {
          let text: TextBody = { ...stored, runs: seen.runs };
          if (words) text = { ...text, characters: seen.characters, list_items: seen.list_items };
          if (!cased && boundTokenId(node, "text_case")) text = withStoredCase(text, stored);
          for (const key of ["runs", "list_items"] as const) if (text[key] === undefined) delete text[key];
          added.push({ kind: "UpdateNode", id: node.id, patch: { text } });
        }
        operations.push(...added);
        break;
      }
    }
    operations.push(operation);
  }
  if (operations.length === batch.operations.length && !restored) return { batch, detached: [], styles: [] };
  return { batch: { ...batch, operations }, detached: [...names], styles: [...styleNames] };
}
