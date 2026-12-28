import { PRIVATE_AREAS } from "./privateLetters";
// V5-E02: what a font file is, read before the engine sees one byte of it. The file is data from a stranger:
// every offset is checked, every loop is bounded by the size of the file, and nothing here throws to a caller.
// Mirrors benchmarks/native/text/src/font_file.rs.

export const FONT_LIMITS = {
  /** One file; the same cap as every asset. */
  maxFileBytes: 10 * 1024 * 1024,
  /** All font files of one project. */
  maxProjectBytes: 40 * 1024 * 1024,
  maxFiles: 32,
  maxGlyphs: 30_000,
  maxTables: 80,
  /** One TrueType glyph after its components are put together. */
  maxGlyphPoints: 20_000,
  maxGlyphParts: 256,
  maxComponentDepth: 8,
} as const;

/** The letters Polish adds to the Latin alphabet. */
export const POLISH_LETTERS = "ĄĆĘŁŃÓŚŹŻąćęłńóśźż";

export type FontFileErrorCode =
  | "FONT_TOO_LARGE"
  /** A kind of file this program does not read. */
  | "FONT_FORMAT"
  | "FONT_DAMAGED"
  /** The file itself says it must not be put into a document. */
  | "FONT_NOT_EMBEDDABLE";

export interface FontFileInfo {
  /** The family the file names itself, "" when it names none. */
  family: string;
  italic: boolean;
  /** The weight of a static file, the default weight of a variable one. */
  weight: number;
  /** Lowest and highest weight of a variable file with a weight axis. */
  weightRange?: [number, number];
  outlines: "truetype" | "cff";
  glyphCount: number;
  /** The embedding bits (OS/2 `fsType`). */
  embedding: number;
  /** The Polish letters the file does not have. */
  missingPolish: string;
}

export type FontInspection = { ok: true; info: FontFileInfo } | { ok: false; code: FontFileErrorCode; detail: string };

/** Whether a code point has a glyph. */
export type FontLetters = (codePoint: number) => boolean;

class Refusal extends Error {
  readonly code: FontFileErrorCode;
  constructor(code: FontFileErrorCode, detail: string) {
    super(detail);
    this.code = code;
  }
}

const damaged = (detail: string): never => {
  throw new Refusal("FONT_DAMAGED", detail);
};
const tooLarge = (detail: string): never => {
  throw new Refusal("FONT_TOO_LARGE", detail);
};

/** A stretch of the file that reads only inside itself. */
class Table {
  private readonly bytes: Uint8Array;
  readonly name: string;
  constructor(bytes: Uint8Array, name: string) {
    this.bytes = bytes;
    this.name = name;
  }
  get length(): number {
    return this.bytes.length;
  }
  private need(at: number, size: number): void {
    if (!Number.isInteger(at) || at < 0 || at + size > this.bytes.length) damaged(`${this.name} ends too early`);
  }
  u8(at: number): number {
    this.need(at, 1);
    return this.bytes[at]!;
  }
  u16(at: number): number {
    this.need(at, 2);
    return (this.bytes[at]! << 8) | this.bytes[at + 1]!;
  }
  i16(at: number): number {
    return (this.u16(at) << 16) >> 16;
  }
  u32(at: number): number {
    return this.u16(at) * 0x10000 + this.u16(at + 2);
  }
  part(at: number, size: number): Table {
    this.need(at, size);
    return new Table(this.bytes.subarray(at, at + size), this.name);
  }
  tag(at: number): string {
    this.need(at, 4);
    return String.fromCharCode(...this.bytes.subarray(at, at + 4));
  }
}

type Tables = Map<string, Table>;

function directory(bytes: Uint8Array): { tables: Tables; outlines: FontFileInfo["outlines"] } {
  if (bytes.length > FONT_LIMITS.maxFileBytes) tooLarge(`the file has ${bytes.length} bytes`);
  const file = new Table(bytes, "the file");
  const signature = bytes.length >= 4 ? file.tag(0) : "";
  if (signature !== "\x00\x01\x00\x00" && signature !== "OTTO" && signature !== "true") {
    throw new Refusal("FONT_FORMAT", "not a TTF or OTF file");
  }
  const count = file.u16(4);
  if (count === 0) damaged("no tables");
  if (count > FONT_LIMITS.maxTables) tooLarge(`${count} tables`);
  const end = 12 + count * 16;
  const tables: Tables = new Map();
  for (let index = 0; index < count; index += 1) {
    const record = 12 + index * 16;
    const tag = file.tag(record);
    const offset = file.u32(record + 8);
    const length = file.u32(record + 12);
    if (offset < end || offset + length > bytes.length) damaged(`table ${tag} lies outside the file`);
    if (tables.has(tag)) damaged(`two ${tag} tables`);
    tables.set(tag, new Table(bytes.subarray(offset, offset + length), tag));
  }
  if (tables.has("CFF2")) throw new Refusal("FONT_FORMAT", "variable OpenType with CFF2 outlines");
  const outlines = tables.has("glyf") ? "truetype" : tables.has("CFF ") ? "cff" : null;
  if (!outlines) throw new Refusal("FONT_FORMAT", "no TrueType or CFF outlines");
  return { tables, outlines };
}

