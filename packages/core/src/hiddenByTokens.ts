// V5-F05 (0.3.1): a value written where a variable sets it is stored and not seen. The editor detaches the
// variable then; a change by an agent, the CLI or a proposal is applied as asked, and whoever asked is told
// with these. Also the one way to take every reference to a set of variables off a layer.

import type { Document, Node, Operation } from "./index";
import { canonicalJson } from "./index";
import { TOKEN_BINDING_PROPERTIES, effectiveArtworkTheme, resolveToken, type TokenBindingProperty } from "./tokens";
import { dropItemTokens, surfaceSlots, type SurfaceItemRef } from "./surfaceTokens";

export interface HiddenByToken {
  node_id: string;
  layer: string;
  /** The binding property, or "color of fills item f1" and the like. */
  field: string;
  /** The name of the variable that is seen instead. */
  token: string;
  /** The operation that lets the variable go. */
  detach: Operation;
}

const text = (...keys: string[]): string[][] => keys.map((key) => ["text", key]);
const padding = (side: "top" | "right" | "bottom" | "left"): string[][] => [["layout", "padding", side]];

/**
 * Where a layer stores what it has for each property a variable can set, as paths into the written layer.
 * The team merge reads it too: a variable that one person sets would hide what another person wrote there.
 */
export const STORED_AT: Record<TokenBindingProperty, readonly (readonly string[])[]> = {
  fill: [["paint"]],
  typography: text("font_id", "font_size", "line_height", "letter_spacing"),
  gap: [["layout", "gap"]],
  row_gap: [["layout", "row_gap"]],
  padding: [["layout", "padding"]],
  padding_top: padding("top"),
  padding_right: padding("right"),
  padding_bottom: padding("bottom"),
  padding_left: padding("left"),
  radius: [["surface", "corners", "radii"]],
  visible: [["visible"]],
  width: [["geometry", "width"]],
  height: [["geometry", "height"]],
  min_width: [["min", "0"]],
  max_width: [["max", "0"]],
  min_height: [["min", "1"]],
  max_height: [["max", "1"]],
  // A variable for the text gives plain text, so formatted parts and lists do not show either.
  characters: text("characters", "runs", "list_items"),
  font_size: text("font_size"),
  line_height: text("line_height"),
  letter_spacing: text("letter_spacing"),
  paragraph_spacing: text("paragraph_spacing"),
  paragraph_indent: text("paragraph_indent"),
  font_family: text("font_id"),
  font_weight: text("font_id"),
  opacity: [["opacity"]],
  rotation: [["geometry", "rotation"]],
  shadow: [["surface", "shadows"]],
  // Only the case of the ranges: the rest of their formatting is seen beside the variable.
  text_case: text("runs"),
};

/** What a value that is not stored means. */
const ABSENT: Partial<Record<TokenBindingProperty, unknown>> = { paragraph_spacing: 0, paragraph_indent: 0, opacity: 1, shadow: [], text_case: [] };

/** The cases that ranges give, without their other formatting. */
const cases = (runs: unknown): unknown[] =>
  (Array.isArray(runs) ? (runs as { start: number; end: number; case?: unknown }[]) : []).flatMap((run) => (run.case ? [[run.start, run.end, run.case]] : []));

/** Shadows without `behind`, which is the layer's own and shows beside a shadow variable. */
const castOnly = (shadows: unknown): unknown =>
  Array.isArray(shadows) ? (shadows as { behind?: boolean }[]).map(({ behind: _behind, ...rest }) => rest) : shadows;

/** What a layer stores for a property: one entry for each path of `STORED_AT`, as far as a variable covers it. */
export function storedValues(node: unknown, property: TokenBindingProperty): unknown[] {
  return STORED_AT[property].map((path) => {
    const value = path.reduce<unknown>((at, key) => (at as Record<string, unknown> | null | undefined)?.[key], node);
    if (property === "text_case") return cases(value);
    const stored = value ?? ABSENT[property] ?? null;
    return property === "shadow" ? castOnly(stored) : stored;
  });
}

const same = (a: unknown, b: unknown): boolean => canonicalJson(a ?? null) === canonicalJson(b ?? null);

const layersOf = (document: Document): Node[] => [
  ...document.manifest.pages.flatMap((page) => page.nodes),
  ...document.components.flatMap((component) => component.nodes),
];

const placeOf = (slot: SurfaceItemRef & { property: string }): string => canonicalJson([slot.list, slot.item, slot.stop ?? null, slot.property]);

