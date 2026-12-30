// 0.5.2: values in your units. Pure helpers for the code view only. A colour
// (r, g, b, alpha of the design) in seven ways, and a length in px in the
// units a reader uses. The choice is a browser preference, never a document
// field, and nothing here touches a download: `buildExportBundle` does not
// import this file. Numbers round as the export rounds them (four places),
// with no `-0` and no long float tails.
import { formatColor, parseColor } from "./colorSpaces.ts";

export type CodeColorFormat = "hex" | "rgb" | "hsl" | "oklch" | "swiftui" | "android" | "flutter";
export type CodeLengthUnit = "px" | "rem" | "pt" | "dp";
export type DesignScale = 1 | 2 | 3;

export interface CodeUnitsPreference {
  color: CodeColorFormat;
  unit: CodeLengthUnit;
  scale: DesignScale;
}

export const CODE_COLOR_FORMATS: readonly CodeColorFormat[] = ["hex", "rgb", "hsl", "oklch", "swiftui", "android", "flutter"];

/** The name a reader meets in the choice, in every language. */
export const codeColorLabel = (format: CodeColorFormat): string =>
  ({ hex: "HEX", rgb: "RGB", hsl: "HSL", oklch: "OKLCH", swiftui: "SwiftUI", android: "Android", flutter: "Flutter" })[format];
export const CODE_LENGTH_UNITS: readonly CodeLengthUnit[] = ["px", "rem", "pt", "dp"];
export const DESIGN_SCALES: readonly DesignScale[] = [1, 2, 3];
export const DEFAULT_CODE_UNITS: CodeUnitsPreference = { color: "hex", unit: "px", scale: 1 };

/** Formats CSS itself can hold; a CSS block takes only these (see `cssSafeCodeUnits`). */
const CSS_COLOR_FORMATS: readonly CodeColorFormat[] = ["hex", "rgb", "hsl", "oklch"];

export function sanitizeCodeUnits(value: unknown): CodeUnitsPreference {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ...DEFAULT_CODE_UNITS };
  const raw = value as Record<string, unknown>;
  const unit = CODE_LENGTH_UNITS.includes(raw.unit as CodeLengthUnit) ? (raw.unit as CodeLengthUnit) : DEFAULT_CODE_UNITS.unit;
  return {
    color: CODE_COLOR_FORMATS.includes(raw.color as CodeColorFormat) ? (raw.color as CodeColorFormat) : DEFAULT_CODE_UNITS.color,
    unit,
    // The scale counts for pt and dp only; px and rem are read as 1x.
    scale: unit === "pt" || unit === "dp"
      ? (DESIGN_SCALES.includes(raw.scale as DesignScale) ? (raw.scale as DesignScale) : DEFAULT_CODE_UNITS.scale)
      : DEFAULT_CODE_UNITS.scale,
  };
}

/** What a CSS block may show: CSS colours and px/rem only, at 1x; the CSS of a page stays the CSS of the page. */
export function cssSafeCodeUnits(prefs: CodeUnitsPreference): CodeUnitsPreference {
  return {
    color: CSS_COLOR_FORMATS.includes(prefs.color) ? prefs.color : "hex",
    unit: prefs.unit === "rem" ? "rem" : "px",
    scale: 1,
  };
}

export interface CodeColor {
  r: number;
  g: number;
  b: number;
  /** 0..1; absent or 1 means opaque. */
  a?: number;
}

/** The export's rounding: four places, trailing zeros dropped, `-0` never written. */
const num = (value: number): string => String(Number(value.toFixed(4)) + 0);
const hasAlpha = (color: CodeColor): boolean => color.a !== undefined && color.a < 1;
const alphaText = (color: CodeColor): string => num(color.a ?? 1);

