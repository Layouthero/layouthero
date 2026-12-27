// C7-03 / M9-02 — authorized synthetic site extraction and adaptation.
// Deterministic static DOM/CSS extraction (no JavaScript execution, no full CSS
// cascade). Private customer adapters stay outside this module.
import type { Document, Node, Paint, Token } from "@layouthero/core";

export interface HtmlElement {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}

export interface HtmlText {
  type: "text";
  text: string;
}

export type HtmlNode = HtmlElement | HtmlText;

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW_TEXT_TAGS = new Set(["script", "style"]);

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    const name = match[1]!.toLowerCase();
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attrs;
}

/** Minimal deterministic HTML tokenizer/parser sufficient for the synthetic fixture. */
export function parseHtml(html: string, options: { keepSpaces?: boolean } = {}): HtmlNode[] {
  const root: HtmlElement = { type: "element", tag: "#document", attrs: {}, children: [] };
  const stack: HtmlElement[] = [root];
  let index = 0;
  const pushText = (text: string): void => {
    const collapsed = text.replace(/\s+/g, " ");
    // keepSpaces: the space in "Hello <b>you</b>" is part of the text.
    const trimmed = options.keepSpaces ? collapsed : collapsed.trim();
    if (trimmed.length > 0) {
      stack[stack.length - 1]!.children.push({ type: "text", text: trimmed });
    }
  };
  while (index < html.length) {
    const nextTag = html.indexOf("<", index);
    if (nextTag === -1) {
      pushText(html.slice(index));
      break;
    }
    if (nextTag > index) pushText(html.slice(index, nextTag));
    if (html.startsWith("<!--", nextTag)) {
      const end = html.indexOf("-->", nextTag + 4);
      index = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<!", nextTag) || html.startsWith("<?", nextTag)) {
      const end = html.indexOf(">", nextTag + 2);
      index = end === -1 ? html.length : end + 1;
      continue;
    }
    const close = html.indexOf(">", nextTag + 1);
    if (close === -1) {
      pushText(html.slice(nextTag));
      break;
    }
    const inner = html.slice(nextTag + 1, close).trim();
    if (inner.startsWith("/")) {
      const tag = inner.slice(1).trim().toLowerCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]!.tag === tag) {
          stack.length = i;
          break;
        }
      }
      index = close + 1;
      continue;
    }
    const selfClosing = inner.endsWith("/");
    const content = selfClosing ? inner.slice(0, -1).trim() : inner;
    const space = content.search(/\s/);
    const tag = (space === -1 ? content : content.slice(0, space)).toLowerCase();
    const attrText = space === -1 ? "" : content.slice(space + 1);
    const element: HtmlElement = { type: "element", tag, attrs: parseAttributes(attrText), children: [] };
    stack[stack.length - 1]!.children.push(element);
    index = close + 1;
    if (RAW_TEXT_TAGS.has(tag)) {
      const endTag = `</${tag}`;
      const end = html.toLowerCase().indexOf(endTag, index);
      if (end === -1) {
        element.children.push({ type: "text", text: html.slice(index) });
        index = html.length;
      } else {
        const text = html.slice(index, end);
        if (text.length > 0) element.children.push({ type: "text", text });
        const gt = html.indexOf(">", end);
        index = gt === -1 ? html.length : gt + 1;
      }
      continue;
    }
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(element);
  }
  return root.children;
}

export interface CssDeclaration {
  property: string;
  value: string;
}

export interface CssRule {
  selectors: string[];
  declarations: CssDeclaration[];
  media: string | null;
}

export interface CssParseResult {
  rules: CssRule[];
  customProperties: Record<string, string>;
  breakpoints: string[];
  diagnostics: Array<{ code: string; message: string }>;
}

function parseDeclarations(block: string): CssDeclaration[] {
  const declarations: CssDeclaration[] = [];
  for (const part of block.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (property.length > 0 && value.length > 0) declarations.push({ property, value });
  }
  // A page writes the prefixed name for Safari before 18; beside the plain one it says nothing more.
  return declarations.some((item) => item.property === "backdrop-filter") ? declarations.filter((item) => item.property !== "-webkit-backdrop-filter") : declarations;
}

