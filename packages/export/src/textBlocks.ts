// Paragraphs of a text layer (`text.paragraph.2`) in HTML and CSS, after the rules of the engine
// (benchmarks/native/text/src/paragraph.rs): blocks with space between them, justified lines, the text at the
// middle or bottom of its box, and a box trimmed from the cap height to the baseline. The items of a list
// (`text.lists.1`) are real `ul`, `ol` and `li`.
import {
  prettyJoint,
  textLineLimitOf,
  textWrapOf,
  BUNDLED_FONT_METRICS,
  LINE_BREAK,
  drawnFace,
  listItemsOf,
  listMarkers,
  paragraphCount,
  parseProjectFace,
  textAlignOf,
  textHangingBullets,
  textJustified,
  textListSpacingOf,
  textParagraphIndentOf,
  textParagraphSpacingOf,
  textTrimOf,
  textTrimOfFace,
  textVerticalAlignOf,
  usesTextBlocks,
  type FontVerticalMetrics,
  type Node,
  type ProjectFont,
  type TextTrimBox,
  type TypographyValue,
} from "@layouthero/core";

const num = (value: number): string => String(Number(value.toFixed(4)));
/** Em between a marker and the text of its item, as the engine has it. */
const AFTER_MARKER_EM = 0.4;

/** What an exporter needs to know about font files of the project, by their SHA-256. */
export type FontMetricsMap = Readonly<Record<string, FontVerticalMetrics>>;

/**
 * What the trim of a text leaves out; null: the text is trimmed but the metrics of its face are not known;
 * undefined: the text is not trimmed. `px` is the line height the text states, if it states one.
 */
export function textTrimBox(
  node: Node,
  typography: TypographyValue | null,
  face: { family: string; size: number },
  px: number | undefined,
  fonts: readonly ProjectFont[] | undefined,
  metrics: FontMetricsMap | undefined,
): TextTrimBox | null | undefined {
  if (!node.text || textTrimOf(node.text) === undefined) return undefined;
  const project = parseProjectFace(drawnFace(node.text, typography, fonts)?.id);
  const own = project ? metrics?.[project.sha256] : BUNDLED_FONT_METRICS[face.family];
  return own ? textTrimOfFace(own, face.size, px) : null;
}

export const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u;
/** Spaces that `pre-line` would not keep: tabs, two in a row, and one at the start or end of a line. */
const COLLAPSIBLE = /\t| {2}|(^|[\n\u2028]) | ($|[\n\u2028])/u;

/** Em the hanging markers of a text reach out of its box, with one to spare for wide signs; 0: none hang. */
function hangingReach(text: NonNullable<Node["text"]>): number {
  if (!textHangingBullets(text)) return 0;
  const markers = listMarkers(listItemsOf(text), paragraphCount(text.characters));
  const outer = markers.flatMap((marker) => (marker && marker.level === 0 ? [marker.indent] : []));
  return outer.length > 0 ? Math.max(...outer) + 1 : 0;
}

/**
 * Em the paragraphs of a limited text may stick out of its box. WebKit places the ellipsis at the end of a list
 * item as if the items around it had no padding, so it needs as much room as they add up to. `clamped` is
 * whether the text is written with a clamp at all: without one there is no sign to make room for.
 */
function itemsReach(text: NonNullable<Node["text"]>, clamped = true): number {
  if (!clamped || textLineLimitOf(text) === undefined) return 0;
  const deepest: number[] = [];
  for (const marker of listMarkers(listItemsOf(text), paragraphCount(text.characters))) {
    // Hanging markers: the outer items have no padding.
    if (marker && !(textHangingBullets(text) && marker.level === 0)) deepest[marker.level] = Math.max(deepest[marker.level] ?? 0, marker.indent);
  }
  return deepest.reduce((sum, indent) => sum + indent, 0);
}

/**
 * Em beside a limited text that is placed by its alignment. Chromium centres such a line, or sets it at the right,
 * as if it had no ellipsis, so the sign stands past the box by up to its own width.
 */
const ellipsisReach = (text: NonNullable<Node["text"]>, clamped = true): number =>
  clamped && textLineLimitOf(text) !== undefined && textAlignOf(text) !== undefined ? 1 : 0;

