// Code to project — AI15 (M9-02).
// Loads an allowed local HTML/CSS page as static text and converts supported
// DOM nodes into editable LayoutHero layers (frames with editable layout
// spacing and text layers). Never executes scripts, never evaluates markup and
// never fetches external assets. A source map keeps DOM paths -> stable node
// IDs, and unsupported/missing pieces are reported explicitly.

import {
  FORMAT_VERSION,
  interFace,
  validateStrict,
  type Document,
  type Layout,
  type Node,
  type NodeKind,
  type Page,
  type Paint,
  type TextBody,
} from "@layouthero/core";
import { flowAlign, flowStyle, flowText, fontWeightOf, isInlineOnly, isParagraphValue, lineHeightPx, reportIgnoredValues, type FlowSheet, flowSheet } from "./flowStyle";
import {
  classesOf,
  collectText,
  parseCss,
  parseCssColor,
  parseHtml,
  styleForElement,
  type CssRule,
  type HtmlElement,
  type HtmlNode,
} from "./websiteAdapter";

export type CodeImportMissingCode =
  | "SCRIPT_NOT_EXECUTED"
  | "IFRAME_UNSUPPORTED"
  | "IMAGE_NOT_IMPORTED"
  | "EXTERNAL_ASSET_UNSUPPORTED"
  | "SHADOW_DOM_UNSUPPORTED"
  | "UNSUPPORTED_TAG"
  | "CSS_PROPERTY_UNSUPPORTED"
  | "CSS_VALUE_UNSUPPORTED"
  | "CSS_RULE_UNSUPPORTED"
  | "INLINE_FORMATTING_FLATTENED"
  | "JS_FRAMEWORK_UNSUPPORTED";

export interface CodeImportMissingEntry {
  code: CodeImportMissingCode;
  dom_path: string | null;
  tag: string | null;
  message: string;
}

export interface ImportedSourceMapEntry {
  node_id: string;
  role: "frame" | "text";
  source: {
    page: string;
    dom_path: string;
    tag: string;
    id: string | null;
    classes: string[];
    component: string | null;
    aria_label: string | null;
  };
}

export interface ImportedDomTreeNode {
  path: string;
  tag: string;
  id: string | null;
  classes: string[];
  text: string | null;
  node_id: string | null;
  children: ImportedDomTreeNode[];
}

export interface ImportedDocumentTreeNode {
  node_id: string;
  kind: NodeKind;
  name: string;
  text: string | null;
  layout: Layout["kind"];
  gap: number | null;
  padding: number | null;
  children: ImportedDocumentTreeNode[];
}

export interface CodePageImportInput {
  page_name: string;
  html: string;
  css?: string;
  viewport_width?: number;
}

export interface CodePageImportOptions {
  document_id?: string;
  project_id?: string;
  title?: string;
  viewport_width?: number;
  /**
   * Layers follow their content like the page does: blocks fill the width and hug their height, text has
   * its own colour, a coloured button is a frame with a text in it. The cascade knows specificity,
   * ancestors, inline styles, rem and custom properties. Everything that is dropped is reported.
   */
  flow?: boolean;
}

export interface CodePageImportResult {
  schema: "layouthero.code-to-project.v1";
  page_name: string;
  document: Document;
  source_map: ImportedSourceMapEntry[];
  report: {
    page: string;
    viewport_width: number;
    dom: ImportedDomTreeNode;
    document_tree: ImportedDocumentTreeNode[];
    supported: { frames: number; text_layers: number; total_nodes: number };
    missing: CodeImportMissingEntry[];
    missing_summary: Record<string, number>;
    scripts_executed: 0;
    network_requests: 0;
    raster_layers: 0;
    validation: "ok";
  };
}

const UNSUPPORTED_TAGS = new Set([
  "script",
  "iframe",
  "img",
  "svg",
  "canvas",
  "video",
  "audio",
  "object",
  "embed",
  "template",
  "noscript",
  "select",
  "textarea",
  "input",
  "table",
  "style",
]);

const CONTAINER_TAGS = new Set([
  "div",
  "main",
  "section",
  "header",
  "footer",
  "nav",
  "article",
  "aside",
  "form",
  "ul",
  "ol",
  "li",
  "figure",
  "blockquote",
  "button",
  "a",
]);

