// V5-F05 (0.3.1): collections, descriptions and scopes of tokens (`tokens.library.1`). Mirrors `token_library.rs`.

import { ValidationError, type Document, type Id, type Token, type TokenKind } from "./index";
import type { TokenMode } from "./modes";
import type { TokenBindingProperty } from "./tokens";

/** A named set of tokens. The list in the document keeps its order and an empty one. */
export interface TokenCollection {
  id: Id;
  name: string;
  description?: string;
  /** Its modes, in the order they are shown. A collection with modes is one axis (`tokens.modes.2`). */
  modes?: TokenMode[];
  /** The mode that holds the tokens' own values; absent: the first one. */
  default_mode?: string;
}

export const MAX_TOKEN_DESCRIPTION_CHARS = 10_000;

/** Where a token may be used, by the kinds that take the name. A token without scopes fits everywhere its kind does. */
const SCOPES = {
  color: ["fill", "stroke", "shadow", "gradient"],
  number: ["size", "spacing", "radius", "text_style", "opacity", "rotation", "stroke_width"],
  text: ["content", "typeface"],
} as const;

export type TokenScope = (typeof SCOPES)[keyof typeof SCOPES][number];

/** The scopes a token of this kind may name; none for a kind that has one place only. */
export function scopesOfKind(kind: TokenKind["kind"]): readonly TokenScope[] {
  if (kind === "color") return SCOPES.color;
  if (kind === "number" || kind === "spacing" || kind === "radius") return SCOPES.number;
  return kind === "text" ? SCOPES.text : [];
}

/** The scope a binding of a layer asks for; null: every token of a fitting kind may go there. */
export function scopeOfBinding(property: TokenBindingProperty): TokenScope | null {
  switch (property) {
    case "fill":
      return "fill";
    case "gap":
    case "row_gap":
    case "padding":
    case "padding_top":
    case "padding_right":
    case "padding_bottom":
    case "padding_left":
      return "spacing";
    case "radius":
      return "radius";
    case "width":
    case "height":
    case "min_width":
    case "max_width":
    case "min_height":
    case "max_height":
      return "size";
    case "font_size":
    case "line_height":
    case "letter_spacing":
    case "paragraph_spacing":
    case "paragraph_indent":
    case "font_weight":
      return "text_style";
    case "opacity":
      return "opacity";
    case "rotation":
      return "rotation";
    case "font_family":
      return "typeface";
    case "characters":
      return "content";
    default:
      return null;
  }
}

/** Whether the scopes of a token let it go where `scope` is asked for. */
export const scopeAllows = (token: Pick<Token, "scopes">, scope: TokenScope | null): boolean =>
  scope === null || !token.scopes || token.scopes.includes(scope);

export function tokenScopeError(kind: TokenKind["kind"], scopes: readonly string[]): string | null {
  const fitting: readonly string[] = scopesOfKind(kind);
  if (fitting.length === 0) return `a ${kind} token takes no scopes`;
  if (scopes.length === 0) return "a list of scopes names at least one";
  const unfit = scopes.find((scope) => !fitting.includes(scope));
  if (unfit !== undefined) return `a ${kind} token has no scope '${unfit}'`;
  return new Set(scopes).size === scopes.length ? null : "a scope is named twice";
}

export function tokenDescriptionError(description: string): string | null {
  return [...description].length <= MAX_TOKEN_DESCRIPTION_CHARS ? null : `a description has at most ${MAX_TOKEN_DESCRIPTION_CHARS} characters`;
}

/** What the collections, descriptions and scopes of a document must satisfy. */
export function validateTokenLibrary(document: Pick<Document, "tokens" | "token_collections">): ValidationError | null {
  const invalid = (message: string, id: string) => new ValidationError("INVALID_FORMAT", message, { id });
  const known = new Set<string>();
  for (const collection of document.token_collections ?? []) {
    const id = collection.id.value;
    if (collection.name.trim().length === 0) return invalid(`Token collection ${id} name must be non-empty`, id);
    const described = tokenDescriptionError(collection.description ?? "");
    if (described) return invalid(`Token collection '${collection.name}': ${described}`, id);
    known.add(id);
  }
  for (const token of document.tokens) {
    const id = token.id.value;
    if (token.collection && !known.has(token.collection.value)) {
      return new ValidationError("DANGLING_REFERENCE", `Token '${token.name}' names a collection that is not there: ${token.collection.value}`, {
        id: token.collection.value,
      });
    }
    const described = tokenDescriptionError(token.description ?? "");
    if (described) return invalid(`Token '${token.name}': ${described}`, id);
    const scoped = token.scopes ? tokenScopeError(token.kind.kind, token.scopes) : null;
    if (scoped) return invalid(`Token '${token.name}': ${scoped}`, id);
  }
  return null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a raw document holds a collection, or a token with a collection, a description or scopes. */
export function documentUsesTokenLibrary(document: Record<string, unknown>): boolean {
  if (Array.isArray(document.token_collections) && document.token_collections.length > 0) return true;
  const tokens: unknown[] = Array.isArray(document.tokens) ? document.tokens : [];
  return tokens.some((token) => isRecord(token) && [token.collection, token.description, token.scopes].some((value) => value !== undefined && value !== null));
}
