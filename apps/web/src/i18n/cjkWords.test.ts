// V5-E03 (0.3.11): what a person reads about the four languages. A sentence that means all the CJK fonts
// names Chinese too, and no sentence shows a language code or two brackets inside each other.
import { describe, expect, it } from "vitest";
import { TEXT_LANGUAGES } from "@layouthero/core";
import { en } from "./en.ts";
import { pl } from "./pl.ts";

const OF_ALL = ["fonts.cjk", "viewport.note.cjkFont", "exportAreas.err.cjkFontMissing", "exportDiag.cjkFont", "rule.CJK_FONT_NOT_EMBEDDED"] as const;
const SENTENCES = ["viewport.cjk.loading", "viewport.cjk.notLoaded", "viewport.cjk.notLoaded.whole"] as const;

describe("the words about Chinese", () => {
  it("name it wherever Japanese and Korean are named together", () => {
    for (const key of OF_ALL) {
      expect(en[key], key).toContain("Chinese");
      expect(pl[key], key).toMatch(/chińsk/i);
    }
  });

  it("name both forms as the interface lists them", () => {
    expect([en["inspector.textLanguage.zh-Hans"], en["inspector.textLanguage.zh-Hant"]]).toEqual(["Chinese (Simplified)", "Chinese (Traditional)"]);
    expect([pl["inspector.textLanguage.zh-Hans"], pl["inspector.textLanguage.zh-Hant"]]).toEqual(["Chiński (uproszczony)", "Chiński (tradycyjny)"]);
  });

  it("read well inside a sentence that already has brackets", () => {
    for (const messages of [en, pl]) {
      for (const language of TEXT_LANGUAGES) {
        const name = messages[`viewport.cjk.${language}`];
        expect(name).not.toMatch(/\b(zh(-Han[st])?|ja|ko)(?![\p{L}-])/u);
        for (const key of SENTENCES) expect(messages[key].replace("{language}", name), `${key} ${language}`).not.toMatch(/\([^)]*\(/);
      }
    }
  });
});