const required = (tables: Tables, tag: string): Table => tables.get(tag) ?? damaged(`no ${tag} table`);

/** Glyph count and the metrics tables that must agree with it. */
function glyphCount(tables: Tables): number {
  const head = required(tables, "head");
  if (head.length < 54) damaged("head is too short");
  const units = head.u16(18);
  if (units < 16 || units > 16384) damaged("units per em");
  const count = required(tables, "maxp").u16(4);
  if (count === 0) damaged("no glyphs");
  if (count > FONT_LIMITS.maxGlyphs) tooLarge(`${count} glyphs`);
  const hhea = required(tables, "hhea");
  if (hhea.length < 36) damaged("hhea is too short");
  const metrics = hhea.u16(34);
  if (metrics === 0 || metrics > count) damaged("hhea counts more advances than glyphs");
  if (required(tables, "hmtx").length < metrics * 4 + (count - metrics) * 2) damaged("hmtx is too short");
  return count;
}

interface Outline {
  points: number;
  /** Components of this glyph, repeated ones each time. */
  parts: number[];
}

function simpleGlyph(glyph: Table, contours: number): number {
  let last = -1;
  for (let index = 0; index < contours; index += 1) {
    const end = glyph.u16(10 + index * 2);
    if (end <= last) damaged("contour ends do not rise");
    last = end;
  }
  const points = last + 1;
  if (points > FONT_LIMITS.maxGlyphPoints) tooLarge(`a glyph of ${points} points`);
  const instructions = glyph.u16(10 + contours * 2);
  let at = 12 + contours * 2 + instructions;
  let read = 0;
  let coordinates = 0;
  while (read < points) {
    const flag = glyph.u8(at++);
    const times = flag & 0x08 ? glyph.u8(at++) + 1 : 1;
    const width = (short: number, same: number) => (flag & short ? 1 : flag & same ? 0 : 2);
    coordinates += times * (width(0x02, 0x10) + width(0x04, 0x20));
    read += times;
  }
  if (read > points) damaged("more flags than points");
  if (at + coordinates > glyph.length) damaged("a glyph ends inside its coordinates");
  return points;
}

function compositeGlyph(glyph: Table, count: number): number[] {
  const parts: number[] = [];
  let at = 10;
  let more = true;
  while (more) {
    const flags = glyph.u16(at);
    const component = glyph.u16(at + 2);
    if (component >= count) damaged("a component that is not in the file");
    parts.push(component);
    if (parts.length > FONT_LIMITS.maxGlyphParts) tooLarge("a glyph of too many parts");
    at += 4 + (flags & 0x0001 ? 4 : 2);
    if (flags & 0x0008) at += 2;
    else if (flags & 0x0040) at += 4;
    else if (flags & 0x0080) at += 8;
    if (at > glyph.length) damaged("a component ends too early");
    more = (flags & 0x0020) !== 0;
  }
  return parts;
}

function checkGlyf(tables: Tables, count: number): void {
  const glyf = required(tables, "glyf");
  const loca = required(tables, "loca");
  const long = required(tables, "head").u16(50);
  if (long > 1) damaged("unknown glyph index format");
  const offset = (index: number) => (long ? loca.u32(index * 4) : loca.u16(index * 2) * 2);
  const glyphs: Outline[] = [];
  let start = offset(0);
  for (let index = 0; index < count; index += 1) {
    const end = offset(index + 1);
    if (end < start || end > glyf.length) damaged("glyph offsets run backwards or past the end");
    if (end === start) glyphs.push({ points: 0, parts: [] });
    else {
      const glyph = glyf.part(start, end - start);
      const contours = glyph.i16(0);
      glyphs.push(contours >= 0 ? { points: simpleGlyph(glyph, contours), parts: [] } : { points: 0, parts: compositeGlyph(glyph, count) });
    }
    start = end;
  }
  // Components put together: how many points and parts a glyph really has, and no glyph inside itself.
  const total = new Map<number, { points: number; parts: number }>();
  const open = new Set<number>();
  const expand = (index: number, depth: number): { points: number; parts: number } => {
    const known = total.get(index);
    if (known) return known;
    if (open.has(index)) damaged("a glyph that contains itself");
    if (depth > FONT_LIMITS.maxComponentDepth) tooLarge("components nested too deep");
    open.add(index);
    const glyph = glyphs[index]!;
    const sum = { points: glyph.points, parts: glyph.parts.length };
    for (const part of glyph.parts) {
      const inner = expand(part, depth + 1);
      sum.points += inner.points;
      sum.parts += inner.parts;
      if (sum.points > FONT_LIMITS.maxGlyphPoints || sum.parts > FONT_LIMITS.maxGlyphParts) tooLarge("a glyph of too many points");
    }
    open.delete(index);
    total.set(index, sum);
    return sum;
  };
  for (let index = 0; index < count; index += 1) expand(index, 0);
}

