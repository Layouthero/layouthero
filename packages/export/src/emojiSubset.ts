// V5-E03: the emoji font an export carries, cut to what its texts need. Glyph numbers stay as they are, so the
// character map, widths and substitutions need no change; the outlines and color records of every other glyph
// are emptied. A font with anything this does not know is kept whole: a larger file is better than a missing sign.

/** The kind of GSUB lookup that joins glyphs into one; a color emoji font needs no other. */
const LIGATURE = 4;
const EXTENSION = 7;

export type Tables = Map<string, Uint8Array>;

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readTables(font: Uint8Array): Tables {
  const data = view(font);
  const tables: Tables = new Map();
  for (let i = 0; i < data.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...font.subarray(at, at + 4));
    const offset = data.getUint32(at + 8);
    tables.set(tag, font.subarray(offset, offset + data.getUint32(at + 12)));
  }
  return tables;
}

/** The glyph of each code point, from the format 12 table of `cmap`; null without one. */
function characterMap(cmap: Uint8Array): ((code: number) => number) | null {
  const data = view(cmap);
  for (let i = 0; i < data.getUint16(2); i += 1) {
    const sub = data.getUint32(4 + i * 8 + 4);
    if (data.getUint16(sub) !== 12) continue;
    const groups = data.getUint32(sub + 12);
    return (code) => {
      for (let g = 0; g < groups; g += 1) {
        const at = sub + 16 + g * 12;
        const start = data.getUint32(at);
        if (code >= start && code <= data.getUint32(at + 4)) return data.getUint32(at + 8) + code - start;
      }
      return 0;
    };
  }
  return null;
}

function covered(data: DataView, at: number): number[] {
  const glyphs: number[] = [];
  const count = data.getUint16(at + 2);
  if (data.getUint16(at) === 1) {
    for (let i = 0; i < count; i += 1) glyphs.push(data.getUint16(at + 4 + i * 2));
  } else {
    for (let i = 0; i < count; i += 1) {
      for (let glyph = data.getUint16(at + 4 + i * 6); glyph <= data.getUint16(at + 6 + i * 6); glyph += 1) glyphs.push(glyph);
    }
  }
  return glyphs;
}

interface Ligature { parts: number[]; whole: number }

/** Every ligature of the font; null when it substitutes glyphs in another way. */
function ligatures(gsub: Uint8Array | undefined): Ligature[] | null {
  const found: Ligature[] = [];
  if (!gsub) return found;
  const data = view(gsub);
  const list = data.getUint16(8);
  for (let l = 0; l < data.getUint16(list); l += 1) {
    const lookup = list + data.getUint16(list + 2 + l * 2);
    for (let s = 0; s < data.getUint16(lookup + 4); s += 1) {
      let type = data.getUint16(lookup);
      let table = lookup + data.getUint16(lookup + 6 + s * 2);
      if (type === EXTENSION) {
        type = data.getUint16(table + 2);
        table += data.getUint32(table + 4);
      }
      if (type !== LIGATURE) return null;
      const first = covered(data, table + data.getUint16(table + 2));
      for (let i = 0; i < data.getUint16(table + 4); i += 1) {
        const set = table + data.getUint16(table + 6 + i * 2);
        for (let j = 0; j < data.getUint16(set); j += 1) {
          const at = set + data.getUint16(set + 2 + j * 2);
          const parts = [first[i]!];
          for (let c = 0; c < data.getUint16(at + 2) - 1; c += 1) parts.push(data.getUint16(at + 4 + c * 2));
          found.push({ parts, whole: data.getUint16(at) });
        }
      }
    }
  }
  return found;
}

interface ColorRecord { glyph: number; layers: Array<[number, number]> }

function colorRecords(colr: Uint8Array): ColorRecord[] | null {
  const data = view(colr);
  if (data.getUint16(0) !== 0) return null;
  const base = data.getUint32(4);
  const layer = data.getUint32(8);
  return Array.from({ length: data.getUint16(2) }, (_, i) => {
    const at = base + i * 6;
    const first = data.getUint16(at + 2);
    return {
      glyph: data.getUint16(at),
      layers: Array.from({ length: data.getUint16(at + 4) }, (_, j): [number, number] => [data.getUint16(layer + (first + j) * 4), data.getUint16(layer + (first + j) * 4 + 2)]),
    };
  });
}

function writeColorRecords(records: ColorRecord[]): Uint8Array {
  const layers = records.reduce((sum, record) => sum + record.layers.length, 0);
  const layerAt = 14 + records.length * 6;
  const out = new Uint8Array(layerAt + layers * 4);
  const data = view(out);
  data.setUint16(2, records.length);
  data.setUint32(4, 14);
  data.setUint32(8, layerAt);
  data.setUint16(12, layers);
  let next = 0;
  records.forEach((record, i) => {
    data.setUint16(14 + i * 6, record.glyph);
    data.setUint16(16 + i * 6, next);
    data.setUint16(18 + i * 6, record.layers.length);
    for (const [glyph, color] of record.layers) {
      data.setUint16(layerAt + next * 4, glyph);
      data.setUint16(layerAt + next * 4 + 2, color);
      next += 1;
    }
  });
  return out;
}