const TEXT_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "span",
  "a",
  "button",
  "label",
  "strong",
  "em",
  "small",
  "code",
  "time",
  "figcaption",
]);

/** Laid out as wide as their content. */
const INLINE_TAGS = new Set(["a", "span", "button", "label", "strong", "em", "small", "code", "time"]);

const SUPPORTED_CSS_PROPERTIES = new Set([
  "display",
  "flex-direction",
  "flex-wrap",
  "gap",
  "row-gap",
  "column-gap",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "width",
  "height",
  "position",
  "left",
  "top",
  "background",
  "background-color",
  "color",
  "font-size",
  "font-family",
  "font-weight",
  "line-height",
  "text-align",
  "border",
  "border-radius",
  "align-items",
  "justify-content",
  "grid-template-columns",
  "max-width",
  "min-width",
]);

const INHERITED_PROPERTIES = ["color", "font-family", "font-size", "font-weight", "text-align", "line-height"] as const;

const SEMANTIC_ROLES: Record<string, string> = {
  header: "header",
  main: "main",
  footer: "footer",
  button: "button",
  a: "link",
};

function slug(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : "page";
}

function pxNumber(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim());
  return match ? Number(match[1]) : null;
}

function pxList(value: string | undefined): number[] {
  if (!value) return [];
  const out: number[] = [];
  for (const match of value.matchAll(/-?\d+(?:\.\d+)?px/g)) {
    out.push(Number.parseFloat(match[0]));
  }
  return out;
}

function clampedNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function paddingFromStyles(style: Record<string, string>) {
  const shorthand = pxList(style.padding);
  let top = 0;
  let right = 0;
  let bottom = 0;
  let left = 0;
  if (shorthand.length === 1) {
    top = right = bottom = left = shorthand[0]!;
  } else if (shorthand.length === 2) {
    top = bottom = shorthand[0]!;
    right = left = shorthand[1]!;
  } else if (shorthand.length === 3) {
    top = shorthand[0]!;
    right = left = shorthand[1]!;
    bottom = shorthand[2]!;
  } else if (shorthand.length >= 4) {
    top = shorthand[0]!;
    right = shorthand[1]!;
    bottom = shorthand[2]!;
    left = shorthand[3]!;
  }
  const individual = {
    top: pxNumber(style["padding-top"]),
    right: pxNumber(style["padding-right"]),
    bottom: pxNumber(style["padding-bottom"]),
    left: pxNumber(style["padding-left"]),
  };
  if (individual.top !== null) top = individual.top;
  if (individual.right !== null) right = individual.right;
  if (individual.bottom !== null) bottom = individual.bottom;
  if (individual.left !== null) left = individual.left;
  return {
    top: clampedNonNegative(top),
    right: clampedNonNegative(right),
    bottom: clampedNonNegative(bottom),
    left: clampedNonNegative(left),
  };
}

function gapFromStyles(style: Record<string, string>): number {
  const raw = style.gap ?? style["row-gap"] ?? style["column-gap"];
  const values = pxList(raw);
  return values.length > 0 ? clampedNonNegative(values[0]!) : 0;
}

function alignFromStyles(style: Record<string, string>): "start" | "center" | "end" | "justify" {
  const raw = (style["align-items"] ?? style["justify-content"] ?? "").trim().toLowerCase();
  if (raw === "center") return "center";
  if (raw === "flex-end" || raw === "end" || raw === "right") return "end";
  if (raw === "space-between" || raw === "justify") return "justify";
  return "start";
}

function layoutFromStyles(style: Record<string, string>): Exclude<Layout, { kind: "none" }> {
  const display = (style.display ?? "").trim().toLowerCase();
  const padding = paddingFromStyles(style);
  const align = alignFromStyles(style);
  if (display === "flex" || display === "inline-flex") {
    const direction = (style["flex-direction"] ?? "row").trim().toLowerCase();
    const gap = gapFromStyles(style);
    if (direction.startsWith("column")) {
      return { kind: "column", gap, padding, align };
    }
    return { kind: "row", gap, padding, align };
  }
  if (display === "grid" || display === "inline-grid") {
    const tracks = (style["grid-template-columns"] ?? "").trim().split(/\s+/).filter(Boolean);
    const columns = Math.max(1, tracks.length);
    const gap = gapFromStyles(style);
    const rowGap = pxNumber(style["row-gap"]);
    return {
      kind: "grid",
      columns,
      gap,
      row_gap: rowGap !== null ? clampedNonNegative(rowGap) : gap,
      padding,
      align,
    };
  }
  return { kind: "column", gap: gapFromStyles(style), padding, align: "start" };
}

