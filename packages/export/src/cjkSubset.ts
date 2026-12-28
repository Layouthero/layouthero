// V5-E03 (0.3.10): a Japanese or Korean font an export carries, cut to what its letters need. These are
// OpenType files with CID-keyed CFF outlines. Glyph numbers stay, so widths, positioning and substitutions
// need no change; the outlines and subroutines nothing uses are emptied, and the character map names the used
// letters only: a letter written into the page later takes the viewer's font instead of an empty glyph.
// A file that is not as expected is refused with an error; nothing is cut by guess.
import { writeFont, type Tables } from "./emojiSubset";

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const broken = (what: string): never => {
  throw new Error(`the CJK font file is damaged or of an unknown kind: ${what}`);
};

/** `bytes[start, end)`, which must be inside `bytes`: `subarray` alone would cut short without a word. */
function slice(bytes: Uint8Array, start: number, end: number): Uint8Array {
  if (!(start >= 0 && start <= end && end <= bytes.length)) broken("a part lies outside the file");
  return bytes.subarray(start, end);
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function readTables(font: Uint8Array): Tables {
  const data = view(font);
  const tables: Tables = new Map();
  if (String.fromCharCode(...font.subarray(0, 4)) !== "OTTO") broken("not an OpenType file with CFF outlines");
  for (let i = 0; i < data.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    const offset = data.getUint32(at + 8);
    tables.set(String.fromCharCode(...font.subarray(at, at + 4)), slice(font, offset, offset + data.getUint32(at + 12)));
  }
  return tables;
}

// ── cmap ───────────────────────────────────────────────────────────────────

interface Variations { selector: number; plain: number[]; glyphs: Array<[number, number]> }

const u24 = (data: DataView, at: number): number => (data.getUint8(at) << 16) | data.getUint16(at + 1);

/** The glyph of each code point of `wanted`, and the variation sequences among them. */
function readCmap(cmap: Uint8Array, wanted: ReadonlySet<number>): { glyphs: Map<number, number>; variations: Variations[] } {
  const data = view(cmap);
  const glyphs = new Map<number, number>();
  const variations: Variations[] = [];
  let found = false;
  const read = new Set<number>();
  for (let i = 0; i < data.getUint16(2); i += 1) {
    const sub = data.getUint32(8 + i * 8);
    if (read.has(sub)) continue;
    read.add(sub);
    const format = data.getUint16(sub);
    if (format === 12) {
      found = true;
      const groups = data.getUint32(sub + 12);
      slice(cmap, sub, sub + 16 + groups * 12);
      for (let g = 0; g < groups; g += 1) {
        const at = sub + 16 + g * 12;
        const [start, end, first] = [data.getUint32(at), data.getUint32(at + 4), data.getUint32(at + 8)];
        for (const code of wanted) if (code >= start && code <= end) glyphs.set(code, first + code - start);
      }
    } else if (format === 14) {
      const count = data.getUint32(sub + 6);
      for (let r = 0; r < count; r += 1) {
        const at = sub + 10 + r * 11;
        const selector = u24(data, at);
        if (!wanted.has(selector)) continue;
        const record: Variations = { selector, plain: [], glyphs: [] };
        const usual = data.getUint32(at + 3);
        if (usual) {
          for (let k = 0; k < data.getUint32(sub + usual); k += 1) {
            const range = sub + usual + 4 + k * 4;
            const start = u24(data, range);
            for (const code of wanted) if (code >= start && code <= start + data.getUint8(range + 3)) record.plain.push(code);
          }
        }
        const other = data.getUint32(at + 7);
        if (other) {
          for (let k = 0; k < data.getUint32(sub + other); k += 1) {
            const mapping = sub + other + 4 + k * 5;
            const code = u24(data, mapping);
            if (wanted.has(code)) record.glyphs.push([code, data.getUint16(mapping + 3)]);
          }
        }
        if (record.plain.length + record.glyphs.length > 0) variations.push(record);
      }
    }
  }
  if (!found) broken("no character map for all of Unicode");
  return { glyphs, variations };
}

function writeFormat4(pairs: ReadonlyArray<[number, number]>): Uint8Array {
  const segments: Array<{ start: number; end: number; delta: number }> = [];
  for (const [code, glyph] of pairs) {
    if (code >= 0xffff) continue;
    const delta = (glyph - code) & 0xffff;
    const last = segments.at(-1);
    if (last && last.end === code - 1 && last.delta === delta) last.end = code;
    else segments.push({ start: code, end: code, delta });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const count = segments.length;
  const out = new Uint8Array(16 + count * 8);
  if (out.length > 0xffff) broken("more letters than one character map holds");
  const data = view(out);
  const power = 2 ** Math.floor(Math.log2(count));
  [4, out.length, 0, count * 2, power * 2, Math.log2(power), (count - power) * 2].forEach((value, i) => data.setUint16(i * 2, value));
  segments.forEach((segment, i) => {
    data.setUint16(14 + i * 2, segment.end);
    data.setUint16(16 + count * 2 + i * 2, segment.start);
    data.setUint16(16 + count * 4 + i * 2, segment.delta);
  });
  return out;
}

function writeFormat12(pairs: ReadonlyArray<[number, number]>): Uint8Array {
  const groups: Array<{ start: number; end: number; glyph: number }> = [];
  for (const [code, glyph] of pairs) {
    const last = groups.at(-1);
    if (last && last.end === code - 1 && last.glyph + code - last.start === glyph) last.end = code;
    else groups.push({ start: code, end: code, glyph });
  }
  const out = new Uint8Array(16 + groups.length * 12);
  const data = view(out);
  data.setUint16(0, 12);
  data.setUint32(4, out.length);
  data.setUint32(12, groups.length);
  groups.forEach((group, i) => [group.start, group.end, group.glyph].forEach((value, k) => data.setUint32(16 + i * 12 + k * 4, value)));
  return out;
}

function writeFormat14(variations: readonly Variations[]): Uint8Array {
  const put24 = (out: Uint8Array, at: number, value: number): void => out.set([value >>> 16, (value >>> 8) & 0xff, value & 0xff], at);
  const header = new Uint8Array(10 + variations.length * 11);
  const parts: Uint8Array[] = [header];
  let length = header.length;
  variations.forEach((record, i) => {
    const at = 10 + i * 11;
    put24(header, at, record.selector);
    if (record.plain.length > 0) {
      const codes = [...record.plain].sort((a, b) => a - b);
      const table = new Uint8Array(4 + codes.length * 4);
      view(table).setUint32(0, codes.length);
      codes.forEach((code, k) => put24(table, 4 + k * 4, code));
      view(header).setUint32(at + 3, length);
      parts.push(table);
      length += table.length;
    }
    if (record.glyphs.length > 0) {
      const mappings = [...record.glyphs].sort((a, b) => a[0] - b[0]);
      const table = new Uint8Array(4 + mappings.length * 5);
      view(table).setUint32(0, mappings.length);
      mappings.forEach(([code, glyph], k) => {
        put24(table, 4 + k * 5, code);
        view(table).setUint16(4 + k * 5 + 3, glyph);
      });
      view(header).setUint32(at + 7, length);
      parts.push(table);
      length += table.length;
    }
  });
  view(header).setUint16(0, 14);
  view(header).setUint32(2, length);
  view(header).setUint32(6, variations.length);
  return join(parts);
}

function writeCmap(glyphs: ReadonlyMap<number, number>, variations: readonly Variations[]): Uint8Array {
  const pairs = [...glyphs].filter(([, glyph]) => glyph !== 0).sort((a, b) => a[0] - b[0]);
  const bmp = writeFormat4(pairs);
  const full = writeFormat12(pairs);
  const sequences = variations.length > 0 ? writeFormat14(variations) : null;
  const subtables = [bmp, full, ...(sequences ? [sequences] : [])];
  // Sorted by platform and encoding, as the format asks.
  const records: Array<[number, number, Uint8Array]> = [[0, 3, bmp], [0, 4, full], ...(sequences ? [[0, 5, sequences] as [number, number, Uint8Array]] : []), [3, 1, bmp], [3, 10, full]];
  const header = new Uint8Array(4 + records.length * 8);
  const data = view(header);
  data.setUint16(2, records.length);
  records.forEach(([platform, encoding, table], i) => {
    data.setUint16(4 + i * 8, platform);
    data.setUint16(6 + i * 8, encoding);
    let offset = header.length;
    for (const before of subtables) {
      if (before === table) break;
      offset += before.length;
    }
    data.setUint32(8 + i * 8, offset);
  });
  return join([header, ...subtables]);
}

// ── GSUB ───────────────────────────────────────────────────────────────────

function covered(data: DataView, at: number): number[] {
  const glyphs: number[] = [];
  const count = data.getUint16(at + 2);
  const format = data.getUint16(at);
  if (format === 1) {
    for (let i = 0; i < count; i += 1) glyphs.push(data.getUint16(at + 4 + i * 2));
  } else if (format === 2) {
    for (let i = 0; i < count; i += 1) {
      for (let glyph = data.getUint16(at + 4 + i * 6); glyph <= data.getUint16(at + 6 + i * 6); glyph += 1) glyphs.push(glyph);
    }
  } else broken("an unknown coverage table");
  return glyphs;
}

/** One way the font makes glyphs from others: with all of `from` shown, `to` can be shown. */
interface Rule { from: number[]; to: number[] }

/**
 * Every substitution of the font, whatever feature or context asks for it: the cut file then holds some
 * glyphs a page never shows, and misses none.
 */
function substitutions(gsub: Uint8Array | undefined): Rule[] {
  const rules: Rule[] = [];
  if (!gsub) return rules;
  const data = view(gsub);
  const list = data.getUint16(8);
  const word = (at: number): number => data.getUint16(at);
  for (let l = 0; l < word(list); l += 1) {
    const lookup = list + word(list + 2 + l * 2);
    for (let s = 0; s < word(lookup + 4); s += 1) {
      let type = word(lookup);
      let table = lookup + word(lookup + 6 + s * 2);
      if (type === 7) {
        type = word(table + 2);
        table += data.getUint32(table + 4);
      }
      // Contexts only say when other lookups of this list are used.
      if (type === 5 || type === 6) continue;
      const first = covered(data, table + word(table + 2));
      if (type === 1) {
        const format = word(table);
        first.forEach((glyph, i) => rules.push({ from: [glyph], to: [format === 1 ? (glyph + data.getInt16(table + 4)) & 0xffff : word(table + 6 + i * 2)] }));
      } else if (type === 2 || type === 3) {
        first.forEach((glyph, i) => {
          const set = table + word(table + 6 + i * 2);
          rules.push({ from: [glyph], to: Array.from({ length: word(set) }, (_, k) => word(set + 2 + k * 2)) });
        });
      } else if (type === 4) {
        first.forEach((glyph, i) => {
          const set = table + word(table + 6 + i * 2);
          for (let j = 0; j < word(set); j += 1) {
            const at = set + word(set + 2 + j * 2);
            const from = [glyph];
            for (let c = 0; c < word(at + 2) - 1; c += 1) from.push(word(at + 4 + c * 2));
            rules.push({ from, to: [word(at)] });
          }
        });
      } else if (type === 8) {
        let at = table + 4 + word(table + 4) * 2 + 2;
        at += word(at) * 2 + 2;
        first.forEach((glyph, i) => rules.push({ from: [glyph], to: [word(at + 2 + i * 2)] }));
      } else broken("an unknown substitution");
    }
  }
  return rules;
}

// ── CFF ────────────────────────────────────────────────────────────────────

/** The entries of an INDEX and where it ends. */
function readIndex(cff: Uint8Array, at: number): { items: Uint8Array[]; end: number; whole: Uint8Array } {
  const data = view(cff);
  const count = data.getUint16(at);
  if (count === 0) return { items: [], end: at + 2, whole: slice(cff, at, at + 2) };
  const size = data.getUint8(at + 2);
  if (size < 1 || size > 4) broken("an index with offsets of an unknown size");
  const base = at + 3 + (count + 1) * size - 1;
  if (base >= cff.length) broken("an index longer than the file");
  const offset = (i: number): number => {
    let value = 0;
    for (let k = 0; k < size; k += 1) value = value * 256 + data.getUint8(at + 3 + i * size + k);
    return base + value;
  };
  const items = Array.from({ length: count }, (_, i) => slice(cff, offset(i), offset(i + 1)));
  return { items, end: offset(count), whole: slice(cff, at, offset(count)) };
}

function writeIndex(items: readonly Uint8Array[]): Uint8Array {
  if (items.length === 0) return new Uint8Array(2);
  const total = items.reduce((sum, item) => sum + item.length, 1);
  const size = total < 0x100 ? 1 : total < 0x10000 ? 2 : total < 0x1000000 ? 3 : 4;
  const head = new Uint8Array(3 + (items.length + 1) * size);
  view(head).setUint16(0, items.length);
  head[2] = size;
  let offset = 1;
  for (let i = 0; i <= items.length; i += 1) {
    for (let k = 0; k < size; k += 1) head[3 + i * size + k] = (offset >>> (8 * (size - 1 - k))) & 0xff;
    offset += items[i]?.length ?? 0;
  }
  return join([head, ...items]);
}

/** One operator of a DICT with its operands, as bytes and as whole numbers. */
interface Entry { op: number; raw: Uint8Array; values: number[] }

function readDict(dict: Uint8Array): Entry[] {
  const data = view(dict);
  const entries: Entry[] = [];
  let values: number[] = [];
  let start = 0;
  let at = 0;
  while (at < dict.length) {
    const byte = dict[at]!;
    if (byte <= 21) {
      const raw = slice(dict, start, at);
      let op = byte;
      at += 1;
      if (byte === 12) {
        op = 1200 + data.getUint8(at);
        at += 1;
      }
      entries.push({ op, raw, values });
      values = [];
      start = at;
    } else if (byte === 28) {
      values.push(data.getInt16(at + 1));
      at += 3;
    } else if (byte === 29) {
      values.push(data.getInt32(at + 1));
      at += 5;
    } else if (byte === 30) {
      // A real number; its value is never needed.
      do at += 1;
      while ((data.getUint8(at) & 0x0f) !== 0x0f && data.getUint8(at) >> 4 !== 0x0f);
      at += 1;
      values.push(NaN);
    } else if (byte >= 32 && byte <= 246) {
      values.push(byte - 139);
      at += 1;
    } else if (byte >= 247 && byte <= 254) {
      const low = data.getUint8(at + 1);
      values.push(byte <= 250 ? (byte - 247) * 256 + low + 108 : -(byte - 251) * 256 - low - 108);
      at += 2;
    } else broken("an unknown number in a dictionary");
  }
  return entries;
}

/** A number in the one form whose length does not depend on it. */
function long(value: number): Uint8Array {
  const out = new Uint8Array(5);
  out[0] = 29;
  view(out).setInt32(1, value);
  return out;
}

/** The DICT again, with the operands of the operators in `changed` replaced. */
function writeDict(entries: readonly Entry[], changed: ReadonlyMap<number, readonly number[]>): Uint8Array {
  return join(entries.flatMap(({ op, raw }) => [changed.has(op) ? join(changed.get(op)!.map(long)) : raw, new Uint8Array(op >= 1200 ? [12, op - 1200] : [op])]));
}

const OP = { charset: 15, charStrings: 17, private: 18, subrs: 19, ros: 1230, fdArray: 1236, fdSelect: 1237 };

const values = (entries: readonly Entry[], op: number, count = 1): number[] => {
  const found = entries.find((entry) => entry.op === op)?.values;
  return found && found.length === count ? found : broken(`a dictionary without operator ${op}`);
};

/** The glyphs of a charset or FDSelect table starting at `at`; they are copied as they are. */
function charsetTable(cff: Uint8Array, at: number, glyphs: number): Uint8Array {
  const data = view(cff);
  const format = data.getUint8(at);
  if (format === 0) return slice(cff, at, at + 1 + (glyphs - 1) * 2);
  if (format !== 1 && format !== 2) return broken("an unknown charset");
  let end = at + 1;
  for (let left = glyphs - 1; left > 0; ) {
    const run = format === 1 ? data.getUint8(end + 2) : data.getUint16(end + 2);
    left -= run + 1;
    end += format === 1 ? 3 : 4;
  }
  return slice(cff, at, end);
}

/** The font dictionary of each glyph, and the bytes of the table that says it. */
function fdSelect(cff: Uint8Array, at: number, glyphs: number): { table: Uint8Array; of: (glyph: number) => number } {
  const data = view(cff);
  const format = data.getUint8(at);
  if (format === 0) return { table: slice(cff, at, at + 1 + glyphs), of: (glyph) => data.getUint8(at + 1 + glyph) };
  if (format !== 3) return broken("an unknown table of font dictionaries");
  const ranges = data.getUint16(at + 1);
  return {
    table: slice(cff, at, at + 3 + ranges * 3 + 2),
    of: (glyph) => {
      for (let r = ranges - 1; r >= 0; r -= 1) if (data.getUint16(at + 3 + r * 3) <= glyph) return data.getUint8(at + 5 + r * 3);
      return broken("a glyph without a font dictionary");
    },
  };
}

const bias = (count: number): number => (count < 1240 ? 107 : count < 33900 ? 1131 : 32768);

/**
 * Marks the subroutines a charstring calls, the ones they call included. False for a charstring that does
 * arithmetic: what it calls is then not known without running it, and every subroutine is kept.
 */
function markCalls(code: Uint8Array, global: Uint8Array[], local: Uint8Array[], used: { global: Set<number>; local: Set<number> }): boolean {
  const stack: number[] = [];
  let stems = 0;
  let known = true;
  const run = (program: Uint8Array, depth: number): boolean => {
    if (depth > 10) broken("subroutines that call themselves");
    let at = 0;
    while (at < program.length && known) {
      const byte = program[at]!;
      if (byte === 28) {
        stack.push(view(program).getInt16(at + 1));
        at += 3;
      } else if (byte === 255) {
        stack.push(view(program).getInt32(at + 1) / 65536);
        at += 5;
      } else if (byte >= 247) {
        const low = view(program).getUint8(at + 1);
        stack.push(byte <= 250 ? (byte - 247) * 256 + low + 108 : -(byte - 251) * 256 - low - 108);
        at += 2;
      } else if (byte >= 32) {
        stack.push(byte - 139);
        at += 1;
      } else if (byte === 10 || byte === 29) {
        const [list, seen] = byte === 10 ? [local, used.local] : [global, used.global];
        const index = (stack.pop() ?? broken("a call without a number")) + bias(list.length);
        const body = list[index] ?? broken("a call of a subroutine that is not there");
        seen.add(index);
        at += 1;
        if (run(body, depth + 1)) return true;
      } else if (byte === 11) {
        return false;
      } else if (byte === 14) {
        return true;
      } else if (byte === 1 || byte === 3 || byte === 18 || byte === 23) {
        stems += stack.length >> 1;
        stack.length = 0;
        at += 1;
      } else if (byte === 19 || byte === 20) {
        stems += stack.length >> 1;
        stack.length = 0;
        at += 1 + Math.ceil(stems / 8);
      } else if (byte === 12) {
        const second = view(program).getUint8(at + 1);
        if (second < 34 || second > 37) known = false;
        stack.length = 0;
        at += 2;
      } else {
        stack.length = 0;
        at += 1;
      }
    }
    return false;
  };
  run(code, 0);
  return known;
}

const ENDCHAR = new Uint8Array([14]);
const RETURN = new Uint8Array([11]);
const emptied = (items: readonly Uint8Array[], used: ReadonlySet<number>, all: boolean): Uint8Array[] => items.map((item, i) => (all || used.has(i) ? item : RETURN));

/** The `CFF ` table with the outlines of `kept` only. */
function subsetCff(cff: Uint8Array, kept: ReadonlySet<number>): Uint8Array {
  const header = slice(cff, 0, view(cff).getUint8(2));
  const names = readIndex(cff, header.length);
  const tops = readIndex(cff, names.end);
  if (tops.items.length !== 1) broken("more or less than one font");
  const strings = readIndex(cff, tops.end);
  const globals = readIndex(cff, strings.end);
  const top = readDict(tops.items[0]!);
  if (!top.some((entry) => entry.op === OP.ros)) broken("outlines that are not keyed by character identifiers");
  const glyphs = readIndex(cff, values(top, OP.charStrings)[0]!).items;
  const charset = charsetTable(cff, values(top, OP.charset)[0]!, glyphs.length);
  const select = fdSelect(cff, values(top, OP.fdSelect)[0]!, glyphs.length);
  const fonts = readIndex(cff, values(top, OP.fdArray)[0]!).items.map((item) => {
    const dict = readDict(item);
    const [size, offset] = values(dict, OP.private, 2) as [number, number];
    const own = readDict(slice(cff, offset, offset + size));
    const subrs = own.find((entry) => entry.op === OP.subrs);
    return { dict, own, subrs: subrs ? readIndex(cff, offset + subrs.values[0]!).items : [], used: new Set<number>() };
  });

  const global = new Set<number>();
  let known = true;
  for (const glyph of kept) {
    const code = glyphs[glyph] ?? broken("a glyph that has no outline");
    const font = fonts[select.of(glyph)] ?? broken("a font dictionary that is not there");
    if (!markCalls(code, globals.items, font.subrs, { global, local: font.used })) known = false;
  }

  const newGlobals = writeIndex(emptied(globals.items, global, !known));
  const newGlyphs = writeIndex(glyphs.map((code, glyph) => (kept.has(glyph) ? code : ENDCHAR)));
  // Offsets are written in a form of fixed length, so a first pass with zeros gives every length.
  const topDict = (at: number[]): Uint8Array =>
    writeIndex([writeDict(top, new Map([[OP.charset, [at[0]!]], [OP.fdSelect, [at[1]!]], [OP.charStrings, [at[2]!]], [OP.fdArray, [at[3]!]]]))]);
  const privates = fonts.map((font) => {
    const subrs = font.subrs.length > 0 ? writeIndex(emptied(font.subrs, font.used, !known)) : new Uint8Array(0);
    const length = writeDict(font.own, new Map([[OP.subrs, [0]]])).length;
    return { dict: writeDict(font.own, new Map([[OP.subrs, [length]]])), subrs };
  });
  const fdArray = (offsets: number[]): Uint8Array => writeIndex(fonts.map((font, i) => writeDict(font.dict, new Map([[OP.private, [privates[i]!.dict.length, offsets[i]!]]]))));

  const before = header.length + names.whole.length + topDict([0, 0, 0, 0]).length + strings.whole.length + newGlobals.length;
  const charsetAt = before;
  const selectAt = charsetAt + charset.length;
  const glyphsAt = selectAt + select.table.length;
  const fontsAt = glyphsAt + newGlyphs.length;
  let next = fontsAt + fdArray(fonts.map(() => 0)).length;
  const offsets = privates.map(({ dict, subrs }) => {
    const at = next;
    next += dict.length + subrs.length;
    return at;
  });
  return join([
    header,
    names.whole,
    topDict([charsetAt, selectAt, glyphsAt, fontsAt]),
    strings.whole,
    newGlobals,
    charset,
    select.table,
    newGlyphs,
    fdArray(offsets),
    ...privates.flatMap(({ dict, subrs }) => [dict, subrs]),
  ]);
}

/**
 * `font` with only what `letters` need to be drawn: their glyphs, the glyphs substitutions make of those,
 * and a character map of these letters. Throws for a file that is not as expected.
 */
export function subsetCjkFont(font: Uint8Array, letters: string): Uint8Array {
  const tables = readTables(font);
  const [cmap, cff] = ["cmap", "CFF "].map((tag) => tables.get(tag) ?? broken(`no ${tag.trim()} table`));
  // A shaper writes a letter and its mark as one where Unicode has one, and may take such a one apart.
  const wanted = new Set<number>();
  for (const form of [letters, letters.normalize("NFC"), letters.normalize("NFD")]) {
    for (const letter of form) wanted.add(letter.codePointAt(0)!);
  }
  const map = readCmap(cmap!, wanted);
  const kept = new Set<number>([0, ...map.glyphs.values(), ...map.variations.flatMap((record) => record.glyphs.map(([, glyph]) => glyph))]);
  const rules = substitutions(tables.get("GSUB"));
  for (let grew = true; grew; ) {
    grew = false;
    for (const rule of rules) {
      if (!rule.from.every((glyph) => kept.has(glyph))) continue;
      for (const glyph of rule.to) {
        if (kept.has(glyph)) continue;
        kept.add(glyph);
        grew = true;
      }
    }
  }
  tables.set("cmap", writeCmap(map.glyphs, map.variations));
  tables.set("CFF ", subsetCff(cff!, kept));
  // A signature of the whole file says nothing about this one.
  tables.delete("DSIG");
  const head = tables.get("head") ?? broken("no head table");
  tables.set("head", new Uint8Array(head));
  return writeFont(font.subarray(0, 4), tables);
}
