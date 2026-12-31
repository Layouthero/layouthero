// Typed design tokens, alias cycle rejection, light/dark artwork themes,
// and node token binding resolution. Framework-independent.

import { modesAt, tokenInMode, type ModeChoice } from "./modes";
import type { ShadowEffect } from "./surface";
import { colorWithFactor, describeItem, itemTokenUses, type SurfaceItemRef } from "./surfaceTokens";
import { overrideProperty } from "./instanceValues";
import {
  MAX_COORDINATE,
  ValidationError,
  isValidId,
  type Component,
  type Document,
  type Id,
  type Layout,
  type Node,
  type Page,
  type Paint,
  type Token,
  type TokenKind,
} from "./index";
import { distributionField } from "./distribution";
import { alignContentField } from "./layoutSpace";
import { strokesTakeSpaceField } from "./strokeRoom";
import { reverseField, stackingField } from "./layoutOrder";
import { familyFace, fontSizeInRange, lengthInRange, lineHeightInRange, weightInRange } from "./variableRanges";
import { rangeTextOf } from "./widthOverrides";
import { gridTrackFields } from "./gridTracks";
import type { CornerRadii } from "./surface";

export type ArtworkTheme = "light" | "dark";

/** Design-token tiers used to separate raw, semantic and component values (DS01). */
export type TokenTier = "base" | "semantic" | "component";

/** Explicit length units supported for spacing and radius tokens (DS01/DS03). */
export type LengthUnit = "px" | "rem";

export interface DimensionValue {
  value: number;
  unit: LengthUnit;
}

export interface ParsedDimension {
  /** Canonical value in pixels. */
  px: number;
  /** Authored unit; `implicit` means a legacy bare number interpreted as px. */
  unit: LengthUnit | "implicit";
  /** Authored numeric part before unit mapping. */
  value: number;
  explicit: boolean;
}

export const PX_PER_REM = 16;
export const TOKEN_TIERS: readonly TokenTier[] = ["base", "semantic", "component"];
const LENGTH_UNITS = new Set<string>(["px", "rem"]);
const TIME_UNITS = new Set<string>(["ms", "s"]);

export function isTokenTier(value: unknown): value is TokenTier {
  return typeof value === "string" && (TOKEN_TIERS as readonly string[]).includes(value);
}

export function dimensionToPx(dimension: DimensionValue): number {
  return dimension.unit === "rem" ? dimension.value * PX_PER_REM : dimension.value;
}

export function formatDimension(dimension: DimensionValue): string {
  return `${dimension.value}${dimension.unit}`;
}

export interface TokenModes {
  light?: unknown;
  dark?: unknown;
}

/**
 * Every value of a layer a token can set, in the order the bindings are written. The first five are the
 * ones of V4; the others are `tokens.bindings.2`. Mirrors `tokens.rs`.
 */
export const TOKEN_BINDING_PROPERTIES = [
  "fill",
  "typography",
  "gap",
  "padding",
  "radius",
  "row_gap",
  "padding_top",
  "padding_right",
  "padding_bottom",
  "padding_left",
  "width",
  "height",
  "min_width",
  "max_width",
  "min_height",
  "max_height",
  "font_size",
  "line_height",
  "letter_spacing",
  "paragraph_spacing",
  "paragraph_indent",
  "font_weight",
  "font_family",
  "characters",
  "visible",
  "opacity",
  "rotation",
  "shadow",
  "text_case",
] as const;

export type TokenBindingProperty = (typeof TOKEN_BINDING_PROPERTIES)[number];

export type TokenBindings = Partial<Record<TokenBindingProperty, Id | null>>;

/** The bindings only a text layer takes. */
export const TEXT_BINDING_PROPERTIES: readonly TokenBindingProperty[] = [
  "font_size",
  "line_height",
  "letter_spacing",
  "paragraph_spacing",
  "paragraph_indent",
  "font_weight",
  "font_family",
  "characters",
  "text_case",
];

/** The token kinds whose value is a number. */
const NUMERIC_KINDS: readonly TokenKind["kind"][] = ["number", "spacing", "radius"];

/** The token kinds a value takes. */
export function bindingKinds(property: TokenBindingProperty): readonly TokenKind["kind"][] {
  switch (property) {
    case "fill":
      return ["color"];
    case "typography":
      return ["typography"];
    case "font_weight":
      return ["number", "font_weight"];
    case "font_family":
      return ["text", "font_family"];
    case "characters":
      return ["text"];
    case "shadow":
      return ["shadow"];
    case "text_case":
      return ["text_case"];
    case "visible":
      return ["boolean"];
    default:
      return NUMERIC_KINDS;
  }
}

export function bindingAccepts(property: TokenBindingProperty, kind: TokenKind["kind"]): boolean {
  return bindingKinds(property).includes(kind);
}