function paintFromStyles(style: Record<string, string>): Paint {
  const raw = style["background-color"] ?? style.background;
  if (!raw) return { kind: "none" };
  const color = parseCssColor(raw);
  if (!color) return { kind: "none" };
  return { kind: "solid", r: color.r, g: color.g, b: color.b, a: color.a };
}

function missingCodeForTag(tag: string): CodeImportMissingCode {
  switch (tag) {
    case "script":
      return "SCRIPT_NOT_EXECUTED";
    case "iframe":
      return "IFRAME_UNSUPPORTED";
    case "img":
      return "IMAGE_NOT_IMPORTED";
    case "template":
      return "SHADOW_DOM_UNSUPPORTED";
    default:
      return "UNSUPPORTED_TAG";
  }
}

function missingMessageForTag(tag: string): string {
  switch (tag) {
    case "script":
      return "Scripts are not executed by the importer; script content is ignored.";
    case "iframe":
      return "Iframe content is not extracted; iframe is skipped.";
    case "img":
      return "Images are not fetched or embedded; image element is skipped.";
    case "template":
      return "Template/Shadow DOM content is not extracted.";
    default:
      return `Element <${tag}> is not supported by the static importer and was skipped.`;
  }
}

function hasElementChildren(element: HtmlElement): boolean {
  return element.children.some((child) => child.type === "element");
}

function domPathSegment(element: HtmlElement, index: number): string {
  const classes = classesOf(element);
  return `${element.tag.toLowerCase()}${classes.map((entry) => `.${entry}`).join("")}:${index}`;
}