export function parseCss(css: string): CssParseResult {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const result: CssParseResult = { rules: [], customProperties: {}, breakpoints: [], diagnostics: [] };
  let index = 0;
  function readBlock(): string {
    const start = index;
    let depth = 1;
    while (index < withoutComments.length && depth > 0) {
      const ch = withoutComments[index];
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      index += 1;
    }
    return withoutComments.slice(start, index - 1);
  }
  while (index < withoutComments.length) {
    const open = withoutComments.indexOf("{", index);
    if (open === -1) break;
    const prelude = withoutComments.slice(index, open).trim();
    index = open + 1;
    const block = readBlock();
    if (prelude.startsWith("@")) {
      const space = prelude.indexOf(" ");
      const atName = (space === -1 ? prelude : prelude.slice(0, space)).toLowerCase();
      if (atName === "@media") {
        const media = prelude.slice(space + 1).trim();
        result.breakpoints.push(media);
        // Parse simple nested rules (one level) for the media block.
        const nested = parseCssBlock(block, media, result);
        void nested;
      } else {
        result.diagnostics.push({
          code: "CSS_AT_RULE_UNSUPPORTED",
          message: `CSS at-rule '${atName}' is not applied by static extraction`,
        });
      }
      continue;
    }
    addRule(prelude, block, null, result);
  }
  return result;
}

function parseCssBlock(block: string, media: string, result: CssParseResult): void {
  let index = 0;
  while (index < block.length) {
    const open = block.indexOf("{", index);
    if (open === -1) break;
    const prelude = block.slice(index, open).trim();
    const close = block.indexOf("}", open + 1);
    if (close === -1) break;
    const body = block.slice(open + 1, close);
    addRule(prelude, body, media, result);
    index = close + 1;
  }
}

function addRule(selectorText: string, block: string, media: string | null, result: CssParseResult): void {
  const selectors = selectorText
    .split(",")
    .map((selector) => selector.trim())
    .filter((selector) => selector.length > 0);
  const declarations = parseDeclarations(block);
  if (selectors.includes(":root")) {
    for (const declaration of declarations) {
      if (declaration.property.startsWith("--")) {
        result.customProperties[declaration.property] = declaration.value;
      }
    }
  }
  result.rules.push({ selectors, declarations, media });
}

export function mediaMatches(media: string | null, viewportWidth: number): boolean {
  if (!media) return true;
  const maxWidth = /max-width\s*:\s*(\d+)px/.exec(media);
  if (maxWidth && viewportWidth > Number(maxWidth[1])) return false;
  const minWidth = /min-width\s*:\s*(\d+)px/.exec(media);
  if (minWidth && viewportWidth < Number(minWidth[1])) return false;
  return true;
}

export function classesOf(element: HtmlElement): string[] {
  return (element.attrs.class ?? "").split(/\s+/).filter((entry) => entry.length > 0);
}

export function matchesSimpleSelector(element: HtmlElement, selector: string): boolean {
  const parts = selector.trim().split(/\s+/);
  const compound = parts[parts.length - 1]!;
  const attrMatches = Array.from(compound.matchAll(/\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g));
  let rest = compound.replace(/\[[^\]]+\]/g, "");
  for (const attrMatch of attrMatches) {
    const name = attrMatch[1]!;
    const expected = attrMatch[2];
    if (!(name in element.attrs)) return false;
    if (expected !== undefined && element.attrs[name] !== expected) return false;
  }
  const idMatch = /#([\w-]+)/.exec(rest);
  if (idMatch) {
    if (element.attrs.id !== idMatch[1]) return false;
    rest = rest.replace(/#[\w-]+/g, "");
  }
  for (const classMatch of rest.matchAll(/\.([\w-]+)/g)) {
    if (!classesOf(element).includes(classMatch[1]!)) return false;
  }
  rest = rest.replace(/\.[\w-]+/g, "").trim();
  if (rest.length > 0 && rest !== "*" && element.tag !== rest.toLowerCase()) return false;
  return true;
}

export function styleForElement(element: HtmlElement, rules: CssRule[], viewportWidth: number): Record<string, string> {
  const style: Record<string, string> = {};
  for (const rule of rules) {
    if (!mediaMatches(rule.media, viewportWidth)) continue;
    if (!rule.selectors.some((selector) => matchesSimpleSelector(element, selector))) continue;
    for (const declaration of rule.declarations) {
      if (!declaration.property.startsWith("--")) style[declaration.property] = declaration.value;
    }
  }
  return style;
}

