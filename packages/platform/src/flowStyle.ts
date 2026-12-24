// The part of the CSS cascade that the static page import (AI15) needs to keep a page's own structure:
// specificity, ancestors, inline styles, custom properties and rem. It never guesses: a rule or a value
// it cannot read is reported by the caller. No script runs and nothing is fetched.
import { axesFields, interFace, textLineHeightError, type Alignment, type CrossAlignment, type Distribution } from "@layouthero/core";
import { matchesSimpleSelector, parseCss, parseCssColor, type CssDeclaration, type CssParseResult, type HtmlElement, type HtmlNode } from "./websiteAdapter";

interface Selector {
  /** Right to left: the element itself, then its ancestors with the combinator that leads to them. */
  parts: Array<{ compound: string; child: boolean }>;
  weight: number;
}

export interface FlowSheet {
  rules: Array<{ selectors: Selector[]; declarations: CssDeclaration[] }>;
  variables: Record<string, string>;
  parents: Map<HtmlElement, HtmlElement>;
}

const UA_FONT_SIZE: Record<string, string> = { h1: "32px", h2: "24px", h3: "18.72px", h4: "16px", h5: "13.28px", h6: "10.72px", small: "13.33px" };
const UA_BOLD = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "strong", "b"]);
const UA_MARGIN = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "blockquote", "figure"]);
const INLINE = new Set(["a", "span", "strong", "em", "small", "code", "time", "br"]);
const LENGTHS = /^(?:padding|gap|row-gap|column-gap|width|height|min-width|max-width|border-radius|margin|left|top)/;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", rarr: "→", larr: "←", times: "×", middot: "·", bull: "•", euro: "€" };
const COLOR_NAMES: Record<string, string> = { white: "#ffffff", black: "#000000", red: "#ff0000", green: "#008000", blue: "#0000ff", gray: "#808080", grey: "#808080" };

function parseSelector(source: string): Selector | null {
  const text = source.trim();
  if (/[:+~*|]/.test(text.replace(/\[[^\]]*\]/g, "")) && text !== "*") return null;
  const tokens = text.replace(/\s*>\s*/g, " > ").split(/\s+/);
  const parts: Selector["parts"] = [];
  let child = false;
  for (const token of tokens.reverse()) {
    if (token === ">") {
      child = true;
      continue;
    }
    parts.push({ compound: token, child });
    child = false;
  }
  const bare = text.replace(/\[[^\]]*\]/g, ".x");
  const weight = (bare.match(/#/g)?.length ?? 0) * 1_000_000 + (bare.match(/\./g)?.length ?? 0) * 1_000 + (bare.match(/(?:^|[\s>])[a-z]/gi)?.length ?? 0);
  return { parts, weight };
}

/** Only `screen` with pixel widths can be decided without a browser. */
function mediaApplies(media: string | null, width: number): boolean | null {
  if (!media) return true;
  let applies = true;
  for (const part of media.toLowerCase().split(/\s+and\s+/)) {
    const bound = /^\(\s*(min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/.exec(part.trim());
    if (bound) applies &&= bound[1] === "min" ? width >= Number(bound[2]) : width <= Number(bound[2]);
    else if (!/^(only\s+)?(screen|all)$/.test(part.trim())) return null;
  }
  return applies;
}

export function flowSheet(nodes: HtmlNode[], css: CssParseResult, width: number, dropped: (message: string) => void): FlowSheet {
  const parents = new Map<HtmlElement, HtmlElement>();
  const visit = (node: HtmlNode, parent: HtmlElement | null): void => {
    if (node.type !== "element") return;
    if (parent) parents.set(node, parent);
    for (const child of node.children) visit(child, node);
  };
  for (const node of nodes) visit(node, null);
  const rules: FlowSheet["rules"] = [];
  const variables: Record<string, string> = {};
  const seen = new Set<string>();
  const drop = (message: string): void => {
    if (!seen.has(message)) dropped(message);
    seen.add(message);
  };
  for (const rule of css.rules) {
    const applies = mediaApplies(rule.media, width);
    if (!applies) {
      drop(applies === null ? `Rules for "@media ${rule.media}" are not read.` : `Rules for "@media ${rule.media}" do not apply at ${width} px and are not imported.`);
      continue;
    }
    const selectors: Selector[] = [];
    for (const text of rule.selectors) {
      if (text === ":root") {
        for (const { property, value } of rule.declarations) if (property.startsWith("--")) variables[property] = value;
        selectors.push({ parts: [{ compound: "html", child: false }], weight: 1_000 });
        continue;
      }
      const selector = parseSelector(text);
      if (selector) selectors.push(selector);
      else drop(`The selector "${text}" (a state, pseudo-element or sibling rule) is not imported.`);
    }
    if (selectors.length > 0) rules.push({ selectors, declarations: rule.declarations });
  }
  return { rules, variables, parents };
}

function matches(sheet: FlowSheet, element: HtmlElement, parts: Selector["parts"]): boolean {
  if (!matchesSimpleSelector(element, parts[0]!.compound)) return false;
  if (parts.length === 1) return true;
  const next = parts[1]!;
  for (let parent = sheet.parents.get(element); parent; parent = sheet.parents.get(parent)) {
    if (matches(sheet, parent, parts.slice(1))) return true;
    if (next.child) return false;
  }
  return false;
}

function resolveVariables(value: string, variables: Record<string, string>): string {
  let out = value;
  for (let round = 0; round < 8 && out.includes("var(") && out.length < 4096; round += 1) {
    out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_all, name: string, fallback?: string) => variables[name] ?? fallback ?? "");
  }
  return out.trim();
}

function length(value: string): string {
  return value.replace(/(-?\d*\.?\d+)rem\b/g, (_all, size: string) => `${Number(size) * 16}px`).replace(/(^|\s)0(?=\s|$)/g, "$10px");
}

function color(value: string): string {
  const text = value.trim().toLowerCase();
  if (COLOR_NAMES[text]) return COLOR_NAMES[text]!;
  const opaque = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*1(?:\.0+)?\s*)?\)$/.exec(text);
  return opaque ? `rgb(${opaque[1]}, ${opaque[2]}, ${opaque[3]})` : value;
}