export function formatCodeColor(color: CodeColor, format: CodeColorFormat): string {
  const { r, g, b } = color;
  const alpha = hasAlpha(color);
  switch (format) {
    case "hex": {
      const base = [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
      return alpha ? `#${base}${Math.round((color.a ?? 1) * 255).toString(16).padStart(2, "0")}` : `#${base}`;
    }
    case "rgb":
      return alpha ? `rgba(${r}, ${g}, ${b}, ${alphaText(color)})` : `rgb(${r}, ${g}, ${b})`;
    case "hsl": {
      const inner = formatColor({ r, g, b }, "hsl"); // "h, s%, l%"
      return alpha ? `hsla(${inner}, ${alphaText(color)})` : `hsl(${inner})`;
    }
    case "oklch": {
      const inner = formatColor({ r, g, b }, "oklch"); // "L C H"
      return alpha ? `oklch(${inner} / ${alphaText(color)})` : `oklch(${inner})`;
    }
    case "swiftui": {
      const parts = [`red: ${num(r / 255)}`, `green: ${num(g / 255)}`, `blue: ${num(b / 255)}`];
      if (alpha) parts.push(`opacity: ${alphaText(color)}`);
      return `Color(${parts.join(", ")})`;
    }
    case "android":
      return `0x${[Math.round((color.a ?? 1) * 255), r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0").toUpperCase()).join("")}`;
    case "flutter":
      return `Color(0x${[Math.round((color.a ?? 1) * 255), r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0").toUpperCase()).join("")})`;
  }
}

/**
 * A length in design px, divided by the design scale first: one design px is
 * one pt or dp at 1x. Under `dp` a text size (font-size, line-height) is `sp`.
 */
export function convertLength(px: number, unit: CodeLengthUnit, scale: DesignScale, isTextSize = false): string {
  const design = px / scale;
  switch (unit) {
    case "px":
      return `${num(design)}px`;
    case "rem":
      return `${num(design / 16)}rem`;
    case "pt":
      return `${num(design)}pt`;
    case "dp":
      return isTextSize ? `${num(design)}sp` : `${num(design)}dp`;
  }
}

const TEXT_SIZE_PROPERTIES = new Set(["font-size", "line-height"]);
const isTextSizeProperty = (property: string): boolean => TEXT_SIZE_PROPERTIES.has(property);

/** Parse a colour token the export writes: hex, rgb()/rgba(), hsl()/hsla(), oklch(). */
function parseColorToken(token: string): CodeColor | null {
  const lower = token.toLowerCase();
  if (lower.startsWith("#")) {
    const digits = lower.slice(1);
    if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$|^[0-9a-f]{8}$/.test(digits)) return null;
    const long = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
    const byte = (at: number) => Number.parseInt(long.slice(at, at + 2), 16);
    return { r: byte(0), g: byte(2), b: byte(4), a: long.length === 8 ? byte(6) / 255 : undefined };
  }
  const call = /^(rgba?|hsla?|oklch)\((.*)\)$/i.exec(token);
  if (!call) return null;
  const body = call[2]!;
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  if (parts.length === 4) {
    // Alpha is the fourth number; the first three are a colour the shared
    // reader takes from the named form, with the alpha read off separately.
    const head = parts.slice(0, 3).join(", ");
    const name = call[1]!.toLowerCase();
    const bare = name === "rgba" ? `rgb(${head})` : name === "hsla" ? `hsl(${head})` : `oklch(${head})`;
    const rgb = parseColor(bare, name === "oklch" ? "oklch" : name === "rgb" || name === "rgba" ? "rgb" : "hsl");
    const a = Number(parts[3]);
    if (!rgb || !Number.isFinite(a) || a < 0 || a > 1) return null;
    return { ...rgb.rgb, a };
  }
  if (parts.length === 3) {
    const name = call[1]!.toLowerCase();
    const rgb = parseColor(token, name === "rgb" ? "rgb" : name === "hsl" ? "hsl" : "oklch");
    return rgb ? { ...rgb.rgb } : null;
  }
  return null;
}

const PX_TOKEN = /^-?(?:\d+(?:\.\d*)?|\.\d+)px$/;

/**
 * Split a declaration value on the separators that separate whole tokens,
 * keeping parenthesised groups (`rgba(1, 2, 3, 0.5)`) together.
 */
