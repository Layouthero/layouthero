import { describe, expect, it } from "vitest";
import { codePointLabel, type FontSymbol } from "@layouthero/core";
import { listSymbols, searchSymbols } from "./symbolPicker.ts";

const FONT: FontSymbol[] = [
  { codePoint: 0xe000, glyph: 3, name: "home" },
  { codePoint: 0xe123, glyph: 4, name: "arrow-right" },
  { codePoint: 0xe200, glyph: 5 },
  { codePoint: 0xf0000, glyph: 6, name: "plane" },
];
const SYMBOLS = listSymbols(FONT);
const found = (font: FontSymbol[], query: string) => searchSymbols(listSymbols(font), query).map((symbol) => symbol.label);

describe("symbol labels and search", () => {
  it("labels a code point as U+ with at least four hex digits", () => {
    expect(codePointLabel(0xe123)).toBe("U+E123");
    expect(codePointLabel(0xf0000)).toBe("U+F0000");
    expect(codePointLabel(0x100000)).toBe("U+100000");
    expect(SYMBOLS[0]!.label).toBe("home");
    expect(SYMBOLS[2]!.label).toBe("U+E200");
  });

  it("finds by name and by code point in the forms people type", () => {
    expect(searchSymbols(SYMBOLS, "home")).toEqual([SYMBOLS[0]]);
    expect(searchSymbols(SYMBOLS, "ARROW")).toEqual([SYMBOLS[1]]);
    expect(searchSymbols(SYMBOLS, "e123")).toEqual([SYMBOLS[1]]);
    expect(searchSymbols(SYMBOLS, "U+E123")).toEqual([SYMBOLS[1]]);
    expect(searchSymbols(SYMBOLS, "u+e123")).toEqual([SYMBOLS[1]]);
    expect(searchSymbols(SYMBOLS, "F0000")).toEqual([SYMBOLS[3]]);
    expect(searchSymbols(SYMBOLS, "U+100000")).toEqual([]);
    expect(searchSymbols(SYMBOLS, "zzz")).toEqual([]);
    expect(searchSymbols(SYMBOLS, "  ")).toEqual(SYMBOLS);
  });

  it("takes a space for the hyphen or the underscore of a name", () => {
    const font: FontSymbol[] = [
      { codePoint: 0xe000, glyph: 3, name: "arrow-right-to-city" },
      { codePoint: 0xe001, glyph: 4, name: "arrow-right" },
      { codePoint: 0xe002, glyph: 5, name: "arrow_left" },
    ];
    expect(found(font, "arrow right")).toEqual(["arrow-right", "arrow-right-to-city"]);
    expect(found(font, "right arrow")).toEqual(["arrow-right-to-city", "arrow-right"]);
    expect(found(font, "arrow left")).toEqual(["arrow_left"]);
    expect(found(font, "arrow-left")).toEqual(["arrow_left"]);
  });

  it("shows a glyph with several codes once, and reaches it by each of them", () => {
    const font: FontSymbol[] = [
      { codePoint: 0xe000, glyph: 3, name: "star" },
      { codePoint: 0xf005, glyph: 3, name: "star" },
      { codePoint: 0xf123, glyph: 4 },
      { codePoint: 0xf124, glyph: 4 },
    ];
    expect(listSymbols(font)).toEqual([
      { codePoint: 0xe000, glyph: 3, name: "star", codes: [0xe000, 0xf005], label: "star" },
      { codePoint: 0xf123, glyph: 4, codes: [0xf123, 0xf124], label: "U+F123" },
    ]);
    expect(found(font, "star")).toEqual(["star"]);
    expect(found(font, "U+F005")).toEqual(["star"]);
    expect(found(font, "f124")).toEqual(["U+F123"]);
  });

  it("puts the code beside a name that two pictures share", () => {
    const font: FontSymbol[] = [
      { codePoint: 0xe000, glyph: 3, name: "star" },
      { codePoint: 0xe001, glyph: 4, name: "star" },
      { codePoint: 0xe002, glyph: 5, name: "home" },
    ];
    expect(listSymbols(font).map((symbol) => symbol.label)).toEqual(["star U+E000", "star U+E001", "home"]);
  });

  it("puts the exact name first, then names that begin with the words, then the rest", () => {
    const font: FontSymbol[] = ["ranking-star", "star-half", "star", "arrow-right", "right-arrow", "e00"].map((name, index) => ({ codePoint: 0xe000 + index, glyph: index + 1, name }));
    expect(found(font, "star")).toEqual(["star", "star-half", "ranking-star"]);
    expect(found(font, "arrow right")).toEqual(["arrow-right", "right-arrow"]);
    expect(found(font, "e00")).toEqual(["e00", "ranking-star", "star-half", "star", "arrow-right", "right-arrow"]);
  });
});
