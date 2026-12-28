// W3C Design Tokens Community Group (DTCG) compatible export and import subset
// with explicit diagnostics/warnings for unsupported constructs.

import { defaultModeId, modeListShapeError, modeValuesShapeError, validateModes } from "./modes";
import { styleFamilyName, styleFamilyValue } from "./textWeight";
import { canonicalJson, isValidId, type Document, type Id, type Node, type Token, type TokenKind } from "./index";
import {
  colorValueToHex,
  isTokenTier,
  effectiveArtworkTheme,
  parseColorValue,
  parseModeAlias,
  parseNonNegativeScalar,
  parseTypedTokenValue,
  resolveToken,
  validateTokensAndBindings,
  type ArtworkTheme,
  type TokenModes,
  type TokenTier,
  type TypedTokenValue,
} from "./tokens";
import { scopesOfKind, tokenDescriptionError, validateTokenLibrary, type TokenCollection, type TokenScope } from "./tokenLibrary";

export interface DtcgDiagnostic {
  code: string;
  token_id?: string;
  path?: string;
  message: string;
}

export interface DtcgExportOptions {
  theme?: ArtworkTheme;
  include_extensions?: boolean;
}

export interface DtcgExportResult {
  dtcg: Record<string, unknown>;
  warnings: DtcgDiagnostic[];
}

export interface DtcgImportResult {
  tokens: Token[];
  /** The collections the file lists, empty ones included. */
  collections: TokenCollection[];
  warnings: DtcgDiagnostic[];
  errors: DtcgDiagnostic[];
}

/** Options for DTCG / token-exchange import (DS03). */
export interface DtcgImportOptions {
  /** Preserve unknown `$extensions` on tokens (default) or abort with a LOSS_REPORT. */
  unknown_extensions?: "preserve" | "abort";
  /** Treat any dropped/unpreserved construct as LOSS_REPORT error and import no tokens. */
  strict_loss_report?: boolean;
}

/** Supported JSON exchange profile (DS03): nested groups, aliases and px/rem mapping. */
export const TOKEN_EXCHANGE_PROFILE = "layouthero.tokens.exchange" as const;
export const TOKEN_EXCHANGE_VERSION = 1 as const;
export interface TokenExchangeProfile {
  id: typeof TOKEN_EXCHANGE_PROFILE;
  version: typeof TOKEN_EXCHANGE_VERSION;
  format: "dtcg";
  groups: "nested-dot-paths";
  aliases: "dtcg-brace-reference";
  units: { px: 1; rem: 16 };
  unknown_extensions: ["preserve", "abort"];
}

export function tokenExchangeProfile(): TokenExchangeProfile {
  return {
    id: TOKEN_EXCHANGE_PROFILE,
    version: TOKEN_EXCHANGE_VERSION,
    format: "dtcg",
    groups: "nested-dot-paths",
    aliases: "dtcg-brace-reference",
    units: { px: 1, rem: 16 },
    unknown_extensions: ["preserve", "abort"],
  };
}

export interface TokenExchangePackage {
  profile: typeof TOKEN_EXCHANGE_PROFILE;
  version: typeof TOKEN_EXCHANGE_VERSION;
  source: { project_id: string; document_id: string; title: string };
  theme: ArtworkTheme;
  profile_definition: TokenExchangeProfile;
  dtcg: Record<string, unknown>;
  stats: {
    token_count: number;
    alias_count: number;
    groups: string[];
    tiers: Record<string, number>;
  };
  warnings: DtcgDiagnostic[];
}

export interface TokenExchangeImportResult extends DtcgImportResult {
  source: TokenExchangePackage["source"] | null;
  theme: ArtworkTheme | null;
}

function normalizeSegments(name: string): string[] {
  const parts = name
    .split(/[./]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length === 0) return ["token"];
  return parts.map((part) => {
    const cleaned = part.replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^-+|-+$/g, "");
    if (cleaned.length === 0 || cleaned.startsWith("$")) {
      return `t-${cleaned.replace(/^\$+/, "")}`;
    }
    return cleaned;
  });
}

function formatPx(v: number): string {
  return `${v}px`;
}

function insertAtPath(root: Record<string, unknown>, segments: string[], leaf: unknown): void {
  if (segments.length === 0) return;
  let cur = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const existing = cur[key];
    if (typeof existing !== "object" || existing === null || Array.isArray(existing)) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  cur[segments[segments.length - 1]!] = leaf;
}

function typedValueToDtcg(typed: TypedTokenValue, fonts: Document["fonts"]): unknown {
  switch (typed.kind) {
    case "color":
      return colorValueToHex(typed.value);
    case "spacing":
    case "radius":
      return formatPx(typed.value);
    case "number":
    case "text":
    case "boolean":
    case "font_family":
    case "font_weight":
    case "text_case":
      return typed.value;
    case "shadow":
      return typed.value.map((shadow) => ({
        color: colorValueToHex(shadow.color),
        offsetX: formatPx(shadow.offset_x),
        offsetY: formatPx(shadow.offset_y),
        blur: formatPx(shadow.blur),
        spread: formatPx(shadow.spread),
        ...(shadow.kind === "inner" ? { inset: true } : {}),
      }));
    case "typography": {
      const t = typed.value;
      // Another tool reads the name of a typeface, not the id of one of our faces.
      const obj: Record<string, unknown> = {
        fontFamily: styleFamilyName(t.font_family, fonts),
        fontSize: formatPx(t.font_size),
        fontWeight: t.font_weight,
        lineHeight: formatPx(t.line_height),
      };
      if (t.letter_spacing !== undefined) {
        obj.letterSpacing = formatPx(t.letter_spacing);
      }
      return obj;
    }
  }
}

