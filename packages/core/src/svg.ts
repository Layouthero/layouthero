// SVG sanitization — M2-02.
// Strips executable constructs from SVG markup and returns explicit diagnostics.
// Implemented with string/regex operations only (no DOMParser) so it runs in
// Node and browser alike.

import { isUnsafeUri, type SanitizeDiagnostic, type SanitizedSvg } from "./types";
import {
  SVG_LIMITS,
  SVG_PARSE_BUDGET_MS,
  budgetExceeded,
  type ParserBudget,
  type SvgLimits,
} from "./parserLimits";

export interface SvgSanitizeOptions {
  limits?: Partial<SvgLimits>;
  budget?: ParserBudget;
}

const ATTR_URI_TARGETS = new Set(["href", "xlink:href", "src"]);

const DOCTYPE_RE = /<!DOCTYPE[^>]*>/gi;
/** An entity with a plain value, as drawing programs name their namespaces: `<!ENTITY ns_svg "http://www.w3.org/2000/svg">`. */
const PLAIN_ENTITY_RE = /<!ENTITY\s+([A-Za-z_][\w.-]*)\s+(?:"([^"&<%]*)"|'([^'&<%]*)')\s*>/g;
/** An attribute whose whole value is one entity. */
const ENTITY_VALUE_RE = /=\s*(["'])&([A-Za-z_][\w.-]*);\1/g;
const MAX_ENTITIES = 64;
const MAX_ENTITY_LENGTH = 512;
/** The only entity an imported file may declare: the address of a namespace. */
const NAMESPACE_RE = /^https?:\/\/[^\s"'<>]+$/;
/** What Illustrator leaves for itself beside the drawing: a foreignObject that holds only a reference to its own data. */
const ILLUSTRATOR_REFERENCE_RE =
  /<foreignObject\b(?=[^<>]*\srequiredExtensions\s*=\s*["']http:\/\/ns\.adobe\.com\/AdobeIllustrator\/10\.0\/["'])[^<>]*>\s*<i:((?:ai)?pgfRef)\b[^<>]*(?:\/>|>\s*<\/i:\1>)\s*<\/foreignObject>/g;
const ENTITY_RE = /<!ENTITY\b[^>]*>/gi;
// A name may stand with any prefix: `<s:script xmlns:s="http://www.w3.org/2000/svg">` is a script as well.
const SCRIPT_RE = /<((?:[^\s<>\/:]+:)?script)\b[^>]*>([\s\S]*?)<\/\1\s*>|<(?:[^\s<>\/:]+:)?script\b[^>]*\s*\/>/gi;
const FOREIGNOBJECT_RE =
  /<((?:[^\s<>\/:]+:)?foreignobject)\b[^>]*>([\s\S]*?)<\/\1\s*>|<(?:[^\s<>\/:]+:)?foreignobject\b[^>]*\s*\/>/gi;
/** Nothing of this may be left in what the sanitizer gives back. */
const ACTIVE_RE = /<(?:[^\s<>\/:]+:)?(?:script|foreignobject)\b|<!(?:DOCTYPE|ENTITY)\b/i;
/** Elements of a web page that run or load something, wherever they stand; the names alone mean nothing in a drawing. */
const HTML_ACTIVE_RE =
  /<(?:[^\s<>\/:]+:)?(?:iframe|frame|object|embed|applet|base|link|meta|img|video|audio|source|track|input|button|form)\b/i;
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const FIRST_TAG_RE = /<([a-zA-Z][a-zA-Z0-9]*)\b/;
const ON_ATTR_RE = /\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>\/]+)/gi;
const STYLE_ATTR_RE = /\s+style\s*=\s*(?:"[^"]*"|'[^']*')/gi;
const UNSAFE_URL_RE = /url\s*\(\s*['"]?(javascript|data|vbscript|file):[^)]*\)/gi;

/**
 * Where the DOCTYPE that starts at `from` ends, with the list in square brackets it may hold: a `>` or a quote in a
 * comment, an instruction or a value of that list does not end it. -1 when it does not end.
 */
export function doctypeEnd(text: string, from: number): number {
  let inList = false;
  for (let at = from + 2; at < text.length; at += 1) {
    const sign = text[at]!;
    const skipTo = text.startsWith("<!--", at) ? "-->" : text.startsWith("<?", at) ? "?>" : sign === '"' || sign === "'" ? sign : null;
    if (skipTo) {
      const end = text.indexOf(skipTo, at + (skipTo === "-->" ? 4 : skipTo === "?>" ? 2 : 1));
      if (end < 0) return -1;
      at = end + skipTo.length - 1;
    } else if (sign === "[") inList = true;
    else if (sign === "]") inList = false;
    else if (sign === ">" && !inList) return at + 1;
  }
  return -1;
}

/**
 * The file without its DOCTYPE. Attributes that name one of its plain entities get the value; nothing else is expanded.
 * `namespacesOnly`: every entity of the file is the address of a namespace and has its value now, so none is left.
 */
function withoutDoctype(input: string): { svg: string; namespacesOnly: boolean } {
  const from = input.search(/<!DOCTYPE/i);
  const end = from < 0 ? -1 : doctypeEnd(input, from);
  if (end < 0) return { svg: input, namespacesOnly: false };
  const values = new Map<string, string>();
  for (const [, name, double, single] of input.slice(from, end).matchAll(PLAIN_ENTITY_RE)) {
    const value = double ?? single ?? "";
    if (values.size < MAX_ENTITIES && value.length <= MAX_ENTITY_LENGTH && !values.has(name!)) values.set(name!, value);
  }
  const rest = input.slice(0, from) + input.slice(end);
  if (values.size === 0) return { svg: rest, namespacesOnly: false };
  const svg = rest.replace(ENTITY_VALUE_RE, (whole, quote: string, name: string) => {
    const value = values.get(name);
    return value === undefined || value.includes(quote) ? whole : `=${quote}${value}${quote}`;
  });
  const declared = input.match(/<!ENTITY/gi)?.length ?? 0;
  const namespacesOnly =
    declared === values.size &&
    [...values.values()].every((value) => NAMESPACE_RE.test(value)) &&
    ![...svg.matchAll(/&([A-Za-z_][\w.-]*);/g)].some(([, name]) => values.has(name!));
  return { svg, namespacesOnly };
}

function attrName(match: string): string {
  const trimmed = match.trim();
  const eq = trimmed.indexOf("=");
  return eq === -1 ? trimmed : trimmed.slice(0, eq);
}

function attrValue(match: string): string {
  const eq = match.indexOf("=");
  if (eq === -1) return "";
  return match.slice(eq + 1).replace(/^["']|["']$/g, "").trim();
}

function stripUnsafeUriAttributes(svg: string, target: string): {
  svg: string;
  stripped: string[];
} {
  const stripped: string[] = [];
  const regex = new RegExp(`\\s+${target}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>\\/]+)`, "gi");
  const cleaned = svg.replace(regex, (match) => {
    const value = attrValue(match);
    if (isUnsafeUri(value)) {
      stripped.push(value);
      return "";
    }
    return match;
  });
  return { svg: cleaned, stripped };
}

// D12: an imported SVG must never cause a network request. Only same-document
// "#fragment" references survive; every other reference is removed and reported.
const START_TAG_RE = /<[^\s<>\/!?](?:"[^"]*"|'[^']*'|[^>"'])*>/g;
const TAG_ATTR_RE = /(\s+)([^\s=\/>"']+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?/g;
const STYLE_ELEMENT_RE = /(<((?:[^\s<>\/:]+:)?style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi;
const XML_STYLESHEET_RE = /<\?xml-stylesheet\b[\s\S]*?\?>/gi;
const CSS_URL_RE = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi;
const CSS_NET_FN_RE = /(?:image-set|-webkit-image-set|src|image)\s*\([^)]*\)/gi;
const CSS_IMPORT_RE = /@import\b[^;{}]*;?/gi;
const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, dec, name) => {
    if (hex !== undefined || dec !== undefined) {
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(dec, 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return NAMED_ENTITIES[String(name).toLowerCase()] ?? match;
  });
}

function unescapeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-f]{1,6})\s?|\\([\s\S])/gi, (_m, hex, ch) =>
      hex !== undefined ? String.fromCodePoint(Math.min(parseInt(hex, 16) || 0xfffd, 0x10ffff)) : ch,
    );
}

function isFragmentRef(value: string): boolean {
  return value.trim().startsWith("#");
}

/** Remove external url()/@import from CSS text. `blocked` lists what was removed. */
function sanitizeCssText(css: string): { css: string; blocked: string[]; hadEscapes: boolean } {
  const decoded = decodeEntities(css);
  const normalized = unescapeCss(decoded);
  const blocked: string[] = [];
  let out = normalized.replace(CSS_IMPORT_RE, (m) => {
    blocked.push(m.trim());
    return "";
  });
  out = out.replace(CSS_URL_RE, (m, a, b, c) => {
    const target = String(a ?? b ?? c ?? "");
    if (isFragmentRef(target)) return m;
    blocked.push(target.trim() || m);
    return "none";
  });
  out = out.replace(CSS_NET_FN_RE, (m) => {
    blocked.push(m);
    return "none";
  });
  return { css: out, blocked, hadEscapes: normalized !== css };
}

/** The file without what a reader takes as plain text: comments, CDATA and instructions. */
function markupOf(svg: string): string {
  const opens = /<!--|<!\[CDATA\[|<\?/g;
  let out = "";
  let at = 0;
  for (let found = opens.exec(svg); found; found = opens.exec(svg)) {
    const close = found[0] === "<!--" ? "-->" : found[0] === "<?" ? "?>" : "]]>";
    const end = svg.indexOf(close, found.index + found[0].length);
    if (end < 0) break;
    out += svg.slice(at, found.index);
    at = end + close.length;
    opens.lastIndex = at;
  }
  return out + svg.slice(at);
}

/** Whether anything is left that runs. What was taken out may have joined its neighbours into a new element. */
function hasActiveContent(svg: string): boolean {
  const markup = markupOf(svg);
  return ACTIVE_RE.test(markup) || (HTML_ACTIVE_RE.test(markup) && decodeEntities(markup).includes(HTML_NAMESPACE));
}

function stripExternalReferences(input: string, diagnostics: SanitizeDiagnostic[]): string {
  const report = (what: string, location: string) =>
    diagnostics.push({
      message: `Stripped external reference ${what}; imported SVG may not load anything from outside the file.`,
      severity: "stripped",
      location,
    });

  let svg = input.replace(XML_STYLESHEET_RE, () => {
    report("<?xml-stylesheet?>", "xml-stylesheet");
    return "";
  });

  svg = svg.replace(STYLE_ELEMENT_RE, (_m, open: string, _name: string, body: string, close: string) => {
    const result = sanitizeCssText(body);
    if (result.blocked.length === 0) return _m;
    for (const target of result.blocked) report(`"${target}" in <style>`, "style");
    // Escapes/entities could hide more than the scan saw: drop the whole sheet then.
    return `${open}${result.hadEscapes ? "" : result.css}${close}`;
  });

  svg = svg.replace(START_TAG_RE, (tag) => {
    const lowerTag = decodeEntities(tag).toLowerCase();
    const animatesHref = /\battributename\s*=\s*["']?\s*(?:[^\s"':]+:)?href\b/.test(lowerTag);
    return tag.replace(TAG_ATTR_RE, (attr, _ws, rawName: string, assignment?: string) => {
      const name = rawName.toLowerCase();
      if (assignment === undefined) return attr;
      const raw = assignment.replace(/^\s*=\s*/, "").replace(/^(["'])([\s\S]*)\1$/, "$2");
      const value = decodeEntities(raw);
      if (name === "xml:base") {
        report(`xml:base="${raw}"`, name);
        return "";
      }
      // Any prefix can stand for the vocabulary of links.
      if (name === "href" || name.endsWith(":href") || name === "src") {
        if (isFragmentRef(raw)) return attr;
        report(`${name}="${raw}"`, name);
        return "";
      }
      if (animatesHref && (name === "to" || name === "from" || name === "by" || name === "values")) {
        if (value.split(";").every((part) => isFragmentRef(part))) return attr;
        report(`${name}="${raw}" (animated href)`, name);
        return "";
      }
      if (/url\s*\(|@import|\\|image-set/i.test(value)) {
        const result = sanitizeCssText(value);
        if (result.blocked.length === 0) return attr;
        for (const target of result.blocked) report(`"${target}" in ${name}`, name);
        if (name === "style" && !result.hadEscapes && !/&/.test(raw) && !/["'<>]/.test(result.css)) {
          return result.css.trim() === "" ? "" : `${_ws}style="${result.css}"`;
        }
        return "";
      }
      return attr;
    });
  });
  return svg;
}

export function sanitizeSvg(input: string, options?: SvgSanitizeOptions): SanitizedSvg {
  const limits: SvgLimits = { ...SVG_LIMITS, ...options?.limits };
  const startedAt = (options?.budget?.now ?? (() => performance.now()))();
  const diagnostics: SanitizeDiagnostic[] = [];
  let svg = input;

  // SE09: size cap before any processing.
  const byteLength = new TextEncoder().encode(input).byteLength;
  if (byteLength > limits.maxBytes) {
    diagnostics.push({
      message: `SVG exceeds maximum size (${byteLength} bytes).`,
      severity: "unsupported",
      location: "root",
    });
    return { svg: "", diagnostics };
  }

  // SE09: nesting depth and element count caps, scanned on the original markup.
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g;
  let depth = 0;
  let maxDepth = 0;
  let elements = 0;
  let tags = 0;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(input)) !== null) {
    tags += 1;
    if (tags % 256 === 0 && budgetExceeded(options?.budget, SVG_PARSE_BUDGET_MS, startedAt)) {
      diagnostics.push({
        message: "SVG parse exceeded the time budget.",
        severity: "unsupported",
        location: "root",
      });
      return { svg: "", diagnostics };
    }
    const closing = tagMatch[1] === "/";
    const selfClosing = tagMatch[3] === "/";
    if (closing) {
      if (depth > 0) depth -= 1;
      continue;
    }
    elements += 1;
    if (elements > limits.maxElements) {
      diagnostics.push({
        message: `SVG exceeds maximum element count (${elements}).`,
        severity: "unsupported",
        location: "root",
      });
      return { svg: "", diagnostics };
    }
    if (!selfClosing) {
      depth += 1;
      if (depth > maxDepth) maxDepth = depth;
      if (maxDepth > limits.maxDepth) {
        diagnostics.push({
          message: `SVG exceeds maximum nesting depth (${maxDepth}).`,
          severity: "unsupported",
          location: "root",
        });
        return { svg: "", diagnostics };
      }
    }
  }

  // Detect prolog risks on the original input before any stripping.
  const hadDoctype = DOCTYPE_RE.test(input);
  const hadEntity = ENTITY_RE.test(input);
  let namespacesOnly = false;

  // Strip DOCTYPE declarations (external entity risk).
  if (hadDoctype) {
    diagnostics.push({
      message: "Stripped DOCTYPE declaration (external entity risk).",
      severity: "stripped",
      location: "prolog",
    });
    const read = withoutDoctype(svg);
    namespacesOnly = read.namespacesOnly;
    svg = read.svg.replace(DOCTYPE_RE, "");
    if (svg.length > limits.maxBytes) {
      diagnostics.push({ message: `SVG exceeds maximum size (${svg.length} bytes).`, severity: "unsupported", location: "root" });
      return { svg: "", diagnostics };
    }
  }

  // Strip ENTITY declarations (external entity risk).
  if (hadEntity) {
    diagnostics.push({
      message: namespacesOnly
        ? "Put the namespaces of the ENTITY list into the file and removed the list."
        : "Stripped ENTITY declaration (external entity risk).",
      severity: "stripped",
      location: "prolog",
    });
    svg = svg.replace(ENTITY_RE, "");
  }

  // Root element must be <svg>. Locate the first element tag (prolog text may
  // remain after declaration stripping, so do not anchor at the string start).
  const rootMatch = FIRST_TAG_RE.exec(svg);
  if (!rootMatch || rootMatch[1].toLowerCase() !== "svg") {
    diagnostics.push({
      message: "Root element is not <svg>; document rejected.",
      severity: "unsupported",
      location: "root",
    });
    return { svg: "", diagnostics };
  }

  // Illustrator's reference to its own data shows nothing and is no foreign content. It goes before the checks:
  // taken out later, it could join the two halves of a name into an element that was not looked for any more.
  svg = svg.replace(ILLUSTRATOR_REFERENCE_RE, "");

  // Strip <script> elements (with their content).
  svg = svg.replace(SCRIPT_RE, () => {
    diagnostics.push({
      message: "Stripped <script> element (executable content).",
      severity: "stripped",
      location: "script",
    });
    return "";
  });

  // Strip <foreignObject> elements (with their content).
  svg = svg.replace(FOREIGNOBJECT_RE, () => {
    diagnostics.push({
      message: "Stripped <foreignobject> element (unsafe external reference).",
      severity: "stripped",
      location: "foreignobject",
    });
    return "";
  });

  // Strip on* event handler attributes.
  svg = svg.replace(ON_ATTR_RE, (match) => {
    diagnostics.push({
      message: `Stripped event handler attribute "${attrName(match)}".`,
      severity: "stripped",
      location: `on*`,
    });
    return "";
  });

  // Strip unsafe URIs from href / xlink:href / src attributes.
  for (const target of ATTR_URI_TARGETS) {
    const { svg: cleaned, stripped } = stripUnsafeUriAttributes(svg, target);
    svg = cleaned;
    for (const value of stripped) {
      diagnostics.push({
        message: `Stripped unsafe URI attribute "${target}"="${value}".`,
        severity: "stripped",
        location: target,
      });
    }
  }

  // Strip unsafe url() references from style attributes.
  svg = svg.replace(STYLE_ATTR_RE, (match) => {
    const cleaned = match.replace(UNSAFE_URL_RE, "");
    if (cleaned !== match) {
      diagnostics.push({
        message: "Stripped unsafe url() references in style attribute.",
        severity: "stripped",
        location: "style",
      });
    }
    if (cleaned === ' style=""' || cleaned === " style=''") {
      return "";
    }
    return cleaned;
  });

  svg = stripExternalReferences(svg, diagnostics);

  if (hasActiveContent(svg)) {
    diagnostics.push({ message: "SVG holds active content that cannot be taken out safely.", severity: "unsupported", location: "root" });
    return { svg: "", diagnostics };
  }

  return { svg, diagnostics };
}
/**
 * M2-02.01: why a user's SVG file must be refused, or null. Anything the sanitizer had to remove
 * is executable or reaches outside the file. Accepted is what common editors write: a DOCTYPE, also with
 * a list that only names namespaces, and Illustrator's reference to its own data.
 */
export function svgImportRejection(result: SanitizedSvg): string | null {
  const refused = result.diagnostics.find(
    (d) => d.severity === "unsupported" || (d.severity === "stripped" && d.location !== "prolog"),
  );
  if (refused) return refused.message;
  const entity = result.diagnostics.find((d) => d.message.startsWith("Stripped ENTITY"));
  if (entity) return entity.message;
  return result.svg ? null : "SVG was rejected.";
}
