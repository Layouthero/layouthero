// The parts of a text with a style of their own (`text.runs.1`) as CSS, after the rules of the engine
// (benchmarks/native/text/src/spans.rs): the face a part is drawn with, its size and colour, and where its lines
// stand. A link is named here; the exporters write the `<a>`.
import {
  baseFace,
  decorationThickness,
  drawnFace,
  drawnRuns,
  linkError,
  parseProjectFace,
  runFace,
  runsOf,
  scriptBox,
  textSegments,
  type Node,
  type ProjectFont,
  type TextRunStyle,
  type TypographyValue,
  underlineOffset,
} from "@layouthero/core";
import { familyList, familyLineHeight, textCharacters, textFont, textLines } from "./textCss";
import type { ExportDiagnostic } from "./types";

export interface TextPart {
  text: string;
  /** Declarations of the part (camelCase keys); absent: it looks like the rest of the text. */
  style?: Record<string, string>;
  /** Of an element inside the part: an underline with its own look beside a strikethrough. */
  under?: Record<string, string>;
  /** A target core accepts: an address or `page:` / `node:`. */
  link?: string;
  /** The run asks for a new tab. */
  newTab?: true;
  /** A link of the site: a page or a layer, or an address opened in a new tab. */
  siteLink?: true;
}

const num = (value: number): string => String(Number(value.toFixed(4)));

function rgb({ r, g, b, a }: NonNullable<TextRunStyle["color"]>): string {
  return a < 255 ? `rgba(${r},${g},${b},${num(a / 255)})` : `rgb(${r},${g},${b})`;
}

/**
 * The parts of a text layer, in order; undefined: the text has no ranges and is written as one string.
 * The joined text of the parts is `textCharacters`.
 */
const SCRIPT_SIZE = "--lh-script-size";
const SUPER_RISE = "--lh-super-rise";
const SUB_RISE = "--lh-sub-rise";

/**
 * The sizes of raised and lowered letters for a text of `size`, in whole px as the engine rounds them;
 * empty for a text without them.
 */
export function scriptVariables(node: Node, size: number): Map<string, string> {
  const runs = node.text ? runsOf(node.text) : [];
  if (!runs.some((run) => run.position !== undefined && run.font_size === undefined)) return new Map();
  const up = scriptBox(size, "super");
  return new Map([[SCRIPT_SIZE, `${up.size}px`], [SUPER_RISE, `${up.rise}px`], [SUB_RISE, `${scriptBox(size, "sub").rise}px`]]);
}

/** Whether a width range gives the text a size of its own (`layout.width-text.1`). */
export const hasRangeTextSize = (node: Node): boolean => (node.width_overrides ?? []).some((entry) => typeof entry.set.text?.font_size === "number");