const DTCG_TYPES: Record<TokenKind["kind"], string> = {
  color: "color",
  typography: "typography",
  spacing: "dimension",
  radius: "dimension",
  number: "number",
  text: "string",
  boolean: "boolean",
  shadow: "shadow",
  font_family: "fontFamily",
  font_weight: "fontWeight",
  text_case: "textCase",
};

/** A `$value` that names another token: `{group.name}`. */
function referencePath(value: unknown): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.startsWith("{") && trimmed.endsWith("}") ? trimmed.slice(1, -1).trim() : null;
}

/**
 * Whether an import of `shown` alone would give the token the value and reference it has. When not, the
 * extension keeps them: a rem length, a colour written as hex, a text that reads like a reference.
 */
function readsBack(token: Token, shown: unknown, idByPath: ReadonlyMap<string, string>): boolean {
  const path = referencePath(shown);
  const parsed = path === null ? parseDtcgConcreteValue(token.kind.kind, shown) : null;
  if (parsed && !parsed.ok) return false;
  const alias = token.alias?.value ?? null;
  const read = parsed
    ? { value: parsed.value, alias }
    : { value: null, alias: idByPath.get(path!) ?? "" };
  // A style that holds a bare name which is not drawn is not kept as it was: reading it back repairs it.
  let value: unknown = token.value ?? null;
  if (token.kind.kind === "typography" && isPlainObject(value) && typeof value.font_family === "string") {
    value = { ...value, font_family: styleFamilyValue(value.font_family) };
  }
  return canonicalJson(read) === canonicalJson({ value, alias });
}

/** The order in which an import meets the tokens of a DTCG object. */
function pathsInReadOrder(group: Record<string, unknown>, prefix: string[] = []): string[] {
  if (Object.prototype.hasOwnProperty.call(group, "$value")) return [prefix.join(".")];
  return Object.entries(group).flatMap(([key, value]) =>
    !key.startsWith("$") && isPlainObject(value) ? pathsInReadOrder(value, [...prefix, key]) : [],
  );
}

const hasBindings = (node: Node): boolean => Object.values(node.token_bindings ?? {}).some(Boolean);