/** What the page says about one element, with the browser's own size and weight of headings below it. */
export function flowStyle(sheet: FlowSheet, element: HtmlElement, inherited: Record<string, string>): Record<string, string> {
  const found: Array<{ weight: number; order: number; declaration: CssDeclaration }> = [];
  sheet.rules.forEach((rule, order) => {
    const weights = rule.selectors.filter((selector) => matches(sheet, element, selector.parts)).map((selector) => selector.weight);
    if (weights.length > 0) for (const declaration of rule.declarations) found.push({ weight: Math.max(...weights), order, declaration });
  });
  const inline = element.attrs.style ? parseCss(`x{${element.attrs.style.replace(/[{}]/g, "")}}`).rules[0]?.declarations ?? [] : [];
  for (const declaration of inline) found.push({ weight: 1e9, order: 0, declaration });
  const important = (entry: (typeof found)[number]): number => (/!\s*important\s*$/i.test(entry.declaration.value) ? 1 : 0);
  found.sort((a, b) => important(a) - important(b) || a.weight - b.weight || a.order - b.order);

  const style: Record<string, string> = {};
  const uaSize = UA_FONT_SIZE[element.tag];
  if (uaSize) style["font-size"] = uaSize;
  if (UA_BOLD.has(element.tag)) style["font-weight"] = "bold";
  if (UA_MARGIN.has(element.tag)) style.margin = "the browser's own margin";
  for (const { declaration } of found) {
    const { property } = declaration;
    if (property.startsWith("--")) continue;
    let value = resolveVariables(declaration.value.replace(/\s*!\s*important\s*$/i, ""), sheet.variables);
    if (LENGTHS.test(property)) value = length(value);
    if (property === "font-size") {
      value = length(value);
      const relative = /^(\d*\.?\d+)(em|%)$/.exec(value);
      if (relative) value = `${(Number(relative[1]) * Number.parseFloat(inherited["font-size"] ?? "16")) / (relative[2] === "%" ? 100 : 1)}px`;
    }
    if (property === "font-weight" && value.trim().toLowerCase() === "inherit") value = inherited["font-weight"] ?? "normal";
    if (property === "color") value = color(value);
    // A later shorthand replaces the longhands before it.
    if (property === "padding" || property === "margin") for (const key of Object.keys(style)) if (key.startsWith(`${property}-`)) delete style[key];
    if (property === "background" || property === "background-color") {
      delete style.background;
      style["background-color"] = color(value);
    } else style[property] = value;
  }
  return style;
}

/** A `line-height` in px for text of `fontSize` px; null for `normal` and for anything a layer cannot have. */
export function lineHeightPx(value: string | undefined, fontSize: number): number | null {
  const match = /^(\d*\.?\d+)(px|em|rem|%)?$/.exec(value?.trim().toLowerCase() ?? "");
  if (!match) return null;
  const unit = match[2];
  const scale = unit === "px" ? 1 : unit === "rem" ? 16 : unit === "%" ? fontSize / 100 : fontSize;
  const height = Number((Number(match[1]) * scale).toFixed(4));
  return textLineHeightError(height) === null ? height : null;
}

