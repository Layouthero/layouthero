import { describe, expect, it } from "vitest";
import {
  charLength,
  charToUtf16,
  formatRuns,
  italicFamily,
  linkError,
  normalizeRuns,
  reconcileRuns,
  replaceInRuns,
  runFace,
  runsError,
  runsOf,
  spliceRuns,
  textSegments,
  tidyRuns,
  utf16ToChar,
  type TextFormat,
  type StyledRange,
  drawnRuns,
  scriptBox,
} from "./textRuns";
import cases from "./__fixtures__/text-runs-cases.json";
import type { ProjectFont } from "./projectFonts";

const bold = (start: number, end: number): StyledRange => ({ start, end, font_weight: 700 });
const italic = (start: number, end: number): StyledRange => ({ start, end, italic: true });

describe("positions", () => {
  it("counts characters as the engine does, not UTF-16 units", () => {
    const text = "a😀b";
    expect(text.length).toBe(4);
    expect(charLength(text)).toBe(3);
    expect(utf16ToChar(text, 3)).toBe(2);
    expect(charToUtf16(text, 2)).toBe(3);
  });
});

describe("normal form", () => {
  it("accepts sorted ranges that do not overlap", () => {
    expect(runsError([bold(0, 2), italic(2, 4)], "abcd")).toBeNull();
    expect(runsError([], "")).toBeNull();
  });

  it.each([
    ["an empty range", [bold(1, 1)]],
    ["a range past the end", [bold(0, 5)]],
    ["a negative start", [bold(-1, 2)]],
    ["a broken number", [{ start: 0.5, end: 2, font_weight: 700 }]],
    ["overlapping ranges", [bold(0, 3), italic(2, 4)]],
    ["ranges out of order", [italic(2, 4), bold(0, 1)]],
    ["equal neighbours", [bold(0, 2), bold(2, 4)]],
    ["a range that says nothing", [{ start: 0, end: 2 }]],
    ["underline false", [{ start: 0, end: 2, underline: false }]],
    ["an unknown key", [{ start: 0, end: 2, shadow: true }]],
    ["a weight out of range", [{ start: 0, end: 2, font_weight: 0 }]],
    ["a size of zero", [{ start: 0, end: 2, font_size: 0 }]],
    ["a colour with a missing channel", [{ start: 0, end: 2, color: { r: 0, g: 0, b: 0 } }]],
    ["a family with a quote", [{ start: 0, end: 2, font_family: 'A"B' }]],
    ["an unsafe link", [{ start: 0, end: 2, link: "javascript:alert(1)" }]],
  ])("refuses %s", (_name, runs) => {
    expect(runsError(runs as StyledRange[], "abcd")).not.toBeNull();
  });

  it("merges equal neighbours, drops empty ones and sorts", () => {
    expect(normalizeRuns([italic(4, 6), bold(2, 4), bold(0, 2), bold(3, 3), { start: 6, end: 7 }])).toEqual([bold(0, 4), italic(4, 6)]);
  });

  it("reads only a list of ranges; anything else is no ranges", () => {
    const body = { characters: "abcd", font_size: 16, font_id: "inter-regular-4.0" };
    expect(runsOf({ ...body, runs: "old junk" })).toEqual([]);
    expect(runsOf({ ...body, runs: [{ from: 1 }] })).toEqual([]);
    expect(runsOf({ ...body, runs: [bold(0, 1)] })).toEqual([bold(0, 1)]);
  });
});

describe("links", () => {
  it.each(["https://example.com", "http://example.com/a?b=1#c", "HTTPS://EXAMPLE.COM", "mailto:a@example.com", "tel:+48123456789", "https://zażółć.pl/ścieżka"])(
    "allows %s",
    (url) => expect(linkError(url)).toBeNull(),
  );

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " https://example.com",
    "https://exa mple.com",
    "data:text/html,x",
    "vbscript:x",
    "file:///etc/passwd",
    "example.com",
    "/relative",
    "//example.com",
    "https:",
    "https://",
    "https:///path",
    "mailto:",
    'https://a"b',
    "https://a<b",
    "https://a\\b",
    "https://a\u202eb",
    "https://a\u200bb",
    "java\nscript:alert(1)",
    `https://${"a".repeat(2048)}`,
    "",
  ])("refuses %j", (url) => expect(linkError(url)).not.toBeNull());
});