function externalReference(element: HtmlElement): string | null {
  for (const attr of ["src", "href"]) {
    const value = element.attrs[attr];
    if (value && (/^https?:\/\//i.test(value) || value.startsWith("//"))) return value;
  }
  return null;
}

interface BuildContext {
  pageName: string;
  rules: CssRule[];
  viewportWidth: number;
  nodes: Node[];
  sourceMap: ImportedSourceMapEntry[];
  missing: CodeImportMissingEntry[];
  counter: number;
  frames: number;
  textLayers: number;
  flow: FlowSheet | null;
}

function report(ctx: BuildContext, code: CodeImportMissingCode, element: HtmlElement, path: string, message: string): void {
  ctx.missing.push({ code, dom_path: path, tag: element.tag.toLowerCase(), message });
}

/** A fixed length when the page names one, else the size the content or the parent gives. */
function flowBox(style: Record<string, string>, stretch: boolean): Pick<Node, "size_mode" | "min" | "max"> {
  return {
    size_mode: [pxNumber(style.width) !== null ? "fixed" : stretch ? "fill" : "hug", pxNumber(style.height) !== null ? "fixed" : "hug"],
    min: [clampedNonNegative(pxNumber(style["min-width"]) ?? 0), 0],
    max: [pxNumber(style["max-width"]) ?? 100_000, 100_000],
  };
}

function flowRadius(style: Record<string, string>): Pick<Node, "surface"> {
  const radius = pxNumber(style["border-radius"]);
  return radius !== null && radius > 0 ? { surface: { corners: { radii: [radius, radius, radius, radius], smooth: 0, proportion_lock: true } } } : {};
}

/** The margin of the body (8 px unless the page says otherwise) is space inside the page frame. */
function bodyFlowStyle(sheet: FlowSheet, body: HtmlElement): Record<string, string> {
  const { margin = "8px", ...style } = flowStyle(sheet, body, {});
  const outer = paddingFromStyles({ padding: margin });
  const inner = paddingFromStyles(style);
  for (const side of ["top", "right", "bottom", "left"] as const) style[`padding-${side}`] = `${outer[side] + inner[side]}px`;
  return style;
}

function textPaint(style: Record<string, string>): Paint {
  const color = parseCssColor(style.color ?? "#000000") ?? { r: 0, g: 0, b: 0, a: 255 };
  return { kind: "solid", ...color };
}

function fontSizeOf(style: Record<string, string>): number {
  const size = pxNumber(style["font-size"]);
  return size !== null && size > 0 ? size : 16;
}

/** The face of Inter for the weight of the page. */
function fontIdOf(style: Record<string, string>): string {
  return interFace(fontWeightOf(style["font-weight"]) ?? 400).id;
}

/** The own alignment and line height of a text layer; left out where CSS has the default. */
function paragraphFromStyles(style: Record<string, string>): Pick<TextBody, "align" | "line_height"> {
  const align = style["text-align"]?.trim().toLowerCase();
  const lineHeight = lineHeightPx(style["line-height"], fontSizeOf(style));
  return {
    ...(align === "left" || align === "center" || align === "right" ? { align } : {}),
    ...(lineHeight !== null ? { line_height: lineHeight } : {}),
  };
}

function nextNodeId(ctx: BuildContext, prefix: string): string {
  ctx.counter += 1;
  return `${prefix}-${ctx.counter}`;
}

function textNodeName(element: HtmlElement, text: string): string {
  const aria = element.attrs["aria-label"];
  if (aria && aria.trim().length > 0) return aria.trim();
  const trimmed = text.trim();
  if (trimmed.length > 0) return trimmed.length > 40 ? `${trimmed.slice(0, 37)}...` : trimmed;
  return element.tag.toLowerCase();
}

function buildTextNode(
  ctx: BuildContext,
  element: HtmlElement,
  path: string,
  style: Record<string, string>,
  inherited: Record<string, string>,
  stretch: boolean,
): { node: Node; dom: ImportedDomTreeNode } {
  const text = ctx.flow ? flowText(element) : collectText(element);
  const id = nextNodeId(ctx, "text");
  const textStyle = { ...inherited, ...style };
  const fontSize = fontSizeOf(textStyle);
  const paragraph = paragraphFromStyles(textStyle);
  const width = pxNumber(style.width) ?? Math.max(40, ctx.viewportWidth - 48);
  const height = pxNumber(style.height) ?? Math.max(16, Math.ceil(paragraph.line_height ?? fontSize * 1.4));
  const x = pxNumber(style.left) ?? 0;
  const y = pxNumber(style.top) ?? 0;
  const node: Node = {
    id: { value: id },
    kind: "text",
    name: textNodeName(element, text),
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: {
      x,
      y,
      width: Math.max(1, width),
      height: Math.max(1, height),
      rotation: 0,
    },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100_000, 100_000],
    paint: paintFromStyles(style),
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: SEMANTIC_ROLES[element.tag.toLowerCase()] ?? null,
    text: { characters: text, font_size: fontSize, font_id: fontIdOf(textStyle), ...paragraph },
    ...(ctx.flow ? { ...flowBox(style, stretch), paint: textPaint(style) } : {}),
  };
  ctx.nodes.push(node);
  ctx.textLayers += 1;
  ctx.sourceMap.push({
    node_id: id,
    role: "text",
    source: {
      page: ctx.pageName,
      dom_path: path,
      tag: element.tag.toLowerCase(),
      id: element.attrs.id ?? null,
      classes: classesOf(element),
      component: element.attrs["data-component"] ?? null,
      aria_label: element.attrs["aria-label"] ?? null,
    },
  });
  const dom: ImportedDomTreeNode = {
    path,
    tag: element.tag.toLowerCase(),
    id: element.attrs.id ?? null,
    classes: classesOf(element),
    text,
    node_id: id,
    children: [],
  };
  return { node, dom };
}

function buildFrameNode(
  ctx: BuildContext,
  element: HtmlElement,
  path: string,
  style: Record<string, string>,
  inherited: Record<string, string>,
  isRoot: boolean,
  stretch = true,
): { node: Node; dom: ImportedDomTreeNode } {
  const id = isRoot ? "code-root" : nextNodeId(ctx, "frame");
  const layout = layoutFromStyles(style);
  let childStretch = true;
  if (ctx.flow) {
    const placed = flowAlign(style, layout.kind);
    Object.assign(layout, placed.fields);
    childStretch = placed.stretch;
    if (placed.lost) report(ctx, "CSS_VALUE_UNSUPPORTED", element, path, placed.lost);
  }
  const width = pxNumber(style.width) ?? (isRoot ? ctx.viewportWidth : ctx.viewportWidth);
  const height = pxNumber(style.height) ?? (isRoot ? 600 : 100);
  const x = pxNumber(style.left) ?? 0;
  const y = pxNumber(style.top) ?? 0;
  const node: Node = {
    id: { value: id },
    kind: "frame",
    name: isRoot
      ? "Page root"
      : element.attrs["aria-label"] ?? element.attrs["data-component"] ?? element.tag.toLowerCase(),
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: {
      x,
      y,
      width: Math.max(1, width),
      height: Math.max(1, height),
      rotation: 0,
    },
    layout,
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100_000, 100_000],
    paint: paintFromStyles(style),
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: SEMANTIC_ROLES[element.tag.toLowerCase()] ?? null,
    ...(ctx.flow ? { ...flowBox(style, stretch), ...flowRadius(style) } : {}),
  };
  if (ctx.flow && isRoot) node.size_mode = ["fixed", "hug"];
  ctx.nodes.push(node);
  ctx.frames += 1;
  const domChildren: ImportedDomTreeNode[] = [];
  const childIds: string[] = [];
  let elementIndex = 0;
  let textIndex = 0;
  const childInherited: Record<string, string> = { ...inherited };
  for (const key of INHERITED_PROPERTIES) {
    if (style[key] !== undefined) childInherited[key] = style[key]!;
  }
  // A line height with a unit is inherited as a length, a plain number as a multiple.
  const lineHeight = childInherited["line-height"];
  if (lineHeight && /(em|%)$/i.test(lineHeight.trim())) {
    const height = lineHeightPx(lineHeight, fontSizeOf(childInherited));
    childInherited["line-height"] = height === null ? "normal" : `${height}px`;
  }
  const side = childInherited["text-align"]?.trim().toLowerCase();
  if (ctx.flow && (side === "center" || side === "right") && !/flex|grid/.test(style.display ?? "")) {
    const inline = element.children.some((child) => child.type === "element" && INLINE_TAGS.has(child.tag.toLowerCase()));
    if (inline) {
      report(ctx, "CSS_VALUE_UNSUPPORTED", element, path, `text-align: ${side} is kept on text layers; the links, buttons and other inline elements of this block stay at its start.`);
    }
  }

  for (const child of element.children) {
    if (child.type === "text") {
      const trimmed = ctx.flow ? flowText(child) : child.text.replace(/\s+/g, " ").trim();
      if (!trimmed) continue;
      textIndex += 1;
      const textPath = `${path}>#text:${textIndex}`;
      const textId = nextNodeId(ctx, "text");
      const fontSize = fontSizeOf(childInherited);
      const paragraph = paragraphFromStyles(childInherited);
      const textNode: Node = {
        id: { value: textId },
        kind: "text",
        name: trimmed.length > 40 ? `${trimmed.slice(0, 37)}...` : trimmed,
        parent_id: { value: id },
        children: [],
        visible: true,
        locked: false,
        geometry: {
          x: 0,
          y: 0,
          width: Math.max(1, width - layout.padding.left - layout.padding.right),
          height: Math.max(16, Math.ceil(paragraph.line_height ?? fontSize * 1.4)),
          rotation: 0,
        },
        layout: { kind: "none" },
        size_mode: ["fixed", "fixed"],
        min: [0, 0],
        max: [100_000, 100_000],
        paint: { kind: "none" },
        asset_ref: null,
        component_ref: null,
        overrides: {},
        semantic_role: null,
        text: { characters: trimmed, font_size: fontSize, font_id: fontIdOf(childInherited), ...paragraph },
        // Bare text of a hugging frame (a button) hugs too, or neither would have a size.
        ...(ctx.flow ? { ...flowBox({}, childStretch && (isRoot || stretch || node.size_mode[0] === "fixed")), paint: textPaint(childInherited) } : {}),
      };
      ctx.nodes.push(textNode);
      ctx.textLayers += 1;
      ctx.sourceMap.push({
        node_id: textId,
        role: "text",
        source: {
          page: ctx.pageName,
          dom_path: textPath,
          tag: "#text",
          id: null,
          classes: [],
          component: null,
          aria_label: null,
        },
      });
      childIds.push(textId);
      domChildren.push({
        path: textPath,
        tag: "#text",
        id: null,
        classes: [],
        text: trimmed,
        node_id: textId,
        children: [],
      });
      continue;
    }
    elementIndex += 1;
    const built = walkElement(ctx, child, path, elementIndex, childInherited, childStretch && (isRoot || stretch || node.size_mode[0] === "fixed"));
    if (!built) continue;
    built.node.parent_id = { value: id };
    childIds.push(built.node.id.value);
    domChildren.push(built.dom);
  }

  node.children = childIds.map((value) => ({ value }));
  ctx.sourceMap.push({
    node_id: id,
    role: "frame",
    source: {
      page: ctx.pageName,
      dom_path: path,
      tag: element.tag.toLowerCase(),
      id: element.attrs.id ?? null,
      classes: classesOf(element),
      component: element.attrs["data-component"] ?? null,
      aria_label: element.attrs["aria-label"] ?? null,
    },
  });
  const dom: ImportedDomTreeNode = {
    path,
    tag: element.tag.toLowerCase(),
    id: element.attrs.id ?? null,
    classes: classesOf(element),
    text: null,
    node_id: id,
    children: domChildren,
  };
  return { node, dom };
}