/**
 * The values that were written between `before` and `after` and that a variable covers which the place
 * already had. A variable bound by the same change is meant: whoever bound it wants what it gives.
 */
export function hiddenByTokens(before: Document, after: Document): HiddenByToken[] {
  const theme = effectiveArtworkTheme(after);
  const old = new Map(layersOf(before).map((node) => [node.id.value, node]));
  /** The name of a variable that gives a value here; null when it gives none, so what is stored is seen. */
  const given = (tokenId: string): string | null =>
    resolveToken(after.tokens, { value: tokenId }, theme).ok ? (after.tokens.find((token) => token.id.value === tokenId)?.name ?? tokenId) : null;
  const found: HiddenByToken[] = [];
  for (const node of layersOf(after)) {
    const was = old.get(node.id.value);
    if (!was || was === node) continue;
    const add = (field: string, token: string, detach: Operation) => found.push({ node_id: node.id.value, layer: node.name, field, token, detach });
    for (const property of TOKEN_BINDING_PROPERTIES) {
      const id = node.token_bindings?.[property]?.value;
      if (!id || was.token_bindings?.[property]?.value !== id || same(storedValues(was, property), storedValues(node, property))) continue;
      const token = given(id);
      if (token) add(property, token, { kind: "BindToken", node_id: node.id, property, token_id: null });
    }
    const slots = new Map(surfaceSlots(was.surface).map((slot) => [placeOf(slot), slot.holder]));
    for (const slot of surfaceSlots(node.surface)) {
      const [ref, value] = slot.property === "color" ? (["color_token", "color"] as const) : (["width_token", "thickness"] as const);
      const id = slot.holder[ref];
      const kept = slots.get(placeOf(slot));
      if (typeof id !== "string" || !kept || kept[ref] !== id || same(kept[value], slot.holder[value])) continue;
      const token = given(id);
      if (!token) continue;
      const place: SurfaceItemRef = { list: slot.list, item: slot.item, ...(slot.stop === undefined ? {} : { stop: slot.stop }) };
      add(`${slot.property} of ${slot.list} item ${slot.item}${slot.stop === undefined ? "" : `, stop ${slot.stop}`}`, token, {
        kind: "BindItemToken",
        node_id: node.id,
        ...place,
        property: slot.property,
        token_id: null,
      });
    }
  }
  return found;
}

/** One sentence or two for a person and for an agent: what does not show, why, and how to make it show. */
export function hiddenByTokenMessage(item: HiddenByToken): string {
  const { kind, ...fields } = item.detach as unknown as Record<string, unknown>;
  const written = Object.entries(fields)
    .map(([key, value]) => `${key} ${JSON.stringify(key === "node_id" ? item.node_id : value)}`)
    .join(", ");
  const what = item.field === "characters" ? "the text or its formatting" : item.field;
  return `Layer ${JSON.stringify(item.layer)} (${item.node_id}): ${what} was stored but does not show, because the token ${JSON.stringify(item.token)} sets it. To show the new value, detach the token first: ${String(kind)} with ${written}.`;
}

/** A batch may hide thousands of values; a person and an agent are told this many of them, and then the count. */
export const HIDDEN_BY_TOKEN_SHOWN = 20;

/** The sentences of one change: the first ones, and the number of those not listed. */
export function hiddenByTokenMessages(items: readonly HiddenByToken[]): string[] {
  const said = items.slice(0, HIDDEN_BY_TOKEN_SHOWN).map(hiddenByTokenMessage);
  const rest = items.length - said.length;
  if (rest > 0) said.push(`Not listed: ${rest} more values that were stored and do not show because a token sets them.`);
  return said;
}

export interface HiddenByStyle {
  node_id: string;
  layer: string;
  /** The field that was written. */
  field: string;
  /** The name of the saved style that is seen instead. */
  style: string;
  /** The operation that takes the style off; the layer then shows what it stores. */
  detach: Extract<Operation, { kind: "UpdateNode" }>;
}

type Stored = (node: Node) => unknown;

/** What a layer stores of the parts a saved style gives, by the name of the field that writes it. */
const APPEARANCE: Record<string, Stored> = {
  paint: (node) => (node.kind === "image" ? null : node.paint),
  fill_color_opacity: (node) => node.fill_color_opacity,
  "surface.fills": (node) => node.surface?.fills,
  "surface.strokes": (node) => node.surface?.strokes,
  "the fill token": (node) => node.token_bindings?.fill,
};
const EFFECTS: Record<string, Stored> = {
  "surface.shadows": (node) => node.surface?.shadows,
  "surface.blur": (node) => node.surface?.blur,
  "surface.more_blur": (node) => node.surface?.more_blur,
  "the shadow token": (node) => node.token_bindings?.shadow,
};