/** Whether the import keeps this `text-align` or `line-height`. */
export function isParagraphValue(property: string, value: string, fontSize: number): boolean {
  const text = value.trim().toLowerCase();
  if (text === "inherit") return true;
  return property === "text-align"
    ? /^(left|center|right|start)$/.test(text)
    : text === "normal" || lineHeightPx(text, fontSize) !== null;
}

/** A `font-weight` as a number; null for a value that depends on another element. */
export function fontWeightOf(value: string | undefined): number | null {
  const text = value?.trim().toLowerCase() ?? "";
  if (text === "normal" || text === "bold") return text === "bold" ? 700 : 400;
  const weight = /^\d{1,4}(?:\.\d+)?$/.test(text) ? Number(text) : 0;
  return weight >= 1 && weight <= 1000 ? weight : null;
}

const zero = (value: string): boolean => /^(?:-?0(?:px)?\s*)+$/.test(value.trim());

/** Names every value on the element that the layer does not show. */
export function reportIgnoredValues(style: Record<string, string>, report: (message: string) => void, fontSize = 16): void {
  const lost = (property: string, why = "has no counterpart in the import"): void => report(`${property}: ${style[property]} ${why}.`);
  for (const [property, value] of Object.entries(style)) {
    if (property === "margin" || property.startsWith("margin-")) {
      if (!zero(value)) lost(property, "is not imported; use the gap or padding of the parent");
    } else if (property === "border" || property.startsWith("border-") && property !== "border-radius") {
      if (!/^(none|0|0px)\b/.test(value)) lost(property);
    } else if (property === "position" ? !/^(static|relative)$/.test(value) : property === "flex-wrap" && value !== "nowrap") {
      lost(property);
    } else if (property === "font-family") {
      if (!/^["']?inter["']?\s*(?:,|$)/i.test(value.trim())) lost(property, "is shown as Inter, the only font family of the import");
    } else if (property === "font-weight") {
      const weight = fontWeightOf(value);
      if (weight === null) {
        lost(property, "is not a plain weight and is not imported");
      } else if (interFace(weight).weight !== weight) lost(property, `is shown as Inter ${interFace(weight).style}, the nearest weight of the import`);
    } else if (property === "text-align" || property === "line-height") {
      if (!isParagraphValue(property, value, fontSize)) lost(property);
    } else if (property === "color" || property === "background-color") {
      if (!parseCssColor(value) && !/^(transparent|none|inherit|currentcolor)$/i.test(value)) lost(property, "is not a plain color and is not imported");
    } else if (/^(?:padding|gap|row-gap|column-gap)/.test(property) ? !/^(?:-?\d*\.?\d+px\s*)+$/.test(value) : /^(?:width|height|min-width|max-width|border-radius|font-size)$/.test(property) && !/^(?:-?\d*\.?\d+px|auto|none|100%)$/.test(value)) {
      lost(property, "is not one pixel length and is not imported");
    }
  }
}

/** The layout fields of both axes; `stretch` children fill the cross axis instead. */
export function flowAlign(style: Record<string, string>, kind: string): { fields: { align: Alignment; distribute?: Distribution }; stretch: boolean; lost?: string } {
  const place = (value: string | undefined): CrossAlignment | null => {
    const text = (value ?? "").trim().toLowerCase();
    if (text === "center") return "center";
    if (/^(flex-)?end$|^right$/.test(text)) return "end";
    return text === "" || text === "normal" || text === "stretch" ? null : "start";
  };
  if (!/^(inline-)?(flex|grid)$/.test(style.display ?? "")) return { fields: { align: "start" }, stretch: true };
  const cross = place(style["align-items"]);
  if (kind === "grid") return { fields: { align: cross ?? "justify" }, stretch: cross === null };
  const justify = (style["justify-content"] ?? "").trim().toLowerCase();
  const spaced = /^space-(between|around|evenly)$/.test(justify);
  return {
    fields: axesFields(spaced ? "between" : place(justify) ?? "start", cross ?? "start"),
    // In a row the cross axis is the height, which hugs; children are as wide as their content.
    stretch: kind === "column" && cross === null,
    ...(spaced && justify !== "space-between" ? { lost: `justify-content: ${justify} is shown as space-between, the nearest distribution of the import.` } : {}),
  };
}

export function isInlineOnly(element: HtmlElement): boolean {
  return element.children.every((child) => child.type === "text" || (INLINE.has(child.tag) && isInlineOnly(child)));
}

/** The text a reader sees: spaces collapsed, entities decoded, <br> as a line break. */
export function flowText(node: HtmlNode): string {
  const raw = (item: HtmlNode): string => (item.type === "text" ? item.text : item.tag === "br" ? "\n" : item.children.map(raw).join(""));
  return raw(node)
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = decimal ? Number(decimal) : Number.parseInt(hex!, 16);
      return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
    })
    .trim();
}
