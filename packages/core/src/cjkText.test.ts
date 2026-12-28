// V5-E03 (0.3.10): the choice of the CJK font. The cases are shared with `benchmarks/native/core/tests/cjk_format.rs`.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-cjk-format/faces.json";
import { cjkLanguageOf, cjkWeight, needsCjkFont, type TextLanguage } from "./index";

describe("which CJK font a letter takes", () => {
  for (const given of cases.faces) {
    it(`${given.text} (document ${given.document}, layer ${given.layer})`, () => {
      expect(needsCjkFont(given.text)).toBe(given.needs);
      expect(cjkLanguageOf(given.text, (given.layer ?? undefined) as TextLanguage | undefined, given.document as TextLanguage)).toBe(given.language);
    });
  }

  it("takes Bold above weight 500", () => {
    for (const [weight, file] of cases.weights as [number, number][]) expect(cjkWeight(weight), String(weight)).toBe(file);
  });
});