/** The character map, as ranges that answer whether a code point has a glyph. */
function characterMap(tables: Tables, count: number): FontLetters {
  const cmap = required(tables, "cmap");
  const records = cmap.u16(2);
  let best: { rank: number; offset: number } | null = null;
  for (let index = 0; index < records; index += 1) {
    const platform = cmap.u16(4 + index * 8);
    const encoding = cmap.u16(6 + index * 8);
    const offset = cmap.u32(8 + index * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const format = cmap.u16(offset);
    const rank = format === 12 ? 3 : format === 4 ? 2 : format === 6 || format === 0 ? 1 : 0;
    if (rank > 0 && (!best || rank > best.rank)) best = { rank, offset };
  }
  if (!best) throw new Refusal("FONT_FORMAT", "no Unicode character map");
  const at = best.offset;
  const format = cmap.u16(at);
  const has = (glyph: number) => glyph > 0 && glyph < count;
  if (format === 12) {
    const groups = cmap.u32(at + 12);
    if (groups > (cmap.length - at - 16) / 12) damaged("character map is too short");
    const list: [number, number, number][] = [];
    for (let index = 0; index < groups; index += 1) {
      const group = at + 16 + index * 12;
      const [start, end, glyph] = [cmap.u32(group), cmap.u32(group + 4), cmap.u32(group + 8)];
      if (end < start || end > 0x10ffff) damaged("a character range runs backwards");
      list.push([start, end, glyph]);
    }
    return (code) => list.some(([start, end, glyph]) => code >= start && code <= end && has(glyph + code - start));
  }
  if (format === 4) {
    const doubled = cmap.u16(at + 6);
    if (doubled === 0 || doubled % 2 !== 0) damaged("character map segments");
    const segments = doubled / 2;
    const ends = at + 14;
    const starts = ends + doubled + 2;
    const deltas = starts + doubled;
    const ranges = deltas + doubled;
    cmap.u16(ranges + doubled - 2);
    return (code) => {
      if (code > 0xffff) return false;
      for (let index = 0; index < segments; index += 1) {
        const start = cmap.u16(starts + index * 2);
        if (code < start || code > cmap.u16(ends + index * 2)) continue;
        const delta = cmap.u16(deltas + index * 2);
        const rangeAt = ranges + index * 2;
        const range = cmap.u16(rangeAt);
        if (range === 0) return has((code + delta) & 0xffff);
        const glyphAt = rangeAt + range + (code - start) * 2;
        if (glyphAt + 2 > cmap.length) return false;
        const glyph = cmap.u16(glyphAt);
        return glyph !== 0 && has((glyph + delta) & 0xffff);
      }
      return false;
    };
  }
  if (format === 6) {
    const first = cmap.u16(at + 6);
    const entries = cmap.u16(at + 8);
    if (entries > 0) cmap.u16(at + 10 + (entries - 1) * 2);
    return (code) => code >= first && code < first + entries && has(cmap.u16(at + 10 + (code - first) * 2));
  }
  cmap.u8(at + 261);
  return (code) => code < 256 && has(cmap.u8(at + 6 + code));
}

/** The family the file names itself (name table, ids 16 and 1). */
function familyName(tables: Tables): string {
  const name = tables.get("name");
  if (!name) return "";
  const count = name.u16(2);
  const strings = name.u16(4);
  let best: { rank: number; text: string } | null = null;
  for (let index = 0; index < count; index += 1) {
    const record = 6 + index * 12;
    const platform = name.u16(record);
    const language = name.u16(record + 4);
    const id = name.u16(record + 6);
    if (id !== 1 && id !== 16) continue;
    if (platform !== 0 && platform !== 1 && platform !== 3) continue;
    const length = name.u16(record + 8);
    const data = name.part(strings + name.u16(record + 10), length);
    let text = "";
    if (platform === 1) for (let at = 0; at < length; at += 1) text += String.fromCharCode(data.u8(at) < 128 ? data.u8(at) : 63);
    else for (let at = 0; at + 1 < length; at += 2) text += String.fromCharCode(data.u16(at));
    const rank = (id === 16 ? 4 : 0) + (platform === 3 ? 2 : 0) + (language === 0x409 || language === 0 ? 1 : 0);
    if (text && (!best || rank > best.rank)) best = { rank, text };
  }
  return best?.text ?? "";
}

/** The `wght` axis of a variable file. */
function weightAxis(tables: Tables): [number, number, number] | null {
  const fvar = tables.get("fvar");
  if (!fvar) return null;
  const axesAt = fvar.u16(4);
  const axes = fvar.u16(8);
  const size = fvar.u16(10);
  if (axes > 16 || size < 20) damaged("variation axes");
  for (let index = 0; index < axes; index += 1) {
    const axis = axesAt + index * size;
    if (fvar.tag(axis) !== "wght") continue;
    const fixed = (at: number) => Math.round((fvar.u32(axis + at) | 0) / 65536);
    const [low, normal, high] = [fixed(4), fixed(8), fixed(12)];
    if (!(low >= 1 && low <= normal && normal <= high && high <= 1000)) damaged("weight axis");
    return [low, normal, high];
  }
  return null;
}

function read(bytes: Uint8Array): { info: FontFileInfo; letters: FontLetters } {
  const { tables, outlines } = directory(bytes);
  const count = glyphCount(tables);
  if (outlines === "truetype") checkGlyf(tables, count);
  const os2 = tables.get("OS/2");
  const embedding = os2 ? os2.u16(8) : 0;
  // "Restricted" counts unless a bit that allows a use is set too; bitmap-only forbids the outlines.
  if (((embedding & 0x0002) !== 0 && (embedding & 0x000c) === 0) || (embedding & 0x0200) !== 0) {
    throw new Refusal("FONT_NOT_EMBEDDABLE", `embedding bits 0x${embedding.toString(16)}`);
  }
  const axis = weightAxis(tables);
  const letters = characterMap(tables, count);
  const weightClass = os2 ? os2.u16(4) : 400;
  const italic = os2 ? (os2.u16(62) & 0x0001) !== 0 : (required(tables, "head").u16(44) & 0x0002) !== 0;
  const info: FontFileInfo = {
    family: familyName(tables),
    italic,
    weight: axis ? axis[1] : Math.min(1000, Math.max(1, weightClass || 400)),
    ...(axis && axis[0] < axis[2] ? { weightRange: [axis[0], axis[2]] as [number, number] } : {}),
    outlines,
    glyphCount: count,
    embedding,
    missingPolish: [...POLISH_LETTERS].filter((letter) => !letters(letter.codePointAt(0)!)).join(""),
  };
  return { info, letters };
}

/** What the file is, or why it is not taken. Never throws. */
export function inspectFontFile(bytes: Uint8Array): FontInspection {
  try {
    return { ok: true, info: read(bytes).info };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, code: error.code, detail: error.message };
    return { ok: false, code: "FONT_DAMAGED", detail: "the file cannot be read" };
  }
}