export function textParts(
  node: Node,
  typography: TypographyValue | null,
  fonts: readonly ProjectFont[] | undefined,
  diags: ExportDiagnostic[],
): TextPart[] | undefined {
  const text = node.text;
  if (!text) return undefined;
  const runs = runsOf(text);
  if (runs.length === 0) return undefined;
  const base = baseFace(text, typography, fonts);
  const own = drawnFace(text, typography, fonts);
  const size = textFont(node, typography, fonts)!.size;
  const ranged = hasRangeTextSize(node);
  const fixedHeight = typography?.line_height !== undefined || text.line_height !== undefined;
  const painted = node.surface?.on_content === true && (node.surface.fills ?? []).some((fill) => fill.visible && fill.opacity > 0);
  const missing = new Set<string>();
  const report = (ruleId: string, message: string): void => {
    if (missing.has(message)) return;
    missing.add(message);
    diags.push({ ruleId, severity: "warning", nodeId: node.id, message });
  };

  // The spaces `textCharacters` leaves out at the end of a line are left out of the parts too.
  const dropped = new Set<number>();
  let at = 0;
  const aligned = textCharacters(text) !== text.characters;
  textLines(text).forEach((line, index) => {
    const length = [...line].length;
    // Every second piece is what ends a line.
    if (aligned && index % 2 === 0) {
      for (let position = at + [...line.trimEnd()].length; position < at + length; position += 1) dropped.add(position);
    }
    at += length;
  });

  const parts: TextPart[] = [];
  for (const segment of textSegments(text.characters, drawnRuns(text.characters, runs))) {
    const kept = [...segment.text].filter((_, index) => !dropped.has(segment.start + index)).join("");
    if (!kept) continue;
    const run = segment.style;
    if (!run) {
      parts.push({ text: kept });
      continue;
    }
    const style: Record<string, string> = {};
    const found = runFace(run, base, fonts);
    if (found.italicMissing) {
      report("FONT_ITALIC_MISSING", `Layer ${node.id.value}: "${run.font_family ?? base.family}" has no ${run.italic ? "italic" : "upright face"}; the part is written without it, and no slanted copy is made.`);
    }
    if (found.familyMissing && run.font_family !== undefined) {
      report("FONT_SUBSTITUTED", `Layer ${node.id.value}: there is no typeface named "${run.font_family}" in the project; the part is written in the typeface of the text.`);
    }
    if (found.face && found.face.id !== own?.id) {
      if (found.face.family !== own?.family) {
        style.fontFamily = familyList(node, found.face.family);
        // Each family is as high as its own metrics say, unless the text states a height in px.
        if (!fixedHeight) style.lineHeight = familyLineHeight(found.face.family);
        if (parseProjectFace(found.face.id)) style.fontOpticalSizing = "none";
      }
      style.fontWeight = String(found.face.weight);
    }
    const script = run.position ? scriptBox(run.font_size ?? size, run.position) : undefined;
    const fontSize = script?.size ?? run.font_size ?? size;
    if (script || run.font_size !== undefined) style.fontSize = `${num(fontSize)}px`;
    if (script) style.verticalAlign = `${script.rise}px`;
    // Raised letters without a size of their own follow the size a width range gives the text: the rule of
    // the range sets these variables (`scriptVariables`), and the size of the base stands where none does.
    if (script && ranged && run.font_size === undefined) {
      style.fontSize = `var(${SCRIPT_SIZE}, ${style.fontSize})`;
      style.verticalAlign = `var(${run.position === "super" ? SUPER_RISE : SUB_RISE}, ${style.verticalAlign})`;
    }
    // Capitalized words come here as single capital letters (`drawnRuns`).
    if (run.case === "upper" || run.case === "lower") style.textTransform = `${run.case}case`;
    if (run.color) {
      style.color = rgb(run.color);
      // Painted letters are filled see-through; a part with a color of its own is filled with it.
      if (painted) style.WebkitTextFillColor = rgb(run.color);
    }
    const under = decorate(run, fontSize, style);
    const link = run.link !== undefined && linkError(run.link) === null ? run.link : undefined;
    parts.push({ text: kept, ...(Object.keys(style).length > 0 ? { style } : {}), ...(under ? { under } : {}), ...(link ? { link } : {}), ...(link && run.link_new_tab === true ? { newTab: true as const } : {}) });
  }
  return parts;
}

/** The declarations of one kind of line, with the numbers of the engine (`decoration_thickness`, `underline_offset`). */
function lineCss(line: string, thickness: number): Record<string, string> {
  return { textDecorationLine: line, textDecorationStyle: "solid", textDecorationThickness: `${num(thickness)}px`, textDecorationSkipInk: "none" };
}

/**
 * The lines under and through a part, written into `style`. An element styles all its lines alike, so an underline
 * with a thickness or a color of its own beside a strikethrough is returned for an element inside.
 */
function decorate(run: TextRunStyle, fontSize: number, style: Record<string, string>): Record<string, string> | undefined {
  const usual = decorationThickness(fontSize);
  const thickness = run.underline_thickness ?? usual;
  const own: Record<string, string> = run.underline
    ? {
        textUnderlineOffset: `${num(run.underline_offset ?? underlineOffset(fontSize))}px`,
        ...(run.underline_color ? { textDecorationColor: rgb(run.underline_color) } : {}),
      }
    : {};
  if (run.underline && run.strikethrough && (thickness !== usual || run.underline_color)) {
    Object.assign(style, lineCss("line-through", usual));
    return { ...lineCss("underline", thickness), ...own };
  }
  const drawn = [run.underline ? "underline" : "", run.strikethrough ? "line-through" : ""].filter(Boolean);
  if (drawn.length > 0) Object.assign(style, lineCss(drawn.join(" "), run.underline ? thickness : usual), own);
  return undefined;
}
export interface LinkGroup {
  link?: string;
  newTab?: true;
  siteLink?: true;
  parts: { part: TextPart; index: number; text?: string; last?: boolean }[];
}

const sameLink = (group: LinkGroup, part: TextPart): boolean =>
  group.link === part.link && (group.newTab === true) === (part.newTab === true) && (group.siteLink === true) === (part.siteLink === true);

/** Neighbouring parts with the same link are one link. */
export function linkGroups(parts: readonly TextPart[]): LinkGroup[] {
  const groups: LinkGroup[] = [];
  parts.forEach((part, index) => {
    const last = groups.at(-1);
    if (last && sameLink(last, part)) last.parts.push({ part, index });
    else
      groups.push({
        ...(part.link ? { link: part.link } : {}),
        ...(part.newTab === true ? { newTab: true } : {}),
        ...(part.siteLink === true ? { siteLink: true } : {}),
        parts: [{ part, index }],
      });
  });
  return groups;
}
