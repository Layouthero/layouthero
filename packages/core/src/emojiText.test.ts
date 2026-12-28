import { describe, expect, it } from "vitest";
import { emojiRanges, hasEmoji, showsAsEmoji } from "./emojiText";

describe("which parts of a text show as emoji (V5-E03)", () => {
  // The same cases as the engine's (benchmarks/native/text/src/emoji.rs).
  it("takes every kind of emoji", () => {
    for (const emoji of ["😀", "❤\u{FE0F}", "👍🏽", "👩\u{200D}👩\u{200D}👧\u{200D}👦", "🏳\u{FE0F}\u{200D}🌈", "1\u{FE0F}\u{20E3}", "#\u{20E3}", "🇵🇱", "⌚", "©\u{FE0F}", "✅", "🏽", "⛹\u{1F3FD}"]) {
      expect(showsAsEmoji(emoji), emoji).toBe(true);
    }
  });

  it("leaves signs that are text by default", () => {
    for (const text of ["a", "1", "#", "©", "®", "™", "☺", "❤", "✓", "☺\u{FE0E}", "⌚\u{FE0E}", "a\u{FE0F}", "1\u{FE0F}", "a\u{20E3}", "ه\u{200D}"]) {
      expect(showsAsEmoji(text), text).toBe(false);
    }
  });

  // The switch asks every layer of a file: 5,000 Polish texts took 270 ms of a keystroke.
  it("does not cut a text into clusters when nothing in it can be an emoji", () => {
    const intl = Intl as unknown as { Segmenter: typeof Intl.Segmenter };
    const Segmenter = intl.Segmenter;
    let made = 0;
    intl.Segmenter = class extends Segmenter {
      constructor(...args: ConstructorParameters<typeof Segmenter>) {
        super(...args);
        made += 1;
      }
    };
    try {
      expect(hasEmoji("Zażółć gęślą jaźń — „cena” 12 zł ✓ 日本語")).toBe(false);
      expect(made).toBe(0);
    } finally {
      intl.Segmenter = Segmenter;
    }
  });

  it("gives the stretches in the string's own units, neighbours joined", () => {
    expect(emojiRanges("a😀🇵🇱 © 👍🏽b")).toEqual([{ start: 1, end: 7 }, { start: 10, end: 14 }]);
    expect(emojiRanges("plain 123 #*")).toEqual([]);
    expect(hasEmoji("x ❤\u{FE0F}")).toBe(true);
    expect(hasEmoji("x ❤")).toBe(false);
  });
});
