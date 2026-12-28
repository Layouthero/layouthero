#!/usr/bin/env node
// V5-E03 (0.3.11): writes `packages/core/src/hanForms.ts`, the letters that only Simplified or only Traditional
// Chinese writes, from the Unihan database of the Unicode Character Database, version 18.0.0
// (https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip), under the Unicode License V3
// (https://www.unicode.org/license.txt), which allows copies with its notice; the notice is written into the file.
// Run from the repository root (needs `unzip`): node scripts/fonts/make-han-forms.mts [a downloaded Unihan.zip]
//
// Only Simplified: the letter has a `kTraditionalVariant` other than itself and no `kBigFive` code.
// Only Traditional: it has a `kSimplifiedVariant` other than itself and no `kGB0` (GB 2312) code.
// The variant fields alone would miss the commonest ones: Unihan also lists 这 and 个 as their own variants.
// Kept are the letters of the everyday set of their own side (`kGB0`, `kBigFive`), U+4E00 to U+9FFF. Those
// with no `kJis0` (JIS X 0208) code are apart: Japanese does not write them, so they also speak against it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip";
const SHA256 = "4c93ea9c1f636451729a840978f1667a53886af37ba854fdcce109721c63d43e";

const folder = mkdtempSync(join(tmpdir(), "unihan-"));
const zip = process.argv[2] ?? join(folder, "Unihan.zip");
if (!process.argv[2]) {
  const response = await fetch(SOURCE, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`Unihan: the download answered ${response.status}`);
  writeFileSync(zip, new Uint8Array(await response.arrayBuffer()));
}
if (createHash("sha256").update(readFileSync(zip)).digest("hex") !== SHA256) throw new Error("Unihan: the file is not the pinned one; nothing was written");

const simplified = new Set<string>();
const traditional = new Set<string>();
const coded: Record<string, Set<string>> = { kBigFive: new Set(), kGB0: new Set(), kJis0: new Set() };
const letter = (code: string): string => String.fromCodePoint(Number.parseInt(code.slice(2).split("<")[0]!, 16));
for (const name of ["Unihan_Variants.txt", "Unihan_OtherMappings.txt"]) {
  for (const line of execFileSync("unzip", ["-p", zip, name], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n")) {
    if (line.startsWith("#") || line.trim() === "") continue;
    const [code, field, value] = line.split("\t") as [string, string, string];
    const own = letter(code);
    coded[field]?.add(own);
    const other = (): boolean => value.split(" ").some((item) => letter(item) !== own);
    if (field === "kTraditionalVariant" && other()) simplified.add(own);
    if (field === "kSimplifiedVariant" && other()) traditional.add(own);
  }
}
rmSync(folder, { recursive: true, force: true });

const basic = (sign: string): boolean => sign >= "\u4e00" && sign <= "\u9fff";
const only = (from: Set<string>, everyday: string, absent: string, japanese: boolean): string =>
  [...from].filter((sign) => basic(sign) && coded[everyday]!.has(sign) && !coded[absent]!.has(sign) && coded.kJis0!.has(sign) === japanese).sort().join("");

const lines = [
  "// Written by scripts/fonts/make-han-forms.mts; do not change by hand.",
  "// Source: Unihan database 18.0.0, https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip",
  "//",
  "// UNICODE LICENSE V3",
  "// Copyright © 1991-2026 Unicode, Inc.",
  "//",
  "// Permission is hereby granted, free of charge, to any person obtaining a copy of data files and any",
  "// associated documentation (the \"Data Files\") or software and any associated documentation (the \"Software\")",
  "// to deal in the Data Files or Software without restriction, including without limitation the rights to use,",
  "// copy, modify, merge, publish, distribute, and/or sell copies of the Data Files or Software, and to permit",
  "// persons to whom the Data Files or Software are furnished to do so, provided that either (a) this copyright",
  "// and permission notice appear with all copies of the Data Files or Software, or (b) this copyright and",
  "// permission notice appear in associated Documentation.",
  "//",
  "// THE DATA FILES AND SOFTWARE ARE PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,",
  "// INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND",
  "// NONINFRINGEMENT OF THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS",
  "// NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES, OR ANY DAMAGES",
  "// WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR",
  "// OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA FILES OR",
  "// SOFTWARE. Except as contained in this notice, the name of a copyright holder shall not be used in",
  "// advertising or otherwise to promote the sale, use or other dealings in these Data Files or Software without",
  "// prior written authorization of the copyright holder.",
  "",
  "/** Letters only Simplified Chinese writes, that Japanese does not write either. */",
  `export const SIMPLIFIED_ONLY = "${only(simplified, "kGB0", "kBigFive", false)}";`,
  "/** The same, that Japanese writes too. */",
  `export const SIMPLIFIED_AND_JAPANESE = "${only(simplified, "kGB0", "kBigFive", true)}";`,
  "/** Letters only Traditional Chinese writes, that Japanese does not write either. */",
  `export const TRADITIONAL_ONLY = "${only(traditional, "kBigFive", "kGB0", false)}";`,
  "/** The same, that Japanese writes too. */",
  `export const TRADITIONAL_AND_JAPANESE = "${only(traditional, "kBigFive", "kGB0", true)}";`,
  "",
];
writeFileSync(fileURLToPath(new URL("../../packages/core/src/hanForms.ts", import.meta.url)), lines.join("\n"));
console.log(lines.slice(-9).filter((line) => line.startsWith("export")).map((line) => `${line.split(" ")[2]}: ${[...line.split('"')[1]!].length} letters`).join("\n"));
