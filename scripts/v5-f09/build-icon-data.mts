// V5-F09: writes the icon sets the program ships, from two packages of the npm registry at pinned versions.
//
//   node scripts/v5-f09/build-icon-data.mts            download, check, write
//   node scripts/v5-f09/build-icon-data.mts <dir>      the same from tarballs already in <dir>
//
// Each tarball is checked against its SHA-512 before anything is read. The files of a package are read as data:
// nothing in them is run or imported. What is written is described in docs/production-plan/evidence/V5-F09/DESIGN.md.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(ROOT, "packages/core/data/icons");
const LICENSE_MODULE = join(ROOT, "packages/core/src/iconLicenses.ts");

const PACKAGES = {
  lucide: {
    name: "lucide-static",
    version: "1.96.0",
    url: "https://registry.npmjs.org/lucide-static/-/lucide-static-1.96.0.tgz",
    integrity: "sha512-xjj8LLed8VFbH0iG45D7SCUkA/kZbGWP0vCwsufIeZE2TaGMJ4b8yKMY6dguauvTaNpliK1ofjAfiIuHY0USzQ==",
    license: "ISC",
  },
  phosphor: {
    name: "@phosphor-icons/core",
    version: "2.1.1",
    url: "https://registry.npmjs.org/@phosphor-icons/core/-/core-2.1.1.tgz",
    integrity: "sha512-v4ARvrip4qBCImOE5rmPUylOEK4iiED9ZyKjcvzuezqMaiRASCHKcRIuvvxL/twvLpkfnEODCOJp5dM4eZilxQ==",
    license: "MIT",
  },
} as const;

const PHOSPHOR_WEIGHTS = ["thin", "light", "regular", "bold", "fill"] as const;
/** The program's limit for all data together, before compression. */
const MAX_TOTAL_BYTES = 4_000_000;
/** The thinnest line the program offers for a line icon, in grid units. */
const MIN_LINE = 0.5;

// ---- packages ----