/** Em the box of a text is open to at its sides. */
const sideReach = (text: NonNullable<Node["text"]>, clamped = true): number =>
  Math.max(hangingReach(text), itemsReach(text, clamped), ellipsisReach(text, clamped));

/**
 * Px the letters of a text stand out of its box, above and below (a trim) and at the sides (hanging markers, an
 * ellipsis); undefined: they stay inside. `size` is the font size.
 */
export function textReach(node: Node, trim: TextTrimBox | null | undefined, size: number, clamped = true): { x: number; y: number } | undefined {
  if (!node.text) return undefined;
  const x = sideReach(node.text, clamped) * size;
  const y = trim ? Math.max(trim.top, trim.bottom, 0) : 0;
  return x > 0 || y > 0 ? { x, y } : undefined;
}

/** The declarations the element of a layer takes besides those of its text. */
export function paragraphElementCss(node: Node, trim: TextTrimBox | null | undefined, clamped = true): Record<string, string> {
  const text = node.text;
  if (!text) return {};
  const style: Record<string, string> = {};
  if (textWrapOf(text) === "balance") style.textWrap = "balance";
  const indent = textParagraphIndentOf(text);
  if (indent !== undefined) style.textIndent = `${num(indent)}px`;
  if (textJustified(text)) {
    style.textAlign = "justify";
    style.textAlignLast = textAlignOf(text) ?? "start";
    // WebKit shifts a justified right-to-left line by its trailing space under pre-wrap. Under pre-line it does
    // not, and the two draw the same when no space could be collapsed.
    if (RIGHT_TO_LEFT.test(text.characters) && !COLLAPSIBLE.test(text.characters)) style.whiteSpace = "pre-line";
  }
  // Auto margins and negative margins of the wrappers need a column that does not collapse them.
  if (textVerticalAlignOf(text) !== undefined || trim) Object.assign(style, { display: "flex", flexDirection: "column" });
  const reach = sideReach(text, clamped);
  if (trim || reach > 0) {
    // The letters above and below a trimmed box are kept, and what hangs beside it (markers, or an ellipsis);
    // what else sticks out is cut, as before.
    const bleed = trim ? num(-Math.max(trim.top, trim.bottom, 0)) : "0";
    const side = reach > 0 ? `${num(-reach)}em` : "0";
    Object.assign(style, { overflow: "visible", clipPath: `inset(${bleed}px ${side} ${bleed}px ${side})` });
  }
  return style;
}

/**
 * WebKit draws letters past the ellipsis of a justified clamped box, however its lines are styled. There, and only
 * there, the box of a limited text is not justified: the two features asked for are found together in WebKit only.
 */
export function webkitRagged(node: Node, name: string, clamped = true): string | undefined {
  if (!clamped || !node.text || textLineLimitOf(node.text) === undefined || !textJustified(node.text)) return undefined;
  return [
    "@supports (font: -apple-system-body) and (-webkit-appearance: none) {",
    `  .${name}__c {`,
    `    text-align: ${textAlignOf(node.text) ?? "start"};`,
    "  }",
    "}",
  ].join("\n");
}

/**
 * The layer with the space `wrap: "pretty"` keeps written as one no browser breaks a line at, and with a tab as the
 * space the editor draws for it: a browser would go on to the next eighth place.
 */
export function prettyNode(layer: Node): Node {
  const node = layer.text?.characters.includes("\t") ? { ...layer, text: { ...layer.text, characters: layer.text.characters.replaceAll("\t", " ") } } : layer;
  const text = node.text;
  if (!text || textWrapOf(text) !== "pretty") return node;
  const characters = text.characters
    .split("\n")
    .map((paragraph) => {
      const at = prettyJoint(paragraph);
      return at === null ? paragraph : `${paragraph.slice(0, at)}\u00a0${paragraph.slice(at + 1)}`;
    })
    .join("\n");
  return { ...node, text: { ...text, characters } };
}

