// V5-E03: the emoji font of the build as the command line reads it, from the folder the fetch script fills.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMOJI_FONT, EMOJI_FONT_FILE } from "@layouthero/core";

const FETCHED = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/fonts", EMOJI_FONT_FILE);

let said = false;

/** The font, or null with one warning when it is not there or is not the pinned file. */
export function readEmojiFont(path = FETCHED): Uint8Array | null {
  try {
    const bytes = readFileSync(path);
    if (createHash("sha256").update(bytes).digest("hex") === EMOJI_FONT.sha256) return new Uint8Array(bytes);
  } catch {
    // Not fetched: said below.
  }
  if (!said) console.error("Warning: the emoji font is missing, so color emoji are not drawn as in the editor. Run: node scripts/fonts/fetch-emoji-font.mts");
  said = true;
  return null;
}