function walkElement(
  ctx: BuildContext,
  element: HtmlElement,
  parentPath: string,
  index: number,
  inherited: Record<string, string>,
  stretch: boolean,
): { node: Node; dom: ImportedDomTreeNode } | null {
  const tag = element.tag.toLowerCase();
  const path = `${parentPath}>${domPathSegment(element, index)}`;

  // Styles are read before; <br> and <link> draw nothing of their own.
  if (ctx.flow && /^(br|style|link|meta)$/.test(tag)) return null;
  if (UNSUPPORTED_TAGS.has(tag)) {
    const code = missingCodeForTag(tag);
    ctx.missing.push({
      code,
      dom_path: path,
      tag,
      message: missingMessageForTag(tag),
    });
    const external = externalReference(element);
    if (external) {
      ctx.missing.push({
        code: "EXTERNAL_ASSET_UNSUPPORTED",
        dom_path: path,
        tag,
        message: `External asset reference is not fetched: ${external}`,
      });
    }
    return null;
  }

  const external = externalReference(element);
  if (external) {
    ctx.missing.push({
      code: "EXTERNAL_ASSET_UNSUPPORTED",
      dom_path: path,
      tag,
      message: `External asset reference is not fetched: ${external}`,
    });
  }

  const rawStyle = ctx.flow ? flowStyle(ctx.flow, element, inherited) : styleForElement(element, ctx.rules, ctx.viewportWidth);
  if (ctx.flow) {
    if (rawStyle.display === "none") {
      report(ctx, "CSS_VALUE_UNSUPPORTED", element, path, "The element is hidden at this width (display: none) and was skipped.");
      return null;
    }
    const fontSize = fontSizeOf({ ...inherited, ...rawStyle });
    reportIgnoredValues(rawStyle, (message) => report(ctx, "CSS_VALUE_UNSUPPORTED", element, path, message), fontSize);
  }
  const style: Record<string, string> = { ...rawStyle };
  for (const key of INHERITED_PROPERTIES) {
    if (style[key] === undefined && inherited[key] !== undefined) style[key] = inherited[key]!;
  }
  const elementChildren = hasElementChildren(element);
  const text = collectText(element);
  const isKnownTag = CONTAINER_TAGS.has(tag) || TEXT_TAGS.has(tag);
  if (!isKnownTag) {
    ctx.missing.push({
      code: "UNSUPPORTED_TAG",
      dom_path: path,
      tag,
      message: missingMessageForTag(tag),
    });
    return null;
  }
  if (ctx.flow) {
    const boxed = paintFromStyles(style).kind === "solid" || pxList(style.padding).some((value) => value > 0) || ["flex", "grid"].includes(style.display ?? "");
    // An inline element is as wide as its text, also in a block.
    const wide = stretch && (!INLINE_TAGS.has(tag) || /^(block|flex|grid)$/.test(style.display ?? ""));
    if (TEXT_TAGS.has(tag) && !boxed && flowText(element) && isInlineOnly(element)) {
      if (elementChildren) report(ctx, "INLINE_FORMATTING_FLATTENED", element, path, "Links and formatting inside the text are one text layer; their own style is not kept.");
      return buildTextNode(ctx, element, path, style, inherited, wide);
    }
    return buildFrameNode(ctx, element, path, style, inherited, false, wide);
  }
  if (!elementChildren && text.trim().length > 0) {
    return buildTextNode(ctx, element, path, style, inherited, stretch);
  }
  return buildFrameNode(ctx, element, path, style, inherited, false);
}

