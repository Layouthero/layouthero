// V5-E03 (0.3.10): which Japanese and Korean files a design needs, and which letters of each it uses. An
// export cuts a file to them; the command line reads only the files named.
import {
  CJK_FONTS,
  baseFace,
  cjkLanguageOf,
  cjkWeight,
  documentCjkLanguage,
  drawnFace,
  effectiveArtworkTheme,
  isHangul,
  needsCjkFont,
  resolveNodeTypography,
  runFace,
  runsOf,
  textLanguageOf,
  type CjkFont,
  type Document,
} from "@layouthero/core";
import { expandWithLooks } from "./controlStates";

/** The files the texts of `source` are drawn with, instances and looks of controls included, each with its letters, each once. */
export function cjkFontsOf(source: Document): Array<{ font: CjkFont; letters: string }> {
  const fallback = documentCjkLanguage(source);
  if (!fallback) return [];
  const { document } = expandWithLooks(source);
  const theme = effectiveArtworkTheme(document);
  const used = new Map<CjkFont, Set<string>>();
  for (const node of document.manifest.pages.flatMap((page) => page.nodes)) {
    if (node.kind !== "text" || !node.text || !needsCjkFont(node.text.characters)) continue;
    const typography = resolveNodeTypography(document, node, theme);
    const own = drawnFace(node.text, typography, document.fonts);
    const base = baseFace(node.text, typography, document.fonts);
    const language = cjkLanguageOf(node.text.characters, textLanguageOf(node.text), fallback);
    const runs = runsOf(node.text);
    // Ranges are counted in code points. The file serves any sign the faces before it lack, so every sign
    // past ASCII is named; the browser takes each from the first family that has it.
    Array.from(node.text.characters).forEach((letter, at) => {
      if (!needsCjkFont(letter) && letter.codePointAt(0)! < 0x80) return;
      const run = runs.find((item) => item.start <= at && at < item.end);
      const face = run ? runFace(run, base, document.fonts).face : own;
      const weight = cjkWeight(face?.weight ?? 400);
      // Hangul comes from the Korean file also in a Japanese text (`cjkLanguagesOf`).
      const from = isHangul(letter) ? "ko" : language;
      const font = CJK_FONTS.find((item) => item.language === from && item.weight === weight)!;
      const letters = used.get(font) ?? used.set(font, new Set()).get(font)!;
      // Upper and lower case too: a text case is applied by the page.
      for (const form of [letter, letter.toUpperCase(), letter.toLowerCase()]) for (const sign of form) letters.add(sign);
    });
    // And the letters a letter with a mark is written as: the shaper joins them.
    for (const [font, letters] of used)
      for (const sign of node.text.characters.normalize("NFC"))
        if (needsCjkFont(sign) && !node.text.characters.includes(sign) && (!isHangul(sign) || font.language === "ko")) letters.add(sign);
  }
  return CJK_FONTS.filter((font) => used.has(font)).map((font) => ({ font, letters: [...used.get(font)!].join("") }));
}