function splitValueTokens(value: string): string[] {
  const tokens: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of value) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (depth === 0 && (ch === "," || ch === " " || ch === "\t")) {
      if (current) tokens.push(current);
      if (ch === "," || ch === " ") tokens.push(ch);
      current = "";
    } else current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function rewriteValue(property: string, value: string, prefs: CodeUnitsPreference): string {
  // Variables stay variables, and anything computed, quoted or fetched is
  // left exactly as the export wrote it. A unitless line-height is a ratio,
  // not a length.
  if (value.includes("var(") || value.includes("calc(") || value.includes("url(") || /["']/.test(value)) return value;
  const textSize = isTextSizeProperty(property);
  return splitValueTokens(value)
    .map((token) => {
      if (token === "," || token === " ") return token;
      const color = parseColorToken(token);
      if (color) return formatCodeColor(color, prefs.color);
      if (PX_TOKEN.test(token)) return convertLength(Number(token.slice(0, -2)), prefs.unit, prefs.scale, textSize);
      return token;
    })
    .join("");
}

/**
 * Rewrite one declaration's value. Custom properties (`--name`) are token
 * definitions and are never rewritten. Returns the value, unchanged when the
 * declaration is not a plain length or colour.
 */
export function rewriteDeclaration(property: string, value: string, prefs: CodeUnitsPreference): string {
  if (property.startsWith("--")) return value;
  return rewriteValue(property, value, prefs);
}

/** Rewrite one `property: value` declaration found inside a one-line rule. */
function rewriteOneLineDeclaration(declaration: string, prefs: CodeUnitsPreference): string {
  const colon = declaration.indexOf(":");
  if (colon === -1) return declaration;
  const property = declaration.slice(0, colon).trim();
  if (!/^[a-zA-Z][a-zA-Z-]*$/.test(property) && !/^--[a-zA-Z0-9-]+$/.test(property)) return declaration;
  return `${property}: ${rewriteDeclaration(property, declaration.slice(colon + 1).trim(), prefs)}`;
}

/**
 * Rewrite the declarations of a CSS text, one line at a time; selectors and
 * at-rules stay. A rule written on one line is rewritten declaration by
 * declaration too, unless it fetches or quotes something (a `@font-face`
 * with its `url(...)` and strings is left exactly as written).
 */
export function rewriteCssText(css: string, prefs: CodeUnitsPreference): string {
  const line = /^(\s*)([a-zA-Z][a-zA-Z-]*|--[a-zA-Z0-9-]+)\s*:\s*(.+?)(;)?(\s*)$/;
  const oneLineRule = /^(\s*)([^{}\n]+)\{\s*(.+?)\s*\}(\s*)$/;
  return css
    .split("\n")
    .map((text) => {
      const single = oneLineRule.exec(text);
      if (single && !single[3]!.includes("url(") && !/["']/.test(single[3]!)) {
        const [, indent, selector, inner, tail] = single as unknown as [string, string, string, string, string];
        const rewritten = inner
          .split(";")
          .map((part) => part.trim())
          .filter(Boolean)
          .map((declaration) => `${rewriteOneLineDeclaration(declaration, prefs)};`)
          .join(" ");
        return `${indent}${selector.trim()} { ${rewritten} }${tail ?? ""}`;
      }
      if (text.includes("{") || text.includes("}")) return text;
      const found = line.exec(text);
      if (!found) return text;
      const [, indent, property, value, semicolon, tail] = found as unknown as [string, string, string, string, string, string];
      return `${indent}${property}: ${rewriteDeclaration(property, value, prefs)}${semicolon ?? ""}${tail ?? ""}`;
    })
    .join("\n");
}

const camelToKebab = (name: string): string => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Rewrite the values of a React `style: { ... }` object. Everything outside a
 * style object (class names, text, component names) is left byte for byte.
 */
export function rewriteTsxText(text: string, prefs: CodeUnitsPreference): string {
  let out = "";
  let cursor = 0;
  while (true) {
    const at = text.indexOf("style: {", cursor);
    if (at === -1) return out + text.slice(cursor);
    out += text.slice(cursor, at);
    const open = at + "style: {".length - 1;
    let depth = 0;
    let end = open;
    let quote: string | null = null;
    for (; end < text.length; end += 1) {
      const ch = text[end]!;
      if (quote) {
        if (ch === "\\") end += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) return out + text.slice(at); // Unbalanced: leave the rest.
    const inner = text.slice(open + 1, end);
    out += `style: {${rewriteStyleObject(inner, prefs)}}`;
    cursor = end + 1;
  }
}

function rewriteStyleObject(inner: string, prefs: CodeUnitsPreference): string {
  const entries: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (quote) {
      current += ch;
      if (ch === "\\") { current += inner[i + 1] ?? ""; i += 1; }
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") depth -= 1;
    if (ch === "," && depth === 0) {
      entries.push(current);
      current = "";
    } else current += ch;
  }
  if (current.trim()) entries.push(current);
  return entries
    .map((entry) => {
      const colon = entry.indexOf(":");
      if (colon === -1) return entry;
      const name = entry.slice(0, colon).trim();
      const raw = entry.slice(colon + 1).trim();
      if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name) || !/^"(?:[^"\\]|\\.)*"$/.test(raw)) return entry;
      const property = camelToKebab(name);
      let value: string;
      try {
        value = JSON.parse(raw) as string;
      } catch {
        return entry;
      }
      return `${name}: ${JSON.stringify(rewriteDeclaration(property, value, prefs))}`;
    })
    .join(",");
}

/** Rewrite the declarations of an inline `style="..."` attribute; text and class names stay. */
export function rewriteHtmlText(text: string, prefs: CodeUnitsPreference): string {
  return text.replace(/style="([^"]*)"/g, (_whole, body: string) => {
    const trailing = body.endsWith(";") ? ";" : "";
    const declarations = body
      .replace(/;$/, "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((declaration) => {
        const colon = declaration.indexOf(":");
        if (colon === -1) return declaration;
        return `${declaration.slice(0, colon).trim()}: ${rewriteDeclaration(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim(), prefs)}`;
      });
    return `style="${declarations.join("; ")}${trailing}"`;
  });
}
