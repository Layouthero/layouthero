// V5-F14: the name of an exported file, in one place: for a ZIP and a folder, where a slash in the name of a layer or
// area makes folders, and for a single download, which cannot make them. Cases: `__fixtures__/export-name-cases.json`.

/** One part of a path: a file or folder name, in characters and in bytes of UTF-8. */
const MAX_PART_CHARACTERS = 120;
const MAX_PART_BYTES = 240;
/** What a name of a layer or area keeps of itself. */
const MAX_NAME_CHARACTERS = 60;

/** Names Windows keeps for devices, with any extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i;

/** A mark with no letter or digit under it: what is left of an emoji such as a heart, and seen by nobody. */
const LOOSE_MARKS = /(?<![\p{L}\p{M}\p{N}])\p{M}+/gu;
const composed = (raw: string): string => raw.normalize("NFC").replace(LOOSE_MARKS, "");

/** The letters and digits of any language, `_` and `-`; all else becomes `_`. Empty when nothing is left. */
export function cleanedName(raw: string): string {
  const cleaned = composed(raw)
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_")
    .replace(/_+/g, "_");
  // Cut first: the cut must not leave a dash at the end, nor half of a letter.
  return Array.from(cleaned).slice(0, MAX_NAME_CHARACTERS).join("").replace(/^[_-]+|[_-]+$/g, "");
}

/** A prefix or suffix is kept as typed, and may also hold `@` and `.`. */
const cleanedAffix = (raw: string): string => composed(raw).replace(/[^\p{L}\p{M}\p{N}_@.-]+/gu, "_");

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const fits = (part: string): boolean => Array.from(part).length <= MAX_PART_CHARACTERS && bytes(part) <= MAX_PART_BYTES;
const unreserved = (part: string): string => part.replace(RESERVED, "$1_");
/** One key for the names a disk without letter case holds for one file: macOS takes `ß` for `SS`. */
const folded = (path: string): string => path.toUpperCase().toLowerCase();
/** A leading dot would hide the file; Windows drops a trailing dot or space. */
const trimmed = (stem: string): string => stem.replace(/^[. ]+|[. ]+$/g, "");

export interface ExportNameInput {
  /** The name of the layer or area. */
  name: string;
  prefix?: string;
  suffix?: string;
  extension: string;
  /** A slash in the name makes a folder: true in a ZIP or a chosen directory, false for a single download. */
  folders: boolean;
  /** What a name with nothing to keep becomes. */
  fallback: string;
}

/**
 * The names of the files of one export, each different from all before it in any letter case. A folder spelled in two
 * ways is spelled as it was first, so that one folder is made of it everywhere.
 */
export function exportNames(taken: Iterable<string> = []): (input: ExportNameInput) => string {
  const used = new Set(Array.from(taken, folded));
  const spelled = new Map<string, string>();
  return ({ name, prefix = "", suffix = "", extension, folders, fallback }) => {
    const parts = (folders ? name.split("/") : [name]).map(cleanedName).filter(Boolean);
    const file = parts.pop() ?? fallback;
    let folder = "";
    for (const part of parts) {
      const next = `${folder}${unreserved(part)}`;
      const known = spelled.get(folded(next)) ?? next;
      spelled.set(folded(next), known);
      folder = `${known}/`;
    }

    const before = cleanedAffix(prefix);
    const after = cleanedAffix(suffix);
    const whole = (middle: string, number: string): string => `${unreserved(trimmed(`${before}${middle}${after}`) || fallback)}${number}.${extension}`;
    const named = (number: string): string => {
      // The name gives way first, so that a suffix such as @2x stays; very long affixes are then cut themselves.
      const middle = Array.from(file);
      while (middle.length > 0 && !fits(whole(middle.join(""), number))) middle.pop();
      let found = whole(middle.join(""), number);
      const stem = Array.from(trimmed(`${before}${middle.join("")}${after}`));
      while (!fits(found) && stem.length > 0) {
        stem.pop();
        found = `${unreserved(trimmed(stem.join("")) || fallback)}${number}.${extension}`;
      }
      return `${folder}${found}`;
    };
    let path = named("");
    for (let index = 2; used.has(folded(path)); index += 1) path = named(`-${index}`);
    used.add(folded(path));
    return path;
  };
}

/** One name on its own. `taken` are the files already there. */
export const exportFileName = (input: ExportNameInput, taken: Iterable<string> = []): string => exportNames(taken)(input);
