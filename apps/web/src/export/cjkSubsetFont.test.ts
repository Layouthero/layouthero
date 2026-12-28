// V5-E03 (0.3.10): an export carries a Japanese or Korean file cut to its letters.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CJK_FONTS, cjkFontFile } from "@layouthero/core";
import { subsetCjkFont } from "@layouthero/export";

const folder = resolve(dirname(fileURLToPath(import.meta.url)), "../../public/fonts");
/** Fetched by scripts/fonts/fetch-emoji-font.mts and not in Git. */
const missing = CJK_FONTS.some((font) => !existsSync(resolve(folder, cjkFontFile(font))));
const fileOf = (at: number): Uint8Array => new Uint8Array(readFileSync(resolve(folder, cjkFontFile(CJK_FONTS[at]!))));

const tables = (font: Uint8Array): Map<string, { at: number; length: number }> => {
  const data = new DataView(font.buffer, font.byteOffset, font.byteLength);
  return new Map(
    Array.from({ length: data.getUint16(4) }, (_, i) => {
      const record = 12 + i * 16;
      return [String.fromCharCode(...font.subarray(record, record + 4)), { at: data.getUint32(record + 8), length: data.getUint32(record + 12) }];
    }),
  );
};

/** The code points the format 12 table of `cmap` maps. */
function mapped(font: Uint8Array): number[] {
  const cmap = tables(font).get("cmap")!.at;
  const data = new DataView(font.buffer, font.byteOffset, font.byteLength);
  for (let i = 0; i < data.getUint16(cmap + 2); i += 1) {
    const sub = cmap + data.getUint32(cmap + 8 + i * 8);
    if (data.getUint16(sub) !== 12) continue;
    return Array.from({ length: data.getUint32(sub + 12) }, (_, g) => sub + 16 + g * 12).flatMap((at) => {
      const [start, end] = [data.getUint32(at), data.getUint32(at + 4)];
      return Array.from({ length: end - start + 1 }, (_, k) => start + k);
    });
  }
  throw new Error("no format 12 table");
}

describe.skipIf(missing)("a CJK font cut to the letters of a design (needs the fetched files)", () => {
  const LETTERS = "日本語のテキスト、世界。ー「」";

  it.each([0, 1, 2, 3])("is small and maps those letters only (file %s)", (at) => {
    const letters = at < 2 ? LETTERS : "한국어 글자입니다。";
    const whole = fileOf(at);
    const cut = subsetCjkFont(whole, letters);
    expect(cut.length).toBeLessThan(600_000);
    const wanted = new Set([...letters, ...letters.normalize("NFD")].map((letter) => letter.codePointAt(0)!));
    const known = new Set(mapped(whole));
    expect(mapped(cut)).toEqual([...wanted].filter((code) => known.has(code)).sort((a, b) => a - b));
    // Glyph numbers stay: the widths need no change.
    expect(cut.subarray(tables(cut).get("hmtx")!.at, tables(cut).get("hmtx")!.at + 400)).toEqual(whole.subarray(tables(whole).get("hmtx")!.at, tables(whole).get("hmtx")!.at + 400));
    console.log(`cut ${CJK_FONTS[at]!.language} ${CJK_FONTS[at]!.weight}: ${[...new Set(letters)].length} letters, ${cut.length} of ${whole.length} bytes`);
  });

  it("grows by little with many letters", () => {
    const many = Array.from({ length: 800 }, (_, i) => String.fromCodePoint(0x4e00 + i * 7)).join("");
    const cut = subsetCjkFont(fileOf(0), many);
    console.log(`cut ja 400: 800 letters, ${cut.length} bytes`);
    expect(cut.length).toBeLessThan(1_200_000);
  });

  it("is refused when a table is broken, and never written half", () => {
    const whole = fileOf(0);
    const cff = tables(whole).get("CFF ")!;
    const cmap = tables(whole).get("cmap")!;
    const broken = (change: (bytes: Uint8Array) => void) => {
      const bytes = whole.slice();
      change(bytes);
      return () => subsetCjkFont(bytes, LETTERS);
    };
    // The first index of the outlines says it has more entries than the file has bytes.
    expect(broken((bytes) => bytes.set([0xff, 0xff, 4], cff.at + 4))).toThrow();
    expect(broken((bytes) => bytes.fill(0xff, cmap.at, cmap.at + 64))).toThrow();
    expect(() => subsetCjkFont(whole.subarray(0, cff.at + 100), LETTERS)).toThrow();
    expect(() => subsetCjkFont(new Uint8Array(200), LETTERS)).toThrow();
  });
});