/** The letters of a file that was taken; a file that was not has none. */
export function fontLetters(bytes: Uint8Array): FontLetters {
  try {
    const { letters } = read(bytes);
    return (code) => {
      try {
        return letters(code);
      } catch {
        return false;
      }
    };
  } catch {
    return () => false;
  }
}

/** The letters of `text` that have no glyph, each once, in the order they come. Spaces and line breaks need none. */
export function lettersMissing(letters: FontLetters, text: string): string[] {
  return [...new Set(text)].filter((letter) => !/[\s\p{Cc}\p{Cf}]/u.test(letter) && !letters(letter.codePointAt(0)!));
}

/** A private-use letter of a font, with the glyph it draws and, when the file names it, its name. */
export interface FontSymbol {
  codePoint: number;
  glyph: number;
  name?: string;
}

/** Glyph count for symbol reading: the `maxp` word is at most 65,535 by shape, so no larger cap applies. */
function symbolGlyphCount(tables: Tables): number {
  const maxp = required(tables, "maxp");
  if (maxp.length < 6) damaged("maxp is too short");
  const count = maxp.u16(4);
  if (count === 0) damaged("no glyphs");
  return count;
}

interface CmapReading {
  /** The private-use letters the map leads to a glyph other than 0, in file order. */
  symbols(): { codePoint: number; glyph: number }[];
  /** Every code point the map leads to a glyph other than 0. */
  mappedTotal: number;
}

/** The Unicode subtable with the best rank, mirroring `characterMap`, kept as data so that reading the
 * private areas costs one pass over the map instead of one search per code point. */