/** The values written between `before` and `after` that a saved style the layer already had gives instead. */
export function hiddenByStyles(before: Document, after: Document): HiddenByStyle[] {
  if (!after.styles?.length) return [];
  const old = new Map(layersOf(before).map((node) => [node.id.value, node]));
  const styles = new Map(after.styles.map((style) => [style.id.value, style]));
  const found: HiddenByStyle[] = [];
  for (const node of layersOf(after)) {
    const was = old.get(node.id.value);
    if (!was || was === node) continue;
    const appearance = node.style ? styles.get(node.style) : undefined;
    const effects = node.effect_style ? styles.get(node.effect_style) : undefined;
    for (const [fields, holder, field] of [
      [APPEARANCE, appearance, "style"],
      // The shadows and the blur come from the effect style where there is one, else from the appearance.
      [EFFECTS, effects ?? appearance, effects ? "effect_style" : "style"],
    ] as const) {
      if (!holder || was[field] !== node[field]) continue;
      for (const [name, stored] of Object.entries(fields)) {
        if (same(stored(was), stored(node))) continue;
        found.push({ node_id: node.id.value, layer: node.name, field: name, style: holder.name, detach: { kind: "UpdateNode", id: node.id, patch: { [field]: null } } });
      }
    }
  }
  return found;
}

export function hiddenByStyleMessage(item: HiddenByStyle): string {
  return `Layer ${JSON.stringify(item.layer)} (${item.node_id}): ${item.field} was stored but does not show, because the saved style ${JSON.stringify(item.style)} gives it. To show the new value, take the style off the layer first: UpdateNode with id ${JSON.stringify(item.node_id)} and patch ${JSON.stringify(item.detach.patch)}.`;
}

export function hiddenByStyleMessages(items: readonly HiddenByStyle[]): string[] {
  const said = items.slice(0, HIDDEN_BY_TOKEN_SHOWN).map(hiddenByStyleMessage);
  const rest = items.length - said.length;
  if (rest > 0) said.push(`Not listed: ${rest} more values that were stored and do not show because a saved style gives them.`);
  return said;
}


const isTokenRef = (value: unknown): value is { token_id: string } =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === 1 && typeof (value as { token_id?: unknown }).token_id === "string";

/** Drops token references inside an instance value, keeping the items they name. */
function dropValueTokens(value: unknown, gone: (tokenId: string) => boolean): number {
  if (Array.isArray(value)) return value.reduce((total, item) => total + dropValueTokens(item, gone), 0);
  if (typeof value !== "object" || value === null) return 0;
  let dropped = 0;
  const record = value as Record<string, unknown>;
  if (typeof record.color_token === "string" && gone(record.color_token)) {
    delete record.color_token;
    delete record.color_opacity;
    dropped += 1;
  }
  if (typeof record.width_token === "string" && gone(record.width_token)) {
    delete record.width_token;
    dropped += 1;
  }
  for (const child of Object.values(record)) dropped += dropValueTokens(child, gone);
  return dropped;
}

/**
 * Takes off `node` every reference to a variable that `gone` names: on its fields, in its overrides and on
 * the items of its appearance. The values the layer stores stay. Returns how many were taken off.
 */
export function dropTokenReferences(node: Node, gone: (tokenId: string) => boolean): number {
  let dropped = 0;
  const bindings = { ...node.token_bindings };
  for (const [property, id] of Object.entries(bindings)) {
    if (!id || !gone(id.value)) continue;
    delete bindings[property as TokenBindingProperty];
    dropped += 1;
  }
  if (Object.keys(bindings).length > 0) node.token_bindings = bindings;
  else delete node.token_bindings;
  for (const [key, value] of Object.entries(node.overrides)) {
    // A value that is itself {token_id} goes whole. Inside a look value, only the reference goes
    // and the item stays, as on a layer.
    if (isTokenRef(value) && gone(value.token_id)) {
      delete node.overrides[key];
      dropped += 1;
      continue;
    }
    dropped += dropValueTokens(value, gone);
  }
  return dropped + dropItemTokens(node.surface, (use) => !gone(use.token_id));
}
