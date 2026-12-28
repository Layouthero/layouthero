// Builds the small font files the tests of project fonts use (V5-E02). Every letter is a box, the shapes are
// our own, so the files carry no third-party licence. box-color.ttf (V5-E03) is a color font with a few
// emoji of squares. Run: node scripts/fonts/make-test-fonts.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const UNITS = 1000;
const ASCENT = 800;
const DESCENT = -200;
const HEIGHT = 700;

export const BASIC = " 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.,-";
export const POLISH = "ĄĆĘŁŃÓŚŹŻąćęłńóśźż";

class Writer {
  bytes = [];
  u8(...values) { for (const v of values) this.bytes.push(v & 0xff); return this; }
  u16(...values) { for (const v of values) this.u8(v >> 8, v); return this; }
  u32(...values) { for (const v of values) this.u16(Math.floor(v / 0x10000) & 0xffff, v & 0xffff); return this; }
  tag(text) { for (const c of text) this.u8(c.charCodeAt(0)); return this; }
  raw(data) { for (const v of data) this.u8(v); return this; }
  pad(to = 4) { while (this.bytes.length % to) this.u8(0); return this; }
  get length() { return this.bytes.length; }
  done() { return Uint8Array.from(this.bytes); }
}

/** Width of the box of one letter: the same letter always gets the same width, letters differ. */
const boxWidth = (char) => (char === " " ? 0 : 300 + (char.codePointAt(0) % 9) * 40);
const advance = (char) => (char === " " ? 250 : boxWidth(char) + 80);

/** Contours of a letter as lists of points. A letter with a mark gets a second, small box above. */
function contours(char) {
  const width = boxWidth(char);
  if (!width) return [];
  const left = 40;
  const out = [[[left, 0], [left, HEIGHT], [left + width, HEIGHT], [left + width, 0]]];
  if (POLISH.includes(char)) out.push([[left + 80, HEIGHT + 60], [left + 80, HEIGHT + 160], [left + 180, HEIGHT + 160], [left + 180, HEIGHT + 60]]);
  return out;
}