function parseCmap(tables: Tables, count: number): CmapReading {
  const cmap = required(tables, "cmap");
  const records = cmap.u16(2);
  if (4 + records * 8 > cmap.length) damaged("character map records run past the table");
  let best: { rank: number; offset: number } | null = null;
  for (let index = 0; index < records; index += 1) {
    const platform = cmap.u16(4 + index * 8);
    const encoding = cmap.u16(6 + index * 8);
    const offset = cmap.u32(8 + index * 8);
    if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
    if (offset + 2 > cmap.length) continue;
    const format = cmap.u16(offset);
    const rank = format === 12 ? 3 : format === 4 ? 2 : format === 6 || format === 0 ? 1 : 0;
    if (rank > 0 && (!best || rank > best.rank)) best = { rank, offset };
  }
  if (!best) throw new Refusal("FONT_FORMAT", "no Unicode character map");
  const at = best.offset;
  const format = cmap.u16(at);
  const has = (glyph: number) => glyph > 0 && glyph < count;
  if (format === 12) {
    const groupsCount = cmap.u32(at + 12);
    if (groupsCount > (cmap.length - at - 16) / 12) damaged("character map is too short");
    const groups: [number, number, number][] = [];
    let previousEnd = -1;
    for (let index = 0; index < groupsCount; index += 1) {
      const group = at + 16 + index * 12;
      const [start, end, glyph] = [cmap.u32(group), cmap.u32(group + 4), cmap.u32(group + 8)];
      if (end < start || end > 0x10ffff || start <= previousEnd) damaged("a character range runs backwards");
      previousEnd = end;
      groups.push([start, end, glyph]);
    }
    let mappedTotal = 0;
    for (const [start, end, glyph] of groups) {
      const lo = Math.max(start, start - glyph + 1);
      const hi = Math.min(end, start - glyph + count - 1);
      if (hi >= lo) mappedTotal += hi - lo + 1;
    }
    return {
      mappedTotal,
      symbols() {
        const out: { codePoint: number; glyph: number }[] = [];
        for (const [start, end, glyph] of groups) {
          for (const [first, last] of PRIVATE_AREAS) {
            for (let code = Math.max(start, first); code <= Math.min(end, last); code += 1) {
              const id = glyph + code - start;
              if (has(id)) out.push({ codePoint: code, glyph: id });
            }
          }
        }
        return out;
      },
    };
  }
  if (format === 4) {
    const doubled = cmap.u16(at + 6);
    if (doubled === 0 || doubled % 2 !== 0 || at + 14 + doubled * 3 + 2 > cmap.length) damaged("character map segments");
    const segmentsCount = doubled / 2;
    const endsAt = at + 14;
    const startsAt = endsAt + doubled + 2;
    const deltasAt = startsAt + doubled;
    const rangesAt = deltasAt + doubled;
    const segments: { start: number; end: number; delta: number; range: number }[] = [];
    let previousEnd = -1;
    for (let index = 0; index < segmentsCount; index += 1) {
      const end = cmap.u16(endsAt + index * 2);
      if (end <= previousEnd) damaged("character map segments run backwards");
      previousEnd = end;
      segments.push({ start: cmap.u16(startsAt + index * 2), end, delta: cmap.u16(deltasAt + index * 2), range: cmap.u16(rangesAt + index * 2) });
    }
    const glyphOf = (index: number, code: number): number | null => {
      const segment = segments[index]!;
      if (segment.range === 0) return (code + segment.delta) & 0xffff;
      const glyphAt = rangesAt + index * 2 + segment.range + (code - segment.start) * 2;
      if (glyphAt + 2 > cmap.length) return null;
      const glyph = cmap.u16(glyphAt);
      return glyph === 0 ? 0 : (glyph + segment.delta) & 0xffff;
    };
    let mappedTotal = 0;
    segments.forEach((segment, index) => {
      for (let code = segment.start; code <= segment.end; code += 1) {
        const glyph = glyphOf(index, code);
        if (glyph !== null && has(glyph)) mappedTotal += 1;
      }
    });
    return {
      mappedTotal,
      symbols() {
        const out: { codePoint: number; glyph: number }[] = [];
        segments.forEach((segment, index) => {
          for (let code = Math.max(segment.start, 0xe000); code <= Math.min(segment.end, 0xf8ff); code += 1) {
            const glyph = glyphOf(index, code);
            if (glyph !== null && has(glyph)) out.push({ codePoint: code, glyph });
          }
        });
        return out;
      },
    };
  }
  if (format === 6) {
    const first = cmap.u16(at + 6);
    const entries = cmap.u16(at + 8);
    if (at + 10 + entries * 2 > cmap.length) damaged("character map is too short");
    const glyphs: number[] = [];
    for (let index = 0; index < entries; index += 1) glyphs.push(cmap.u16(at + 10 + index * 2));
    return {
      mappedTotal: glyphs.filter(has).length,
      symbols() {
        const out: { codePoint: number; glyph: number }[] = [];
        for (const [firstArea, lastArea] of PRIVATE_AREAS) {
          for (let code = Math.max(first, firstArea); code <= Math.min(first + entries - 1, lastArea); code += 1) {
            const glyph = glyphs[code - first]!;
            if (has(glyph)) out.push({ codePoint: code, glyph });
          }
        }
        return out;
      },
    };
  }
  // Format 0 covers only the first 256 code points, so no private letter can be in it.
  if (at + 262 > cmap.length) damaged("character map is too short");
  const glyphs: number[] = [];
  for (let code = 0; code < 256; code += 1) glyphs.push(cmap.u8(at + 6 + code));
  return { mappedTotal: glyphs.filter(has).length, symbols: () => [] };
}