export function exportTokensToDtcg(
  document: Document,
  options?: DtcgExportOptions,
): DtcgExportResult {
  const theme = options?.theme ?? effectiveArtworkTheme(document);
  const includeExtensions = options?.include_extensions ?? true;
  const otherTheme: ArtworkTheme = theme === "light" ? "dark" : "light";

  const warnings: DtcgDiagnostic[] = [];
  const pathById = new Map<string, string>();
  const usedPaths = new Set<string>();

  // A path that is also a group cannot hold a token of its own.
  const groupPaths = new Set(
    document.tokens.flatMap((token) => {
      const segments = normalizeSegments(token.name);
      return segments.slice(1).map((_, i) => segments.slice(0, i + 1).join("."));
    }),
  );
  for (const token of document.tokens) {
    const segments = normalizeSegments(token.name);
    let joined = segments.join(".");
    if (usedPaths.has(joined) || groupPaths.has(joined)) {
      segments[segments.length - 1] = `${segments[segments.length - 1]}-${token.id.value}`;
      const newJoined = segments.join(".");
      warnings.push({
        code: "NAME_COLLISION",
        token_id: token.id.value,
        path: newJoined,
        message: `token '${token.name}' collided on DTCG path '${joined}'; disambiguated as '${newJoined}'`,
      });
      joined = newJoined;
    }
    usedPaths.add(joined);
    pathById.set(token.id.value, joined);
  }

  const root: Record<string, unknown> = {};
  const idByPath = new Map([...pathById].map(([id, path]) => [path, id]));
  const ownExtensions: Record<string, unknown>[] = [];
  for (const token of document.tokens) {
    const pathStr = pathById.get(token.id.value)!;
    const segments = pathStr.split(".");
    const dtcgType = DTCG_TYPES[token.kind.kind];
    if (token.kind.kind === "text" || token.kind.kind === "boolean" || token.kind.kind === "text_case") {
      warnings.push({
        code: "NONSTANDARD_DTCG_TYPE",
        token_id: token.id.value,
        path: pathStr,
        message: `token '${token.name}' (${token.kind.kind}) exported as '${dtcgType}', a type DTCG does not define`,
      });
    }

    if ((token.kind.kind === "spacing" || token.kind.kind === "radius") && !includeExtensions) {
      warnings.push({
        code: "DIMENSION_KIND_LOSS",
        token_id: token.id.value,
        path: pathStr,
        message: `token '${token.name}' (${token.kind.kind}) exported as DTCG 'dimension' without $extensions; spacing vs radius distinction is not preserved`,
      });
    }

    const modeEntry = token.modes?.[theme];
    const modeAliasParsed = modeEntry !== undefined ? parseModeAlias(modeEntry) : null;
    const modeAlias = modeAliasParsed && modeAliasParsed.ok ? modeAliasParsed.id : null;
    const otherModeEntry = token.modes?.[otherTheme];

    if (otherModeEntry !== undefined && otherModeEntry !== null) {
      warnings.push({
        code: "THEME_MODES_SUBSET",
        token_id: token.id.value,
        path: pathStr,
        message: `token '${token.name}' defines multiple artwork theme modes; standard DTCG $value exported ${theme} mode only`,
      });
    }
    if (modeAlias) {
      warnings.push({
        code: "PER_MODE_ALIAS_FLATTENED",
        token_id: token.id.value,
        path: pathStr,
        message: `token '${token.name}' uses a per-mode alias in ${theme}; flattened to DTCG alias reference`,
      });
    }

    const effectiveAlias =
      modeAlias ?? (modeEntry === undefined || modeEntry === null ? token.alias : null);

    let dtcgValue: unknown = null;
    if (effectiveAlias) {
      const targetPath = pathById.get(effectiveAlias.value);
      if (targetPath) {
        dtcgValue = `{${targetPath}}`;
      } else {
        warnings.push({
          code: "UNRESOLVED_ALIAS",
          token_id: token.id.value,
          path: pathStr,
          message: `token '${token.name}' references unknown alias '${effectiveAlias.value}'`,
        });
      }
    } else {
      const resolved = resolveToken(document.tokens, token.id, theme);
      if (resolved.ok) {
        if (resolved.value.missing_theme_value) {
          warnings.push({
            code: "MISSING_THEME_VALUE",
            token_id: token.id.value,
            path: pathStr,
            message: `token '${token.name}' lacks explicit ${theme} mode value; exported fallback value`,
          });
        }
        dtcgValue = typedValueToDtcg(resolved.value.typed, document.fonts);
      } else {
        warnings.push({
          code: "TOKEN_RESOLUTION_FAILED",
          token_id: token.id.value,
          path: pathStr,
          message: resolved.error.message,
        });
      }
    }

    const leaf: Record<string, unknown> = {
      $type: dtcgType,
      $value: dtcgValue,
    };
    if (token.description != null) leaf.$description = token.description;
    if (includeExtensions) {
      const lhExt: Record<string, unknown> = {
        id: token.id.value,
        kind: token.kind.kind,
      };
      if (token.modes && (token.modes.light !== undefined || token.modes.dark !== undefined)) {
        lhExt.modes = token.modes;
      }
      if (token.tier != null) {
        lhExt.tier = token.tier;
      }
      if (token.collection) {
        lhExt.collection = token.collection.value;
      }
      if (token.mode_values) {
        lhExt.mode_values = token.mode_values;
      }
      if (token.scopes) {
        lhExt.scopes = token.scopes;
      }
      if (token.alias) {
        lhExt.alias = token.alias.value;
      }
      if (normalizeSegments(token.name).join(".") !== token.name || pathStr !== token.name) {
        lhExt.name = token.name;
      }
      // What `$value` alone does not give back; it counts only while `$value` stays as written here.
      if (!readsBack(token, dtcgValue, idByPath)) {
        lhExt.stored = { value: token.value ?? null, alias: token.alias?.value ?? null, shown: dtcgValue };
      }
      ownExtensions.push(lhExt);
      const mergedExtensions: Record<string, unknown> = {};
      if (token.extensions) {
        for (const [key, value] of Object.entries(token.extensions)) {
          if (key !== "com.layouthero") {
            mergedExtensions[key] = value;
          }
        }
      }
      leaf.$extensions = {
        "com.layouthero": lhExt,
        ...mergedExtensions,
      };
    }
    insertAtPath(root, segments, leaf);
  }

  const inOrder = document.tokens.map((token) => pathById.get(token.id.value)!);
  if (includeExtensions && pathsInReadOrder(root).join("\n") !== inOrder.join("\n")) {
    ownExtensions.forEach((extension, order) => (extension.order = order));
  }
  const collections = document.token_collections ?? [];
  if (includeExtensions && collections.length > 0) {
    root.$extensions = {
      "com.layouthero": {
        collections: collections.map((collection) => ({
          id: collection.id.value,
          name: collection.name,
          ...(collection.description !== undefined ? { description: collection.description } : {}),
          ...(collection.modes ? { modes: collection.modes } : {}),
          ...(collection.default_mode !== undefined ? { default_mode: collection.default_mode } : {}),
        })),
      },
    };
  }
  if (!includeExtensions && (collections.length > 0 || document.tokens.some((token) => token.scopes))) {
    warnings.push({
      code: "COLLECTIONS_AND_SCOPES_OMITTED",
      message: "collections and scopes of tokens need $extensions; they are not in this export",
    });
  }

  const boundNodeCount = [
    ...document.manifest.pages.flatMap((page) => page.nodes),
    ...document.components.flatMap((component) => component.nodes),
  ].filter(hasBindings).length;
  if (boundNodeCount > 0) {
    warnings.push({
      code: "NODE_BINDINGS_OMITTED",
      message: `${boundNodeCount} node(s) have token bindings; DTCG token JSON carries token definitions only`,
    });
  }

  return { dtcg: root, warnings };
}

