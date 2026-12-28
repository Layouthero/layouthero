// V5-E03: which fonts have symbols, what a symbol is called and how a search reaches it.
import { codePointLabel, isSymbolFont, type FontSymbol, type ProjectFont } from "@layouthero/core";
import { keptFontFile } from "@layouthero/renderer";

const known = new Map<string, boolean>();

/** Whether the file of a project font is a font of symbols. Its whole character map is read, so once for each file. */
export function hasSymbols(font: Pick<ProjectFont, "sha256">): boolean {
  const before = known.get(font.sha256);
  if (before !== undefined) return before;
  const bytes = keptFontFile(font.sha256);
  if (!bytes) return false;
  const is = isSymbolFont(bytes);
  known.set(font.sha256, is);
  return is;
}

/** One symbol as the list shows it. Many icon fonts reach one glyph by several codes: it is one picture, so one entry. */
export interface ListedSymbol extends FontSymbol {
  /** Every code of the glyph, the one that goes into the text first. */
  codes: readonly number[];
  /** What tells it apart in the list: the name, with the code beside it when two pictures share a name, or the code alone. */
  label: string;
}

/** The symbols of a font for the list: one for each glyph, no two with the same label. */
export function listSymbols(symbols: readonly FontSymbol[]): ListedSymbol[] {
  const byGlyph = new Map<number, FontSymbol & { codes: number[] }>();
  for (const symbol of symbols) {
    const listed = byGlyph.get(symbol.glyph);
    if (listed) listed.codes.push(symbol.codePoint);
    else byGlyph.set(symbol.glyph, { ...symbol, codes: [symbol.codePoint] });
  }
  const named = new Map<string, number>();
  for (const { name } of byGlyph.values()) if (name) named.set(name, (named.get(name) ?? 0) + 1);
  return [...byGlyph.values()].map((symbol) => {
    const code = codePointLabel(symbol.codePoint);
    return { ...symbol, label: !symbol.name ? code : named.get(symbol.name)! > 1 ? `${symbol.name} ${code}` : symbol.name };
  });
}

/** Fonts write their names with hyphens or underscores, people with spaces: "arrow right" is the name "arrow-right". */
const joined = (text: string): string => text.replace(/[\s_-]+/g, "-");

/** How well a symbol fits a search, 0 the best; null when it does not fit. */
function fit(symbol: ListedSymbol, wanted: string, words: readonly string[], hex: string | undefined): number | null {
  const name = joined(symbol.name?.toLowerCase() ?? "");
  const codes = hex === undefined ? [] : symbol.codes.map((code) => code.toString(16));
  if (name === wanted || codes.some((code) => code === hex)) return 0;
  if (name.startsWith(wanted)) return 1;
  if (words.every((word) => name.includes(word))) return 2;
  return codes.some((code) => code.startsWith(hex!)) ? 3 : null;
}

/**
 * A search over names and codes: `home`, `arrow right`, `e123`, `U+E123` and `F0000` all reach their symbol. A hex
 * form matches a code that starts with it, so a short form still narrows the list. The exact name or code comes
 * first, then names that begin with what was typed, then the rest; within each the order of the font.
 */
export function searchSymbols(symbols: readonly ListedSymbol[], query: string): ListedSymbol[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [...symbols];
  const whole = joined(wanted);
  const words = wanted.split(/\s+/).map(joined);
  const hex = /^(?:u\+?)?([0-9a-f]+)$/.exec(wanted)?.[1];
  const groups: ListedSymbol[][] = [[], [], [], []];
  for (const symbol of symbols) {
    const place = fit(symbol, whole, words, hex);
    if (place !== null) groups[place]!.push(symbol);
  }
  return groups.flat();
}