/** Elements around the text of a layer, outermost first; each a name for its class and its declarations. */
export function textWrappers(node: Node, trim: TextTrimBox | null | undefined, clamped = true): { name: string; style: Record<string, string> }[] {
  const align = textVerticalAlignOf(node.text);
  const wrappers: { name: string; style: Record<string, string> }[] = [];
  // Text higher than its box starts at the top: auto margins are zero then.
  if (align) {
    wrappers.push({
      name: "v",
      style: { display: "flow-root", ...(align === "middle" ? { marginTop: "auto", marginBottom: "auto" } : { marginTop: "auto" }) },
    });
  }
  if (trim) {
    wrappers.push({ name: "t", style: { display: "block", marginTop: `${num(-trim.top)}px`, marginBottom: `${num(-trim.bottom)}px` } });
  }
  const limit = clamped ? textLineLimitOf(node.text) : undefined;
  if (limit !== undefined) {
    // The box is as many lines high; the browser writes the ellipsis. What hangs beside it stays inside what is cut.
    const reach = node.text ? sideReach(node.text, clamped) : 0;
    wrappers.push({
      name: "c",
      style: {
        display: "-webkit-box",
        WebkitBoxOrient: "vertical",
        WebkitLineClamp: String(limit),
        overflow: "hidden",
        // The space the cut would leave before the ellipsis is dropped, as in the engine: WebKit counts no room for
        // it and cuts the sign. Under pre-wrap a text stays only where a space of its own could be lost.
        ...(node.text && COLLAPSIBLE.test(node.text.characters) ? {} : { whiteSpace: "pre-line" }),
        ...(reach > 0 ? { marginLeft: `${num(-reach)}em`, marginRight: `${num(-reach)}em`, paddingLeft: `${num(reach)}em`, paddingRight: `${num(reach)}em` } : {}),
      },
    });
  }
  // The direction and the alignment of a text that follows itself are read from the element that holds it.
  for (const wrapper of wrappers) wrapper.style.unicodeBidi = "inherit";
  return wrappers;
}

/** Whether the direction of a text follows its letters, paragraph by paragraph. */
export const followsText = (node: Node) => !["ltr", "rtl"].includes(node.surface?.text_composition?.direction ?? "");

/**
 * The space before every paragraph but the first; undefined: the paragraphs are not blocks.
 *
 * Firefox and WebKit put the ellipsis of a cut line by the direction of the block that holds the line, not by
 * that of its letters: a limited text with letters that run from the right stands in paragraphs that say theirs.
 */
export function blockSpacing(node: Node): number | undefined {
  const text = node.text;
  if (!text) return undefined;
  const directed = textLineLimitOf(text) !== undefined && followsText(node) && RIGHT_TO_LEFT.test(text.characters);
  return directed || usesTextBlocks(text) ? (textParagraphSpacingOf(text) ?? 0) : undefined;
}

/** The pieces of `parts` by paragraph: a line feed ends one. Each keeps the number of its part. */
export function splitParagraphs<T extends { text: string }>(parts: readonly T[]): { part: T; index: number; text: string }[][] {
  const paragraphs: { part: T; index: number; text: string }[][] = [[]];
  parts.forEach((part, index) => {
    part.text.split("\n").forEach((text, at) => {
      if (at > 0) paragraphs.push([]);
      if (text) paragraphs.at(-1)!.push({ part, index, text });
    });
  });
  return paragraphs;
}

/**
 * The strings and forced breaks of a piece; null is a break. `closes` adds what a browser needs to keep a
 * last line that is empty.
 */
export function breakPieces(text: string, closes: boolean): (string | null)[] {
  const out = text.split(LINE_BREAK).flatMap((piece, at) => [...(at > 0 ? [null] : []), ...(piece ? [piece] : [])]);
  if (closes && text.endsWith(LINE_BREAK)) out.push(null);
  return out;
}

/** A paragraph that is no item of a list. `gap` is the px above it. */
export interface ParagraphBlock {
  kind: "paragraph";
  paragraph: number;
  gap: number;
}

/** An item of a list, with the lists below it. `indent` is in em and belongs to its own list. */
export interface ItemBlock {
  kind: "item";
  paragraph: number;
  gap: number;
  marker: string;
  indent: number;
  lists: ListBlock[];
}

export interface ListBlock {
  kind: "list";
  ordered: boolean;
  /** The number of the first item of a numbered list. */
  start?: number;
  items: ItemBlock[];
}

