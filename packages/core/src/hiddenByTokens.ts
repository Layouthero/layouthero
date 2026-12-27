// V5-F05 (0.3.1): a value written where a variable sets it is stored and not seen. The editor detaches the
// variable then; a change by an agent, the CLI or a proposal is applied as asked, and whoever asked is told
// with these.

import type { Document, Node, Operation } from "./index";
import { canonicalJson } from "./index";
import { TOKEN_BINDING_PROPERTIES, effectiveArtworkTheme, resolveToken, type TokenBindingProperty } from "./tokens";

export interface HiddenByToken {
  node_id: string;
  layer: string;
  /** The binding property. */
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
};

/** What a value that is not stored means. */
const ABSENT: Partial<Record<TokenBindingProperty, number>> = { paragraph_spacing: 0, paragraph_indent: 0 };

/** What a layer stores for a property: one entry for each path of `STORED_AT`. */
export function storedValues(node: unknown, property: TokenBindingProperty): unknown[] {
  return STORED_AT[property].map((path) => path.reduce<unknown>((at, key) => (at as Record<string, unknown> | null | undefined)?.[key], node) ?? ABSENT[property] ?? null);
}

const same = (a: unknown, b: unknown): boolean => canonicalJson(a ?? null) === canonicalJson(b ?? null);

const layersOf = (document: Document): Node[] => [
  ...document.manifest.pages.flatMap((page) => page.nodes),
  ...document.components.flatMap((component) => component.nodes),
];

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
