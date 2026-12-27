// V5-F05: the one place where variable values are written onto a layer. Layout, drawing, Play, the
// exports and the picture for an agent all read the copy made here; the stored layer stays as it was.
// Gap, padding, radius, fill and the text style have resolvers of their own in `tokens.ts`.
// Mirrors `variables.rs`.

import type { Document, Node, ShadowEffect, TextBody } from "./index";
import { boundTokenId, effectiveArtworkTheme, resolveToken, type ArtworkTheme, type TokenBindingProperty, type TokenTextCase, type TypedTokenValue } from "./tokens";
import { keepModes, modeKey, modesAt, type ModeChoice } from "./modes";
import { styledNode } from "./styles";
import { keepListItems } from "./textLists";
import { charLength, formatRuns, runsOf } from "./textRuns";
import { drawnFace } from "./textWeight";
import { withItemValues } from "./surfaceTokens";
import {
  familyFace,
  fontSizeInRange,
  lengthInRange,
  lineHeightInRange,
  paragraphInRange,
  sizeInRange,
  weightInRange,
} from "./variableRanges";

/** The values this module writes onto a layer. */
export const VALUE_BINDING_PROPERTIES: readonly TokenBindingProperty[] = [
  "visible",
  "width",
  "height",
  "min_width",
  "max_width",
  "min_height",
  "max_height",
  "characters",
  "font_size",
  "line_height",
  "letter_spacing",
  "paragraph_spacing",
  "paragraph_indent",
  "font_family",
  "font_weight",
  "opacity",
  "rotation",
  "shadow",
  "text_case",
];

/** Values of the tokens already asked for, so that each is resolved once. */
export type ResolvedValues = Map<string, TypedTokenValue | null>;

/** The value a token gives in these modes; `mode` is their `modeKey`. */
function typedValue(
  document: Document,
  tokenId: string,
  theme: ArtworkTheme,
  cache: ResolvedValues,
  choice: ModeChoice,
  mode: string,
): TypedTokenValue | null {
  const key = mode ? `${tokenId} ${mode}` : tokenId;
  let typed = cache.get(key);
  if (typed === undefined) {
    const resolved = resolveToken(document.tokens, { value: tokenId }, theme, choice);
    typed = resolved.ok ? resolved.value.typed : null;
    cache.set(key, typed);
  }
  return typed;
}

/**
 * `node` with the values its variables give it; the node itself when no variable sets one. A value
 * that a variable cannot give (no value for the theme) stays as stored.
 */
export function boundNode(
  document: Document,
  stored: Node,
  theme: ArtworkTheme,
  cache: ResolvedValues = new Map(),
  choice: ModeChoice = modesAt(document, stored),
): Node {
  // A saved style first: the variables of its items are then taken as those of the layer's own.
  const node = styledNode(document, stored);
  const mode = modeKey(choice);
  const values = new Map<TokenBindingProperty, TypedTokenValue>();
  let shadowId = "";
  for (const property of VALUE_BINDING_PROPERTIES) {
    const id = boundTokenId(node, property);
    if (!id) continue;
    const typed = typedValue(document, id.value, theme, cache, choice, mode);
    if (typed) values.set(property, typed);
    if (typed?.kind === "shadow") shadowId = id.value;
  }
  const bound = node.surface ? boundItems(document, node.surface, theme, cache, choice, mode) : node.surface;
  if (values.size === 0) {
    if (bound === node.surface) return node;
    const painted = { ...node, surface: bound };
    keepModes(node, painted);
    return painted;
  }

  const number = (property: TokenBindingProperty): number | null => {
    const typed = values.get(property);
    return typed && (typed.kind === "number" || typed.kind === "spacing" || typed.kind === "radius") ? typed.value : null;
  };
  const string = (property: TokenBindingProperty): string | null => {
    const typed = values.get(property);
    return typed?.kind === "text" || typed?.kind === "font_family" ? typed.value : null;
  };

  const out: Node = { ...node };
  keepModes(node, out);
  if (bound !== node.surface) out.surface = bound;
  const visible = values.get("visible");
  if (visible?.kind === "boolean") out.visible = visible.value;

  const width = number("width");
  const height = number("height");
  if (width !== null || height !== null) {
    out.geometry = {
      ...node.geometry,
      ...(width !== null ? { width: sizeInRange(width) } : {}),
      ...(height !== null ? { height: sizeInRange(height) } : {}),
    };
  }
  const rotation = number("rotation");
  if (rotation !== null) out.geometry = { ...out.geometry, rotation: lengthInRange(rotation) };
  // In percent; 100 is what a layer without the field has.
  const opacity = number("opacity");
  if (opacity !== null) {
    const share = Math.min(Math.max(opacity, 0), 100) / 100;
    if (share < 1) out.opacity = share;
    else delete out.opacity;
  }
  const shadow = values.get("shadow");
  if (shadow?.kind === "shadow") {
    const surface = { ...out.surface };
    // `behind` is the layer's and not the saved shadow's: the layer keeps it where it had a shadow at that position.
    const own = node.surface?.shadows;
    const written = shadow.value.map((item, index) => {
      const cast: ShadowEffect = { id: `${shadowId}-${index + 1}`, visible: true, ...item };
      if (item.kind === "outer" && own?.[index]?.behind === true) cast.behind = true;
      return cast;
    });
    if (written.length > 0) surface.shadows = written;
    else delete surface.shadows;
    out.surface = surface;
  }
  applyLimits(out, 0, number("min_width"), number("max_width"));
  applyLimits(out, 1, number("min_height"), number("max_height"));
  const textCase = values.get("text_case");
  const weight = values.get("font_weight");
  if (node.text) out.text = boundText(document, node.text, number, string, textCase?.kind === "text_case" ? textCase.value : null, weight?.kind === "font_weight" ? weight.value : null);
  return out;
}