function glyph(shapes) {
  if (shapes.length === 0) return new Uint8Array();
  const points = shapes.flat();
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const w = new Writer();
  w.u16(shapes.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  let end = -1;
  for (const shape of shapes) w.u16((end += shape.length));
  w.u16(0); // no instructions
  for (const _ of points) w.u8(0x01); // on the curve, both coordinates as 16-bit steps
  for (const axis of [0, 1]) {
    let last = 0;
    for (const point of points) {
      w.u16(point[axis] - last);
      last = point[axis];
    }
  }
  return w.pad(2).done();
}

function cmapTable(chars, format = 0) {
  const codes = [...chars].map((char, index) => [char.codePointAt(0), index + 1]).sort((a, b) => a[0] - b[0]);
  if (format === 12 || codes.some(([code]) => code > 0xffff)) {
    // Format 12, one group per run of consecutive code points with consecutive glyph ids.
    const groups = [];
    for (const [code, gid] of codes) {
      const last = groups[groups.length - 1];
      if (last && code === last[1] + 1 && gid === last[2] + last[1] - last[0] + 1) last[1] = code;
      else groups.push([code, code, gid]);
    }
    const sub = new Writer().u16(12, 0).u32(16 + groups.length * 12, 0, groups.length);
    for (const [start, end, gid] of groups) sub.u32(start, end, gid);
    return new Writer().u16(0, 1, 3, 10).u32(12).raw(sub.done()).done();
  }
  // Format 4, one segment per letter: simple and enough for a few hundred letters.
  const segments = [...codes.map(([code, gid]) => ({ start: code, end: code, delta: (gid - code) & 0xffff })), { start: 0xffff, end: 0xffff, delta: 1 }];
  const count = segments.length;
  const power = 2 ** Math.floor(Math.log2(count));
  const sub = new Writer();
  sub.u16(4, 16 + count * 8, 0, count * 2, power * 2, Math.log2(power), (count - power) * 2);
  for (const s of segments) sub.u16(s.end);
  sub.u16(0);
  for (const s of segments) sub.u16(s.start);
  for (const s of segments) sub.u16(s.delta);
  for (const _ of segments) sub.u16(0);
  return new Writer().u16(0, 1, 3, 1).u32(12).raw(sub.done()).done();
}

/** `post` table: format 3 has no names, format 2 takes a name of the file for each glyph (after the 258 Macintosh ones). */
function postTable(glyphCount, names) {
  const w = new Writer().u32(names ? 0x00020000 : 0x00030000, 0).u16(-100, 50).u32(0, 0, 0, 0, 0);
  if (!names) return w.done();
  const own = [...new Set(names.filter(Boolean))];
  w.u16(glyphCount);
  for (let gid = 0; gid < glyphCount; gid += 1) w.u16(names[gid] ? 258 + own.indexOf(names[gid]) : 0);
  for (const name of own) w.u8(name.length).raw([...name].map((char) => char.charCodeAt(0)));
  return w.done();
}

function nameTable(records) {
  const strings = records.map(([id, text]) => {
    const w = new Writer();
    for (let i = 0; i < text.length; i += 1) w.u16(text.charCodeAt(i));
    return [id, w.done()];
  });
  const head = new Writer().u16(0, strings.length, 6 + strings.length * 12);
  let offset = 0;
  for (const [id, data] of strings) {
    head.u16(3, 1, 0x409, id, data.length, offset);
    offset += data.length;
  }
  for (const [, data] of strings) head.raw(data);
  return head.done();
}

function os2Table({ weight, fsType, italic, first, last }) {
  const w = new Writer();
  w.u16(4, 500, weight, 5, fsType);
  w.u16(650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0); // sub- and superscript, strikeout, family class
  w.raw(new Uint8Array(10)); // panose
  w.u32(3, 0, 0, 0).tag("NONE");
  w.u16(italic ? 0x01 : 0x40, first, Math.min(last, 0xffff), ASCENT, DESCENT, 0, ASCENT, -DESCENT);
  w.u32(1, 0);
  w.u16(500, HEIGHT, 0, 32, 1);
  return w.done();
}

/** Table directory, tables on 4-byte borders, checksums. */
function sfnt(version, tables) {
  const tags = Object.keys(tables).sort();
  const sum = (data) => {
    let total = 0;
    for (let i = 0; i < data.length; i += 4) total = (total + (((data[i] ?? 0) << 24) | ((data[i + 1] ?? 0) << 16) | ((data[i + 2] ?? 0) << 8) | (data[i + 3] ?? 0))) >>> 0;
    return total;
  };
  const power = 2 ** Math.floor(Math.log2(tags.length));
  const w = new Writer();
  w.u32(version).u16(tags.length, power * 16, Math.log2(power), tags.length * 16 - power * 16);
  let offset = 12 + tags.length * 16;
  let headAt = 0;
  for (const tag of tags) {
    w.tag(tag).u32(sum(tables[tag]), offset, tables[tag].length);
    if (tag === "head") headAt = offset;
    offset += Math.ceil(tables[tag].length / 4) * 4;
  }
  for (const tag of tags) w.raw(tables[tag]).pad();
  const file = w.done();
  const adjust = (0xb1b0afba - sum(file)) >>> 0;
  new DataView(file.buffer).setUint32(headAt + 8, adjust);
  return file;
}

function commonTables({ family, style, weight, fsType, italic, chars, glyphNames, cmapFormat }) {
  const advances = [500, ...[...chars].map(advance)];
  const count = advances.length;
  const head = new Writer();
  head.u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5).u16(0x000b, UNITS);
  head.u32(0, 0, 0, 0); // created, modified: fixed, so a rebuild gives the same bytes
  head.u16(0, DESCENT, 1000, 1000, italic ? 2 : 0, 8, 2, 1, 0); // long glyph offsets
  const hhea = new Writer();
  hhea.u32(0x00010000).u16(ASCENT, DESCENT, 0, Math.max(...advances), 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, count);
  const hmtx = new Writer();
  for (const [index, value] of advances.entries()) hmtx.u16(value, index === 0 || chars[index - 1] === " " ? 0 : 40);
  const codes = [...chars].map((c) => c.codePointAt(0));
  return {
    count,
    advances,
    tables: {
      head: head.done(),
      hhea: hhea.done(),
      hmtx: hmtx.done(),
      cmap: cmapTable(chars, cmapFormat),
      name: nameTable([[1, family], [2, style], [4, `${family} ${style}`], [6, `${family.replaceAll(" ", "")}-${style}`]]),
      "OS/2": os2Table({ weight, fsType, italic, first: Math.min(...codes), last: Math.max(...codes) }),
      post: postTable(count, glyphNames),
    },
  };
}