/** "a number, spacing or radius token": what a refusal says a value takes. */
export function bindingKindsText(property: TokenBindingProperty): string {
  const kinds = bindingKinds(property);
  return `${kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} or ${kinds.at(-1)}` : kinds[0]} token`;
}

export function isTokenBindingProperty(value: string): value is TokenBindingProperty {
  return (TOKEN_BINDING_PROPERTIES as readonly string[]).includes(value);
}

/** The longest text a text token holds. */
export const MAX_TOKEN_TEXT_CHARS = 10_000;

export interface ColorValue {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface TypographyValue {
  font_family: string;
  font_size: number;
  line_height: number;
  font_weight: number;
  letter_spacing?: number;
}

/** One shadow of a shadow token: a shadow of a layer without its id and switch. */
export type TokenShadow = Pick<ShadowEffect, "kind" | "offset_x" | "offset_y" | "blur" | "spread" | "color">;

export const TOKEN_TEXT_CASES = ["upper", "lower", "title", "none"] as const;
export type TokenTextCase = (typeof TOKEN_TEXT_CASES)[number];

export type TypedTokenValue =
  | { kind: "shadow"; value: TokenShadow[] }
  | { kind: "font_family"; value: string }
  | { kind: "font_weight"; value: number }
  | { kind: "text_case"; value: TokenTextCase }
  | { kind: "color"; value: ColorValue }
  | { kind: "typography"; value: TypographyValue }
  | { kind: "spacing"; value: number }
  | { kind: "radius"; value: number }
  | { kind: "number"; value: number }
  | { kind: "text"; value: string }
  | { kind: "boolean"; value: boolean };

export interface ResolvedToken {
  id: Id;
  kind: TokenKind["kind"];
  theme: ArtworkTheme;
  typed: TypedTokenValue;
  alias_trail: Id[];
  missing_theme_value: boolean;
  used_fallback: boolean;
}

export interface TokenNodeBindingRef {
  page_id?: Id;
  component_id?: Id;
  node_id: Id;
  property: TokenBindingProperty | "variant";
  /** With `property` "variant": the axis of the instance that the token chooses. */
  variant_axis?: string;
  /** The baseline grid of the frame uses the token, not its text. */
  baseline_grid?: true;
  /** The layer uses the token through an override, stored under this key. */
  override_key?: string;
  /** The item of the surface that holds the reference; `property` is then `fill` (its color) or `width`. */
  item?: SurfaceItemRef;
}

export interface TokenUsage {
  aliased_by: Id[];
  node_bindings: TokenNodeBindingRef[];
}

export function effectiveArtworkTheme(document: Document): ArtworkTheme {
  return document.manifest.artwork_theme ?? "light";
}

export function colorValueToHex(color: ColorValue): string {
  const hexByte = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  const base = `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}`;
  return color.a === 255 ? base : `${base}${hexByte(color.a)}`;
}

export function parseHexColor(raw: string): { ok: true; value: ColorValue } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("#")) {
    return { ok: false, error: `color string '${trimmed}' must start with '#'` };
  }
  const hex = trimmed.slice(1);
  if (!/^([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) {
    return { ok: false, error: `hex color '${trimmed}' must have 6 or 8 hex digits` };
  }
  return {
    ok: true,
    value: {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) : 255,
    },
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseColorValue(value: unknown): { ok: true; value: ColorValue } | { ok: false; error: string } {
  if (typeof value === "string") {
    return parseHexColor(value);
  }
  if (!isPlainObject(value)) {
    return { ok: false, error: "color value must be an {r, g, b, a} object or #RRGGBB hex string" };
  }
  for (const key of Object.keys(value)) {
    if (key !== "r" && key !== "g" && key !== "b" && key !== "a") {
      return { ok: false, error: `unexpected color channel '${key}'` };
    }
  }
  const out: Partial<ColorValue> = {};
  for (const ch of ["r", "g", "b", "a"] as const) {
    const raw = value[ch];
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 255) {
      return { ok: false, error: `color channel '${ch}' must be an integer 0..=255` };
    }
    out[ch] = raw;
  }
  return { ok: true, value: out as ColorValue };
}

export function parseTypographyValue(
  value: unknown,
): { ok: true; value: TypographyValue } | { ok: false; error: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: "typography value must be an object" };
  }
  for (const key of Object.keys(value)) {
    if (
      key !== "font_family" &&
      key !== "font_size" &&
      key !== "line_height" &&
      key !== "font_weight" &&
      key !== "letter_spacing"
    ) {
      return { ok: false, error: `unexpected typography field '${key}'` };
    }
  }
  if (typeof value.font_family !== "string" || value.font_family.trim().length === 0) {
    return { ok: false, error: "typography.font_family must be a non-empty string" };
  }
  if (
    typeof value.font_size !== "number" ||
    !Number.isFinite(value.font_size) ||
    value.font_size <= 0 ||
    value.font_size > MAX_COORDINATE
  ) {
    return { ok: false, error: "typography.font_size must be finite and greater than zero" };
  }
  if (
    typeof value.line_height !== "number" ||
    !Number.isFinite(value.line_height) ||
    value.line_height <= 0 ||
    value.line_height > MAX_COORDINATE
  ) {
    return { ok: false, error: "typography.line_height must be finite and greater than zero" };
  }
  if (
    typeof value.font_weight !== "number" ||
    !Number.isInteger(value.font_weight) ||
    value.font_weight < 1 ||
    value.font_weight > 1000
  ) {
    return { ok: false, error: "typography.font_weight must be an integer in 1..=1000" };
  }
  let letterSpacing: number | undefined;
  if (value.letter_spacing !== undefined && value.letter_spacing !== null) {
    if (
      typeof value.letter_spacing !== "number" ||
      !Number.isFinite(value.letter_spacing) ||
      Math.abs(value.letter_spacing) > MAX_COORDINATE
    ) {
      return { ok: false, error: "typography.letter_spacing must be finite" };
    }
    letterSpacing = value.letter_spacing;
  }
  return {
    ok: true,
    value: {
      font_family: value.font_family,
      font_size: value.font_size,
      line_height: value.line_height,
      font_weight: value.font_weight,
      ...(letterSpacing !== undefined ? { letter_spacing: letterSpacing } : {}),
    },
  };
}

export function parseNonNegativeScalar(
  value: unknown,
  label: string,
): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, error: `${label} must be a finite number` };
  }
  if (value < 0) {
    return { ok: false, error: `${label} cannot be negative` };
  }
  if (value > MAX_COORDINATE) {
    return { ok: false, error: `${label} exceeds coordinate bound` };
  }
  return { ok: true, value };
}

function dimensionError(path: string | undefined, message: string): string {
  return path ? `${path}: ${message}` : message;
}

/**
 * Parse an explicit or legacy dimension value for spacing/radius tokens.
 *
 * Accepted forms: bare number (legacy implicit px), `"16px"`, `"1.5rem"`, or
 * `{ value: 16, unit: "px" }`. Time units (`ms`, `s`) and other units are
 * rejected with the full token path so callers can show the exact location.
 */
export function parseDimensionValue(
  raw: unknown,
  path?: string,
): { ok: true; value: ParsedDimension } | { ok: false; error: string } {
  if (typeof raw === "number") {
    const scalar = parseNonNegativeScalar(raw, dimensionError(path, "length"));
    if (!scalar.ok) return scalar;
    return {
      ok: true,
      value: { px: scalar.value, unit: "implicit", value: scalar.value, explicit: false },
    };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const match = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-zA-Z%]*)$/.exec(trimmed);
    if (!match) {
      return {
        ok: false,
        error: dimensionError(path, `dimension '${trimmed}' must be a number with a length unit (px or rem)`),
      };
    }
    const numeric = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (TIME_UNITS.has(unit)) {
      return {
        ok: false,
        error: dimensionError(
          path,
          `time unit '${unit}' is not a length; '${trimmed}' cannot be used where a length (px or rem) is required`,
        ),
      };
    }
    if (!LENGTH_UNITS.has(unit)) {
      return {
        ok: false,
        error: dimensionError(
          path,
          `unsupported length unit '${unit || "(none)"}' in '${trimmed}' (supported: px, rem)`,
        ),
      };
    }
    const scalar = parseNonNegativeScalar(numeric, dimensionError(path, "length"));
    if (!scalar.ok) return scalar;
    const px = unit === "rem" ? scalar.value * PX_PER_REM : scalar.value;
    return {
      ok: true,
      value: { px, unit: unit as LengthUnit, value: scalar.value, explicit: true },
    };
  }
  if (isPlainObject(raw)) {
    for (const key of Object.keys(raw)) {
      if (key !== "value" && key !== "unit") {
        return {
          ok: false,
          error: dimensionError(path, `unexpected dimension field '${key}'`),
        };
      }
    }
    if (typeof raw.unit !== "string") {
      return {
        ok: false,
        error: dimensionError(path, "dimension.unit must be a string ('px' or 'rem')"),
      };
    }
    const unit = raw.unit.trim().toLowerCase();
    if (TIME_UNITS.has(unit)) {
      return {
        ok: false,
        error: dimensionError(
          path,
          `time unit '${unit}' is not a length; time values cannot be used where a length (px or rem) is required`,
        ),
      };
    }
    if (!LENGTH_UNITS.has(unit)) {
      return {
        ok: false,
        error: dimensionError(path, `unsupported length unit '${unit}' (supported: px, rem)`),
      };
    }
    if (typeof raw.value !== "number") {
      return {
        ok: false,
        error: dimensionError(path, "dimension.value must be a finite number"),
      };
    }
    const scalar = parseNonNegativeScalar(raw.value, dimensionError(path, "length"));
    if (!scalar.ok) return scalar;
    const px = unit === "rem" ? scalar.value * PX_PER_REM : scalar.value;
    return {
      ok: true,
      value: { px, unit: unit as LengthUnit, value: scalar.value, explicit: true },
    };
  }
  return {
    ok: false,
    error: dimensionError(path, "length must be a number, a px/rem string, or an {value, unit} object"),
  };
}

export function parseTypedTokenValue(
  kind: TokenKind["kind"],
  value: unknown,
  path?: string,
): { ok: true; value: TypedTokenValue } | { ok: false; error: string } {
  switch (kind) {
    case "color": {
      const parsed = parseColorValue(value);
      return parsed.ok ? { ok: true, value: { kind: "color", value: parsed.value } } : parsed;
    }
    case "typography": {
      const parsed = parseTypographyValue(value);
      return parsed.ok ? { ok: true, value: { kind: "typography", value: parsed.value } } : parsed;
    }
    case "spacing": {
      const parsed = parseDimensionValue(value, path);
      return parsed.ok ? { ok: true, value: { kind: "spacing", value: parsed.value.px } } : parsed;
    }
    case "radius": {
      const parsed = parseDimensionValue(value, path);
      return parsed.ok ? { ok: true, value: { kind: "radius", value: parsed.value.px } } : parsed;
    }
    case "number":
      return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
        ? { ok: true, value: { kind: "number", value } }
        : { ok: false, error: `number value must be a number from -${MAX_COORDINATE} to ${MAX_COORDINATE}` };
    case "text":
      return typeof value === "string" && [...value].length <= MAX_TOKEN_TEXT_CHARS
        ? { ok: true, value: { kind: "text", value } }
        : { ok: false, error: `text value must be a string of at most ${MAX_TOKEN_TEXT_CHARS} characters` };
    case "boolean":
      return typeof value === "boolean"
        ? { ok: true, value: { kind: "boolean", value } }
        : { ok: false, error: "boolean value must be true or false" };
    case "shadow":
      return parseShadowValue(value);
    case "font_family":
      return typeof value === "string" && value.trim().length > 0 && [...value].length <= MAX_TOKEN_TEXT_CHARS
        ? { ok: true, value: { kind: "font_family", value } }
        : { ok: false, error: "font_family value must be the name of a family" };
    case "font_weight":
      return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000
        ? { ok: true, value: { kind: "font_weight", value } }
        : { ok: false, error: "font_weight value must be a whole number from 1 to 1000" };
    case "text_case":
      return (TOKEN_TEXT_CASES as readonly unknown[]).includes(value)
        ? { ok: true, value: { kind: "text_case", value: value as TokenTextCase } }
        : { ok: false, error: `text_case value must be one of ${TOKEN_TEXT_CASES.join(", ")}` };
  }
}

/** The rules of a layer's own shadows; the colors are read as those of color tokens. */
function parseShadowValue(value: unknown): { ok: true; value: TypedTokenValue } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: "shadow value must be a list of shadows" };
  const shadows: TokenShadow[] = [];
  for (const [index, raw] of value.entries()) {
    const wrong = (what: string) => ({ ok: false as const, error: `shadow ${index + 1}: ${what}` });
    if (!isPlainObject(raw) || (raw.kind !== "inner" && raw.kind !== "outer")) return wrong("kind must be inner or outer");
    for (const key of ["offset_x", "offset_y", "blur", "spread"] as const) {
      const size = raw[key];
      const low = key === "blur" || key === "spread" ? 0 : -MAX_COORDINATE;
      if (typeof size !== "number" || !(size >= low && size <= MAX_COORDINATE)) return wrong(`${key} is invalid`);
    }
    const color = parseColorValue(raw.color);
    if (!color.ok) return wrong(color.error);
    const item = raw as unknown as TokenShadow;
    shadows.push({ kind: item.kind, offset_x: item.offset_x, offset_y: item.offset_y, blur: item.blur, spread: item.spread, color: color.value });
  }
  return { ok: true, value: { kind: "shadow", value: shadows } };
}

export function parseModeAlias(
  value: unknown,
): null | { ok: true; id: Id } | { ok: false; error: string } {
  if (!isPlainObject(value) || !Object.prototype.hasOwnProperty.call(value, "alias")) {
    return null;
  }
  if (Object.keys(value).length > 1) {
    return { ok: false, error: "mode alias object may only contain 'alias'" };
  }
  if (typeof value.alias !== "string" || !isValidId(value.alias)) {
    return { ok: false, error: "mode alias must be a valid token id string" };
  }
  return { ok: true, id: { value: value.alias } };
}

function isEmptyJsonObjectOrNull(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return isPlainObject(value) && Object.keys(value).length === 0;
}

export function effectiveModeAlias(token: Token, theme: ArtworkTheme): Id | null {
  const modeEntry = token.modes?.[theme];
  if (modeEntry !== undefined && modeEntry !== null) {
    const parsed = parseModeAlias(modeEntry);
    return parsed && parsed.ok ? parsed.id : null;
  }
  return token.alias;
}

const tierOf = (token: Token): TokenTier | null => (isTokenTier(token.tier) ? token.tier : null);

/** What the tiers allow a token to take its value from (DS01). */
export function tierAliasError(source: Token, target: Token | undefined, path: string, targetId = target?.id.value ?? ""): ValidationError | null {
  const sourceTier = tierOf(source);
  if (!sourceTier) return null;
  const targetTier = target ? tierOf(target) : null;
  if (sourceTier === "base") {
    return new ValidationError(
      "TIER_VIOLATION",
      `Token '${source.name}' (${path}): base token cannot alias token '${targetId}'; base tier must hold concrete values`,
      { id: source.id.value, path, tier: sourceTier },
    );
  }
  if (sourceTier === "semantic" && targetTier === "component") {
    return new ValidationError(
      "TIER_VIOLATION",
      `Token '${source.name}' (${path}): semantic token cannot alias component token '${targetId}'`,
      { id: source.id.value, path, tier: sourceTier, targetTier },
    );
  }
  return null;
}

export function validateTokensAndBindings(
  tokens: Token[],
  pages: Page[],
  components: Component[],
): ValidationError | null {
  const tokenMap = new Map<string, Token>();
  for (const token of tokens) {
    tokenMap.set(token.id.value, token);
  }

  const checkTierAlias = (source: Token, targetId: Id, path: string): ValidationError | null => tierAliasError(source, tokenMap.get(targetId.value), path, targetId.value);

  for (let ti = 0; ti < tokens.length; ti++) {
    const token = tokens[ti]!;
    const tokenPath = `tokens[${ti}]`;
    if (token.name.trim().length === 0) {
      return new ValidationError("INVALID_FORMAT", `Token ${token.id.value} name must be non-empty`, {
        id: token.id.value,
      });
    }
    if (token.tier !== undefined && token.tier !== null && !isTokenTier(token.tier)) {
      return new ValidationError(
        "INVALID_FORMAT",
        `Token '${token.name}' (${tokenPath}.tier): unknown token tier '${String(token.tier)}'; expected base, semantic, or component`,
        { id: token.id.value, path: `${tokenPath}.tier` },
      );
    }
    if (token.alias) {
      const tierErr = checkTierAlias(token, token.alias, `${tokenPath}.alias`);
      if (tierErr) return tierErr;
      if (!isEmptyJsonObjectOrNull(token.value)) {
        const valRes = parseTypedTokenValue(token.kind.kind, token.value, `${tokenPath}.value`);
        if (!valRes.ok) {
          return new ValidationError(
            "INVALID_FORMAT",
            `Token '${token.name}' ${valRes.error}`,
            { id: token.id.value, path: `${tokenPath}.value`, tokenPath: token.name },
          );
        }
      }
    } else {
      const hasModeValues =
        token.modes !== undefined &&
        token.modes !== null &&
        ((token.modes.light !== undefined && token.modes.light !== null) ||
          (token.modes.dark !== undefined && token.modes.dark !== null));
      if (!(isEmptyJsonObjectOrNull(token.value) && hasModeValues)) {
        const valRes = parseTypedTokenValue(token.kind.kind, token.value, `${tokenPath}.value`);
        if (!valRes.ok) {
          return new ValidationError(
            "INVALID_FORMAT",
            `Token '${token.name}' ${valRes.error}`,
            { id: token.id.value, path: `${tokenPath}.value`, tokenPath: token.name },
          );
        }
      }
    }

    if (token.modes) {
      for (const themeName of ["light", "dark"] as const) {
        const entry = token.modes[themeName];
        if (entry === undefined || entry === null) continue;
        const modePath = `${tokenPath}.modes.${themeName}`;
        const aliasParsed = parseModeAlias(entry);
        if (aliasParsed) {
          if (!aliasParsed.ok) {
            return new ValidationError(
              "INVALID_FORMAT",
              `Token '${token.name}' (${modePath}): ${aliasParsed.error}`,
              { id: token.id.value, path: modePath },
            );
          }
          const target = tokenMap.get(aliasParsed.id.value);
          if (!target) {
            return new ValidationError("UNKNOWN_ALIAS", `Unknown token alias ${aliasParsed.id.value}`, {
              id: aliasParsed.id.value,
            });
          }
          if (target.kind.kind !== token.kind.kind) {
            return new ValidationError(
              "ALIAS_TYPE_MISMATCH",
              `Token alias ${token.id.value} (${token.kind.kind}) mismatches ${target.id.value} (${target.kind.kind})`,
              { id: token.id.value, targetId: target.id.value },
            );
          }
          const tierErr = checkTierAlias(token, aliasParsed.id, modePath);
          if (tierErr) return tierErr;
        } else {
          const valRes = parseTypedTokenValue(token.kind.kind, entry, modePath);
          if (!valRes.ok) {
            return new ValidationError(
              "INVALID_FORMAT",
              `Token '${token.name}' ${valRes.error}`,
              { id: token.id.value, path: modePath, tokenPath: token.name },
            );
          }
        }
      }
    }
  }

  // Top-level alias acyclicity + per-theme alias acyclicity
  const cycle = (visited: ReadonlySet<string>, again: string): ValidationError => {
    const ids = [...visited];
    const names = [...ids.slice(Math.max(0, ids.indexOf(again))), again].map((id) => tokenMap.get(id)?.name ?? id);
    return new ValidationError("ALIAS_CYCLE", `Token alias cycle involving ${again}: ${names.join(" → ")}`, {
      id: again,
      path: names,
    });
  };
  for (const token of tokens) {
    const path = new Set<string>();
    let current: Token | undefined = token;
    while (current?.alias) {
      if (!path.add(current.id.value)) {
        return cycle(path, current.id.value);
      }
      const next = tokenMap.get(current.alias.value);
      if (!next) {
        return new ValidationError("UNKNOWN_ALIAS", `Unknown token alias ${current.alias.value}`, {
          id: current.alias.value,
        });
      }
      if (next.kind.kind !== current.kind.kind) {
        return new ValidationError(
          "ALIAS_TYPE_MISMATCH",
          `Token alias ${current.id.value} (${current.kind.kind}) mismatches ${next.id.value} (${next.kind.kind})`,
          { id: current.id.value, targetId: next.id.value },
        );
      }
      if (path.has(next.id.value)) {
        return cycle(path, next.id.value);
      }
      current = next;
    }

    for (const theme of ["light", "dark"] as const) {
      const themePath = new Set<string>();
      let cur: Token | undefined = token;
      while (cur) {
        const nextAlias = effectiveModeAlias(cur, theme);
        if (!nextAlias) break;
        if (!themePath.add(cur.id.value)) {
          return cycle(themePath, cur.id.value);
        }
        const next = tokenMap.get(nextAlias.value);
        if (!next) {
          return new ValidationError("UNKNOWN_ALIAS", `Unknown token alias ${nextAlias.value}`, {
            id: nextAlias.value,
          });
        }
        if (next.kind.kind !== cur.kind.kind) {
          return new ValidationError(
            "ALIAS_TYPE_MISMATCH",
            `Token alias ${cur.id.value} (${cur.kind.kind}) mismatches ${next.id.value} (${next.kind.kind})`,
            { id: cur.id.value, targetId: next.id.value },
          );
        }
        if (themePath.has(next.id.value)) {
          return cycle(themePath, next.id.value);
        }
        cur = next;
      }
    }
  }

  const checkBindings = (nodes: Node[]): ValidationError | null => {
    for (const node of nodes) {
      const bindings = node.token_bindings;
      if (bindings) {
        for (const prop of TOKEN_BINDING_PROPERTIES) {
          const tid = bindings[prop];
          if (!tid) continue;
          if (!isValidId(tid.value)) {
            return new ValidationError("INVALID_ID", `Invalid token binding id ${tid.value}`, {
              id: tid.value,
            });
          }
          const tok = tokenMap.get(tid.value);
          if (!tok) {
            return new ValidationError("DANGLING_REFERENCE", `Dangling token binding ${tid.value}`, {
              id: tid.value,
              nodeId: node.id.value,
            });
          }
          if (!bindingAccepts(prop, tok.kind.kind)) {
            return new ValidationError(
              "ALIAS_TYPE_MISMATCH",
              `Token binding ${prop} on layer '${node.name}' (${node.id.value}) requires a ${bindingKindsText(prop)}, got ${tok.kind.kind}`,
              { id: tid.value, nodeId: node.id.value },
            );
          }
        }
      }
      for (const use of itemTokenUses(node.surface)) {
        const tok = tokenMap.get(use.token_id);
        if (!tok) {
          return new ValidationError("DANGLING_REFERENCE", `Dangling token ${use.token_id} on ${describeItem(use)} of layer '${node.name}'`, {
            id: use.token_id,
            nodeId: node.id.value,
          });
        }
        if (!(use.property === "width" ? bindingAccepts("width", tok.kind.kind) : tok.kind.kind === "color")) {
          return new ValidationError(
            "ALIAS_TYPE_MISMATCH",
            `The ${use.property} of ${describeItem(use)} on layer '${node.name}' requires a ${use.property === "width" ? "number" : "color"} token, got ${tok.kind.kind}`,
            { id: use.token_id, nodeId: node.id.value },
          );
        }
      }
      const baselineTid = node.baseline_grid?.typography_token_id;
      if (baselineTid) {
        if (!isValidId(baselineTid.value)) {
          return new ValidationError("INVALID_ID", `Invalid baseline token id ${baselineTid.value}`, {
            id: baselineTid.value,
          });
        }
        const tok = tokenMap.get(baselineTid.value);
        if (!tok) {
          return new ValidationError("DANGLING_REFERENCE", `Dangling baseline token ${baselineTid.value}`, {
            id: baselineTid.value,
            nodeId: node.id.value,
          });
        }
        if (tok.kind.kind !== "typography") {
          return new ValidationError(
            "ALIAS_TYPE_MISMATCH",
            `Baseline grid on ${node.id.value} requires typography token, got ${tok.kind.kind}`,
            { id: baselineTid.value, nodeId: node.id.value },
          );
        }
      }
    }
    return null;
  };

  for (const page of pages) {
    const err = checkBindings(page.nodes);
    if (err) return err;
  }
  for (const comp of components) {
    const err = checkBindings(comp.nodes);
    if (err) return err;
  }

  return null;
}

export interface TokenResolutionRow {
  id: Id;
  name: string;
  source: "mode" | "explicit_fallback" | "missing";
  action: "value" | "alias" | "missing";
  target?: Id;
  value?: TypedTokenValue;
}

export interface TokenResolutionReport {
  ok: boolean;
  theme: ArtworkTheme;
  trail: Id[];
  used_fallback: boolean;
  missing_theme_value: boolean;
  value?: TypedTokenValue;
  error?: { code: string; message: string };
  rows: TokenResolutionRow[];
}

type TokenWalkResult =
  | { ok: true; resolved: ResolvedToken; rows: TokenResolutionRow[] }
  | { ok: false; error: ValidationError; rows: TokenResolutionRow[]; trail: Id[] };

function walkTokenResolution(
  map: ReadonlyMap<string, Token>,
  tokenId: Id,
  theme: ArtworkTheme,
  choice?: ModeChoice,
): TokenWalkResult {
  // A token is looked at as it is in the modes in force.
  const at = (id: string): Token | undefined => {
    const token = map.get(id);
    return token && choice ? tokenInMode(token, choice, theme) : token;
  };
  const start = at(tokenId.value);
  if (!start) {
    return {
      ok: false,
      error: new ValidationError("DANGLING_REFERENCE", `Unknown token ${tokenId.value}`, {
        id: tokenId.value,
      }),
      rows: [],
      trail: [],
    };
  }
  const otherTheme: ArtworkTheme = theme === "light" ? "dark" : "light";
  const visited = new Set<string>();
  const trail: Id[] = [start.id];
  const rows: TokenResolutionRow[] = [];
  let current = start;
  let missingThemeValue = false;
  let usedFallback = false;

  const fail = (error: ValidationError): TokenWalkResult => ({
    ok: false,
    error,
    rows,
    trail,
  });

  while (true) {
    if (visited.has(current.id.value)) {
      rows.push({
        id: current.id,
        name: current.name,
        source: "missing",
        action: "missing",
      });
      return fail(
        new ValidationError("ALIAS_CYCLE", `Token alias cycle involving ${current.id.value}`, {
          id: current.id.value,
          trail: trail.map((id) => id.value),
        }),
      );
    }
    visited.add(current.id.value);
    const tokenPath = `token '${current.name}' (${current.id.value})`;

    const modes = current.modes;
    let modeEntry: unknown;
    let hasActiveMode = false;
    if (modes) {
      modeEntry = modes[theme];
      if (modeEntry !== undefined && modeEntry !== null) {
        hasActiveMode = true;
        const aliasParsed = parseModeAlias(modeEntry);
        if (aliasParsed) {
          if (!aliasParsed.ok) {
            rows.push({
              id: current.id,
              name: current.name,
              source: "mode",
              action: "missing",
            });
            return fail(new ValidationError("INVALID_FORMAT", `${tokenPath}: ${aliasParsed.error}`));
          }
          const next = at(aliasParsed.id.value);
          if (!next) {
            rows.push({
              id: current.id,
              name: current.name,
              source: "mode",
              action: "missing",
            });
            return fail(
              new ValidationError("UNKNOWN_ALIAS", `Unknown token alias ${aliasParsed.id.value}`, {
                id: aliasParsed.id.value,
                trail: trail.map((id) => id.value),
              }),
            );
          }
          if (next.kind.kind !== current.kind.kind) {
            rows.push({
              id: current.id,
              name: current.name,
              source: "mode",
              action: "missing",
            });
            return fail(
              new ValidationError(
                "ALIAS_TYPE_MISMATCH",
                `Token alias type mismatch involving ${current.id.value}`,
                { id: current.id.value, trail: trail.map((id) => id.value) },
              ),
            );
          }
          if (visited.has(next.id.value)) {
            rows.push({
              id: current.id,
              name: current.name,
              source: "mode",
              action: "missing",
            });
            return fail(
              new ValidationError(
                "ALIAS_CYCLE",
                `Token alias cycle involving ${next.id.value}`,
                { id: next.id.value, trail: trail.map((id) => id.value) },
              ),
            );
          }
          rows.push({
            id: current.id,
            name: current.name,
            source: "mode",
            action: "alias",
            target: next.id,
          });
          trail.push(next.id);
          current = next;
          continue;
        }
        if (isEmptyJsonObjectOrNull(modeEntry)) {
          rows.push({
            id: current.id,
            name: current.name,
            source: "mode",
            action: "missing",
          });
          return fail(
            new ValidationError(
              "MISSING_TOKEN_VALUE",
              `Token '${current.name}' (${current.id.value}) has an empty ${theme} mode value; chain: ${trail
                .map((id) => id.value)
                .join(" -> ")}`,
              { id: current.id.value, theme, trail: trail.map((id) => id.value) },
            ),
          );
        }
        const parsed = parseTypedTokenValue(
          current.kind.kind,
          modeEntry,
          `${current.id.value}.modes.${theme}`,
        );
        if (!parsed.ok) {
          rows.push({
            id: current.id,
            name: current.name,
            source: "mode",
            action: "missing",
          });
          return fail(
            new ValidationError("INVALID_FORMAT", `Token '${current.name}' ${parsed.error}`, {
              id: current.id.value,
              path: `${current.id.value}.modes.${theme}`,
            }),
          );
        }
        rows.push({
          id: current.id,
          name: current.name,
          source: "mode",
          action: "value",
          value: parsed.value,
        });
        return {
          ok: true,
          rows,
          resolved: {
            id: start.id,
            kind: start.kind.kind,
            theme,
            typed: parsed.value,
            alias_trail: trail,
            missing_theme_value: missingThemeValue,
            used_fallback: usedFallback,
          },
        };
      }
      if (!hasActiveMode && modes[otherTheme] !== undefined && modes[otherTheme] !== null) {
        missingThemeValue = true;
      }
    }

    if (current.alias) {
      const next = at(current.alias.value);
      if (!next) {
        rows.push({
          id: current.id,
          name: current.name,
          source: "explicit_fallback",
          action: "missing",
        });
        return fail(
          new ValidationError("UNKNOWN_ALIAS", `Unknown token alias ${current.alias.value}`, {
            id: current.alias.value,
            trail: trail.map((id) => id.value),
          }),
        );
      }
      if (next.kind.kind !== current.kind.kind) {
        rows.push({
          id: current.id,
          name: current.name,
          source: "explicit_fallback",
          action: "missing",
        });
        return fail(
          new ValidationError(
            "ALIAS_TYPE_MISMATCH",
            `Token alias type mismatch involving ${current.id.value}`,
            { id: current.id.value, trail: trail.map((id) => id.value) },
          ),
        );
      }
      if (visited.has(next.id.value)) {
        rows.push({
          id: current.id,
          name: current.name,
          source: "explicit_fallback",
          action: "missing",
        });
        return fail(
          new ValidationError("ALIAS_CYCLE", `Token alias cycle involving ${next.id.value}`, {
            id: next.id.value,
            trail: trail.map((id) => id.value),
          }),
        );
      }
      rows.push({
        id: current.id,
        name: current.name,
        source: "explicit_fallback",
        action: "alias",
        target: next.id,
      });
      trail.push(next.id);
      current = next;
      continue;
    }

    if (current.modes) {
      usedFallback = true;
    }
    if (isEmptyJsonObjectOrNull(current.value)) {
      rows.push({
        id: current.id,
        name: current.name,
        source: "missing",
        action: "missing",
      });
      return fail(
        new ValidationError(
          "MISSING_TOKEN_VALUE",
          `Token '${current.name}' (${current.id.value}) has no value for artwork theme '${theme}' and no explicit fallback; chain: ${trail
            .map((id) => id.value)
            .join(" -> ")}`,
          { id: current.id.value, theme, trail: trail.map((id) => id.value), tokenPath: current.name },
        ),
      );
    }
    const parsed = parseTypedTokenValue(
      current.kind.kind,
      current.value,
      `${current.id.value}.value`,
    );
    if (!parsed.ok) {
      rows.push({
        id: current.id,
        name: current.name,
        source: "explicit_fallback",
        action: "missing",
      });
      return fail(
        new ValidationError("INVALID_FORMAT", `Token '${current.name}' ${parsed.error}`, {
          id: current.id.value,
          path: `${current.id.value}.value`,
        }),
      );
    }
    rows.push({
      id: current.id,
      name: current.name,
      source: "explicit_fallback",
      action: "value",
      value: parsed.value,
    });
    return {
      ok: true,
      rows,
      resolved: {
        id: start.id,
        kind: start.kind.kind,
        theme,
        typed: parsed.value,
        alias_trail: trail,
        missing_theme_value: missingThemeValue,
        used_fallback: usedFallback,
      },
    };
  }
}

export function resolveToken(
  tokens: readonly Token[],
  tokenId: Id,
  theme: ArtworkTheme,
  /** The modes in force where the value is used (`modesAt`); absent: the default ones. */
  choice?: ModeChoice,
): { ok: true; value: ResolvedToken } | { ok: false; error: ValidationError } {
  const walked = walkTokenResolution(byId(tokens), tokenId, theme, choice);
  return walked.ok ? { ok: true, value: walked.resolved } : { ok: false, error: walked.error };
}

const byId = (tokens: readonly Token[]): Map<string, Token> => new Map(tokens.map((token) => [token.id.value, token]));

/**
 * `resolveToken` for many tokens of one list: the list is indexed once, not for every token. Made again when the
 * tokens change.
 */
export function tokenResolver(tokens: readonly Token[]) {
  const map = byId(tokens);
  return {
    get: (tokenId: string): Token | undefined => map.get(tokenId),
    resolve: (tokenId: Id, theme: ArtworkTheme, choice?: ModeChoice): ReturnType<typeof resolveToken> => {
      const walked = walkTokenResolution(map, tokenId, theme, choice);
      return walked.ok ? { ok: true, value: walked.resolved } : { ok: false, error: walked.error };
    },
  };
}

export type TokenResolver = ReturnType<typeof tokenResolver>;

/** Resolve a token with an auditable resolution table (local > mode > explicit fallback) (DS02). */
export function explainTokenResolution(
  tokens: readonly Token[],
  tokenId: Id,
  theme: ArtworkTheme,
): TokenResolutionReport {
  const walked = walkTokenResolution(byId(tokens), tokenId, theme);
  if (walked.ok) {
    return {
      ok: true,
      theme,
      trail: walked.resolved.alias_trail,
      used_fallback: walked.resolved.used_fallback,
      missing_theme_value: walked.resolved.missing_theme_value,
      value: walked.resolved.typed,
      rows: walked.rows,
    };
  }
  return {
    ok: false,
    theme,
    trail: walked.trail,
    used_fallback: false,
    missing_theme_value: false,
    error: { code: walked.error.code, message: walked.error.message },
    rows: walked.rows,
  };
}

export function wouldCreateAliasCycle(
  tokens: readonly Token[],
  tokenId: Id,
  candidateAlias: Id,
): boolean {
  if (tokenId.value === candidateAlias.value) return true;
  const map = new Map<string, Token>();
  for (const t of tokens) {
    map.set(t.id.value, t);
  }
  const visited = new Set<string>([tokenId.value]);
  const stack: string[] = [candidateAlias.value];
  while (stack.length > 0) {
    const curId = stack.pop()!;
    if (visited.has(curId)) return true;
    visited.add(curId);
    const tok = map.get(curId);
    if (!tok) continue;
    if (tok.alias) stack.push(tok.alias.value);
    if (tok.modes) {
      for (const theme of ["light", "dark"] as const) {
        const parsed = parseModeAlias(tok.modes[theme]);
        if (parsed && parsed.ok) {
          stack.push(parsed.id.value);
        }
      }
    }
  }
  return false;
}

function linearizeChannel(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

export function contrastRatio(fg: ColorValue, bg: ColorValue): number {
  const alpha = fg.a / 255;
  const r = fg.r * alpha + bg.r * (1 - alpha);
  const g = fg.g * alpha + bg.g * (1 - alpha);
  const b = fg.b * alpha + bg.b * (1 - alpha);
  const l1 = relativeLuminance(r / 255, g / 255, b / 255);
  const l2 = relativeLuminance(bg.r / 255, bg.g / 255, bg.b / 255);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Whether a variant of a component sets the token on one of its layers. */
export function variantUsesToken(component: Component, tokenId: Id): boolean {
  return (component.variants ?? []).some((variant) => valueTokenRefs(variant.properties).some((ref) => ref.tokenId === tokenId.value));
}

/**
 * Where published releases use a token: the layers and variants, by name. A release never changes, so nothing
 * there can be detached, and instances pinned to it draw what the token gives.
 */
export function releasedTokenPlaces(document: Document, tokenId: Id): { version: string; layer: string }[] {
  return (document.library?.releases ?? []).flatMap((release) => {
    const view: Document = { ...document, tokens: [], components: release.components, manifest: { ...document.manifest, pages: [] } };
    const layers = tokenUsage(view, tokenId).node_bindings.map((ref) => {
      const component = release.components.find((item) => item.id.value === ref.component_id!.value)!;
      return `${component.name} › ${component.nodes.find((node) => node.id.value === ref.node_id.value)!.name}`;
    });
    const variants = release.components.filter((component) => variantUsesToken(component, tokenId)).map((component) => `${component.name} (variant)`);
    return [...new Set([...layers, ...variants])].map((layer) => ({ version: release.version, layer }));
  });
}

/** The tokens that `token` takes its value from: by an alias of its own, of a theme or of a mode. */
export function tokenAliasTargets(token: Token): string[] {
  const targets = token.alias ? [token.alias.value] : [];
  const ofThemes = (modes: Token["modes"]) => {
    for (const mode of [modes?.light, modes?.dark]) {
      const parsed = parseModeAlias(mode);
      if (parsed?.ok) targets.push(parsed.id.value);
    }
  };
  ofThemes(token.modes);
  for (const entry of Object.values(token.mode_values ?? {})) {
    if (entry.alias) targets.push(entry.alias);
    ofThemes(entry.modes);
  }
  return targets;
}

/** One place of a layer that names a token. */
export type NodeTokenRef = { tokenId: string } & Pick<TokenNodeBindingRef, "property" | "variant_axis" | "override_key" | "baseline_grid" | "item">;

/**
 * The places of a map of values keyed as overrides are (`token_bindings.width`, `label.surface.fills`) that name a
 * token. What an instance changed and what a variant of a component sets are such maps: every reader of the tokens
 * in one of them asks here, so that no kind of value is left out of one of them.
 */
export function valueTokenRefs(values: Readonly<Record<string, unknown>>, tokens: readonly Token[] = []): NodeTokenRef[] {
  const refs: NodeTokenRef[] = [];
  // A look value: the tokens of its items, as of a layer's own surface.
  for (const [key, value] of Object.entries(values)) {
    const property = overrideProperty(key);
    const list = (["surface.fills", "surface.strokes", "surface.shadows"] as const).find((name) => name === property);
    if (!list || !Array.isArray(value)) continue;
    for (const use of itemTokenUses({ [list.slice("surface.".length)]: value })) {
      const item: SurfaceItemRef = { list: use.list, item: use.item, ...(use.stop ? { stop: use.stop } : {}) };
      refs.push({ tokenId: use.token_id, property: use.property === "width" ? "width" : "fill", item, override_key: key });
    }
  }
  for (const [key, value] of Object.entries(values)) {
    if (!isPlainObject(value) || typeof value.token_id !== "string") continue;
    // A value of a property names no slot: a yes/no variable shows a layer, any other gives its words.
    const property = key.includes("token_bindings.")
      ? key.slice(key.lastIndexOf(".") + 1)
      : tokens.find((token) => token.id.value === value.token_id)?.kind.kind === "boolean"
        ? "visible"
        : "characters";
    if (isTokenBindingProperty(property)) refs.push({ tokenId: value.token_id, property, override_key: key });
  }
  return refs;
}

export function nodeTokenRefs(node: Node, tokens: readonly Token[] = []): NodeTokenRef[] {
  const refs: NodeTokenRef[] = [];
  for (const property of TOKEN_BINDING_PROPERTIES) {
    const tokenId = node.token_bindings?.[property]?.value;
    if (tokenId !== undefined) refs.push({ tokenId, property });
  }
  refs.push(...valueTokenRefs(node.overrides, tokens));
  for (const [axis, tokenId] of Object.entries(node.variant_tokens ?? {})) {
    refs.push({ tokenId, property: "variant", variant_axis: axis });
  }
  const grid = node.baseline_grid?.typography_token_id?.value;
  if (grid !== undefined) refs.push({ tokenId: grid, property: "typography", baseline_grid: true });
  for (const use of itemTokenUses(node.surface)) {
    const item: SurfaceItemRef = { list: use.list, item: use.item, ...(use.stop ? { stop: use.stop } : {}) };
    refs.push({ tokenId: use.token_id, property: use.property === "width" ? "width" : "fill", item });
  }
  return refs;
}

export function tokenUsage(document: Document, tokenId: Id): TokenUsage {
  const aliased_by: Id[] = document.tokens.filter((token) => tokenAliasTargets(token).includes(tokenId.value)).map((token) => token.id);

  const node_bindings: TokenNodeBindingRef[] = [];
  const collect = (node: Node, owner: { page_id: Id } | { component_id: Id }): void => {
    for (const { tokenId: named, ...ref } of nodeTokenRefs(node, document.tokens)) {
      if (named === tokenId.value) node_bindings.push({ ...owner, node_id: node.id, ...ref });
    }
  };
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) collect(node, { page_id: page.id });
  }
  for (const comp of document.components) {
    for (const node of comp.nodes) collect(node, { component_id: comp.id });
  }
  return { aliased_by, node_bindings };
}

function overrideTokenId(node: Node, key: string): Id | null {
  const raw = node.overrides[key];
  if (!isPlainObject(raw) || typeof raw.token_id !== "string" || !isValidId(raw.token_id)) {
    return null;
  }
  return { value: raw.token_id };
}

/** The token that sets `property` of a layer: its override, else its binding. */
export function boundTokenId(node: Node, property: TokenBindingProperty): Id | null {
  return overrideTokenId(node, `token_bindings.${property}`) ?? node.token_bindings?.[property] ?? null;
}

/** The number a token gives a value of a layer; null: no binding, or no value for this theme. */
function boundNumber(document: Document, node: Node, property: TokenBindingProperty, theme: ArtworkTheme, choice: ModeChoice): number | null {
  const tid = boundTokenId(node, property);
  if (!tid) return null;
  const res = resolveToken(document.tokens, tid, theme, choice);
  if (!res.ok) return null;
  const { typed } = res.value;
  return typed.kind === "number" || typed.kind === "spacing" || typed.kind === "radius" || typed.kind === "font_weight" ? typed.value : null;
}

/** A gap or a padding: a variable may hold a negative number, the field may not. */
const boundSpace = (document: Document, node: Node, property: TokenBindingProperty, theme: ArtworkTheme, choice: ModeChoice): number | null => {
  const value = boundNumber(document, node, property, theme, choice);
  return value === null ? null : Math.max(0, value);
};

export function resolveNodePaint(document: Document, node: Node, theme: ArtworkTheme, choice?: ModeChoice): Paint {
  const local = node.overrides.paint;
  if (isPlainObject(local) && local.kind === "solid") {
    const parsed = parseColorValue({ r: local.r, g: local.g, b: local.b, a: local.a });
    if (parsed.ok) {
      return { kind: "solid", ...parsed.value };
    }
  } else if (isPlainObject(local) && isPlainObject(local.solid)) {
    const parsed = parseColorValue(local.solid);
    if (parsed.ok) {
      return { kind: "solid", ...parsed.value };
    }
  } else if (local === "none" || (isPlainObject(local) && local.kind === "none")) {
    return { kind: "none" };
  }
  const tid = overrideTokenId(node, "token_bindings.fill") ?? node.token_bindings?.fill ?? null;
  if (tid) {
    const res = resolveToken(document.tokens, tid, theme, choice ?? modesAt(document, node));
    if (res.ok && res.value.typed.kind === "color") {
      return { kind: "solid", ...colorWithFactor(res.value.typed.value, node.fill_color_opacity) };
    }
  }
  return node.paint;
}

/**
 * The text style a layer is drawn with: its override, else its typography token, with the values that
 * variables set on top. Null: no style, the layer's own text values apply (`withBoundValues` sets them).
 */
export function resolveNodeTypography(
  document: Document,
  node: Node,
  theme: ArtworkTheme,
  choice: ModeChoice = modesAt(document, node),
): TypographyValue | null {
  const style = nodeTextStyle(document, node, theme, choice);
  if (!style) return null;
  const typography = withTextVariables(document, node, style, theme, choice);
  // The sizes of the active width range come after the style and the variables (`layout.width-text.1`).
  const ranged = rangeTextOf(node);
  return ranged ? { ...typography, ...ranged } : typography;
}

function nodeTextStyle(document: Document, node: Node, theme: ArtworkTheme, choice: ModeChoice): TypographyValue | null {
  const local = node.overrides.typography;
  if (local !== undefined) {
    const parsed = parseTypographyValue(local);
    if (parsed.ok) return parsed.value;
  }
  const tid = boundTokenId(node, "typography");
  if (tid) {
    const res = resolveToken(document.tokens, tid, theme, choice);
    if (res.ok && res.value.typed.kind === "typography") {
      return res.value.typed.value;
    }
  }
  return null;
}

function withTextVariables(
  document: Document,
  node: Node,
  style: TypographyValue,
  theme: ArtworkTheme,
  choice: ModeChoice,
): TypographyValue {
  const size = boundNumber(document, node, "font_size", theme, choice);
  const lineHeight = boundNumber(document, node, "line_height", theme, choice);
  const letterSpacing = boundNumber(document, node, "letter_spacing", theme, choice);
  const weight = boundNumber(document, node, "font_weight", theme, choice);
  const familyId = boundTokenId(node, "font_family");
  const family = familyId ? resolveToken(document.tokens, familyId, theme, choice) : null;
  const familyName = family?.ok && (family.value.typed.kind === "text" || family.value.typed.kind === "font_family") ? family.value.typed.value : null;
  if (size === null && lineHeight === null && letterSpacing === null && weight === null && familyName === null) {
    return style;
  }
  const out = { ...style };
  if (size !== null) out.font_size = fontSizeInRange(size);
  if (lineHeight !== null) out.line_height = lineHeightInRange(lineHeight);
  if (letterSpacing !== null) out.letter_spacing = lengthInRange(letterSpacing);
  if (weight !== null) out.font_weight = weightInRange(weight);
  // A family that is not there leaves the face of the style.
  if (familyName !== null && familyFace(familyName, out.font_weight, document.fonts)) out.font_family = familyName;
  return out;
}

export function resolveNodeLayout(document: Document, node: Node, theme: ArtworkTheme, choice?: ModeChoice): Layout {
  if (node.layout.kind === "none") return node.layout;
  const modes = choice ?? modesAt(document, node);
  const gap = boundSpace(document, node, "gap", theme, modes) ?? node.layout.gap;
  const all = boundSpace(document, node, "padding", theme, modes);
  // A side that no token sets stays as stored. The token of one side wins over the one of the whole padding.
  const padding = { ...node.layout.padding };
  for (const name of ["top", "right", "bottom", "left"] as const) {
    const bound = boundSpace(document, node, `padding_${name}`, theme, modes) ?? all;
    if (bound !== null) padding[name] = bound;
  }

  const baseline = node.layout.baseline === true ? { baseline: true as const } : {};
  const space = strokesTakeSpaceField(node.layout);
  if (node.layout.kind === "wrap") {
    return {
      kind: "wrap",
      gap,
      row_gap: boundSpace(document, node, "row_gap", theme, modes) ?? node.layout.row_gap,
      padding,
      align: node.layout.align,
      ...distributionField(node.layout),
      ...alignContentField(node.layout),
      ...reverseField(node.layout),
      ...stackingField(node.layout),
      ...baseline,
      ...space,
    };
  }
  if (node.layout.kind === "grid") {
    return {
      kind: "grid",
      columns: node.layout.columns,
      gap,
      row_gap: boundSpace(document, node, "row_gap", theme, modes) ?? node.layout.row_gap,
      padding,
      align: node.layout.align,
      ...gridTrackFields(node.layout),
      ...stackingField(node.layout),
      ...baseline,
      ...space,
    };
  }
  return {
    kind: node.layout.kind,
    gap,
    padding,
    align: node.layout.align,
    ...distributionField(node.layout),
    ...reverseField(node.layout),
    ...stackingField(node.layout),
    ...baseline,
    ...space,
  };
}

export function resolveNodeRadius(
  document: Document,
  node: Node,
  theme: ArtworkTheme,
  choice?: ModeChoice,
): number | null {
  const local = node.overrides.radius;
  if (local !== undefined) {
    const parsed = parseNonNegativeScalar(local, "radius");
    if (parsed.ok) return parsed.value;
  }
  return boundSpace(document, node, "radius", theme, choice ?? modesAt(document, node));
}

/**
 * The corners that a token or an override gives a layer, or null when it is drawn with its own.
 * The radius replaces all four of the layer's radii; its smoothing stays. The engine does the same.
 */
export function resolveNodeCorners(
  document: Document,
  node: Node,
  theme: ArtworkTheme,
  choice?: ModeChoice,
): CornerRadii | null {
  const radius = resolveNodeRadius(document, node, theme, choice);
  const own = node.surface?.corners;
  if (radius === null || (!own && radius === 0)) return null;
  return {
    radii: [radius, radius, radius, radius],
    smooth: own?.smooth ?? 0,
    proportion_lock: own?.proportion_lock ?? false,
  };
}

export interface TokenTypeGraphNode {
  id: Id;
  name: string;
  kind: TokenKind["kind"];
  tier: TokenTier | "unclassified";
  alias_target: Id | null;
  mode_alias_targets: { light?: Id; dark?: Id };
  aliased_by: Id[];
}

export interface TokenTypeGraphEdge {
  from: Id;
  to: Id;
  via: "alias" | "modes.light" | "modes.dark";
}

export interface TokenTypeGraph {
  nodes: TokenTypeGraphNode[];
  edges: TokenTypeGraphEdge[];
  by_tier: Record<TokenTier | "unclassified", Id[]>;
}

/** Build a typed dependency graph separating base, semantic and component tiers (DS01). */
export function tokenTypeGraph(tokens: readonly Token[]): TokenTypeGraph {
  const by_tier: Record<TokenTier | "unclassified", Id[]> = {
    base: [],
    semantic: [],
    component: [],
    unclassified: [],
  };
  const edges: TokenTypeGraphEdge[] = [];
  const aliasedBy = new Map<string, Id[]>();
  for (const token of tokens) {
    const targets: Array<{ to: Id; via: TokenTypeGraphEdge["via"] }> = [];
    if (token.alias) targets.push({ to: token.alias, via: "alias" });
    for (const theme of ["light", "dark"] as const) {
      const parsed = parseModeAlias(token.modes?.[theme]);
      if (parsed && parsed.ok) targets.push({ to: parsed.id, via: `modes.${theme}` });
    }
    for (const target of targets) {
      edges.push({ from: token.id, to: target.to, via: target.via });
      const list = aliasedBy.get(target.to.value) ?? [];
      if (!list.some((id) => id.value === token.id.value)) list.push(token.id);
      aliasedBy.set(target.to.value, list);
    }
  }
  const nodes: TokenTypeGraphNode[] = tokens.map((token) => {
    const tier: TokenTier | "unclassified" = isTokenTier(token.tier) ? token.tier : "unclassified";
    by_tier[tier].push(token.id);
    const mode_alias_targets: { light?: Id; dark?: Id } = {};
    for (const theme of ["light", "dark"] as const) {
      const parsed = parseModeAlias(token.modes?.[theme]);
      if (parsed && parsed.ok) mode_alias_targets[theme] = parsed.id;
    }
    return {
      id: token.id,
      name: token.name,
      kind: token.kind.kind,
      tier,
      alias_target: token.alias ?? null,
      mode_alias_targets,
      aliased_by: aliasedBy.get(token.id.value) ?? [],
    };
  });
  return { nodes, edges, by_tier };
}