/** The colors and widths that the items of a surface take from tokens. */
function boundItems(
  document: Document,
  surface: NonNullable<Node["surface"]>,
  theme: ArtworkTheme,
  cache: ResolvedValues,
  choice: ModeChoice,
  mode: string,
): NonNullable<Node["surface"]> {
  const typedOf = (tokenId: string): TypedTokenValue | null => typedValue(document, tokenId, theme, cache, choice, mode);
  return withItemValues(
    surface,
    (id) => {
      const typed = typedOf(id);
      return typed?.kind === "color" ? typed.value : null;
    },
    (id) => {
      const typed = typedOf(id);
      return typed && (typed.kind === "number" || typed.kind === "spacing" || typed.kind === "radius") ? sizeInRange(typed.value) : null;
    },
  );
}

/** A limit of one side. A smallest size above the largest one wins. */
function applyLimits(node: Node, axis: 0 | 1, min: number | null, max: number | null): void {
  if (min === null && max === null) return;
  const low: [number, number] = [node.min[0], node.min[1]];
  const high: [number, number] = [node.max[0], node.max[1]];
  if (min !== null) low[axis] = sizeInRange(min);
  if (max !== null) high[axis] = sizeInRange(max);
  if (low[axis] > high[axis]) high[axis] = low[axis];
  node.min = low;
  node.max = high;
}

function boundText(
  document: Document,
  text: TextBody,
  number: (property: TokenBindingProperty) => number | null,
  string: (property: TokenBindingProperty) => string | null,
  textCase: TokenTextCase | null,
  fontWeight: number | null,
): TextBody {
  const out: TextBody = { ...text };

  const characters = string("characters");
  // Other characters: the ranges may not fit them. The list stays, as when an instance changes a text.
  if (characters !== null && characters !== text.characters) {
    delete out.runs;
    delete out.list_items;
    out.characters = characters;
    keepListItems(text, out);
  }

  const size = number("font_size");
  if (size !== null) out.font_size = fontSizeInRange(size);
  const lineHeight = number("line_height");
  if (lineHeight !== null) out.line_height = lineHeightInRange(lineHeight);
  const letterSpacing = number("letter_spacing");
  if (letterSpacing !== null) out.letter_spacing = lengthInRange(letterSpacing);
  for (const key of ["paragraph_spacing", "paragraph_indent"] as const) {
    const value = number(key);
    if (value === null) continue;
    if (paragraphInRange(value) === 0) delete out[key];
    else out[key] = paragraphInRange(value);
  }

  const family = string("font_family");
  // The case of the whole text, over that of single letters.
  if (textCase !== null) {
    const runs = formatRuns(out.characters, runsOf(out), 0, charLength(out.characters), { case: textCase === "none" ? null : textCase });
    if (runs.length > 0) out.runs = runs;
    else delete out.runs;
  }

  const weight = number("font_weight") ?? fontWeight;
  if (family !== null || weight !== null) {
    // What the layer is set in now; a face that is not there keeps what it is.
    const current = drawnFace(text, null, document.fonts);
    const name = family ?? current?.family;
    const face = name === undefined
      ? undefined
      : familyFace(name, weight === null ? (current?.weight ?? 400) : weightInRange(weight), document.fonts);
    if (face) out.font_id = face.id;
  }
  return out;
}

/**
 * The document as it is seen with its variables in `theme`: every page layer with the values written
 * in. The same object when no page layer has a value from a variable. Component layers are left alone:
 * `resolveInstance` sets their values after the overrides of the instance.
 */
export function withBoundValues(document: Document, theme: ArtworkTheme = effectiveArtworkTheme(document)): Document {
  const cache: ResolvedValues = new Map();
  let changed = false;
  const pages = document.manifest.pages.map((page) => {
    let pageChanged = false;
    const nodes = page.nodes.map((node) => {
      const out = boundNode(document, node, theme, cache);
      if (out !== node) pageChanged = true;
      return out;
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, nodes };
  });
  return changed ? { ...document, manifest: { ...document.manifest, pages } } : document;
}