function glyfTables(chars) {
  const glyphs = [glyph([[[50, 0], [50, HEIGHT], [450, HEIGHT], [450, 0]]]), ...[...chars].map((c) => glyph(contours(c)))];
  const loca = new Writer().u32(0);
  const glyf = new Writer();
  for (const data of glyphs) {
    glyf.raw(data).pad(4);
    loca.u32(glyf.length);
  }
  const points = Math.max(4, ...[...chars].map((c) => contours(c).flat().length));
  const maxp = new Writer().u32(0x00010000).u16(glyphs.length, points, 2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0);
  return { glyf: glyf.done(), loca: loca.done(), maxp: maxp.done() };
}

export function trueTypeFont({ family = "Box Sans", style = "Regular", weight = 400, fsType = 0, italic = false, chars = BASIC, glyphNames, cmapFormat } = {}) {
  const common = commonTables({ family, style, weight, fsType, italic, chars, glyphNames, cmapFormat });
  return sfnt(0x00010000, { ...common.tables, ...glyfTables(chars) });
}

/** Weight axis 100..900. A box grows by 200 units at 900 and shrinks by 100 at 100, and so does its advance. */
export function variableFont({ family = "Box Flex", chars = BASIC } = {}) {
  const common = commonTables({ family, style: "Regular", weight: 400, fsType: 0, italic: false, chars });
  const names = nameTable([[1, family], [2, "Regular"], [4, `${family} Regular`], [6, `${family.replaceAll(" ", "")}-Regular`], [256, "Weight"]]);
  const fvar = new Writer();
  fvar.u16(1, 0, 16, 2, 1, 20, 0, 8).tag("wght").u32(100 * 0x10000, 400 * 0x10000, 900 * 0x10000).u16(0, 256);

  /** Packed deltas, always as 16-bit words, in runs of at most 64. */
  const packed = (values) => {
    const w = new Writer();
    for (let at = 0; at < values.length; at += 64) {
      const run = values.slice(at, at + 64);
      w.u8(0x40 | (run.length - 1));
      for (const v of run) w.u16(v);
    }
    return w.done();
  };
  const variations = ["", ...chars].map((char, gid) => {
    const shapes = gid === 0 ? [[[50, 0], [50, HEIGHT], [450, HEIGHT], [450, 0]]] : contours(char);
    const tuple = (grow) => {
      // Points on the right half of their box move; the second phantom point carries the advance.
      const dx = [];
      for (const shape of shapes) {
        const min = Math.min(...shape.map(([x]) => x));
        for (const [x] of shape) dx.push(x > min ? grow : 0);
      }
      const moves = [...dx, 0, gid > 0 && char !== " " ? grow : 0, 0, 0];
      const data = new Writer().u8(0).raw(packed(moves)).raw(packed(moves.map(() => 0)));
      return data.done();
    };
    const heavy = tuple(200);
    const light = tuple(-100);
    const w = new Writer();
    w.u16(2, 4 + 2 * 6);
    w.u16(heavy.length, 0xa000, 0x4000);
    w.u16(light.length, 0xa000, 0xc000);
    w.raw(heavy).raw(light).pad(2);
    return w.done();
  });
  const gvar = new Writer();
  const headerLength = 20 + 4 * (variations.length + 1);
  gvar.u16(1, 0, 1, 0).u32(headerLength).u16(variations.length, 1).u32(headerLength);
  let offset = 0;
  gvar.u32(0);
  for (const data of variations) gvar.u32((offset += data.length));
  for (const data of variations) gvar.raw(data);
  return sfnt(0x00010000, { ...common.tables, name: names, ...glyfTables(chars), fvar: fvar.done(), gvar: gvar.done() });
}