function collectCssMissing(rules: CssRule[], missing: CodeImportMissingEntry[], flow: boolean): void {
  const seen = new Set<string>();
  for (const rule of rules) {
    for (const declaration of rule.declarations) {
      if (declaration.property.startsWith("--")) continue;
      if (SUPPORTED_CSS_PROPERTIES.has(declaration.property)) {
        const { property, value } = declaration;
        if (!flow && (property === "text-align" || property === "line-height") && !isParagraphValue(property, value, 16)) {
          missing.push({ code: "CSS_VALUE_UNSUPPORTED", dom_path: null, tag: null, message: `${property}: ${value} is not imported.` });
        }
        continue;
      }
      if (seen.has(declaration.property)) continue;
      seen.add(declaration.property);
      missing.push({
        code: "CSS_PROPERTY_UNSUPPORTED",
        dom_path: null,
        tag: null,
        message: `CSS property "${declaration.property}" is not imported; static layout keeps supported spacing and text properties only.`,
      });
    }
  }
}

function documentTreeNode(nodes: Map<string, Node>, node: Node): ImportedDocumentTreeNode {
  const layout = node.layout;
  const padding =
    layout.kind === "none"
      ? null
      : Math.max(layout.padding.top, layout.padding.right, layout.padding.bottom, layout.padding.left);
  return {
    node_id: node.id.value,
    kind: node.kind,
    name: node.name,
    text: node.text && "characters" in node.text ? String(node.text.characters) : null,
    layout: layout.kind,
    gap: layout.kind === "none" ? null : layout.gap,
    padding,
    children: node.children
      .map((childId) => nodes.get(childId.value))
      .filter((child): child is Node => child !== undefined)
      .map((child) => documentTreeNode(nodes, child)),
  };
}

