// Text layers as CSS, following the engine's text rules (benchmarks/native/text): the glyphs take the
// layer's paint, lines are as high as the typography token, the layer or the font's own metrics say, and break at
// spaces, words wider than the box break anywhere, and nothing is drawn outside the box.
import {
  PINNED_FONT_ID,
  askedTag,
  bundledFace,
  drawnFace,
  isInter,
  parseProjectFace,
  runsOf,
  textAlignOf,
  textLetterSpacingOf,
  textLineHeightOf,
  usesTextBlocks,
  type TextTrimBox,
  type Node,
  type ProjectFont,
  type TypographyValue,
} from "@layouthero/core";
import { paragraphElementCss, textTrimBox, type FontMetricsMap } from "./textBlocks";

/** The families the engine ships, in its fallback order, with the line height of their own metrics. */
const FAMILIES = [
  { family: "Inter", lineHeight: 2478 / 2048 },
  { family: "Noto Sans Hebrew", lineHeight: 1.36 },
  { family: "Amiri", lineHeight: 1.758 },
] as const;

const num = (value: number): string => String(Number(value.toFixed(4)));

function family(font: string) {
  const wanted = isInter(font) ? "inter" : font.trim().toLowerCase();
  const name = bundledFace(wanted)?.family.toLowerCase() ?? wanted;
  return FAMILIES.find((item) => item.family.toLowerCase() === name);
}

/** The `font-family` list of a text of `layer` set in `name`: then the chosen fallback and the bundled faces. */
export function familyList(node: Node, name: string): string {
  const id = node.surface?.text_composition?.fallback_font_id;
  const chosen = id ? family(id)?.family : undefined;
  const families = [...new Set([name, ...(chosen ? [chosen] : []), ...FAMILIES.map((item) => item.family)])];
  return [...families.map((item) => JSON.stringify(item)), "sans-serif"].join(", ");
}

/** The line height of the metrics of a family, as a multiple of the size; "normal" for one the engine does not ship. */
export function familyLineHeight(name: string): string {
  const own = family(name)?.lineHeight;
  return own ? num(own) : "normal";
}

/** Font of a text layer: its typography token when it has one, otherwise the layer's own font. */
export function textFont(
  node: Node,
  typography: TypographyValue | null,
  fonts?: readonly ProjectFont[],
): { family: string; size: number } | null {
  if (!node.text) return null;
  const id = typography?.font_family.trim() ? typography.font_family : node.text.font_id || PINNED_FONT_ID;
  // A project font is named by its family: the drawn face says which one it is.
  const drawn = drawnFace(node.text, typography, fonts);
  const project = drawn && parseProjectFace(drawn.id) ? drawn.family : undefined;
  return { family: project ?? family(id)?.family ?? id, size: typography?.font_size ?? node.text.font_size ?? 16 };
}

/**
 * The characters of a text layer. With a side set, the spaces before a line break and at the end are left out: the
 * browser would place the line by them, the engine does not. They are invisible either way.
 */
export function textCharacters(text: NonNullable<Node["text"]>): string {
  if (textAlignOf(text) === undefined) return text.characters;
  return textLines(text).map((line, index) => (index % 2 === 0 ? line.trimEnd() : line)).join("");
}

/**
 * The lines of a text and what ends each, in turns. A forced break inside a paragraph ends a line only where
 * paragraphs are blocks; elsewhere it stays in its line, as before.
 */
export function textLines(text: NonNullable<Node["text"]>): string[] {
  return text.characters.split(usesTextBlocks(text) ? /([\n\u2028])/ : /(\n)/);
}

/** What the trim of a layer leaves out; see `textTrimBox`. */
export function layerTrim(
  node: Node,
  typography: TypographyValue | null,
  fonts?: readonly ProjectFont[],
  metrics?: FontMetricsMap,
): TextTrimBox | null | undefined {
  const font = textFont(node, typography, fonts);
  if (!font) return undefined;
  return textTrimBox(node, typography, font, typography?.line_height ?? textLineHeightOf(node.text), fonts, metrics);
}

/** @param color the layer's paint; null draws nothing, as in the engine. */
export function textCss(
  node: Node,
  typography: TypographyValue | null,
  color: string | null,
  fonts?: readonly ProjectFont[],
  metrics?: FontMetricsMap,
  /** Whether the text is written with a clamp; without one there is no sign to make room for beside it. */
  clamped = true,
): Record<string, string> {
  const font = textFont(node, typography, fonts);
  const style: Record<string, string> = { color: color ?? "transparent", overflow: "hidden" };
  if (!font) return style;
  const composition = node.surface?.text_composition;
  // The token's line height and the layer's own are in px; the font's own is a multiple of the size.
  const px = typography?.line_height ?? textLineHeightOf(node.text);
  const lineHeight = px !== undefined ? `${num(px)}px` : familyLineHeight(font.family);
  Object.assign(style, {
    fontFamily: familyList(node, font.family),
    fontSize: `${num(font.size)}px`,
    // The weight that is drawn: the engine has the nearest one, the browser would make up the rest.
    fontWeight: String(drawnFace(node.text, typography, fonts)?.weight ?? 400),
    lineHeight,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    textAlign: textAlignOf(node.text) ?? "start",
  });
  // Of a variable file the engine draws the default optical size; a browser would pick one by the size of the text.
  // Every project font says it: the list does not tell which file has that axis, and a static file ignores it.
  if (parseProjectFace(drawnFace(node.text, typography, fonts)?.id)) style.fontOpticalSizing = "none";
  const spacing = typography?.letter_spacing ?? textLetterSpacingOf(node.text);
  if (spacing) style.letterSpacing = `${num(spacing)}px`;
  if (composition?.direction === "ltr" || composition?.direction === "rtl") style.direction = composition.direction;
  else style.unicodeBidi = "plaintext"; // the direction follows the text itself
  if (composition?.ligatures === false) style.fontVariantLigatures = "no-common-ligatures";
  // A part may ask for a weight or an italic there is no face for; nothing is made up.
  if (runsOf(node.text).length > 0) style.fontSynthesis = "none";
  // A <button> centres its content vertically; the engine starts at the top.
  if (askedTag(node) === "button") Object.assign(style, { display: "flex", flexDirection: "column" });
  const trim = layerTrim(node, typography, fonts, metrics);
  // The lines the trim is counted with; a font of the project states its own as "normal".
  if (trim && px === undefined) style.lineHeight = `${num(trim.lineHeight)}px`;
  Object.assign(style, paragraphElementCss(node, trim, clamped));
  return style;
}