function cffIndex(items) {
  const w = new Writer().u16(items.length);
  if (items.length === 0) return w.done();
  w.u8(4).u32(1);
  let offset = 1;
  for (const item of items) w.u32((offset += item.length));
  for (const item of items) w.raw(item);
  return w.done();
}

const cffNumber = (value) => new Writer().u8(28).u16(value).done();

export function cffFont({ family = "Box CFF", chars = BASIC } = {}) {
  const common = commonTables({ family, style: "Regular", weight: 400, fsType: 0, italic: false, chars });
  const charstring = (shapes, width) => {
    const w = new Writer().raw(cffNumber(width));
    let pen = [0, 0];
    for (const shape of shapes) {
      for (const [index, point] of shape.entries()) {
        w.raw(cffNumber(point[0] - pen[0])).raw(cffNumber(point[1] - pen[1]));
        w.u8(index === 0 ? 21 : 5); // rmoveto, rlineto
        pen = point;
      }
    }
    return w.u8(14).done();
  };
  const strings = cffIndex([
    charstring([[[50, 0], [50, HEIGHT], [450, HEIGHT], [450, 0]]], 500),
    ...[...chars].map((c) => charstring(contours(c), advance(c))),
  ]);
  const name = cffIndex([new TextEncoder().encode(`${family.replaceAll(" ", "")}-Regular`)]);
  const int32 = (value) => new Writer().u8(29).u32(value >>> 0).done();
  const privateDict = new Writer().u8(139, 20, 139, 21).done(); // defaultWidthX 0, nominalWidthX 0
  const topDictLength = 5 + 1 + 5 + 1 + 5 + 5 + 1;
  const charset = new Writer().u8(0);
  for (let sid = 1; sid < common.count; sid += 1) charset.u16(sid);
  const topIndexLength = 2 + 1 + 8 + topDictLength;
  const header = new Writer().u8(1, 0, 4, 4).done();
  const stringIndex = cffIndex([]);
  const globals = cffIndex([]);
  const charStringsAt = header.length + name.length + topIndexLength + stringIndex.length + globals.length;
  const charsetAt = charStringsAt + strings.length;
  const privateAt = charsetAt + charset.length;
  const top = new Writer().raw(int32(charsetAt)).u8(15).raw(int32(charStringsAt)).u8(17).raw(int32(privateDict.length)).raw(int32(privateAt)).u8(18).done();
  const cff = new Writer().raw(header).raw(name).raw(cffIndex([top])).raw(stringIndex).raw(globals).raw(strings).raw(charset.done()).raw(privateDict).done();
  return sfnt(0x4f54544f, { ...common.tables, maxp: new Writer().u32(0x00005000).u16(common.count).done(), "CFF ": cff });
}

/** A square of `size` units with its lower left corner at (x, y), clockwise. */
const square = (x, y, size) => [[x, y], [x, y + size], [x + size, y + size], [x + size, y]];
const rect = (x, y, width, height) => [[x, y], [x, y + height], [x + width, y + height], [x + width, y]];

/** Colors of the color test font, as red, green, blue, alpha. */
export const COLORS = [
  [255, 204, 0, 255], // 0 yellow
  [32, 32, 32, 255], // 1 dark
  [220, 30, 60, 255], // 2 red
  [20, 110, 220, 255], // 3 blue
  [255, 255, 255, 255], // 4 white
  [0, 150, 80, 128], // 5 green, half transparent
];
const TEXT_COLOR = 0xffff;