function findBody(htmlNodes: HtmlNode[]): HtmlElement | null {
  for (const node of htmlNodes) {
    if (node.type !== "element") continue;
    if (node.tag.toLowerCase() === "body") return node;
    const nested = findBody(node.children);
    if (nested) return nested;
  }
  return null;
}

function findHtml(htmlNodes: HtmlNode[]): HtmlElement | null {
  for (const node of htmlNodes) {
    if (node.type === "element" && node.tag.toLowerCase() === "html") return node;
  }
  return null;
}

/**
 * Import an allowed local HTML/CSS page into editable layers with a source
 * map and a missing-feature report. Static only: scripts are never executed.
 */
export function importCodePage(
  input: CodePageImportInput,
  options: CodePageImportOptions = {},
): CodePageImportResult {
  if (!input.page_name.trim()) {
    throw new Error("Code page import requires a non-empty page_name.");
  }
  const viewportWidth = options.viewport_width ?? input.viewport_width ?? 1024;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    throw new Error("Viewport width must be a finite positive number.");
  }
  const parsedCss = parseCss(input.css ?? "");
  const missing: CodeImportMissingEntry[] = [];
  for (const diagnostic of parsedCss.diagnostics) {
    if (diagnostic.code === "CSS_AT_RULE_UNSUPPORTED" || diagnostic.code === "UNSUPPORTED_AT_RULE" || diagnostic.code === "INVALID_DECLARATION") {
      missing.push({
        code: "CSS_PROPERTY_UNSUPPORTED",
        dom_path: null,
        tag: null,
        message: diagnostic.message,
      });
    }
  }
  collectCssMissing(parsedCss.rules, missing, options.flow === true);
  const htmlNodes = parseHtml(input.html, { keepSpaces: options.flow === true });
  const htmlElement = findHtml(htmlNodes);
  const bodyElement = findBody(htmlNodes);
  const lowerHtml = input.html.toLowerCase();
  if (/data-reactroot|ng-version|data-v-[a-z0-9]+\b/i.test(input.html)) {
    missing.push({
      code: "JS_FRAMEWORK_UNSUPPORTED",
      dom_path: null,
      tag: null,
      message: "Framework-managed markup detected; runtime state is not extracted.",
    });
  }
  const hasExternalUrl = /(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(input.html);

  const htmlPath = htmlElement ? `${domPathSegment(htmlElement, 1)}` : "html:1";
  const bodyPath = bodyElement ? `${htmlPath}>${domPathSegment(bodyElement, 1)}` : `${htmlPath}>body:1`;
  const ctx: BuildContext = {
    pageName: input.page_name,
    rules: parsedCss.rules,
    viewportWidth,
    nodes: [],
    sourceMap: [],
    missing,
    counter: 0,
    frames: 0,
    textLayers: 0,
    flow: options.flow ? flowSheet(htmlNodes, parsedCss, viewportWidth, (message) => missing.push({ code: "CSS_RULE_UNSUPPORTED", dom_path: null, tag: null, message })) : null,
  };

  const bodyStyle = !bodyElement
    ? {}
    : ctx.flow
      ? bodyFlowStyle(ctx.flow, bodyElement)
      : styleForElement(bodyElement, parsedCss.rules, viewportWidth);
  const inherited: Record<string, string> = {};
  for (const key of INHERITED_PROPERTIES) {
    if (bodyStyle[key] !== undefined) inherited[key] = bodyStyle[key]!;
  }
  const rootElement: HtmlElement = bodyElement ?? {
    type: "element",
    tag: "body",
    attrs: {},
    children: htmlElement
      ? htmlElement.children.filter((child) => child.type === "element")
      : htmlNodes.filter((child) => child.type === "element" && child.tag.toLowerCase() !== "html"),
  };
  if (ctx.flow) reportIgnoredValues(bodyStyle, (message) => report(ctx, "CSS_VALUE_UNSUPPORTED", rootElement, bodyPath, message), fontSizeOf(bodyStyle));
  const rootBuilt = buildFrameNode(ctx, rootElement, bodyPath, bodyStyle, inherited, true);
  const rootNode = rootBuilt.node;
  rootNode.parent_id = null;
  if (hasExternalUrl && !missing.some((entry) => entry.code === "EXTERNAL_ASSET_UNSUPPORTED")) {
    missing.push({
      code: "EXTERNAL_ASSET_UNSUPPORTED",
      dom_path: null,
      tag: null,
      message: "Page references an external URL; assets are not fetched.",
    });
  }
  if (lowerHtml.includes("<script") && !missing.some((entry) => entry.code === "SCRIPT_NOT_EXECUTED")) {
    missing.push({
      code: "SCRIPT_NOT_EXECUTED",
      dom_path: null,
      tag: "script",
      message: missingMessageForTag("script"),
    });
  }

  const nodeMap = new Map(ctx.nodes.map((node) => [node.id.value, node]));
  const pageId = `page-${slug(input.page_name)}`;
  const documentId = options.document_id ?? "doc-code-import";
  const projectId = options.project_id ?? "proj-code-import";
  const page: Page = {
    id: { value: pageId },
    name: input.page_name,
    nodes: ctx.nodes,
    ordered_root_ids: [rootNode.id],
  };
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: { value: documentId },
      project_id: { value: projectId },
      title: options.title ?? input.page_name,
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [page],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [],
    components: [],
  };
  const validation = validateStrict(document);
  if (!validation.ok) {
    throw new Error(`Imported code page produced an invalid document: ${validation.error.message}`);
  }

  const missingSummary: Record<string, number> = {};
  for (const entry of ctx.missing) {
    missingSummary[entry.code] = (missingSummary[entry.code] ?? 0) + 1;
  }
  return {
    schema: "layouthero.code-to-project.v1",
    page_name: input.page_name,
    document,
    source_map: ctx.sourceMap,
    report: {
      page: input.page_name,
      viewport_width: viewportWidth,
      dom: rootBuilt.dom,
      document_tree: [documentTreeNode(nodeMap, rootNode)],
      supported: {
        frames: ctx.frames,
        text_layers: ctx.textLayers,
        total_nodes: ctx.nodes.length,
      },
      missing: ctx.missing,
      missing_summary: missingSummary,
      scripts_executed: 0,
      network_requests: 0,
      raster_layers: 0,
      validation: "ok",
    },
  };
}