/** The paragraphs of a text with list items as a tree of blocks; undefined: the text has no items. */
export function listTree(node: Node): (ParagraphBlock | ListBlock)[] | undefined {
  const text = node.text!;
  const items = listItemsOf(text);
  if (items.length === 0) return undefined;
  const spacing = textParagraphSpacingOf(text) ?? 0;
  const between = textListSpacingOf(text) ?? spacing;
  const hanging = textHangingBullets(text);
  const out: (ParagraphBlock | ListBlock)[] = [];
  // The open list of each level, with the number of that list in the text.
  let open: { list: ListBlock; number: number }[] = [];
  let above: boolean | undefined;
  listMarkers(items, paragraphCount(text.characters)).forEach((marker, paragraph) => {
    const gap = above === undefined ? 0 : above && marker ? between : spacing;
    above = marker !== null;
    if (!marker) {
      open = [];
      out.push({ kind: "paragraph", paragraph, gap });
      return;
    }
    const { level } = marker;
    open.length = Math.min(open.length, level + 1);
    if (open[level]?.number !== marker.list) {
      const list: ListBlock = { kind: "list", ordered: marker.number !== undefined, items: [] };
      if (marker.number !== undefined) list.start = marker.number;
      (level === 0 ? out : open[level - 1]!.list.items.at(-1)!.lists).push(list);
      open[level] = { list, number: marker.list };
    }
    const indent = hanging && level === 0 ? 0 : marker.indent;
    open[level]!.list.items.push({ kind: "item", paragraph, gap, marker: marker.marker, indent, lists: [] });
  });
  return out;
}

const classOfIndent = (indent: number) => `i${num(indent).replace(".", "_")}`;

/**
 * WebKit cuts the box of a positioned marker as if it were text of a clamped box, and writes "1…" for "1.". A box
 * that cuts its own content is left alone. It takes no margin and no padding: with them the fault comes back.
 */
const MARKER_KEPT = { overflow: "hidden" };

/**
 * Where a marker of painted letters stands. A background is cut to the letters of what is neither positioned nor,
 * in Firefox, floated: the marker is a box of the line that takes no room of it and ends a little before the text.
 */
const MARKER_IN_LINE = {
  display: "inline-block",
  boxSizing: "border-box",
  width: "10em",
  marginInlineStart: "-10em",
  paddingInlineEnd: `${AFTER_MARKER_EM}em`,
  textAlign: "end",
};

/**
 * The classes of a block of a text with list items, and the rules they stand for. `limited`: the text has a line
 * limit. `painted`: fills are drawn on its letters.
 */
export function blockClasses(name: string, block: ParagraphBlock | ItemBlock | ListBlock, limited = false, painted = false): { classes: string; rules: [string, Record<string, string>][] } {
  if (block.kind === "list") {
    return { classes: `${name}__list`, rules: [[`.${name}__list`, { display: "block", margin: "0", padding: "0", listStyle: "none" }]] };
  }
  const classes: string[] = [];
  const rules: [string, Record<string, string>][] = [];
  const add = (suffix: string, style: Record<string, string>, selector = "") => {
    if (!selector) classes.push(`${name}__${suffix}`);
    rules.push([`.${name}__${suffix}${selector}`, style]);
  };
  if (block.kind === "paragraph") add("p", { display: "block", margin: "0" });
  else {
    // Browsers give li `text-align: match-parent`; its side must follow its own direction instead.
    add("li", { display: "block", ...(painted ? {} : { position: "relative" }), margin: "0", textIndent: "0", textAlign: "inherit" });
    add("li", { content: "attr(data-marker)", ...(painted ? MARKER_IN_LINE : { position: "absolute", top: "0" }), whiteSpace: "pre", textIndent: "0", ...(limited && !painted ? MARKER_KEPT : {}) }, "::before");
    const indent = classOfIndent(block.indent);
    add(indent, { paddingInlineStart: `${num(block.indent)}em` });
    // The marker ends a little before the text of its item, outside the box when there is no indent.
    const before = block.indent - AFTER_MARKER_EM;
    if (!painted) add(indent, { insetInlineEnd: `calc(100% ${before < 0 ? "+" : "-"} ${num(Math.abs(before))}em)` }, "::before");
  }
  if (block.gap > 0) add(`g${num(block.gap).replace(".", "_")}`, { marginTop: `${num(block.gap)}px` });
  return { classes: classes.join(" "), rules };
}