/** The signs of the color test font: each a list of layers, bottom first, as [shape, color]. */
const face = (color) => [[square(100, 0, 700), color], [square(250, 420, 120), 1], [square(530, 420, 120), 1]];
const SIGNS = {
  "\u{1F600}": face(0),
  "\u{1F469}": face(2),
  "\u{1F467}": face(3),
  "❤": [[[[450, -20], [80, 400], [450, 760], [820, 400]], 2]],
  "✅": [[square(100, 0, 700), 5], [rect(250, 300, 400, 120), TEXT_COLOR]],
  "©": [[square(150, 50, 600), 3], [square(300, 200, 300), 4]],
  "\u{1F44D}": [[square(100, 0, 700), 0]],
  "\u{1F3FD}": [[square(250, 150, 400), 1]],
  "1": [[square(100, 0, 700), 3], [rect(400, 150, 100, 450), 4]],
  "\u{1F1E9}": [[square(100, 0, 700), 1]],
  "\u{1F1EA}": [[square(100, 0, 700), 3]],
  "\u{1F1F1}": [[square(100, 0, 700), 2]],
  "\u{1F1F5}": [[square(100, 0, 700), 0]],
};
/** Glyphs without ink that only take part in ligatures. */
const JOINERS = ["‍", "️", "⃣"];
/** Sequences the font draws as one sign. */
const LIGATURES = {
  "\u{1F469}‍\u{1F467}": [[square(50, 0, 500), 2], [square(450, 0, 500), 3]],
  "\u{1F44D}\u{1F3FD}": [[square(100, 0, 700), 0], [square(250, 150, 400), 1]],
  "1️⃣": [[square(100, 0, 700), 3], [rect(400, 150, 100, 450), 4]],
  "1⃣": [[square(100, 0, 700), 3], [rect(400, 150, 100, 450), 4]],
  "\u{1F1F5}\u{1F1F1}": [[rect(50, 350, 900, 300), 4], [rect(50, 50, 900, 300), 2]],
};

/** A color font (COLR v0, CPAL) with a few emoji of our own shapes and the sequences above. */
export function colorFont({ family = "Box Color" } = {}) {
  const chars = [...Object.keys(SIGNS), ...JOINERS].sort((a, b) => a.codePointAt(0) - b.codePointAt(0));
  const sequences = Object.keys(LIGATURES);
  const glyphs = [[square(50, 0, 500)]];
  const bases = []; // [glyph, layers]
  const gidOf = new Map(chars.map((char, index) => [char, index + 1]));
  const signs = [...chars.map((char) => SIGNS[char] ?? []), ...sequences.map((key) => LIGATURES[key])];
  const layers = [];
  for (const sign of signs) glyphs.push(sign.length ? sign.map(([shape]) => shape) : []);
  for (const [index, sign] of signs.entries()) {
    if (!sign.length) continue;
    bases.push([index + 1, layers.length, sign.length]);
    for (const [shape, color] of sign) {
      layers.push([glyphs.length, color]);
      glyphs.push([shape]);
    }
  }

  const colr = new Writer().u16(0, bases.length).u32(14, 14 + bases.length * 6).u16(layers.length);
  for (const base of bases) colr.u16(...base);
  for (const layer of layers) colr.u16(...layer);
  const cpal = new Writer().u16(0, COLORS.length, 1, COLORS.length).u32(14).u16(0);
  for (const [r, g, b, a] of COLORS) cpal.u8(b, g, r, a);

  // cmap format 12: one group per character.
  const cmap = new Writer().u16(0, 1, 3, 10).u32(12).u16(12, 0).u32(16 + chars.length * 12, 0, chars.length);
  for (const char of chars) cmap.u32(char.codePointAt(0), char.codePointAt(0), gidOf.get(char));

  // GSUB: one ligature lookup in `ccmp` of the default script.
  const byFirst = new Map();
  for (const [index, key] of sequences.entries()) {
    const [first, ...rest] = [...key].map((char) => gidOf.get(char));
    if (!byFirst.has(first)) byFirst.set(first, []);
    byFirst.get(first).push({ glyph: chars.length + 1 + index, rest });
  }
  const firsts = [...byFirst.keys()].sort((a, b) => a - b);
  const sets = firsts.map((first) => {
    const ligatures = byFirst.get(first).sort((a, b) => b.rest.length - a.rest.length);
    const head = new Writer().u16(ligatures.length);
    let at = 2 + ligatures.length * 2;
    const body = new Writer();
    for (const { glyph, rest } of ligatures) {
      head.u16(at);
      at += 4 + rest.length * 2;
      body.u16(glyph, rest.length + 1, ...rest);
    }
    return head.raw(body.done()).done();
  });
  const headLength = 6 + firsts.length * 2;
  const coverageLength = 4 + firsts.length * 2;
  const subtable = new Writer().u16(1, headLength, firsts.length);
  let at = headLength + coverageLength;
  for (const set of sets) {
    subtable.u16(at);
    at += set.length;
  }
  subtable.u16(1, firsts.length, ...firsts);
  for (const set of sets) subtable.raw(set);
  const scripts = new Writer().u16(1).tag("DFLT").u16(8).u16(4, 0).u16(0, 0xffff, 1, 0);
  const features = new Writer().u16(1).tag("ccmp").u16(8).u16(0, 1, 0);
  const lookups = new Writer().u16(1, 4).u16(4, 0, 1, 8).raw(subtable.done());
  const gsub = new Writer()
    .u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length)
    .raw(scripts.done())
    .raw(features.done())
    .raw(lookups.done());

  const glyf = new Writer();
  const loca = new Writer().u32(0);
  const hmtx = new Writer();
  for (const shapes of glyphs) {
    glyf.raw(glyph(shapes)).pad(4);
    loca.u32(glyf.length);
    hmtx.u16(1000, shapes.length ? Math.min(...shapes.flat().map(([x]) => x)) : 0);
  }
  // Joiners have no width.
  const widths = hmtx.done();
  for (const joiner of JOINERS) widths.set([0, 0], gidOf.get(joiner) * 4);

  const head = new Writer();
  head.u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5).u16(0x000b, UNITS);
  head.u32(0, 0, 0, 0);
  head.u16(0, DESCENT, 1000, 1000, 0, 8, 2, 1, 0);
  const hhea = new Writer();
  hhea.u32(0x00010000).u16(ASCENT, DESCENT, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length);
  const points = Math.max(...glyphs.map((shapes) => shapes.flat().length));
  return sfnt(0x00010000, {
    head: head.done(),
    hhea: hhea.done(),
    hmtx: widths,
    maxp: new Writer().u32(0x00010000).u16(glyphs.length, points, 4, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0).done(),
    cmap: cmap.done(),
    name: nameTable([[1, family], [2, "Regular"], [4, `${family} Regular`], [6, `${family.replaceAll(" ", "")}-Regular`]]),
    "OS/2": os2Table({ weight: 400, fsType: 0, italic: false, first: 0x31, last: 0xffff }),
    post: new Writer().u32(0x00030000, 0).u16(-100, 50).u32(0, 0, 0, 0, 0).done(),
    glyf: glyf.done(),
    loca: loca.done(),
    COLR: colr.done(),
    CPAL: cpal.done(),
    GSUB: gsub.done(),
  });
}