describe("formatting a selection", () => {
  it("adds, splits, changes and removes properties", () => {
    expect(formatRuns("abcdef", [], 1, 5, { font_weight: 700 })).toEqual([bold(1, 5)]);
    expect(formatRuns("abcdef", [bold(0, 6)], 2, 4, { italic: true })).toEqual([
      bold(0, 2),
      { start: 2, end: 4, font_weight: 700, italic: true },
      bold(4, 6),
    ]);
    expect(formatRuns("abcdef", [bold(0, 6)], 2, 4, { font_weight: null })).toEqual([bold(0, 2), bold(4, 6)]);
    expect(formatRuns("abcdef", [bold(0, 2), bold(4, 6)], 2, 4, { font_weight: 700 })).toEqual([bold(0, 6)]);
    expect(formatRuns("abcdef", [{ start: 0, end: 6, underline: true }], 0, 6, { underline: false })).toEqual([]);
  });

  it("does not cut a letter from its marks or an emoji in two", () => {
    // "é" as e + combining acute, a family emoji and a flag.
    const text = "e\u0301 👨‍👩‍👧 🇵🇱";
    expect(formatRuns(text, [], 1, 2, { font_weight: 700 })).toEqual([bold(0, 2)]);
    expect(formatRuns(text, [], 5, 6, { font_weight: 700 })).toEqual([bold(3, 8)]);
    expect(formatRuns(text, [], 10, 11, { font_weight: 700 })).toEqual([bold(9, 11)]);
  });
});

describe("editing the characters", () => {
  it("moves the ranges behind a removed fragment and leaves the neighbours as they were", () => {
    const runs = [bold(0, 3), italic(6, 9)];
    expect(reconcileRuns("abc123def", "abcdef", runs)).toEqual([bold(0, 3), italic(3, 6)]);
    expect(spliceRuns([bold(0, 3), italic(3, 6)], 2, 2, 0)).toEqual([bold(0, 2), italic(2, 4)]);
  });

  it("types in the style of the letter before, and at the start in that of the letter after", () => {
    expect(reconcileRuns("ab cd", "abX cd", [bold(0, 2)])).toEqual([bold(0, 3)]);
    expect(reconcileRuns("ab", "Xab", [bold(0, 1)])).toEqual([bold(0, 2)]);
    expect(reconcileRuns("ab", "abX", [italic(0, 1)])).toEqual([italic(0, 1)]);
  });

  it("gives a replacement the style of the first letter it replaces", () => {
    expect(spliceRuns([bold(2, 4)], 2, 2, 3)).toEqual([bold(2, 5)]);
  });

  it("extends a link only when the typing is inside it", () => {
    const link = { start: 0, end: 2, link: "https://example.com" };
    expect(spliceRuns([link], 2, 0, 1)).toEqual([link]);
    expect(spliceRuns([link], 0, 0, 1)).toEqual([{ ...link, start: 1, end: 3 }]);
    expect(spliceRuns([link], 1, 0, 1)).toEqual([{ ...link, end: 3 }]);
    expect(spliceRuns([{ ...link, font_weight: 700 }], 2, 0, 1)).toEqual([{ ...link, font_weight: 700 }, bold(2, 3)]);
  });
});

describe("replacing in several places", () => {
  const link = { link: "https://example.com" };

  it("leaves the text between the places as it was", () => {
    // "a cat, a cat" to "a tiger, a tiger", with the comma in italics.
    const runs = [bold(2, 5), italic(5, 6)];
    expect(replaceInRuns(runs, [{ start: 2, end: 5 }, { start: 9, end: 12 }], 5)).toEqual([bold(2, 7), italic(7, 8)]);
    expect(replaceInRuns(runs, [{ start: 2, end: 5 }, { start: 9, end: 12 }], 0)).toEqual([italic(2, 3)]);
  });

  it("keeps a link when all of the replaced letters stood in it", () => {
    expect(replaceInRuns([{ start: 0, end: 3, ...link }], [{ start: 0, end: 3 }], 5)).toEqual([{ start: 0, end: 5, ...link }]);
    expect(replaceInRuns([{ start: 0, end: 2, ...link, font_weight: 700 }], [{ start: 1, end: 4 }], 2)).toEqual([
      { start: 0, end: 1, ...link, font_weight: 700 },
      bold(1, 3),
    ]);
  });
});

describe("segments", () => {
  it("cover the whole text", () => {
    expect(textSegments("abcd", [bold(1, 2)])).toEqual([
      { start: 0, end: 1, text: "a" },
      { start: 1, end: 2, text: "b", style: { font_weight: 700 } },
      { start: 2, end: 4, text: "cd" },
    ]);
  });
});