/** The 258 glyph names of a Macintosh font, in the order that `post` formats 1 and 2 count them. */
const MACINTOSH_NAMES = (
  ".notdef .null nonmarkingreturn space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft " +
  "parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon " +
  "semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft " +
  "backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z " +
  "braceleft bar braceright asciitilde Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave " +
  "acircumflex adieresis atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex " +
  "idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger degree " +
  "cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE " +
  "Oslash infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine " +
  "ordmasculine Omega ae oslash questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft " +
  "guillemotright ellipsis nonbreakingspace Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright " +
  "quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl " +
  "daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis " +
  "Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve Uacute Ucircumflex Ugrave dotlessi " +
  "circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron Lslash lslash Scaron scaron " +
  "Zcaron zcaron brokenbar Eth eth Yacute yacute Thorn thorn minus multiply onesuperior twosuperior threesuperior " +
  "onehalf onequarter threequarters franc Gbreve gbreve Idotaccent Scedilla scedilla Cacute cacute Ccaron ccaron " +
  "dcroat"
).split(" ");

/** A name worth showing: printable, at most 63 letters, and not a generated placeholder. */
function usableName(name: string | undefined): string | undefined {
  if (!name || name.length > 63 || name === ".notdef") return undefined;
  if (/^(?:uni|u)[0-9a-f]{4,6}$/i.test(name) || /^glyph[0-9]+$/i.test(name)) return undefined;
  for (const char of name) {
    const point = char.codePointAt(0)!;
    if (point < 0x20 || (point >= 0x7f && point <= 0x9f)) return undefined;
  }
  return name;
}

/** The names of the `post` table, by glyph. CFF fonts get none, format 3 has none, and a damaged table gives none. */
function postNames(tables: Tables, outlines: FontFileInfo["outlines"], count: number): Map<number, string> {
  const names = new Map<number, string>();
  if (outlines !== "truetype") return names;
  const post = tables.get("post");
  if (!post) return names;
  try {
    const version = post.u32(0);
    if (version !== 0x00010000 && version !== 0x00020000) return names;
    const put = (glyph: number, raw: string | undefined): void => {
      const name = usableName(raw);
      if (name !== undefined) names.set(glyph, name);
    };
    // Format 1 stores nothing more: the glyphs of the file are the Macintosh ones, in that order.
    if (version === 0x00010000) {
      for (let glyph = 0; glyph < Math.min(MACINTOSH_NAMES.length, count); glyph += 1) put(glyph, MACINTOSH_NAMES[glyph]);
      return names;
    }
    const listed = post.u16(32);
    const customs: string[] = [];
    let at = 34 + listed * 2;
    while (at < post.length) {
      const length = post.u8(at);
      at += 1;
      // The padding at the end of a table is no name.
      if (at + length > post.length) break;
      let custom = "";
      for (let offset = 0; offset < length; offset += 1) custom += String.fromCharCode(post.u8(at + offset));
      customs.push(custom);
      at += length;
    }
    for (let glyph = 0; glyph < Math.min(listed, count); glyph += 1) {
      const index = post.u16(34 + glyph * 2);
      put(glyph, index < MACINTOSH_NAMES.length ? MACINTOSH_NAMES[index] : customs[index - MACINTOSH_NAMES.length]);
    }
  } catch {
    names.clear();
  }
  return names;
}

/** The private-use letters of a font, sorted by code point. Never throws: an unreadable file has none. */
export function fontSymbols(bytes: Uint8Array): FontSymbol[] {
  try {
    const { tables, outlines } = directory(bytes);
    const count = symbolGlyphCount(tables);
    const found = parseCmap(tables, count).symbols().sort((a, b) => a.codePoint - b.codePoint);
    const names = postNames(tables, outlines, count);
    return found.map((symbol) => {
      const name = names.get(symbol.glyph);
      return name === undefined ? symbol : { ...symbol, name };
    });
  } catch {
    return [];
  }
}

/** Whether a font is a font of symbols: at least twenty of them, and at least half of what its character
 * map leads to is private. Text faces fail the second test: they map letters, digits and punctuation, and
 * use a private letter only by accident, so their private share stays near zero while an icon font's is near one. */
export function isSymbolFont(bytes: Uint8Array): boolean {
  try {
    const { tables } = directory(bytes);
    const reading = parseCmap(tables, symbolGlyphCount(tables));
    if (reading.mappedTotal === 0) return false;
    const symbols = reading.symbols().length;
    return symbols >= 20 && symbols * 2 >= reading.mappedTotal;
  } catch {
    return false;
  }
}

/** The limits of a font collection (`ttcf`) read from a stranger: many faces, many tables. */
export const FONT_COLLECTION_LIMITS = {
  maxFaces: 256,
  maxTables: 4_096,
} as const;

export type FontCollectionErrorCode = "FONT_DAMAGED" | "FONT_FORMAT" | "FONT_TOO_LARGE" | "FONT_FACE_NOT_FOUND";

