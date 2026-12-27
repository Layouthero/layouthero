// V5-F05: the values of variables in exported CSS. A declaration becomes `var(--lh-token-…)` only when what
// is written is the value of the variable; otherwise the value itself is written and the export says so.
// The layers that come here already carry the values (`withBoundValues`, `resolveInstance`).
import {
  boundTokenId,
  effectiveArtworkTheme,
  fontSizeInRange,
  lineHeightInRange,
  resolveToken,
  sizeInRange,
  TOKEN_BINDING_PROPERTIES,
  weightInRange,
  type Document,
  type Id,
  type Node,
  type TokenBindingProperty,
  type TypedTokenValue,
} from "@layouthero/core";
import { isFlowLayout } from "./layoutCss";
import type { ExportDiagnostic } from "./types";

export interface VariableLine {
  property: string;
  value: string;
  source: "layer" | "token";
  tokenId?: string;
  /** The value itself, for a writer that cannot use the variable. */
  plain?: string;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

/** Declarations a key is written in, when they hold one value. */
const DECLARATIONS: Partial<Record<TokenBindingProperty, readonly string[]>> = {
  width: ["width"],
  height: ["height"],
  min_width: ["min-width"],
  max_width: ["max-width"],
  min_height: ["min-height"],
  max_height: ["max-height"],
  font_size: ["font-size"],
  line_height: ["line-height"],
  letter_spacing: ["letter-spacing"],
  font_weight: ["font-weight"],
};

export function variableName(tokenId: Id): string {
  return `--lh-token-${tokenId.value.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

/** A CSS string: nothing in it can end the string, the rule or the style element around it. */
export function cssString(value: string): string {
  return `"${value.replace(/[\\"<>\u0000-\u001f\u007f]/g, (c) => (c === "\\" || c === '"' ? `\\${c}` : `\\${c.charCodeAt(0).toString(16)} `))}"`;
}

function typedValue(document: Document, id: Id): TypedTokenValue | null {
  const resolved = resolveToken(document.tokens, id, effectiveArtworkTheme(document));
  return resolved.ok ? resolved.value.typed : null;
}

/** The number as a CSS length. A number variable has no unit; spacing and radius tokens are written with one. */
function length(typed: TypedTokenValue, id: Id): string {
  return typed.kind === "number" ? `calc(var(${variableName(id)}) * 1px)` : `var(${variableName(id)})`;
}

const writes = (written: string, value: number): boolean => /^-?[\d.]+(px)?$/.test(written) && Math.abs(parseFloat(written) - value) < 0.0005;

/**
 * Whether gap and padding of this layer are written as before 0.3.0: a spacing token on `gap` or `padding`
 * and no new spacing key. Such a layer keeps the declarations it had.
 */
export function writtenAsBefore(node: Node, key: "gap" | "padding", document: Document): boolean {
  const id = node.token_bindings?.[key];
  if (!id || document.tokens.find((token) => token.id.value === id.value)?.kind.kind !== "spacing") return false;
  const added: readonly TokenBindingProperty[] = key === "gap" ? ["row_gap"] : SIDES.map((side) => `padding_${side}` as const);
  return added.every((property) => !boundTokenId(node, property));
}