async function filesOf(source: (typeof PACKAGES)[keyof typeof PACKAGES], from: string | undefined): Promise<Map<string, Buffer>> {
  const file = source.url.slice(source.url.lastIndexOf("/") + 1);
  let bytes: Buffer;
  if (from) bytes = readFileSync(join(from, file));
  else {
    const answer = await fetch(source.url);
    if (!answer.ok) throw new Error(`${source.url}: ${answer.status}`);
    bytes = Buffer.from(await answer.arrayBuffer());
  }
  const found = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (found !== source.integrity) throw new Error(`${source.name}@${source.version}: ${found} is not ${source.integrity}`);

  const tar = gunzipSync(bytes);
  const out = new Map<string, Buffer>();
  const text = (from: number, length: number) => {
    const part = tar.subarray(from, from + length);
    const end = part.indexOf(0);
    return part.subarray(0, end < 0 ? length : end).toString("utf8");
  };
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const prefix = text(at + 345, 155);
    const name = `${prefix ? `${prefix}/` : ""}${text(at, 100)}`;
    const size = parseInt(text(at + 124, 12).trim(), 8);
    const type = text(at + 156, 1);
    if (type === "" || type === "0") out.set(name.replace(/^package\//, ""), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function need(files: Map<string, Buffer>, path: string): string {
  const bytes = files.get(path);
  if (!bytes) throw new Error(`the package has no ${path}`);
  return bytes.toString("utf8");
}

/** The declared licence must be the one written here; a change stops the build. */
function checkLicense(files: Map<string, Buffer>, source: (typeof PACKAGES)[keyof typeof PACKAGES], opening: string): string {
  const declared = JSON.parse(need(files, "package.json")).license;
  const notice = need(files, "LICENSE");
  if (declared !== source.license || !notice.startsWith(opening)) throw new Error(`${source.name}: the license is not ${source.license}`);
  return notice;
}

// ---- path data ----

const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9 ,.+\-eE]*$/;
const num = (value: number): string => {
  if (!Number.isFinite(value)) throw new Error("not a number in a shape");
  return String(Number(value.toFixed(4)));
};

/** One path data string of several: each starts where it says, not where the one before ended. */
function joined(parts: string[]): string {
  return parts
    .map((part) => {
      const d = part.trim().replace(/\s+/g, " ");
      if (!PATH_DATA.test(d) || !/^[Mm]/.test(d)) throw new Error(`not path data: ${d.slice(0, 40)}`);
      if (d[0] === "M") return d;
      // A leading "m" is absolute in a path of its own. Pairs that follow it stay relative lines.
      const pair = /^m\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/.exec(d);
      if (!pair) throw new Error(`not path data: ${d.slice(0, 40)}`);
      const rest = d.slice(pair[0].length);
      return `M${pair[1]} ${pair[2]}${/^[\s,]*[0-9.+-]/.test(rest) ? "l" : ""}${rest}`;
    })
    .join("");
}

function circle(cx: number, cy: number, rx: number, ry: number): string {
  return `M${num(cx - rx)} ${num(cy)}a${num(rx)} ${num(ry)} 0 1 0 ${num(2 * rx)} 0a${num(rx)} ${num(ry)} 0 1 0 ${num(-2 * rx)} 0z`;
}

type Element = [string, Record<string, string>];

const KNOWN: Record<string, readonly string[]> = {
  path: ["d"],
  circle: ["cx", "cy", "r", "fill"],
  ellipse: ["cx", "cy", "rx", "ry"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"],
  polyline: ["points"],
  polygon: ["points"],
};

/** A shape of a line icon as path data. */
function shapePath([tag, attributes]: Element): string {
  const known = KNOWN[tag];
  if (!known || Object.keys(attributes).some((key) => !known.includes(key))) throw new Error(`a shape this script does not know: ${tag} ${Object.keys(attributes).join(" ")}`);
  const at = (key: string): number => Number(attributes[key] ?? 0);
  if (tag === "path") return attributes.d!;
  if (tag === "ellipse") return circle(at("cx"), at("cy"), at("rx"), at("ry"));
  if (tag === "circle") {
    const [cx, cy, r] = [at("cx"), at("cy"), at("r")];
    if (attributes.fill === undefined) return circle(cx, cy, r, r);
    if (attributes.fill !== "currentColor") throw new Error("a fill of its own");
    // A dot is filled and stroked in the source. Lines alone cover it with circles inside one another, down to
    // the thinnest line the program offers.
    const rings: string[] = [];
    for (let radius = r; radius > 0; radius -= MIN_LINE * 0.8) rings.push(circle(cx, cy, radius, radius));
    return joined(rings);
  }
  if (tag === "line") return `M${num(at("x1"))} ${num(at("y1"))}L${num(at("x2"))} ${num(at("y2"))}`;
  if (tag === "polyline" || tag === "polygon") return `M${attributes.points!.trim()}${tag === "polygon" ? "z" : ""}`;
  const [x, y, w, h] = [at("x"), at("y"), at("width"), at("height")];
  const rx = Math.min(w / 2, Number(attributes.rx ?? attributes.ry ?? 0));
  const ry = Math.min(h / 2, Number(attributes.ry ?? attributes.rx ?? 0));
  if (!(rx > 0 && ry > 0)) return `M${num(x)} ${num(y)}H${num(x + w)}V${num(y + h)}H${num(x)}z`;
  const corner = (tx: number, ty: number) => `A${num(rx)} ${num(ry)} 0 0 1 ${num(tx)} ${num(ty)}`;
  return `M${num(x + rx)} ${num(y)}H${num(x + w - rx)}${corner(x + w, y + ry)}V${num(y + h - ry)}${corner(x + w - rx, y + h)}H${num(x + rx)}${corner(x, y + h - ry)}V${num(y + ry)}${corner(x + rx, y)}z`;
}

// ---- signs ----

/** Signs that are registered trade marks, which the license of a drawing does not cover. Every variant of a name goes. */
const MARKS = /(^|-)bluetooth(-|$)/;

// ---- words ----

// The check of the public source tree refuses some words as leftovers (open-source/split.json, where that file
// is). A tag of a set that holds one is left out; the icon is found by its name and its other tags.
const SPLIT = join(ROOT, "open-source/split.json");
const REFUSED: string[] = existsSync(SPLIT) ? (JSON.parse(readFileSync(SPLIT, "utf8")) as { leftovers: string[] }).leftovers : [];
const publishable = (tags: readonly string[]): string[] => tags.filter((tag) => !REFUSED.some((word) => tag.toLowerCase().includes(word)));

/** Every word once; icons name them by number. */
function dictionary() {
  const words: string[] = [];
  const places = new Map<string, number>();
  return {
    words,
    of: (list: readonly string[]): number[] =>
      list.map((word) => {
        let place = places.get(word);
        if (place === undefined) places.set(word, (place = words.push(word) - 1));
        return place;
      }),
  };
}

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---- Lucide ----

/** Names that would be brand logos. The set removed them; this stops the build if one comes back. */
const LUCIDE_BRANDS = ["chrome", "chromium", "codepen", "codesandbox", "dribbble", "facebook", "figma", "framer", "github", "gitlab", "instagram", "linkedin", "pocket", "slack", "trello", "twitch", "twitter", "youtube"];

async function lucide(from: string | undefined) {
  const source = PACKAGES.lucide;
  const files = await filesOf(source, from);
  const notice = checkLicense(files, source, "ISC License");
  const listed = /derived from the Feather project:\s*\n\s*\n([^\n]+)\n/.exec(notice)?.[1];
  if (!listed || !notice.includes("The MIT License (MIT) (for the icons listed above)")) throw new Error("lucide: the Feather part of the license is not where it was");

  const nodes = JSON.parse(need(files, "icon-nodes.json")) as Record<string, Element[]>;
  const tags = JSON.parse(need(files, "tags.json")) as Record<string, string[]>;
  const names = Object.keys(nodes).filter((name) => !MARKS.test(name)).sort();
  const brands = names.filter((name) => LUCIDE_BRANDS.includes(name));
  if (brands.length > 0) throw new Error(`lucide: brand logos: ${brands.join(", ")}`);

  // The Feather list names some icons by their old names; an old name has a file of its own with the same shapes.
  const bodyOf = (name: string): string => need(files, `icons/${name}.svg`).replace(/^[\s\S]*?<svg[^>]*>/, "");
  const byBody = new Map(names.map((name) => [bodyOf(name), name]));
  const feather = [...new Set(listed.split(",").map((entry) => entry.trim()).filter(Boolean).map((old) => (nodes[old] ? old : byBody.get(bodyOf(old)) ?? old)))];
  const unknown = feather.filter((name) => !nodes[name]);
  // A name the set no longer has at all is nothing to mark.
  if (unknown.length > 0) console.log(`lucide: Feather names without an icon now: ${unknown.join(", ")}`);

  const words = dictionary();
  const icons: Record<string, [string, number[]]> = {};
  for (const name of names) {
    if (!NAME.test(name)) throw new Error(`lucide: a name ${name}`);
    icons[name] = [joined(nodes[name]!.map(shapePath)), words.of(publishable(tags[name] ?? []))];
  }
  return {
    notice,
    index: {
      set: "lucide",
      version: source.version,
      license: source.license,
      grid: 24,
      line: 2,
      derived: { license: "ISC AND MIT", names: feather.filter((name) => nodes[name]).sort() },
      tags: words.words,
      icons,
    },
  };
}

// ---- Phosphor ----

/** Categorised as brands by the set, but a shape. */
const NOT_A_BRAND = new Set(["parallelogram"]);

async function phosphor(from: string | undefined) {
  const source = PACKAGES.phosphor;
  const files = await filesOf(source, from);
  const notice = checkLicense(files, source, "MIT License");

  // The names, tags and categories stand in a script. They are read as text; the script is not run.
  const code = need(files, "dist/index.mjs");
  const enumerations = new Map<string, Map<string, string>>();
  for (const match of code.matchAll(/([a-z]) = \/\* @__PURE__ \*\/ \(\(i\) => \(([^;]*?), i\)\)\(/g)) {
    enumerations.set(match[1]!, new Map([...match[2]!.matchAll(/i\.([A-Z_]+) = "([^"]*)"/g)].map((entry) => [entry[1]!, entry[2]!])));
  }
  const entries = [...code.matchAll(/\n {2}\{\n {4}name: "([^"]+)",[\s\S]*?\n {4}categories: \[([^\]]*)\],[\s\S]*?\n {4}tags: \[([^\]]*)\]/g)].map((match) => ({
    name: match[1]!,
    categories: match[2]!.split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
      const [object, key] = entry.split(".");
      const value = enumerations.get(object!)?.get(key!);
      if (!value) throw new Error(`phosphor: a category ${entry}`);
      return value;
    }),
    // "*new*" and "*updated*" are marks of the set, not words to search.
    tags: (JSON.parse(`[${match[3]!.trim().replace(/,$/, "")}]`) as string[]).filter((tag) => !tag.startsWith("*")),
  }));
  const regular = [...files.keys()].filter((path) => path.startsWith("assets/regular/")).length;
  if (entries.length !== regular) throw new Error(`phosphor: ${entries.length} entries for ${regular} drawings`);

  const kept = entries
    .filter((entry) => !MARKS.test(entry.name) && !/(^|-)logo(-|$)/.test(entry.name) && (!entry.categories.includes("brands") || NOT_A_BRAND.has(entry.name)))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  console.log(`phosphor: ${entries.length - kept.length} brand logos and marks left out`);

  const words = dictionary();
  const categories = dictionary();
  const icons: Record<string, [number[], number[]]> = {};
  for (const entry of kept) {
    if (!NAME.test(entry.name)) throw new Error(`phosphor: a name ${entry.name}`);
    icons[entry.name] = [words.of(publishable(entry.tags)), categories.of(entry.categories.filter((category) => category !== "brands"))];
  }
  const weights = PHOSPHOR_WEIGHTS.map((weight) => ({
    set: "phosphor",
    version: source.version,
    weight,
    icons: Object.fromEntries(
      kept.map(({ name }) => {
        const svg = need(files, `assets/${weight}/${weight === "regular" ? name : `${name}-${weight}`}.svg`);
        const shape = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 256 256" fill="currentColor">((?:<path d="[^"]*"\/>)+)<\/svg>\s*$/.exec(svg);
        if (!shape) throw new Error(`phosphor: ${weight}/${name} is not paths alone`);
        return [name, joined([...shape[1]!.matchAll(/ d="([^"]*)"/g)].map((match) => match[1]!))];
      }),
    ),
  }));
  return {
    notice,
    index: {
      set: "phosphor",
      version: source.version,
      license: source.license,
      grid: 256,
      weights: [...PHOSPHOR_WEIGHTS],
      categories: categories.words,
      tags: words.words,
      icons,
    },
    weights,
  };
}

// ---- write ----

const from = process.argv[2];
const [first, second] = [await lucide(from), await phosphor(from)];

const written = new Map<string, string>([
  ["lucide.json", `${JSON.stringify(first.index)}\n`],
  ["phosphor.json", `${JSON.stringify(second.index)}\n`],
  ...second.weights.map((data): [string, string] => [`phosphor-${data.weight}.json`, `${JSON.stringify(data)}\n`]),
]);
const total = [...written.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0);
if (total > MAX_TOTAL_BYTES) throw new Error(`the data is ${total} bytes, over ${MAX_TOTAL_BYTES}`);
written.set("LICENSE-lucide.txt", first.notice);
written.set("LICENSE-phosphor.txt", second.notice);

mkdirSync(OUT, { recursive: true });
for (const [file, text] of written) writeFileSync(join(OUT, file), text);
const record = {
  packages: Object.values(PACKAGES),
  bytes: total,
  files: Object.fromEntries([...written].map(([file, text]) => [file, createHash("sha256").update(text).digest("hex")])),
};
writeFileSync(join(OUT, "record.json"), `${JSON.stringify(record, null, 2)}\n`);
writeFileSync(
  LICENSE_MODULE,
  `// Written by scripts/v5-f09/build-icon-data.mts from the packages of the icon sets. An export that holds an icon
// of a set carries its license text.

export const ICON_LICENSE_TEXTS: Readonly<Record<string, { title: string; text: string }>> = {
  lucide: { title: "Lucide ${PACKAGES.lucide.version} (ISC; icons derived from Feather also MIT)", text: ${JSON.stringify(first.notice)} },
  phosphor: { title: "Phosphor ${PACKAGES.phosphor.version} (MIT)", text: ${JSON.stringify(second.notice)} },
};
`,
);
console.log(`wrote ${written.size} files, ${total} bytes of data; lucide ${Object.keys(first.index.icons).length}, phosphor ${Object.keys(second.index.icons).length} icons`);