interface CollectedEntry {
  id: Id;
  path: string;
  kind: TokenKind["kind"];
  value: unknown;
  aliasPath: string | null;
  modes?: TokenModes;
  tier?: TokenTier;
  extensions?: Record<string, unknown>;
  collection?: Id;
  mode_values?: Token["mode_values"];
  description?: string;
  scopes?: TokenScope[];
  extAliasId?: string;
  /** The name of the token when its path cannot say it. */
  name?: string;
  order?: number;
  /** The value and reference the file kept for a `$value` that does not give them back. */
  stored?: { value: unknown; alias: string | null };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The collections a file of ours lists on its root; what another file says there is not ours. */
function readCollections(root: Record<string, unknown>, warnings: DtcgDiagnostic[]): TokenCollection[] {
  const own = isPlainObject(root.$extensions) ? root.$extensions["com.layouthero"] : undefined;
  const listed = isPlainObject(own) && Array.isArray(own.collections) ? own.collections : [];
  const collections: TokenCollection[] = [];
  for (const entry of listed) {
    const item = isPlainObject(entry) ? entry : {};
    const { id, name, description } = item;
    if (typeof id !== "string" || !isValidId(id) || typeof name !== "string" || name.trim().length === 0 || collections.some((c) => c.id.value === id)) {
      warnings.push({ code: "UNSUPPORTED_COLLECTION", message: "a collection without a usable id and name was skipped" });
      continue;
    }
    const collection: TokenCollection = {
      id: { value: id },
      name,
      ...(typeof description === "string" && tokenDescriptionError(description) === null ? { description } : {}),
    };
    if (item.modes !== undefined) {
      const modes = item.modes as NonNullable<TokenCollection["modes"]>;
      const given = typeof item.default_mode === "string" ? item.default_mode : undefined;
      const read: TokenCollection = { ...collection, modes, ...(given !== undefined ? { default_mode: given } : {}) };
      const wrong = modeListShapeError(modes) ?? validateModes({ tokens: [], token_collections: [read], manifest: { pages: [] } as unknown as Document["manifest"], components: [] })?.message;
      if (wrong) warnings.push({ code: "UNSUPPORTED_MODES", message: `the modes of the collection '${name}' were left out: ${wrong}` });
      else Object.assign(collection, read);
    }
    collections.push(collection);
  }
  return collections;
}

function parseDtcgDimension(
  raw: unknown,
  label: string,
): { ok: true; value: number; unit_mapped?: { from: string; to: string; factor: number } } | { ok: false; error: string } {
  if (typeof raw === "number") {
    return parseNonNegativeScalar(raw, label);
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${label} must be a px/rem string or number` };
  }
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.endsWith("ms") || (lower.endsWith("s") && !lower.endsWith("ms"))) {
    const unit = lower.endsWith("ms") ? "ms" : "s";
    return {
      ok: false,
      error: `time unit '${unit}' is not a length; '${trimmed}' cannot be used where a length (px or rem) is required`,
    };
  }
  let numRaw: string;
  let factor = 1;
  let mappedFrom: string | null = null;
  if (trimmed.endsWith("px")) {
    numRaw = trimmed.slice(0, -2).trim();
  } else if (trimmed.endsWith("rem")) {
    numRaw = trimmed.slice(0, -3).trim();
    factor = 16;
    mappedFrom = "rem";
  } else {
    return {
      ok: false,
      error: `unsupported dimension unit in '${trimmed}' (supported: px, rem)`,
    };
  }
  // Number("") is 0, so a bare unit such as "px" must be rejected explicitly.
  const num = numRaw === "" ? Number.NaN : Number(numRaw);
  if (!Number.isFinite(num)) {
    return { ok: false, error: `invalid dimension '${trimmed}'` };
  }
  const scalar = parseNonNegativeScalar(num * factor, label);
  if (!scalar.ok) return scalar;
  return mappedFrom
    ? { ok: true, value: scalar.value, unit_mapped: { from: mappedFrom, to: "px", factor } }
    : { ok: true, value: scalar.value };
}

interface UnitMapDiagnostic {
  code: "UNIT_MAPPED";
  message: string;
}

function unitMapFor(
  result: { unit_mapped?: { from: string; to: string; factor: number } },
  raw: unknown,
): UnitMapDiagnostic[] {
  if (!result.unit_mapped) return [];
  const { from, to, factor } = result.unit_mapped;
  return [
    {
      code: "UNIT_MAPPED",
      message: `unit mapping ${from} -> ${to} (factor ${factor}) applied to '${String(raw)}'`,
    },
  ];
}

/** One shadow or a list of them; lengths in px or rem, `inset` for one inside. */
function parseDtcgShadow(raw: unknown): { ok: true; value: unknown; diagnostics?: UnitMapDiagnostic[] } | { ok: false; error: string } {
  const diagnostics: UnitMapDiagnostic[] = [];
  const shadows: unknown[] = [];
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    if (!isPlainObject(item)) return { ok: false, error: "shadow $value must be an object or a list of objects" };
    const lengths: number[] = [];
    for (const [key, given] of [["offsetX", item.offsetX], ["offsetY", item.offsetY], ["blur", item.blur], ["spread", item.spread ?? 0]] as const) {
      // An offset may point left or up.
      const negative = typeof given === "string" && given.trim().startsWith("-") && key.startsWith("offset");
      const parsed = typeof given === "number" && key.startsWith("offset")
        ? { ok: true as const, value: given }
        : parseDtcgDimension(negative ? (given as string).trim().slice(1) : given, `shadow.${key}`);
      if (!parsed.ok) return parsed;
      diagnostics.push(...unitMapFor(parsed, given));
      lengths.push(negative ? -parsed.value : parsed.value);
    }
    const [offset_x, offset_y, blur, spread] = lengths;
    shadows.push({ kind: item.inset === true ? "inner" : "outer", offset_x, offset_y, blur, spread, color: item.color });
  }
  const validated = parseTypedTokenValue("shadow", shadows);
  return validated.ok ? { ok: true, value: validated.value.value, diagnostics } : validated;
}

function parseDtcgConcreteValue(
  kind: TokenKind["kind"],
  raw: unknown,
):
  | { ok: true; value: unknown; diagnostics?: UnitMapDiagnostic[] }
  | { ok: false; error: string } {
  switch (kind) {
    case "shadow":
      return parseDtcgShadow(raw);
    case "font_family": {
      // A list of families: the first one is the one drawn.
      const family = Array.isArray(raw) ? raw[0] : raw;
      const parsed = parseTypedTokenValue(kind, family);
      return parsed.ok ? { ok: true, value: parsed.value.value } : parsed;
    }
    case "font_weight":
    case "text_case":
    case "number":
    case "text":
    case "boolean": {
      const parsed = parseTypedTokenValue(kind, raw);
      return parsed.ok ? { ok: true, value: parsed.value.value } : parsed;
    }
    case "color":
      return parseColorValue(raw);
    case "spacing": {
      const parsed = parseDtcgDimension(raw, "spacing");
      if (!parsed.ok) return parsed;
      return { ok: true, value: parsed.value, diagnostics: unitMapFor(parsed, raw) };
    }
    case "radius": {
      const parsed = parseDtcgDimension(raw, "radius");
      if (!parsed.ok) return parsed;
      return { ok: true, value: parsed.value, diagnostics: unitMapFor(parsed, raw) };
    }
    case "typography": {
      if (!isPlainObject(raw)) {
        return { ok: false, error: "typography $value must be an object" };
      }
      const ffRaw = raw.fontFamily ?? raw.font_family;
      const fontFamily =
        typeof ffRaw === "string"
          ? ffRaw
          : Array.isArray(ffRaw) && typeof ffRaw[0] === "string"
            ? ffRaw[0]
            : null;
      if (!fontFamily) {
        return { ok: false, error: "typography.fontFamily must be a string" };
      }
      const diagnostics: UnitMapDiagnostic[] = [];
      const fsRaw = raw.fontSize ?? raw.font_size;
      const fsRes = parseDtcgDimension(fsRaw, "typography.fontSize");
      if (!fsRes.ok) return fsRes;
      diagnostics.push(...unitMapFor(fsRes, fsRaw));
      const fw = raw.fontWeight ?? raw.font_weight;
      if (typeof fw !== "number" || !Number.isInteger(fw)) {
        return { ok: false, error: "typography.fontWeight must be an integer" };
      }
      const lhRaw = raw.lineHeight ?? raw.line_height;
      let lh: number;
      if (typeof lhRaw === "number") {
        lh = lhRaw;
      } else {
        const lhRes = parseDtcgDimension(lhRaw, "typography.lineHeight");
        if (!lhRes.ok) return lhRes;
        diagnostics.push(...unitMapFor(lhRes, lhRaw));
        lh = lhRes.value;
      }
      const candidate: Record<string, unknown> = {
        font_family: styleFamilyValue(fontFamily),
        font_size: fsRes.value,
        line_height: lh,
        font_weight: fw,
      };
      const lsRaw = raw.letterSpacing ?? raw.letter_spacing;
      if (lsRaw !== undefined && lsRaw !== null) {
        if (typeof lsRaw === "number") {
          candidate.letter_spacing = lsRaw;
        } else if (
          typeof lsRaw === "string" &&
          (lsRaw.trim().endsWith("px") || lsRaw.trim().endsWith("rem"))
        ) {
          const trim = lsRaw.trim();
          const isRem = trim.endsWith("rem");
          const parsed = Number(trim.slice(0, isRem ? -3 : -2).trim());
          if (!Number.isFinite(parsed)) {
            return { ok: false, error: "invalid letterSpacing" };
          }
          candidate.letter_spacing = isRem ? parsed * 16 : parsed;
          if (isRem) {
            diagnostics.push({
              code: "UNIT_MAPPED",
              message: `unit mapping rem -> px (factor 16) applied to '${trim}'`,
            });
          }
        } else {
          return { ok: false, error: "unsupported letterSpacing unit" };
        }
      }
      const validated = parseTypedTokenValue("typography", candidate);
      return validated.ok
        ? { ok: true, value: validated.value.value, diagnostics }
        : validated;
    }
  }
}

export function importTokensFromDtcg(
  raw: unknown,
  options?: DtcgImportOptions,
): DtcgImportResult {
  const unknownPolicy = options?.unknown_extensions ?? "preserve";
  const strictLoss = options?.strict_loss_report ?? false;
  const warnings: DtcgDiagnostic[] = [];
  const errors: DtcgDiagnostic[] = [];
  if (!isPlainObject(raw)) {
    errors.push({ code: "INVALID_FORMAT", message: "DTCG root must be a JSON object" });
    return { tokens: [], collections: [], warnings, errors };
  }

  const collections = readCollections(raw, warnings);
  const collectionIds = new Set(collections.map((collection) => collection.id.value));
  /** The modes beside the default one of each collection that has them. */
  const otherModes = new Map(collections.map((collection) => [collection.id.value, new Set((collection.modes ?? []).map((mode) => mode.id).filter((mode) => mode !== defaultModeId(collection)))]));
  const entries: CollectedEntry[] = [];
  const walk = (
    obj: Record<string, unknown>,
    prefix: string[],
    inheritedType: string | null,
  ): void => {
    const groupType = typeof obj.$type === "string" ? obj.$type : inheritedType;
    if (Object.prototype.hasOwnProperty.call(obj, "$value")) {
      const path = prefix.join(".");
      const extensionsObj = isPlainObject(obj.$extensions) ? obj.$extensions : null;
      const extObj = extensionsObj
        ? (extensionsObj["com.layouthero"] as Record<string, unknown> | undefined)
        : undefined;
      const extId =
        isPlainObject(extObj) && typeof extObj.id === "string" && isValidId(extObj.id)
          ? extObj.id
          : null;
      const fallbackId = `tok-${path.replace(/\./g, "-")}`;
      const id: Id = { value: extId ?? (isValidId(fallbackId) ? fallbackId : `tok-${entries.length + 1}`) };

      const preservedExtensions: Record<string, unknown> = {};
      if (extensionsObj) {
        for (const [extKey, extVal] of Object.entries(extensionsObj)) {
          if (extKey === "com.layouthero") continue;
          if (unknownPolicy === "abort" || strictLoss) {
            errors.push({
              code: "LOSS_REPORT",
              token_id: id.value,
              path,
              message: `unknown extension '${extKey}' at token '${path}' cannot be verified; import aborted without mutation`,
            });
          } else {
            preservedExtensions[extKey] = extVal;
            warnings.push({
              code: "EXTENSION_PRESERVED",
              token_id: id.value,
              path,
              message: `unknown extension '${extKey}' at token '${path}' preserved in token.extensions`,
            });
          }
        }
      }

      const extKind =
        isPlainObject(extObj) && typeof extObj.kind === "string" && Object.prototype.hasOwnProperty.call(DTCG_TYPES, extObj.kind)
          ? (extObj.kind as TokenKind["kind"])
          : null;

      const dtcgType = typeof obj.$type === "string" ? obj.$type : inheritedType;
      let kind: TokenKind["kind"] | null = extKind;
      if (!kind) {
        if (dtcgType === "color") kind = "color";
        else if (dtcgType === "typography") kind = "typography";
        else if (dtcgType === "number") kind = "number";
        else if (dtcgType === "string") kind = "text";
        else if (dtcgType === "boolean") kind = "boolean";
        else if (dtcgType === "shadow") kind = "shadow";
        else if (dtcgType === "fontFamily") kind = "font_family";
        else if (dtcgType === "fontWeight") kind = "font_weight";
        else if (dtcgType === "textCase") kind = "text_case";
        else if (dtcgType === "dimension") {
          kind = path.toLowerCase().includes("radius") ? "radius" : "spacing";
        } else if (dtcgType) {
          const loss: DtcgDiagnostic = {
            code: "UNSUPPORTED_DTCG_TYPE",
            token_id: id.value,
            path,
            message: `unsupported DTCG $type '${dtcgType}'; token skipped`,
          };
          if (strictLoss) errors.push({ ...loss, code: "LOSS_REPORT" });
          else warnings.push(loss);
          return;
        } else {
          const loss: DtcgDiagnostic = {
            code: "MISSING_DTCG_TYPE",
            token_id: id.value,
            path,
            message: "missing DTCG $type; token skipped",
          };
          if (strictLoss) errors.push({ ...loss, code: "LOSS_REPORT" });
          else warnings.push(loss);
          return;
        }
      }

      const modes =
        isPlainObject(extObj) && isPlainObject(extObj.modes)
          ? (extObj.modes as TokenModes)
          : undefined;
      const tier =
        isPlainObject(extObj) && isTokenTier(extObj.tier) ? extObj.tier : undefined;
      const extAliasId =
        isPlainObject(extObj) && typeof extObj.alias === "string" && isValidId(extObj.alias)
          ? extObj.alias
          : undefined;

      const rawVal = obj.$value;
      const own = isPlainObject(extObj) ? extObj : {};
      const dropped = (code: string, message: string) => {
        const loss: DtcgDiagnostic = { code, token_id: id.value, path, message };
        if (strictLoss) errors.push({ ...loss, code: "LOSS_REPORT" });
        else warnings.push(loss);
      };
      let collection: Id | undefined;
      if (typeof own.collection === "string") {
        if (collectionIds.has(own.collection)) collection = { value: own.collection };
        else dropped("UNKNOWN_COLLECTION", `the file does not list the collection '${own.collection}' of '${path}'`);
      }
      const fitting: readonly string[] = scopesOfKind(kind);
      const named_scopes = Array.isArray(own.scopes) ? own.scopes : [];
      const scopes = [...new Set(named_scopes.filter((scope): scope is TokenScope => fitting.includes(scope as string)))];
      if (scopes.length !== named_scopes.length) dropped("UNSUPPORTED_SCOPE", `a scope of '${path}' does not fit a ${kind} token and was left out`);
      let mode_values: Token["mode_values"];
      if (own.mode_values !== undefined) {
        if (modeValuesShapeError(own.mode_values) !== null) {
          dropped("UNSUPPORTED_MODE_VALUES", `the values of the modes of '${path}' were left out: they are not one entry for each mode`);
        } else {
          const given = Object.entries(own.mode_values as NonNullable<Token["mode_values"]>);
          const known = given.filter(([mode]) => collection && otherModes.get(collection.value)?.has(mode));
          if (known.length !== given.length) dropped("UNKNOWN_MODE", `values of '${path}' for a mode its collection does not have were left out`);
          if (known.length > 0) mode_values = Object.fromEntries(known);
        }
      }
      let description: string | undefined;
      if (typeof obj.$description === "string") {
        const tooLong = tokenDescriptionError(obj.$description);
        if (tooLong) dropped("UNSUPPORTED_DESCRIPTION", `'${path}': ${tooLong}`);
        else description = obj.$description;
      }
      const named = typeof own.name === "string" && own.name.trim().length > 0 ? own.name : null;
      // The name counts while the token still stands where that name puts it.
      const namedPath = named === null ? null : normalizeSegments(named).join(".");
      const shared = {
        id,
        path,
        kind,
        modes,
        ...(tier ? { tier } : {}),
        ...(namedPath !== null && (path === namedPath || path === `${namedPath}-${id.value}`) ? { name: named! } : {}),
        ...(typeof own.order === "number" ? { order: own.order } : {}),
        ...(Object.keys(preservedExtensions).length > 0 ? { extensions: preservedExtensions } : {}),
        ...(collection ? { collection } : {}),
        ...(mode_values ? { mode_values } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(scopes.length > 0 ? { scopes } : {}),
      };
      const stored = isPlainObject(own.stored) ? own.stored : null;
      if (stored && canonicalJson(stored.shown) === canonicalJson(rawVal)) {
        const alias = typeof stored.alias === "string" && isValidId(stored.alias) ? stored.alias : null;
        entries.push({ ...shared, value: null, aliasPath: null, stored: { value: stored.value ?? null, alias } });
        return;
      }
      const reference = referencePath(rawVal);
      if (reference !== null) {
        entries.push({ ...shared, value: null, aliasPath: reference, ...(extAliasId ? { extAliasId } : {}) });
        return;
      }

      const parsed = parseDtcgConcreteValue(kind, rawVal);
      if (!parsed.ok) {
        const loss: DtcgDiagnostic = {
          code: "UNSUPPORTED_DTCG_VALUE",
          token_id: id.value,
          path,
          message: parsed.error,
        };
        if (strictLoss) errors.push({ ...loss, code: "LOSS_REPORT" });
        else warnings.push(loss);
        return;
      }
      for (const diag of parsed.diagnostics ?? []) {
        warnings.push({
          code: diag.code,
          token_id: id.value,
          path,
          message: diag.message,
        });
      }
      entries.push({ ...shared, value: parsed.value, aliasPath: null, ...(extAliasId ? { extAliasId } : {}) });
      return;
    }

    // Group-level unknown extensions cannot be attached to a token and are a loss.
    if (isPlainObject(obj.$extensions)) {
      const groupPath = prefix.join(".") || "$";
      for (const extKey of Object.keys(obj.$extensions)) {
        if (extKey === "com.layouthero") continue;
        if (unknownPolicy === "abort" || strictLoss) {
          errors.push({
            code: "LOSS_REPORT",
            path: groupPath,
            message: `unknown group extension '${extKey}' at '${groupPath}' cannot be preserved; import aborted without mutation`,
          });
        } else {
          warnings.push({
            code: "EXTENSION_LOSS",
            path: groupPath,
            message: `unknown group extension '${extKey}' at '${groupPath}' cannot be preserved on token level`,
          });
        }
      }
    }

    for (const [key, val] of Object.entries(obj)) {
      if (key.startsWith("$")) continue;
      if (isPlainObject(val)) {
        walk(val, [...prefix, key], groupType);
      }
    }
  };

  walk(raw, [], null);

  if (errors.some((e) => e.code === "LOSS_REPORT")) {
    return { tokens: [], collections: [], warnings, errors };
  }

  const pathToId = new Map<string, Id>();
  for (const entry of entries) {
    pathToId.set(entry.path, entry.id);
  }

  if (entries.every((entry) => entry.order !== undefined)) entries.sort((a, b) => a.order! - b.order!);
  const tokens: Token[] = [];
  for (const entry of entries) {
    let alias: Id | null = null;
    let value: unknown = null;
    if (entry.aliasPath !== null) {
      const target = pathToId.get(entry.aliasPath);
      if (!target) {
        errors.push({
          code: "UNKNOWN_ALIAS",
          token_id: entry.id.value,
          path: entry.path,
          message: `token '${entry.path}' references unknown DTCG alias '{${entry.aliasPath}}'`,
        });
        continue;
      }
      alias = target;
    } else {
      value = entry.stored ? entry.stored.value : entry.value;
      const fallback = entry.stored ? entry.stored.alias : entry.extAliasId;
      if (fallback) {
        const targetId = entries.find((e) => e.id.value === fallback)?.id;
        if (!targetId) {
          errors.push({
            code: "UNKNOWN_ALIAS",
            token_id: entry.id.value,
            path: entry.path,
            message: `token '${entry.path}' references unknown fallback alias '${fallback}'`,
          });
          continue;
        }
        alias = targetId;
      }
    }
    tokens.push({
      id: entry.id,
      name: entry.name ?? entry.path,
      kind: { kind: entry.kind },
      value,
      alias,
      ...(entry.modes ? { modes: entry.modes } : {}),
      ...(entry.tier ? { tier: entry.tier } : {}),
      ...(entry.extensions ? { extensions: entry.extensions } : {}),
      ...(entry.collection ? { collection: entry.collection } : {}),
      ...(entry.mode_values ? { mode_values: entry.mode_values } : {}),
      ...(entry.description !== undefined ? { description: entry.description } : {}),
      ...(entry.scopes ? { scopes: entry.scopes } : {}),
    });
  }

  const valErr =
    validateTokensAndBindings(tokens, [], []) ??
    validateTokenLibrary({ tokens, token_collections: collections }) ??
    validateModes({ tokens, token_collections: collections, manifest: { pages: [] } as unknown as Document["manifest"], components: [] });
  if (valErr) {
    errors.push({
      code: valErr.code,
      message: valErr.message,
    });
  }

  return { tokens, collections, warnings, errors };
}

export interface TokenExchangeExportResult {
  package: TokenExchangePackage;
  warnings: DtcgDiagnostic[];
}

/** Export a portable token-exchange package for moving a token library between projects (DS03). */
export function exportTokenExchangePackage(
  document: Document,
  options?: { theme?: ArtworkTheme },
): TokenExchangeExportResult {
  const theme = options?.theme ?? effectiveArtworkTheme(document);
  const exported = exportTokensToDtcg(document, { theme, include_extensions: true });
  const groups = new Set<string>();
  const tiers: Record<string, number> = {};
  let aliasCount = 0;
  for (const token of document.tokens) {
    const first = token.name.split(/[./]/)[0]?.trim();
    if (first) groups.add(first);
    const tier = isTokenTier(token.tier) ? token.tier : "unclassified";
    tiers[tier] = (tiers[tier] ?? 0) + 1;
    const hasModeAlias = (["light", "dark"] as const).some((t) => {
      const parsed = parseModeAlias(token.modes?.[t]);
      return Boolean(parsed && parsed.ok);
    });
    if (token.alias || hasModeAlias) aliasCount += 1;
  }
  const pkg: TokenExchangePackage = {
    profile: TOKEN_EXCHANGE_PROFILE,
    version: TOKEN_EXCHANGE_VERSION,
    source: {
      project_id: document.manifest.project_id.value,
      document_id: document.manifest.document_id.value,
      title: document.manifest.title,
    },
    theme,
    profile_definition: tokenExchangeProfile(),
    dtcg: exported.dtcg,
    stats: {
      token_count: document.tokens.length,
      alias_count: aliasCount,
      groups: [...groups].sort(),
      tiers,
    },
    warnings: exported.warnings,
  };
  return { package: pkg, warnings: exported.warnings };
}

/** Import a token-exchange package; rejects unknown profile/version or loss-aborted payloads (DS03). */
export function importTokenExchangePackage(
  raw: unknown,
  options?: DtcgImportOptions,
): TokenExchangeImportResult {
  const errors: DtcgDiagnostic[] = [];
  const warnings: DtcgDiagnostic[] = [];
  if (!isPlainObject(raw)) {
    errors.push({ code: "INVALID_FORMAT", message: "token exchange package must be a JSON object" });
    return { tokens: [], collections: [], warnings, errors, source: null, theme: null };
  }
  if (raw.profile !== TOKEN_EXCHANGE_PROFILE) {
    errors.push({
      code: "UNSUPPORTED_PROFILE",
      message: `unsupported token exchange profile '${String(raw.profile)}'`,
    });
  }
  if (raw.version !== TOKEN_EXCHANGE_VERSION) {
    errors.push({
      code: "UNSUPPORTED_VERSION",
      message: `unsupported token exchange version '${String(raw.version)}'`,
    });
  }
  if (!isPlainObject(raw.dtcg)) {
    errors.push({ code: "INVALID_FORMAT", message: "token exchange package dtcg must be an object" });
  }
  if (errors.length > 0) {
    return { tokens: [], collections: [], warnings, errors, source: null, theme: null };
  }
  const imported = importTokensFromDtcg(raw.dtcg, options);
  const source = isPlainObject(raw.source)
    ? {
        project_id: String(raw.source.project_id ?? ""),
        document_id: String(raw.source.document_id ?? ""),
        title: String(raw.source.title ?? ""),
      }
    : null;
  const theme: ArtworkTheme | null =
    raw.theme === "dark" ? "dark" : raw.theme === "light" ? "light" : null;
  return {
    tokens: imported.tokens,
    collections: imported.collections,
    warnings: imported.warnings,
    errors: imported.errors,
    source,
    theme,
  };
}
