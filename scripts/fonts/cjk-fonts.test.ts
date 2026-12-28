// V5-E03 (0.3.10, Chinese in 0.3.11): the Chinese, Japanese and Korean fonts are fetched by script from one pinned commit of
// `notofonts/noto-cjk`, checked by size and SHA-256, and never tracked in Git.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CJK_FONTS, CJK_FONT_NOTICE, CJK_FONT_NOTICE_FILE, cjkFontFile } from "../../packages/core/src/cjkFont.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const FOLDER = "apps/web/public/fonts";
const absent = CJK_FONTS.filter((font) => !fs.existsSync(path.join(ROOT, FOLDER, cjkFontFile(font))));

/** The code points of the format 12 `cmap` of a file. The reader of a person's fonts stops at 30 000 glyphs. */
function mapped(file: Buffer): Set<number> {
  const found = new Set<number>();
  for (let table = 0; table < file.readUInt16BE(4); table += 1) {
    if (file.toString("latin1", 12 + 16 * table, 16 + 16 * table) !== "cmap") continue;
    const cmap = file.readUInt32BE(20 + 16 * table);
    for (let record = 0; record < file.readUInt16BE(cmap + 2); record += 1) {
      const at = cmap + file.readUInt32BE(cmap + 8 + 8 * record);
      if (file.readUInt16BE(at) !== 12) continue;
      for (let group = 0; group < file.readUInt32BE(at + 12); group += 1) {
        const end = file.readUInt32BE(at + 20 + 12 * group);
        for (let code = file.readUInt32BE(at + 16 + 12 * group); code <= end; code += 1) found.add(code);
      }
    }
  }
  return found;
}

describe("the CJK fonts", () => {
  it("are eight region subset files of one pinned commit", () => {
    expect(CJK_FONTS.map((font) => `${font.language} ${font.weight}`)).toEqual(["ja 400", "ja 700", "ko 400", "ko 700", "zh-Hans 400", "zh-Hans 700", "zh-Hant 400", "zh-Hant 700"]);
    for (const font of CJK_FONTS) {
      expect(font.source).toMatch(/^https:\/\/raw\.githubusercontent\.com\/notofonts\/noto-cjk\/f8d157532fbfaeda587e826d4cd5b21a49186f7c\/Sans\/SubsetOTF\/(JP|KR|SC|TC)\//);
      expect(font.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(cjkFontFile(font)).toBe(`cjk-${font.language}-${font.weight}-${font.sha256.slice(0, 16)}.otf`);
    }
  });

  // The mixed text of a Chinese layer counts on this: kana and bopomofo are in the Chinese files, Hangul is not.
  it.skipIf(absent.length > 0)("hold kana and bopomofo in the Chinese files, and no Hangul syllables (needs the fetched fonts)", () => {
    for (const font of CJK_FONTS.filter((item) => item.language.startsWith("zh"))) {
      const letters = mapped(fs.readFileSync(path.join(ROOT, FOLDER, cjkFontFile(font))));
      const has = (sign: string) => letters.has(sign.codePointAt(0)!);
      for (const sign of "ぁあんァアンｱﾝㄅㄓㄨ直骨海角") expect(has(sign), `${font.language} ${sign}`).toBe(true);
      expect(has("한"), font.language).toBe(false);
    }
  });

  it("carry the Open Font License", () => {
    expect(CJK_FONT_NOTICE).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(CJK_FONT_NOTICE).toContain("Adobe");
    expect(CJK_FONT_NOTICE_FILE).toMatch(/\.LICENSE\.txt$/);
  });

  it("are not tracked in Git", () => {
    for (const font of CJK_FONTS) {
      execFileSync("git", ["check-ignore", "-q", `${FOLDER}/${cjkFontFile(font)}`], { cwd: ROOT });
    }
    expect(execFileSync("git", ["ls-files", FOLDER], { cwd: ROOT, encoding: "utf8" })).toBe("");
  });

  it.skipIf(absent.length > 0)("are the pinned files after the fetch script (needs the fetched fonts: node scripts/fonts/fetch-emoji-font.mts)", () => {
    for (const font of CJK_FONTS) {
      const bytes = fs.readFileSync(path.join(ROOT, FOLDER, cjkFontFile(font)));
      expect(bytes.length).toBe(font.bytes);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(font.sha256);
    }
    expect(fs.readFileSync(path.join(ROOT, FOLDER, CJK_FONT_NOTICE_FILE), "utf8")).toBe(`${CJK_FONT_NOTICE}\n`);
  });
});