describe("italic", () => {
  const font = (family: string): ProjectFont => ({
    sha256: family.length.toString(16).padStart(64, "0"),
    family,
    name: `${family}.ttf`,
    weight: 400,
    license: "not stated",
    source: { kind: "file" },
  });

  it("is the family of the italic file, never a slant", () => {
    const fonts = [font("Lato"), font("Lato Italic"), font("Inter Italic")];
    expect(italicFamily("Lato", true, fonts)).toBe("Lato Italic");
    expect(italicFamily("Lato Italic", true, fonts)).toBe("Lato Italic");
    expect(italicFamily("Lato Italic", false, fonts)).toBe("Lato");
    expect(italicFamily("Inter", true, fonts)).toBe("Inter Italic");
    expect(italicFamily("Inter Italic", false, fonts)).toBe("Inter");
    expect(italicFamily("Inter", true, [])).toBeUndefined();
    expect(italicFamily("Amiri", true, fonts)).toBeUndefined();
    expect(italicFamily("Solo Italic", false, [font("Solo Italic")])).toBeUndefined();
  });
});

describe("the face of a range", () => {
  const base = { family: "Inter", weight: 400 };

  it("takes a bundled family by its name or by the id of a face", () => {
    for (const name of ["Amiri", "amiri", "amiri-regular-1.001"]) expect(runFace({ font_family: name }, base).face?.id).toBe("amiri-regular-1.001");
    expect(runFace({ font_family: "Noto Sans Hebrew", font_weight: 700 }, base).face?.id).toBe("noto-sans-hebrew-3.001");
    expect(runFace({ font_weight: 700 }, { family: "Amiri", weight: 400 }).face?.id).toBe("amiri-regular-1.001");
    expect(runFace({ font_family: "Nowhere" }, base)).toEqual({ familyMissing: true });
  });
});

// The Rust core runs the same cases (`text_runs.rs`), so the two cannot drift apart.
describe("the cases both cores share", () => {
  it("formatting", () => {
    for (const { characters, runs, start, end, format, expected } of cases.format) {
      expect(formatRuns(characters, runs as StyledRange[], start, end, format as TextFormat)).toEqual(expected);
    }
  });
  it("changed characters", () => {
    for (const { before, after, runs, expected } of cases.reconcile) expect(reconcileRuns(before, after, runs as StyledRange[])).toEqual(expected);
  });
  it("ranges a command brings", () => {
    for (const { characters, runs, expected } of cases.tidy) expect(tidyRuns(characters, runs as StyledRange[])).toEqual(expected);
  });
  it("addresses of links", () => {
    for (const { link, ok } of cases.links) expect(linkError(link) === null, link).toBe(ok);
  });
  it("lists that are refused", () => {
    for (const { characters, runs, error } of cases.invalid) expect(runsError(runs, characters)).toBe(error);
  });
});

describe("letter case, superscript and subscript", () => {
  it("writes capitalized words as single capital letters, so every part draws them alike", () => {
    expect(drawnRuns("to be, or-not (yet) isn't „tak”", [{ start: 0, end: 30, case: "title" }])).toEqual(
      [0, 3, 7, 10, 15, 20, 27].map((at) => ({ start: at, end: at + 1, case: "upper" })),
    );
    expect(drawnRuns("abc", [{ start: 1, end: 3, case: "title", underline: true }])).toEqual([{ start: 1, end: 3, underline: true }]);
    expect(drawnRuns("ab", [{ start: 0, end: 2, case: "upper" }])).toEqual([{ start: 0, end: 2, case: "upper" }]);
  });

  it("sets superscript and subscript smaller and off the baseline, in whole pixels", () => {
    expect(scriptBox(24, "super")).toEqual({ size: 16, rise: 8 });
    expect(scriptBox(24, "sub")).toEqual({ size: 16, rise: -4 });
    expect(scriptBox(1, "sub")).toEqual({ size: 1, rise: -1 });
  });
});

describe("link_new_tab beside a neighbour", () => {
  const address = "https://example.com";
  it("typing between two marks of one address with different link_new_tab takes no mark", () => {
    const runs = [
      { start: 0, end: 2, link: address, link_new_tab: true as const },
      { start: 2, end: 4, link: address },
    ];
    // The typed letter is unstyled, so it appears as no run at all.
    expect(spliceRuns(runs, 2, 0, 1)).toEqual([
      { start: 0, end: 2, link: address, link_new_tab: true },
      { start: 3, end: 5, link: address },
    ]);
  });
  it("typing inside one mark keeps its link_new_tab", () => {
    const runs = [{ start: 0, end: 4, link: address, link_new_tab: true as const }];
    expect(spliceRuns(runs, 2, 0, 1)).toEqual([{ start: 0, end: 5, link: address, link_new_tab: true }]);
  });
  it("replacing across the seam takes no mark", () => {
    const runs = [
      { start: 0, end: 2, link: address, link_new_tab: true as const },
      { start: 2, end: 4, link: address },
    ];
    expect(replaceInRuns(runs, [{ start: 1, end: 3 }], 1)).toEqual([
      { start: 0, end: 1, link: address, link_new_tab: true },
      { start: 2, end: 3, link: address },
    ]);
  });
});
