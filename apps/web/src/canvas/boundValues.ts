// V5-F05: what the editor shows of layers that take values from tokens, and what a field says about one.

import {
  boundNode,
  boundTokenId,
  effectiveArtworkTheme,
  fontSizeInRange,
  lengthInRange,
  lineHeightInRange,
  paragraphInRange,
  resolveNodeLayout,
  resolveToken,
  sizeInRange,
  weightInRange,
  withBoundValues,
  type Document,
  type Node,
  type TokenBindingProperty,
} from "@layouthero/core";

const SPACE: readonly TokenBindingProperty[] = ["gap", "row_gap", "padding", "padding_top", "padding_right", "padding_bottom", "padding_left"];

/** The stored document behind each shown one. */
const STORED = new WeakMap<Document, Document>();

/**
 * What is stored, for a document from `shownDocument`; any other document as it is. A component is built
 * from and compared with what its source layers store, or a token value would be written into it.
 */
export const storedDocumentOf = (document: Document): Document => STORED.get(document) ?? document;

/**
 * The document as canvas and panels show it: every page layer with the values of its tokens, the gap and
 * padding among them. The same object when no layer takes such a value. What is stored stays as it is.
 */
export function shownDocument(document: Document): Document {
  const bound = withBoundValues(document);
  const theme = effectiveArtworkTheme(document);
  let changed = false;
  const pages = bound.manifest.pages.map((page) => {
    let pageChanged = false;
    const nodes = page.nodes.map((node) => {
      if (node.layout.kind === "none" || !SPACE.some((property) => boundTokenId(node, property))) return node;
      pageChanged = true;
      return { ...node, layout: resolveNodeLayout(document, node, theme) };
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, nodes };
  });
  const shown = changed ? { ...bound, manifest: { ...bound.manifest, pages } } : bound;
  if (shown !== document) STORED.set(shown, document);
  return shown;
}

/** A number as the field takes it, when the field has a range of its own. */
const RANGES: Partial<Record<TokenBindingProperty, (value: number) => number>> = {
  gap: sizeInRange,
  row_gap: sizeInRange,
  padding: sizeInRange,
  padding_top: sizeInRange,
  padding_right: sizeInRange,
  padding_bottom: sizeInRange,
  padding_left: sizeInRange,
  width: sizeInRange,
  height: sizeInRange,
  min_width: sizeInRange,
  min_height: sizeInRange,
  max_width: sizeInRange,
  max_height: sizeInRange,
  font_size: fontSizeInRange,
  line_height: lineHeightInRange,
  letter_spacing: lengthInRange,
  paragraph_spacing: paragraphInRange,
  paragraph_indent: paragraphInRange,
  font_weight: weightInRange,
};

export interface BoundState {
  token: string;
  /** What the token says, and what the layer takes of it. */
  raw: number | string | boolean;
  used: number | string | boolean;
}

/** What `property` of `node` has from a token in the theme of the artwork; null when no token gives it a value. */
export function boundState(document: Document, node: Node, property: TokenBindingProperty): BoundState | null {
  const id = boundTokenId(node, property);
  if (!id) return null;
  const resolved = resolveToken(document.tokens, id, effectiveArtworkTheme(document));
  if (!resolved.ok) return null;
  const typed = resolved.value.typed;
  if (typed.kind !== "number" && typed.kind !== "spacing" && typed.kind !== "radius" && typed.kind !== "text" && typed.kind !== "boolean") return null;
  const token = document.tokens.find((item) => item.id.value === id.value)?.name ?? id.value;
  const raw = typed.value;
  let used: BoundState["used"] = raw;
  if (typeof raw === "number") {
    used = RANGES[property]?.(raw) ?? raw;
    // A largest size under the smallest one gives way to it.
    if (property === "max_width" || property === "max_height") used = boundNode(document, node, effectiveArtworkTheme(document)).max[property === "max_width" ? 0 : 1];
  }
  return { token, raw, used };
}