export type FontCollectionResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: FontCollectionErrorCode; detail: string };

class CollectionRefusal extends Error {
  readonly code: FontCollectionErrorCode;
  constructor(code: FontCollectionErrorCode, detail: string) {
    super(detail);
    this.code = code;
  }
}

const collectionDamaged = (detail: string): never => {
  throw new CollectionRefusal("FONT_DAMAGED", detail);
};
const collectionTooLarge = (detail: string): never => {
  throw new CollectionRefusal("FONT_TOO_LARGE", detail);
};

/** The OpenType checksum of a stretch of bytes, padded with zeros to a multiple of four. */
function tableChecksum(data: Uint8Array): number {
  let sum = 0;
  for (let at = 0; at < data.length; at += 4) {
    const word = ((data[at] ?? 0) << 24) | ((data[at + 1] ?? 0) << 16) | ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

interface CollectionTable {
  tag: string;
  offset: number;
  length: number;
}
interface CollectionFace {
  version: number;
  tables: CollectionTable[];
}

/** The PostScript names (name id 6) a `name` table states, each decoded as its platform writes it. */
function postscriptNames(name: Table): string[] {
  const count = name.u16(2);
  const strings = name.u16(4);
  const found: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const record = 6 + index * 12;
    const platform = name.u16(record);
    const id = name.u16(record + 6);
    if (id !== 6) continue;
    if (platform !== 0 && platform !== 1 && platform !== 3) continue;
    const length = name.u16(record + 8);
    const data = name.part(strings + name.u16(record + 10), length);
    let text = "";
    if (platform === 1) {
      for (let at = 0; at < length; at += 1) text += String.fromCharCode(data.u8(at));
    } else {
      for (let at = 0; at + 1 < length; at += 2) text += String.fromCharCode(data.u16(at));
    }
    found.push(text);
  }
  return found;
}

/**
 * Takes one face out of a font collection (`.ttc`, tag `ttcf`) by its PostScript name, as a file of its own:
 * a new directory, tables aligned to four bytes, the checksums and the head's `checkSumAdjustment` written
 * again, and no `DSIG` table. A file that is not a collection is returned as it is. Never throws.
 */
export function fontFromCollection(bytes: Uint8Array, postscriptName: string): FontCollectionResult {
  try {
    if (bytes.length < 4 || String.fromCharCode(...bytes.subarray(0, 4)) !== "ttcf") return { ok: true, bytes: bytes.slice() };
    const file = new Table(bytes, "the collection");
    if (bytes.length < 12) collectionDamaged("a collection header cut short");
    const version = file.u32(4);
    if (version !== 0x00010000 && version !== 0x00020000) throw new CollectionRefusal("FONT_FORMAT", "an unknown collection version");
    const faces = file.u32(8);
    if (faces === 0) collectionDamaged("a collection with no faces");
    if (faces > FONT_COLLECTION_LIMITS.maxFaces) collectionTooLarge(`${faces} faces in a collection`);
    const headerEnd = 12 + faces * 4;
    if (headerEnd > bytes.length) collectionDamaged("the face offsets are cut short");
    const parsed: CollectionFace[] = [];
    const ranges: { start: number; end: number }[] = [{ start: 0, end: headerEnd }];
    let totalTables = 0;
    for (let faceIndex = 0; faceIndex < faces; faceIndex += 1) {
      const offset = file.u32(12 + faceIndex * 4);
      if (offset < headerEnd || offset + 12 > bytes.length) collectionDamaged("a face lies outside the collection");
      const face = new Table(bytes.subarray(offset, offset + 12), "a face");
      const signature = face.u32(0);
      if (signature !== 0x00010000 && signature !== 0x4f54544f && signature !== 0x74727565) {
        throw new CollectionRefusal("FONT_FORMAT", "a face is not a TTF or OTF file");
      }
      const count = face.u16(4);
      if (count === 0) collectionDamaged("a face with no tables");
      if (count > FONT_LIMITS.maxTables) collectionTooLarge(`${count} tables in one face`);
      totalTables += count;
      if (totalTables > FONT_COLLECTION_LIMITS.maxTables) collectionTooLarge("more than 4,096 tables in a collection");
      const dirEnd = offset + 12 + count * 16;
      if (dirEnd > bytes.length) collectionDamaged("a face directory is cut short");
      const tables: CollectionTable[] = [];
      const seen = new Set<string>();
      const ownRanges: { start: number; end: number }[] = [{ start: offset, end: dirEnd }];
      for (let index = 0; index < count; index += 1) {
        const record = offset + 12 + index * 16;
        const tag = file.tag(record);
        const tableOffset = file.u32(record + 8);
        const length = file.u32(record + 12);
        if (tableOffset < headerEnd || tableOffset > bytes.length || length > bytes.length - tableOffset) {
          collectionDamaged(`table ${tag} lies outside the collection`);
        }
        if (seen.has(tag)) collectionDamaged(`two ${tag} tables in one face`);
        seen.add(tag);
        tables.push({ tag, offset: tableOffset, length });
        ownRanges.push({ start: tableOffset, end: tableOffset + length });
      }
      // Within one face, tables and its directory may not overlap. Between faces, sharing a table is normal.
      ownRanges.sort((a, b) => a.start - b.start);
      for (let index = 1; index < ownRanges.length; index += 1) {
        if (ownRanges[index]!.start < ownRanges[index - 1]!.end) collectionDamaged("tables overlap in one face");
      }
      ranges.push({ start: offset, end: dirEnd });
      parsed.push({ version: signature, tables });
    }
    // A face directory may not sit inside another face's directory or table.
    const dirs = ranges.slice(1);
    dirs.sort((a, b) => a.start - b.start);
    for (let index = 1; index < dirs.length; index += 1) {
      if (dirs[index]!.start < dirs[index - 1]!.end) collectionDamaged("face directories overlap");
    }
    for (const face of parsed) {
      for (const entry of face.tables) {
        for (const dir of dirs) {
          if (entry.offset < dir.end && dir.start < entry.offset + entry.length) collectionDamaged("a table overlaps a face directory");
        }
      }
    }
    const chosen = parsed.find((face) => {
      const name = face.tables.find((entry) => entry.tag === "name");
      if (!name) return false;
      try {
        return postscriptNames(new Table(bytes.subarray(name.offset, name.offset + name.length), "name")).includes(postscriptName);
      } catch {
        return false;
      }
    });
    if (!chosen) throw new CollectionRefusal("FONT_FACE_NOT_FOUND", `no face named ${postscriptName}`);
    const kept = chosen.tables.filter((entry) => entry.tag !== "DSIG");
    if (kept.length === 0 || !kept.some((entry) => entry.tag === "head")) collectionDamaged("a face with no head table");
    const data = kept.map((entry) => {
      const copy = bytes.subarray(entry.offset, entry.offset + entry.length).slice();
      if (entry.tag === "head" && copy.length >= 12) new DataView(copy.buffer, copy.byteOffset, copy.byteLength).setUint32(8, 0);
      return copy;
    });
    const align4 = (value: number): number => (value + 3) & ~3;
    let cursor = align4(12 + kept.length * 16);
    const placed = data.map((entry) => {
      const at = cursor;
      cursor = align4(cursor + entry.length);
      return at;
    });
    const out = new Uint8Array(cursor);
    const view = new DataView(out.buffer);
    view.setUint32(0, chosen.version);
    view.setUint16(4, kept.length);
    const power = Math.max(1, 2 ** Math.floor(Math.log2(kept.length)));
    view.setUint16(6, 16 * power);
    view.setUint16(8, Math.log2(power));
    view.setUint16(10, 16 * kept.length - 16 * power);
    kept.forEach((entry, index) => {
      const record = 12 + index * 16;
      out.set([...entry.tag].map((character) => character.charCodeAt(0)), record);
      view.setUint32(record + 4, tableChecksum(data[index]!));
      view.setUint32(record + 8, placed[index]!);
      view.setUint32(record + 12, entry.length);
    });
    data.forEach((entry, index) => out.set(entry, placed[index]!));
    // The adjustment that makes the whole file's checksum 0xB1B0AFBA, with the field itself at zero.
    view.setUint32(placed[kept.findIndex((entry) => entry.tag === "head")]! + 8, (0xb1b0afba - tableChecksum(out)) >>> 0);
    return { ok: true, bytes: out };
  } catch (error) {
    if (error instanceof CollectionRefusal) return { ok: false, code: error.code, detail: error.message };
    if (error instanceof Refusal) return { ok: false, code: error.code === "FONT_NOT_EMBEDDABLE" ? "FONT_DAMAGED" : error.code, detail: error.message };
    return { ok: false, code: "FONT_DAMAGED", detail: "the collection cannot be read" };
  }
}

/** The vertical metrics of a file, as multiples of the font size; what a trimmed text is cut by. */
export interface FontVerticalMetrics {
  ascender: number;
  /** Below the baseline, as a positive number. */
  descender: number;
  lineGap: number;
  capHeight: number;
}

/** The metrics the engine reads (`hhea`, and the cap height of `OS/2`); undefined: the file states no cap height. */
export function fontVerticalMetrics(bytes: Uint8Array): FontVerticalMetrics | undefined {
  try {
    const { tables } = directory(bytes);
    const units = required(tables, "head").u16(18);
    const hhea = required(tables, "hhea");
    const os2 = required(tables, "OS/2");
    const cap = os2.u16(0) >= 2 ? os2.i16(88) : 0;
    if (units < 16 || cap <= 0) return undefined;
    return { ascender: hhea.i16(4) / units, descender: -hhea.i16(6) / units, lineGap: hhea.i16(8) / units, capHeight: cap / units };
  } catch {
    return undefined;
  }
}
