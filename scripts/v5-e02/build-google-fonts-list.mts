// V5-E02: writes the list of Google Fonts families the picker shows, from a checkout of the public repository
// github.com/google/fonts at one commit. Only the METADATA.pb files are needed:
//
//   git clone --filter=blob:none --no-checkout --depth 1 https://github.com/google/fonts.git <dir>
//   git -C <dir> sparse-checkout set --no-cone 'METADATA.pb'
//   git -C <dir> checkout
//   node scripts/v5-e02/build-google-fonts-list.mts <dir>
//
// The commit of the checkout goes into the file, and the app downloads from that commit only. No font file is read
// here: what a file can do is found out by the checks of the app when a person adds it.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(ROOT, "apps/web/src/fonts/googleFonts.json");

/** The folders of the repository, one for each licence. */
const LICENSES = ["ofl", "apache", "ufl"] as const;
const CATEGORIES = ["SANS_SERIF", "SERIF", "DISPLAY", "HANDWRITING", "MONOSPACE"] as const;

const source = process.argv[2];
if (!source) throw new Error("usage: build-google-fonts-list.mts <checkout of google/fonts>");
const checkout = resolve(source);
const commit = execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const all = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1]!);
const field = (block: string, name: string): string | undefined => new RegExp(`^\\s*${name}: "?([^"\\n]*)"?$`, "m").exec(block)?.[1];

const scripts: string[] = [];
const scriptIndex = (name: string): number => {
  const at = scripts.indexOf(name);
  return at >= 0 ? at : scripts.push(name) - 1;
};

/** [licence, folder, name, category, scripts, files as [weight, italic, file name], weight range of a variable family] */
type Family = [number, string, string, number, number[], Array<[number, 0 | 1, string]>, [number, number]?];
const families: Family[] = [];

for (const [license, folder] of LICENSES.entries()) {
  for (const slug of readdirSync(join(checkout, folder)).sort()) {
    const path = join(checkout, folder, slug, "METADATA.pb");
    // The repository marks a folder it is about to remove with this ending.
    if (!existsSync(path) || slug.endsWith("_todelist")) continue;
    const text = readFileSync(path, "utf8");
    const name = field(text, "name");
    const category = CATEGORIES.indexOf(field(text, "category") as (typeof CATEGORIES)[number]);
    const files = all(text, /^fonts \{\n([\s\S]*?)^\}/gm).map((block): [number, 0 | 1, string] => [
      Number(field(block, "weight")),
      field(block, "style") === "italic" ? 1 : 0,
      field(block, "filename")!,
    ]);
    if (!name || category < 0 || files.length === 0 || files.some(([weight, , file]) => !weight || !/^[\w[\],.-]+\.(ttf|otf)$/.test(file)) || !/^[a-z0-9]+$/.test(slug)) {
      throw new Error(`cannot read ${folder}/${slug}`);
    }
    const weights = all(text, /^axes \{\n([\s\S]*?)^\}/gm).find((block) => field(block, "tag") === "wght");
    // "menu" is the few letters of the name of the family, not a script a person writes in.
    const own = all(text, /^subsets: "([^"]+)"$/gm).filter((subset) => subset !== "menu").map(scriptIndex);
    const family: Family = [license, slug, name, category, own, files];
    if (weights) family.push([Number(field(weights, "min_value")), Number(field(weights, "max_value"))]);
    families.push(family);
  }
}

families.sort((a, b) => a[2].localeCompare(b[2], "en"));
const list = {
  commit,
  licenses: ["OFL-1.1", "Apache-2.0", "UFL-1.0"],
  folders: LICENSES,
  categories: ["sans-serif", "serif", "display", "handwriting", "monospace"],
  scripts,
  families,
};
writeFileSync(OUT, `${JSON.stringify(list)}\n`);
console.log(`${families.length} families, ${families.reduce((sum, family) => sum + family[5].length, 0)} files, commit ${commit}`);
