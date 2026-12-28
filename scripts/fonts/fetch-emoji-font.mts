#!/usr/bin/env node
// V5-E03 — fetches the fonts that are not in Git into apps/web/public/fonts/, with their license lines beside
// them: the emoji font `packages/core/src/emojiFont.ts` names and the Japanese and Korean fonts of `cjkFont.ts`.
// The emoji download is checked against the pinned upstream hash and size, then `patch-emoji-font.mts` adds the
// format 14 table that keeps a sign's variation selector in this font, and the result is checked against the
// pinned hash and size before it is written. The other files are used as they are.
// The web build takes the files along; the command line reads them from there.
// Run: node scripts/fonts/fetch-emoji-font.mts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CJK_FONTS, CJK_FONT_NOTICE, CJK_FONT_NOTICE_FILE, cjkFontFile } from "../../packages/core/src/cjkFont.ts";
import { EMOJI_FONT, EMOJI_FONT_FILE, EMOJI_FONT_NOTICE_FILE } from "../../packages/core/src/emojiFont.ts";
import { addDefaultVariationSequences } from "./patch-emoji-font.mts";

const folder = fileURLToPath(new URL("../../apps/web/public/fonts/", import.meta.url));
const file = join(folder, EMOJI_FONT_FILE);
const is = (bytes: Uint8Array, sha256: string, size: number): boolean => bytes.length === size && createHash("sha256").update(bytes).digest("hex") === sha256;

mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, EMOJI_FONT_NOTICE_FILE), `${EMOJI_FONT.notice}\n`);
if (existsSync(file) && is(readFileSync(file), EMOJI_FONT.sha256, EMOJI_FONT.bytes)) {
  console.log(`emoji font: already here (${EMOJI_FONT_FILE})`);
} else {
  const response = await fetch(EMOJI_FONT.source, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`emoji font: the download answered ${response.status}`);
  const downloaded = new Uint8Array(await response.arrayBuffer());
  if (!is(downloaded, EMOJI_FONT.sourceSha256, EMOJI_FONT.sourceBytes)) throw new Error("emoji font: the downloaded file is not the pinned one; nothing was written");
  const bytes = addDefaultVariationSequences(downloaded);
  if (!is(bytes, EMOJI_FONT.sha256, EMOJI_FONT.bytes)) throw new Error("emoji font: the patched file is not the pinned one; nothing was written");
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
  console.log(`emoji font: ${bytes.length} bytes written to apps/web/public/fonts/${EMOJI_FONT_FILE}`);
}

writeFileSync(join(folder, CJK_FONT_NOTICE_FILE), `${CJK_FONT_NOTICE}\n`);
for (const font of CJK_FONTS) {
  const name = cjkFontFile(font);
  const to = join(folder, name);
  if (existsSync(to) && is(readFileSync(to), font.sha256, font.bytes)) {
    console.log(`${font.language} font: already here (${name})`);
    continue;
  }
  const response = await fetch(font.source, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`${name}: the download answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!is(bytes, font.sha256, font.bytes)) throw new Error(`${name}: the downloaded file is not the pinned one; nothing was written`);
  writeFileSync(`${to}.part`, bytes);
  renameSync(`${to}.part`, to);
  console.log(`${font.language} font: ${bytes.length} bytes written to apps/web/public/fonts/${name}`);
}
