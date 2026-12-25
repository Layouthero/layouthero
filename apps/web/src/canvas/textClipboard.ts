// Copy and paste of letters with their styles. Our own kind carries the ranges as the document keeps them; of a
// page from elsewhere only bold, italic, lines, superscript, subscript and safe links are taken. The characters
// always come from the plain text of the clipboard.
import { MAX_RUNS_PER_TEXT, charLength, linkError, runsShaped, textFormatError, textSegments, utf16ToChar, type StyledRange, type TextRunStyle } from "@layouthero/core";
import type { TextDraft, TextSelection } from "./textDraft.ts";

export const STYLED_TEXT_KIND = "application/x-layouthero-text";

/** The selected letters for the clipboard: as plain text, and with their ranges for another of our texts. */
export function writeStyled(data: DataTransfer, draft: TextDraft, { start, end }: TextSelection): void {
  const text = [...draft.characters].slice(start, end).join("");
  const runs = draft.runs
    .filter((run) => run.start < end && run.end > start)
    .map((run) => ({ ...run, start: Math.max(run.start, start) - start, end: Math.min(run.end, end) - start }));
  data.setData("text/plain", text);
  if (runs.length > 0) data.setData(STYLED_TEXT_KIND, JSON.stringify(runs));
}

/** What a paste brings; null: no text. `plain`: without the styles of where it was copied from. */
export function readStyled(data: DataTransfer, plain: boolean): { text: string; runs: StyledRange[] } | null {
  const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
  if (!text) return null;
  if (plain) return { text, runs: [] };
  const own = data.getData(STYLED_TEXT_KIND);
  const html = own ? "" : data.getData("text/html");
  const runs = own ? ownRuns(own, charLength(text)) : html ? htmlRuns(html, text) : [];
  return { text, runs: runs.length > MAX_RUNS_PER_TEXT ? [] : runs };
}

/** Ranges another of our editors wrote. Anything a command would refuse drops the styles, not the letters. */
function ownRuns(json: string, length: number): StyledRange[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!runsShaped(value)) return [];
  const valid = value.every((run) => {
    const { start, end, ...style } = run;
    return Number.isInteger(start) && Number.isInteger(end) && (start as number) >= 0 && (end as number) <= length && textFormatError(style) === null && !Object.values(style).includes(null);
  });
  return valid ? (value as unknown as StyledRange[]) : [];
}

/** What the elements around a piece of text say, the inner ones over the outer. */
function styleAround(node: Node, root: Node): TextRunStyle {
  const chain: HTMLElement[] = [];
  for (let at = node.parentElement; at && at !== root; at = at.parentElement) chain.unshift(at);
  let bold = false;
  let italic = false;
  let underline = false;
  let strikethrough = false;
  let position: TextRunStyle["position"];
  let link: string | undefined;
  for (const element of chain) {
    const name = element.tagName;
    const { fontWeight, fontStyle, textDecoration, textDecorationLine } = element.style;
    if (name === "B" || name === "STRONG") bold = true;
    if (fontWeight) bold = fontWeight === "bold" || fontWeight === "bolder" || Number(fontWeight) >= 600;
    if (name === "I" || name === "EM") italic = true;
    if (fontStyle) italic = fontStyle === "italic";
    const lines = `${textDecoration} ${textDecorationLine}`;
    if (name === "U" || name === "INS" || lines.includes("underline")) underline = true;
    if (name === "S" || name === "STRIKE" || name === "DEL" || lines.includes("line-through")) strikethrough = true;
    if (name === "SUP") position = "super";
    if (name === "SUB") position = "sub";
    const href = name === "A" ? element.getAttribute("href") : null;
    if (href && linkError(href) === null) link = href;
  }
  return {
    ...(bold ? { font_weight: 700 } : {}),
    ...(italic ? { italic: true } : {}),
    ...(underline ? { underline: true as const } : {}),
    ...(strikethrough ? { strikethrough: true as const } : {}),
    ...(position ? { position } : {}),
    ...(link ? { link } : {}),
  };
}

/** The styles of a copied page, laid over its plain text piece by piece. A parsed page runs and loads nothing. */
function htmlRuns(html: string, text: string): StyledRange[] {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const runs: StyledRange[] = [];
  let cursor = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest("script, style, title")) continue;
    const piece = node.data.trim();
    if (!piece) continue;
    const found = [piece, piece.replace(/\s+/g, " ")].map((form) => ({ form, at: text.indexOf(form, cursor) })).find(({ at }) => at >= 0);
    if (!found) continue;
    cursor = found.at + found.form.length;
    const style = styleAround(node, body);
    if (Object.keys(style).length > 0) runs.push({ start: utf16ToChar(text, found.at), end: utf16ToChar(text, cursor), ...style });
  }
  // Equal neighbours are one range.
  return runs.length === 0 ? runs : textSegments(text, runs).flatMap((segment) => (segment.style ? [{ start: segment.start, end: segment.end, ...segment.style }] : []));
}
