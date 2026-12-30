// 0.5.2: the values of one layer, in the code view's colours and units. One
// row per colour or length of the layer's own declarations, from the same
// declarations the CSS block is written from. The choice is a browser
// preference, never a document field, and nothing here touches a download.
import type { NodeCssLine } from "@layouthero/export";
import { rewriteDeclaration, type CodeUnitsPreference } from "../canvas/codeUnits.ts";

/** Declarations every layer has: they set a browser back to zero or say that nothing limits the size. */
export const ORDINARY_CSS = new Set([
  "box-sizing: border-box", "margin: 0", "padding: 0", "border: 0", "min-width: 0px", "min-height: 0px",
  "max-width: none", "flex: 0 0 auto", "display: block", "position: relative",
]);

export interface LayerValue {
  property: string;
  /** The value in the chosen colours and units; a bound token keeps its variable. */
  value: string;
  tokenId?: string;
}

const PX_TOKEN = /-?(?:\d+(?:\.\d*)?|\.\d+)px\b/;
const COLOUR_TOKEN = /(^|[\s,(])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch)\(/;
const COLOUR_CALL = /(?:rgba?|hsla?|oklch)\([^)]*\)/;

const hasConvertible = (value: string): boolean => PX_TOKEN.test(value) || COLOUR_TOKEN.test(value);

/** A value that only wraps other functions (a gradient, a calculation) converts nowhere; colour calls are fine. */
const wrapsOtherFunctions = (value: string): boolean => value.replace(COLOUR_CALL, "").includes("(");

/** The colour of a shadow, converted alone; the offsets stay in the CSS block. */
function shadowColour(value: string, units: CodeUnitsPreference): string | null {
  const call = COLOUR_CALL.exec(value);
  const hex = call ? null : /(^|[\s,(])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.exec(value);
  const token = call?.[0] ?? hex?.[0].trim();
  return token ? rewriteDeclaration("box-shadow", token, units) : null;
}

export function layerValues(declarations: readonly NodeCssLine[], units: CodeUnitsPreference): LayerValue[] {
  const last = new Map(declarations.map((line, index) => [line.property, index]));
  const rows: LayerValue[] = [];
  for (const [index, line] of declarations.entries()) {
    if (last.get(line.property) !== index) continue;
    if (line.property.startsWith("--")) continue;
    if (ORDINARY_CSS.has(`${line.property}: ${line.value}`)) continue;
    // A token binding shows its plain value when the export kept one; a lone
    // variable stays a variable, with the token's name beside it.
    const source = line.plain ?? line.value;
    const trimmed = source.trim();
    if (trimmed === "0" || trimmed === "0px" || trimmed === "auto" || trimmed === "none" || trimmed.includes("%")) continue;
    if (line.property === "box-shadow") {
      const colour = shadowColour(source, units);
      if (colour) rows.push({ property: line.property, value: colour, ...(line.tokenId ? { tokenId: line.tokenId } : {}) });
      continue;
    }
    if (line.tokenId && /^var\(.*\)$/.test(trimmed)) {
      rows.push({ property: line.property, value: trimmed, tokenId: line.tokenId });
      continue;
    }
    if (wrapsOtherFunctions(source) || !hasConvertible(source)) continue;
    rows.push({ property: line.property, value: rewriteDeclaration(line.property, source, units), ...(line.tokenId ? { tokenId: line.tokenId } : {}) });
  }
  return rows;
}
