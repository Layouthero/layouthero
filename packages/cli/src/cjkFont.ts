// V5-E03 (0.3.10): the Japanese and Korean fonts of the build as the command line reads them, from the folder
// the fetch script fills.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cjkFontFile, type CjkFont } from "@layouthero/core";

const FETCHED = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/fonts");

const said = new Set<string>();

/** One file, or null with one warning when it is not there or is not the pinned file. */
export function readCjkFont(font: CjkFont, folder = FETCHED): Uint8Array | null {
  const name = cjkFontFile(font);
  try {
    const bytes = readFileSync(join(folder, name));
    if (createHash("sha256").update(bytes).digest("hex") === font.sha256) return new Uint8Array(bytes);
  } catch {
    // Not fetched: said below.
  }
  if (!said.has(name)) {
    const language = { "zh-Hans": "Simplified Chinese", "zh-Hant": "Traditional Chinese", ja: "Japanese", ko: "Korean" }[font.language];
    console.error(`Warning: the ${language} ${font.weight === 700 ? "Bold" : "Regular"} font is missing, so those letters are not drawn. Run: node scripts/fonts/fetch-emoji-font.mts`);
  }
  said.add(name);
  return null;
}
