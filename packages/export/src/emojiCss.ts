// V5-E03: the color emoji of a design in an export. Each stretch of them stands in an element of its own
// that names the emoji family: a list of families cannot say which of "❤" and "❤️" takes it. The variation
// selector that asks for the color form (U+FE0F) stays inside the stretch: the font of the build says, in a
// cmap format 14 table, that every base of it takes U+FE0F as its default variation, so the cluster is kept
// in the font in every browser. Cutting a sign at a selector inside it would lose the ligature that joins it.
import { EMOJI_FONT_FAMILY, emojiRanges, showsAsEmoji, type Document } from "@layouthero/core";
import { expandWithLooks } from "./controlStates";
import type { TextPart } from "./runCss";

/**
 * The declarations of an element that holds emoji. A color font has one face, which is never slanted or bolded.
 * The line keeps the height of its words, as in the engine: the taller letters of the emoji font would add to it.
 */
export const EMOJI_STYLE: Record<string, string> = { fontFamily: JSON.stringify(EMOJI_FONT_FAMILY), fontSynthesis: "none", WebkitTextStroke: "0", lineHeight: "0", WebkitTextFillColor: "currentColor" };

/** Whether the export writes emoji with the font of the build: the design draws them and the caller has the file. */
export const emojiExported = (document: Document, options: { emojiFont?: boolean }): boolean =>
  options.emojiFont === true && document.script_fonts?.emoji === true;

/** Every emoji the export of `source` shows, for cutting the font; "" for a design that draws none in color. */
export const emojiTextOf = (source: Document): string =>
  source.script_fonts?.emoji === true ? emojiTextIn(expandWithLooks(source).document) : "";

/** The same of a document whose instances are written out already. */
export function emojiTextIn(document: Document): string {
  if (document.script_fonts?.emoji !== true) return "";
  return document.manifest.pages
    .flatMap((page) => page.nodes)
    .flatMap((node) => emojiRanges(node.text?.characters ?? "").map(({ start, end }) => node.text!.characters.slice(start, end)))
    .join("");
}

/** `value` in stretches, those that show as emoji marked. */
export function emojiPieces(value: string): Array<{ text: string; emoji: boolean }> {
  const pieces: Array<{ text: string; emoji: boolean }> = [];
  let at = 0;
  for (const { start, end } of emojiRanges(value)) {
    if (start > at) pieces.push({ text: value.slice(at, start), emoji: false });
    pieces.push({ text: value.slice(start, end), emoji: true });
    at = end;
  }
  if (at < value.length) pieces.push({ text: value.slice(at), emoji: false });
  return pieces;
}

/** As the engine: a part that ends inside an emoji ends behind it instead, so no sequence is written in two. */
export function wholeEmojiParts(parts: TextPart[]): TextPart[] {
  const full = parts.map((part) => part.text).join("");
  if (emojiRanges(full).length === 0) return parts;
  const clusters = new Intl.Segmenter("en", { granularity: "grapheme" }).segment(full);
  let from = 0;
  let written = 0;
  return parts.flatMap((part) => {
    from += part.text.length;
    const cluster = from < full.length ? clusters.containing(from) : undefined;
    const end = cluster && cluster.index < from && showsAsEmoji(cluster.segment) ? cluster.index + cluster.segment.length : from;
    const text = full.slice(written, Math.max(written, end));
    written += text.length;
    return text ? [{ ...part, text }] : [];
  });
}