export const FIXTURES = {
  "box-regular.ttf": () => trueTypeFont(),
  "box-bold.ttf": () => trueTypeFont({ style: "Bold", weight: 700 }),
  "box-polish.ttf": () => trueTypeFont({ family: "Box Polish", chars: BASIC + POLISH }),
  "box-restricted.ttf": () => trueTypeFont({ family: "Box Restricted", fsType: 0x0002 }),
  "box-variable.ttf": () => variableFont(),
  "box-cff.otf": () => cffFont(),
  // Two letters and 24 symbols under private codes, with a character map in format 12 like the icon fonts of the web.
  "box-icons.ttf": () =>
    trueTypeFont({
      family: "Box Icons",
      chars: "AB" + String.fromCodePoint(...Array.from({ length: 24 }, (_, index) => 0xe000 + index)),
      glyphNames: [undefined, undefined, undefined, "home", "search", "star"],
      cmapFormat: 12,
    }),
  "box-color.ttf": () => colorFont(),
  // Japanese and Korean letters as boxes; a few letters only, so a missing one can be asked for.
  "box-cjk.ttf": () => trueTypeFont({ family: "Box CJK", chars: [...new Set(" 　ABC1)?漢字かなカナっゃー々한글안녕하세요。、「」（）！？")].join("") }),
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = join(dirname(fileURLToPath(import.meta.url)), "../../packages/core/src/__fixtures__/fonts");
  mkdirSync(out, { recursive: true });
  for (const [file, make] of Object.entries(FIXTURES)) {
    writeFileSync(join(out, file), make());
    console.log(file);
  }
}