/** The glyphs a composite outline draws. */
function parts(outline: Uint8Array): number[] {
  if (outline.length < 10 || view(outline).getInt16(0) >= 0) return [];
  const data = view(outline);
  const found: number[] = [];
  let at = 10;
  let flags: number;
  do {
    flags = data.getUint16(at);
    found.push(data.getUint16(at + 2));
    at += 4 + (flags & 0x1 ? 4 : 2) + (flags & 0x8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
  } while (flags & 0x20);
  return found;
}

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i]! << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>> 0;
  }
  return sum;
}

export function writeFont(version: Uint8Array, tables: Tables): Uint8Array {
  const tags = [...tables.keys()].sort();
  const padded = (length: number): number => (length + 3) & ~3;
  const size = tags.reduce((sum, tag) => sum + padded(tables.get(tag)!.length), 12 + tags.length * 16);
  const out = new Uint8Array(size);
  const data = view(out);
  out.set(version, 0);
  data.setUint16(4, tags.length);
  const power = 2 ** Math.floor(Math.log2(tags.length));
  data.setUint16(6, power * 16);
  data.setUint16(8, Math.log2(power));
  data.setUint16(10, tags.length * 16 - power * 16);
  let offset = 12 + tags.length * 16;
  let head = -1;
  tags.forEach((tag, i) => {
    const table = tables.get(tag)!;
    out.set(table, offset);
    if (tag === "head") {
      head = offset;
      data.setUint32(head + 8, 0);
    }
    const at = 12 + i * 16;
    for (let c = 0; c < 4; c += 1) out[at + c] = tag.charCodeAt(c);
    data.setUint32(at + 4, checksum(out.subarray(offset, offset + table.length)));
    data.setUint32(at + 8, offset);
    data.setUint32(at + 12, table.length);
    offset += padded(table.length);
  });
  if (head >= 0) data.setUint32(head + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

/**
 * `font` with only what `text` needs to be drawn: the glyphs of its characters, what ligatures make of them and
 * the color layers of those. The same font when it cannot be cut safely.
 */
export function subsetEmojiFont(font: Uint8Array, text: string): Uint8Array {
  const tables = readTables(font);
  const [cmap, glyf, loca, head, colr] = ["cmap", "glyf", "loca", "head", "COLR"].map((tag) => tables.get(tag));
  if (!cmap || !glyf || !loca || !head || !colr) return font;
  const glyphOf = characterMap(cmap);
  const joined = ligatures(tables.get("GSUB"));
  const records = colorRecords(colr);
  if (!glyphOf || !joined || !records) return font;

  const kept = new Set<number>([0]);
  for (const character of new Set(text)) kept.add(glyphOf(character.codePointAt(0)!));
  for (let grew = true; grew; ) {
    grew = false;
    for (const ligature of joined) {
      if (kept.has(ligature.whole) || !ligature.parts.every((glyph) => kept.has(glyph))) continue;
      kept.add(ligature.whole);
      grew = true;
    }
  }
  const drawn = records.filter((record) => kept.has(record.glyph));
  for (const record of drawn) for (const [glyph] of record.layers) kept.add(glyph);

  const long = view(head).getInt16(50) === 1;
  const old = view(loca);
  const offset = (glyph: number): number => (long ? old.getUint32(glyph * 4) : old.getUint16(glyph * 2) * 2);
  const outline = (glyph: number): Uint8Array => glyf.subarray(offset(glyph), offset(glyph + 1));
  // A set grows while it is read, so the parts of parts are taken too.
  for (const glyph of kept) for (const part of parts(outline(glyph))) kept.add(part);

  const glyphs = loca.length / (long ? 4 : 2) - 1;
  const chunks: Uint8Array[] = [];
  const places = new Uint8Array(loca.length);
  const written = view(places);
  let length = 0;
  for (let glyph = 0; glyph <= glyphs; glyph += 1) {
    if (long) written.setUint32(glyph * 4, length);
    else written.setUint16(glyph * 2, length / 2);
    if (glyph === glyphs || !kept.has(glyph)) continue;
    const bytes = outline(glyph);
    chunks.push(bytes);
    // Outlines start at even places, which the short form of the table needs.
    length += bytes.length + (bytes.length % 2);
  }
  const outlines = new Uint8Array(length);
  let at = 0;
  for (const bytes of chunks) {
    outlines.set(bytes, at);
    at += bytes.length + (bytes.length % 2);
  }

  tables.set("glyf", outlines);
  tables.set("loca", places);
  tables.set("COLR", writeColorRecords(drawn));
  tables.set("head", new Uint8Array(head));
  return writeFont(font.subarray(0, 4), tables);
}
