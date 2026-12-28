// V5-E03 (0.3.10): the Japanese and Korean fonts are fetched by script from one pinned commit of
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

describe("the Japanese and Korean fonts", () => {
  it("are four region subset files of one pinned commit", () => {
    expect(CJK_FONTS.map((font) => `${font.language} ${font.weight}`)).toEqual(["ja 400", "ja 700", "ko 400", "ko 700"]);
    for (const font of CJK_FONTS) {
      expect(font.source).toMatch(/^https:\/\/raw\.githubusercontent\.com\/notofonts\/noto-cjk\/f8d157532fbfaeda587e826d4cd5b21a49186f7c\/Sans\/SubsetOTF\/(JP|KR)\//);
      expect(font.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(cjkFontFile(font)).toBe(`cjk-${font.language}-${font.weight}-${font.sha256.slice(0, 16)}.otf`);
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
