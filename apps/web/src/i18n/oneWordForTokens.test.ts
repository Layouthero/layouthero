// V5-F05: the interface has one word for a token. "Variable" stays where it is another thing: a variable of CSS or of
// the environment, a font file with variable axes, a shape of variable size.
import { describe, expect, it } from "vitest";
import { en } from "./en.ts";
import { pl } from "./pl.ts";

const left = (texts: Record<string, string>, word: RegExp, otherThings: RegExp) =>
  Object.entries(texts).filter(([, text]) => word.test(text.replace(otherThings, ""))).map(([key, text]) => `${key}: ${text}`);

describe("one word for a token", () => {
  it("is used in English", () => {
    expect(left(en, /\bvariables?\b/i, /CSS variables?|environment variables?|variable (file|OTF)/gi)).toEqual([]);
  });

  it("is used in Polish", () => {
    expect(left(pl, /\bzmienn(a|ą|ej|e|ych|ymi|ą)?(?![a-ząćęłńóśźż])/i, /zmienn[a-z]+ (CSS|środowiskow[a-z]+)|zmienny (plik|bez)|zmienne pliki|zmiennym rozmiarze/gi)).toEqual([]);
  });
});