export function parseCssColor(raw: string): { r: number; g: number; b: number; a: number } | null {
  const value = raw.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
  if (hex) {
    const digits = hex[1]!;
    const expanded = digits.length === 3 ? digits.split("").map((ch) => ch + ch).join("") : digits;
    return {
      r: Number.parseInt(expanded.slice(0, 2), 16),
      g: Number.parseInt(expanded.slice(2, 4), 16),
      b: Number.parseInt(expanded.slice(4, 6), 16),
      a: 255,
    };
  }
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(value);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: 255 };
  }
  return null;
}

function toHexColor(color: { r: number; g: number; b: number }): string {
  const hex = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
}

function pxNumber(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim());
  return match ? Number(match[1]) : null;
}

export function collectText(element: HtmlElement): string {
  const parts: string[] = [];
  for (const child of element.children) {
    if (child.type === "text") parts.push(child.text);
    else parts.push(collectText(child));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export interface SitePageInput {
  name: string;
  html: string;
  css?: string;
}

export interface ExtractedElement {
  page: string;
  path: string;
  tag: string;
  id: string | null;
  classes: string[];
  component: string | null;
  ariaLabel: string | null;
  text: string;
  styles: Record<string, string>;
  box: { x: number; y: number; width: number; height: number } | null;
  backgroundColor: string | null;
}

export interface SiteExtraction {
  schema: "layouthero-site-extraction-v1";
  viewportWidth: number;
  pages: string[];
  elements: ExtractedElement[];
  tokens: {
    colors: string[];
    fontFamilies: string[];
    fontSizes: string[];
    spacing: string[];
    radii: string[];
    breakpoints: string[];
    customProperties: Record<string, string>;
  };
  components: Array<{ name: string; count: number; tags: string[]; pages: string[] }>;
  diagnostics: Array<{ code: string; message: string }>;
}

function pushUnique(list: string[], value: string): void {
  if (value.length > 0 && !list.includes(value)) list.push(value);
}

export function extractSite(pages: SitePageInput[], options: { viewportWidth?: number } = {}): SiteExtraction {
  const viewportWidth = options.viewportWidth ?? 640;
  const extraction: SiteExtraction = {
    schema: "layouthero-site-extraction-v1",
    viewportWidth,
    pages: pages.map((page) => page.name),
    elements: [],
    tokens: {
      colors: [],
      fontFamilies: [],
      fontSizes: [],
      spacing: [],
      radii: [],
      breakpoints: [],
      customProperties: {},
    },
    components: [],
    diagnostics: [],
  };
  const componentMap = new Map<string, { name: string; count: number; tags: Set<string>; pages: Set<string> }>();

  for (const page of pages) {
    const css = page.css ?? "";
    const parsedCss = parseCss(css);
    Object.assign(extraction.tokens.customProperties, parsedCss.customProperties);
    for (const breakpoint of parsedCss.breakpoints) pushUnique(extraction.tokens.breakpoints, breakpoint);
    for (const diagnostic of parsedCss.diagnostics) {
      if (!extraction.diagnostics.some((entry) => entry.code === diagnostic.code && entry.message === diagnostic.message)) {
        extraction.diagnostics.push(diagnostic);
      }
    }
    for (const value of Object.values(parsedCss.customProperties)) {
      const color = parseCssColor(value);
      if (color) pushUnique(extraction.tokens.colors, toHexColor(color));
      const px = pxNumber(value);
      if (px !== null) {
        if (/radius/i.test(Object.keys(parsedCss.customProperties).find((key) => parsedCss.customProperties[key] === value) ?? "")) {
          pushUnique(extraction.tokens.radii, `${px}px`);
        } else {
          pushUnique(extraction.tokens.spacing, `${px}px`);
        }
      }
    }
    for (const rule of parsedCss.rules) {
      for (const declaration of rule.declarations) {
        const color = parseCssColor(declaration.value);
        if (color) pushUnique(extraction.tokens.colors, toHexColor(color));
        if (declaration.property === "font-family") pushUnique(extraction.tokens.fontFamilies, declaration.value);
        if (declaration.property === "font-size") pushUnique(extraction.tokens.fontSizes, declaration.value);
        if (declaration.property === "border-radius") pushUnique(extraction.tokens.radii, declaration.value);
        if (["padding", "margin", "gap"].includes(declaration.property)) {
          for (const pxValue of declaration.value.match(/-?\d+(?:\.\d+)?px/g) ?? []) {
            pushUnique(extraction.tokens.spacing, pxValue);
          }
        }
      }
    }
    const lowerHtml = page.html.toLowerCase();
    if (lowerHtml.includes("<script")) {
      extraction.diagnostics.push({ code: "SCRIPT_NOT_EXECUTED", message: `page '${page.name}' contains scripts; static extraction does not execute them` });
    }
    if (lowerHtml.includes("<iframe")) {
      extraction.diagnostics.push({ code: "IFRAME_UNSUPPORTED", message: `page '${page.name}' contains an iframe; content is not extracted` });
    }
    if (lowerHtml.includes("shadowroot") || lowerHtml.includes("<template")) {
      extraction.diagnostics.push({ code: "SHADOW_DOM_UNSUPPORTED", message: `page '${page.name}' contains Shadow DOM/template content; not extracted` });
    }
    if (/(src|href)\s*=\s*["']https?:\/\//i.test(page.html)) {
      extraction.diagnostics.push({ code: "EXTERNAL_ASSET_UNSUPPORTED", message: `page '${page.name}' references an external URL; assets are not fetched` });
    }
    if (/\s(?:data-reactroot|ng-version|data-v-[a-z0-9]+)\b/i.test(page.html)) {
      extraction.diagnostics.push({ code: "JS_FRAMEWORK_UNSUPPORTED", message: `page '${page.name}' uses framework-managed markup; runtime state is not extracted` });
    }

    const dom = parseHtml(page.html);
    const walk = (node: HtmlNode, parentPath: string, inherited: Record<string, string>): void => {
      if (node.type === "text") return;
      const style = styleForElement(node, parsedCss.rules, viewportWidth);
      const merged: Record<string, string> = { ...inherited };
      for (const key of ["color", "font-family", "font-size"]) {
        if (style[key]) merged[key] = style[key]!;
      }
      for (const key of ["color", "font-family", "font-size"]) {
        if (style[key] === undefined && inherited[key] !== undefined) style[key] = inherited[key]!;
      }
      void merged;
      const path = `${parentPath}>${node.tag}${classesOf(node).map((entry) => `.${entry}`).join("")}`;
      const position = pxNumber(style["left"]);
      const top = pxNumber(style["top"]);
      const width = pxNumber(style["width"]);
      const height = pxNumber(style["height"]);
      const box =
        style.position === "absolute" && position !== null && top !== null && width !== null && height !== null
          ? { x: position, y: top, width, height }
          : null;
      const backgroundRaw = style["background-color"] ?? style["background"] ?? null;
      const backgroundColor = backgroundRaw ? parseCssColor(backgroundRaw) : null;
      const component = node.attrs["data-component"] ?? null;
      if (component) {
        const entry = componentMap.get(component) ?? { name: component, count: 0, tags: new Set<string>(), pages: new Set<string>() };
        entry.count += 1;
        entry.tags.add(node.tag);
        entry.pages.add(page.name);
        componentMap.set(component, entry);
      }
      extraction.elements.push({
        page: page.name,
        path,
        tag: node.tag,
        id: node.attrs.id ?? null,
        classes: classesOf(node),
        component,
        ariaLabel: node.attrs["aria-label"] ?? null,
        text: collectText(node),
        styles: style,
        box,
        backgroundColor: backgroundColor ? toHexColor(backgroundColor) : null,
      });
      for (const child of node.children) walk(child, path, merged);
    };
    for (const node of dom) walk(node, "", {});
  }

  extraction.components = Array.from(componentMap.values())
    .map((entry) => ({
      name: entry.name,
      count: entry.count,
      tags: Array.from(entry.tags).sort(),
      pages: Array.from(entry.pages).sort(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return extraction;
}

export interface BuildAdaptedOptions {
  title?: string;
  pageName?: string;
  height?: number;
}

function parseColorOrNull(hex: string | null): { r: number; g: number; b: number; a: number } | null {
  if (!hex) return null;
  const color = parseCssColor(hex);
  return color ?? null;
}

const SEMANTIC_ROLES: Record<string, string> = {
  header: "header",
  main: "main",
  footer: "footer",
  button: "button",
};

/** Build a LayoutHero document from the supported static extraction subset. */
export function buildAdaptedDocument(extraction: SiteExtraction, options: BuildAdaptedOptions = {}): Document {
  const pageName = options.pageName ?? extraction.pages[0] ?? "index.html";
  const elements = extraction.elements.filter((element) => element.page === pageName && element.box !== null);
  const height = options.height ?? Math.max(480, ...elements.map((element) => (element.box?.y ?? 0) + (element.box?.height ?? 0) + 32));
  const bodyElement = extraction.elements.find((element) => element.page === pageName && element.tag === "body");
  const bodyColor = parseColorOrNull(bodyElement?.backgroundColor ?? null) ?? { r: 255, g: 255, b: 255, a: 255 };

  const colorTokens = new Map<string, { id: string; hex: string }>();
  const tokens: Token[] = [];
  extraction.tokens.colors.forEach((hex, index) => {
    const id = `token-color-${index + 1}`;
    colorTokens.set(hex, { id, hex });
    tokens.push({
      id: { value: id },
      name: `color.${hex.replace("#", "")}`,
      kind: { kind: "color" },
      value: hex,
      alias: null,
    });
  });
  const nodes: Node[] = [];
  const rootChildren: string[] = [];
  elements.forEach((element, index) => {
    const box = element.box;
    if (!box || box.width <= 0 || box.height <= 0) return;
    const background = parseColorOrNull(element.backgroundColor ?? null);
    if (!background) return;
    const id = `adapted-${index + 1}`;
    const token = colorTokens.get(element.backgroundColor!);
    const paint: Paint = { kind: "solid", r: background.r, g: background.g, b: background.b, a: background.a };
    nodes.push({
      id: { value: id },
      kind: "rect",
      name: element.ariaLabel ?? element.component ?? element.tag,
      parent_id: { value: "adapted-root" },
      children: [],
      visible: true,
      locked: false,
      geometry: { x: box.x, y: box.y, width: box.width, height: box.height, rotation: 0 },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [100_000, 100_000],
      paint,
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: SEMANTIC_ROLES[element.tag] ?? null,
      token_bindings: token ? { fill: { value: token.id } } : null,
    });
    rootChildren.push(id);
  });
  const root: Node = {
    id: { value: "adapted-root" },
    kind: "frame",
    name: options.title ?? "Adapted synthetic site",
    parent_id: null,
    children: rootChildren.map((value) => ({ value })),
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: extraction.viewportWidth, height, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100_000, 100_000],
    paint: { kind: "solid", r: bodyColor.r, g: bodyColor.g, b: bodyColor.b, a: bodyColor.a },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };

  return {
    manifest: {
      format_version: 1,
      document_id: { value: "doc-adapted-site" },
      project_id: { value: "proj-adapted-site" },
      title: options.title ?? "Adapted synthetic site",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [
        {
          id: { value: "page-adapted" },
          name: "Adapted page",
          nodes: [root, ...nodes],
          ordered_root_ids: [{ value: "adapted-root" }],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens,
    components: [],
  };
}

export interface PixelDiffOptions {
  channelTolerance?: number;
  maxDiffPct?: number;
}

export interface PixelDiffResult {
  width: number;
  height: number;
  totalPixels: number;
  diffPixels: number;
  diffPct: number;
  maxChannelDelta: number;
  channelTolerance: number;
  maxDiffPct: number;
  withinTolerance: boolean;
}

export function compareRgba(
  reference: Uint8Array,
  candidate: Uint8Array,
  width: number,
  height: number,
  options: PixelDiffOptions = {},
): PixelDiffResult {
  const channelTolerance = options.channelTolerance ?? 16;
  const maxDiffPct = options.maxDiffPct ?? 0.5;
  const expectedLength = width * height * 4;
  if (reference.length !== expectedLength || candidate.length !== expectedLength) {
    throw new Error(`RGBA buffers must have length ${expectedLength}`);
  }
  let diffPixels = 0;
  let maxChannelDelta = 0;
  for (let offset = 0; offset < expectedLength; offset += 4) {
    let pixelDiffers = false;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs(reference[offset + channel]! - candidate[offset + channel]!);
      if (delta > maxChannelDelta) maxChannelDelta = delta;
      if (delta > channelTolerance) pixelDiffers = true;
    }
    if (pixelDiffers) diffPixels += 1;
  }
  const totalPixels = width * height;
  const diffPct = totalPixels === 0 ? 0 : (diffPixels / totalPixels) * 100;
  return {
    width,
    height,
    totalPixels,
    diffPixels,
    diffPct,
    maxChannelDelta,
    channelTolerance,
    maxDiffPct,
    withinTolerance: diffPct <= maxDiffPct,
  };
}

// --- M9-02.01 authorization boundary and spacing-change report --------------

export interface SiteAuthorizationResult {
  ok: boolean;
  code?: "INVALID_URL" | "OUTSIDE_CONSENT" | "UNSUPPORTED_SCHEME";
  origin?: string;
  reason?: string;
}

/** Only origins explicitly present in the consent allow-list may be inspected. */
export function authorizeSiteUrl(url: string, allowedOrigins: string[]): SiteAuthorizationResult {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, code: "INVALID_URL", reason: `url '${url}' is not valid` };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, code: "UNSUPPORTED_SCHEME", origin: parsed.origin, reason: `scheme '${parsed.protocol}' is not allowed` };
  }
  const origin = parsed.origin.toLowerCase();
  const allowed = allowedOrigins.map((entry) => entry.trim().toLowerCase());
  if (!allowed.includes(origin)) {
    return {
      ok: false,
      code: "OUTSIDE_CONSENT",
      origin,
      reason: `origin '${origin}' is not in the authorized allow-list`,
    };
  }
  return { ok: true, origin };
}

const SPACING_PROPERTIES = [
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "gap",
  "row-gap",
  "column-gap",
] as const;

function firstPx(value: string | undefined): number | null {
  if (value === undefined) return null;
  const match = /-?\d+(?:\.\d+)?px/.exec(value);
  return match ? Number.parseFloat(match[0]) : null;
}

export interface SiteSpacingChange {
  page: string;
  path: string;
  tag: string;
  component: string | null;
  viewportWidth: number;
  property: string;
  before: string;
  after: string;
  deltaPx: number;
  elementWidth: number | null;
}

export interface SiteSpacingComparison {
  schema: "layouthero-site-spacing-diff-v1";
  viewportWidth: number;
  beforeViewportWidth: number;
  afterViewportWidth: number;
  changes: SiteSpacingChange[];
  totalChanges: number;
}

/** Compare two extractions of the same authorized page and report spacing differences. */
export function compareSiteSpacing(before: SiteExtraction, after: SiteExtraction): SiteSpacingComparison {
  const changes: SiteSpacingChange[] = [];
  for (const beforeElement of before.elements) {
    const afterElement = after.elements.find(
      (candidate) => candidate.page === beforeElement.page && candidate.path === beforeElement.path,
    );
    if (!afterElement) continue;
    for (const property of SPACING_PROPERTIES) {
      const beforeValue = beforeElement.styles[property];
      const afterValue = afterElement.styles[property];
      if (beforeValue === undefined && afterValue === undefined) continue;
      if (beforeValue === afterValue) continue;
      const beforePx = firstPx(beforeValue);
      const afterPx = firstPx(afterValue);
      if (beforeValue === undefined && afterValue === undefined) continue;
      changes.push({
        page: beforeElement.page,
        path: beforeElement.path,
        tag: beforeElement.tag,
        component: beforeElement.component,
        viewportWidth: after.viewportWidth,
        property,
        before: beforeValue ?? "(none)",
        after: afterValue ?? "(none)",
        deltaPx: beforePx !== null && afterPx !== null ? afterPx - beforePx : 0,
        elementWidth: afterElement.box?.width ?? beforeElement.box?.width ?? null,
      });
    }
  }
  return {
    schema: "layouthero-site-spacing-diff-v1",
    viewportWidth: after.viewportWidth,
    beforeViewportWidth: before.viewportWidth,
    afterViewportWidth: after.viewportWidth,
    changes,
    totalChanges: changes.length,
  };
}