/** `lines` with the variables of `node` written in. The ids of the variables written are added to `used`. */
export function withVariables(lines: readonly VariableLine[], node: Node, document: Document, used: (id: Id) => void): VariableLine[] {
  if (!node.token_bindings) return [...lines];
  const out = [...lines];
  const replace = (at: number, value: string, id: Id): void => {
    used(id);
    const line = out[at]!;
    out[at] = { property: line.property, value, source: "token", tokenId: id.value, plain: line.plain ?? line.value };
  };
  /** The declaration that counts for a property: the last one. */
  const find = (property: string): number => out.map((line) => line.property).lastIndexOf(property);
  const bound = (key: TokenBindingProperty): { id: Id; typed: TypedTokenValue } | null => {
    const id = boundTokenId(node, key);
    const typed = id && typedValue(document, id);
    return id && typed ? { id, typed } : null;
  };
  const single = (key: TokenBindingProperty, properties: readonly string[]): void => {
    const found = bound(key);
    if (!found || typeof found.typed.value !== "number") return;
    const { value } = found.typed;
    for (const property of properties) {
      const at = find(property);
      if (at < 0 || !writes(out[at]!.value, value)) continue;
      replace(at, key === "font_weight" ? `var(${variableName(found.id)})` : length(found.typed, found.id), found.id);
    }
  };

  for (const key of TOKEN_BINDING_PROPERTIES) {
    const properties = DECLARATIONS[key];
    if (properties) single(key, properties);
  }

  const layout = node.layout;
  if (isFlowLayout(layout)) {
    if (!writtenAsBefore(node, "gap", document)) single("gap", [layout.kind === "row" || layout.kind === "column" ? "gap" : "column-gap"]);
    single("row_gap", ["row-gap"]);
    const at = find("padding");
    if (at >= 0 && !writtenAsBefore(node, "padding", document)) {
      const parts = out[at]!.value.split(" ");
      let first: Id | null = null;
      SIDES.forEach((side, index) => {
        const found = bound(`padding_${side}`) ?? bound("padding");
        if (!found || typeof found.typed.value !== "number" || !writes(parts[index]!, found.typed.value)) return;
        parts[index] = length(found.typed, found.id);
        used(found.id);
        first ??= found.id;
      });
      if (first) replace(at, parts.join(" "), first);
    }
  }

  const radius = bound("radius");
  // A radius token is written as the number it is, as before 0.3.0.
  if (radius && radius.typed.kind !== "radius" && typeof radius.typed.value === "number") {
    const at = find("border-radius");
    const value = radius.typed.value;
    if (at >= 0 && out[at]!.value.split(" ").every((part) => writes(part, value))) replace(at, length(radius.typed, radius.id), radius.id);
  }

  const family = bound("font_family");
  if (family && typeof family.typed.value === "string") {
    const at = find("font-family");
    const first = at < 0 ? undefined : /^"((?:[^"\\]|\\.)*)"/.exec(out[at]!.value);
    if (first && first[1]!.toLowerCase() === family.typed.value.trim().toLowerCase()) {
      replace(at, `var(${variableName(family.id)})${out[at]!.value.slice(first[0].length)}`, family.id);
    }
  }
  return out;
}

/** Why the value a number key takes is not the one of its variable; false: CSS holds it as it is. */
function isChanged(key: TokenBindingProperty, value: number, lines: readonly VariableLine[]): boolean {
  if (key === "paragraph_spacing" || key === "paragraph_indent") return true;
  const inRange =
    key === "font_size" ? fontSizeInRange(value)
    : key === "line_height" ? lineHeightInRange(value)
    : key === "font_weight" ? weightInRange(value)
    : key === "letter_spacing" ? value
    : sizeInRange(value);
  if (inRange !== value) return true;
  // A weight there is no face for is drawn with the nearest one.
  const weight = key === "font_weight" ? lines.find((line) => line.property === "font-weight") : undefined;
  return weight !== undefined && weight.source === "layer" && !writes(weight.value, value);
}

/** What the export cannot write as a variable, one finding for each layer, key and variable. */
export function variableReports(node: Node, document: Document, lines: readonly VariableLine[] | null): ExportDiagnostic[] {
  const out: ExportDiagnostic[] = [];
  for (const key of TOKEN_BINDING_PROPERTIES) {
    if (key === "fill" || key === "typography") continue;
    const id = boundTokenId(node, key);
    const token = id && document.tokens.find((item) => item.id.value === id.value);
    const typed = id && typedValue(document, id);
    if (!token || !typed) continue;
    const report = (ruleId: string, message: string): void => void out.push({ ruleId, severity: "info", nodeId: node.id, message });
    if (key === "characters") {
      report("VARIABLE_CONTENT_STATIC", `The text of layer ${node.id.value} comes from the variable "${token.name}"; the export writes the text itself.`);
    } else if (key === "visible") {
      report("VARIABLE_VISIBILITY_STATIC", `The variable "${token.name}" shows or hides layer ${node.id.value}; the export writes what it shows now.`);
    } else if (lines && typeof typed.value === "number" && isChanged(key, typed.value, lines)) {
      report("VARIABLE_WRITTEN_AS_VALUE", `Layer ${node.id.value}: CSS cannot take ${key} from the variable "${token.name}", so the export writes the value itself.`);
    }
  }
  return out;
}
