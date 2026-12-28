import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FONT_LIMITS, fontLetters, fontSymbols, inspectFontFile, isSymbolFont, lettersMissing } from "./fontFile";

const load = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, "__fixtures__/fonts", name)));

const info = (bytes: Uint8Array) => {
  const result = inspectFontFile(bytes);
  if (!result.ok) throw new Error(`${result.code}: ${result.detail}`);
  return result.info;
};
const code = (bytes: Uint8Array) => {
  const result = inspectFontFile(bytes);
  return result.ok ? "ok" : result.code;
};

/** The place of a table in the file. */
function table(bytes: Uint8Array, tag: string): { record: number; offset: number; length: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const record = 12 + i * 16;
    if (String.fromCharCode(...bytes.subarray(record, record + 4)) === tag) {
      return { record, offset: view.getUint32(record + 8), length: view.getUint32(record + 12) };
    }
  }
  throw new Error(`no ${tag}`);
}

const patched = (bytes: Uint8Array, change: (view: DataView, copy: Uint8Array) => void): Uint8Array => {
  const copy = bytes.slice();
  change(new DataView(copy.buffer), copy);
  return copy;
};

// --- Small fonts built here, so a symbol font needs no downloaded file. Every glyph is one box. ---
class W {
  bytes: number[] = [];
  u8(...values: number[]) { for (const v of values) this.bytes.push(v & 0xff); return this; }
  u16(...values: number[]) { for (const v of values) this.u8(v >> 8, v); return this; }
  u32(...values: number[]) { for (const v of values) this.u16(Math.floor(v / 0x10000) & 0xffff, v & 0xffff); return this; }
  tag(text: string) { for (const c of text) this.u8(c.charCodeAt(0)); return this; }
  raw(data: Uint8Array) { for (const v of data) this.u8(v); return this; }
  pad(to = 4) { while (this.bytes.length % to) this.u8(0); return this; }
  get length() { return this.bytes.length; }
  done() { return Uint8Array.from(this.bytes); }
}

const BOX = (() => {
  const w = new W().u16(1, 40, 0, 440, 700, 3, 0); // endPtsOfContours is the last point index
  for (const _ of [0, 1, 2, 3]) w.u8(0x01);
  for (const [x, y] of [[40, 0], [40, 700], [440, 700], [440, 0]] as const) w.u16(x, y);
  return w.done();
})();

/** `post` names by glyph id, for format 2: a number is one of the 258 Macintosh names, a string a name of the file. */
type PostSpec = { format: 1 | 2 | 3; names?: (number | string | undefined)[] };

function postTable(count: number, post: PostSpec): Uint8Array {
  const head = new W().u32(post.format === 1 ? 0x00010000 : post.format === 2 ? 0x00020000 : 0x00030000).u32(0).u16(-100, 50).u32(0, 0, 0, 0, 0);
  if (post.format !== 2) return head.done();
  const customs: string[] = [];
  const index = (entry: number | string): number =>
    typeof entry === "number" ? entry : customs.includes(entry) ? 258 + customs.indexOf(entry) : (customs.push(entry), 257 + customs.length);
  const w = head.u16(count);
  for (let gid = 0; gid < count; gid += 1) { const entry = post.names?.[gid]; w.u16(entry === undefined ? 0 : index(entry)); }
  for (const name of customs) w.u8(name.length).raw(new TextEncoder().encode(name));
  return w.done();
}

function cmapTable(chars: string): Uint8Array {
  const codes = [...chars].map((char, index) => [char.codePointAt(0)!, index + 1] as const).sort((a, b) => a[0] - b[0]);
  if (codes.some(([code]) => code > 0xffff)) {
    const groups: [number, number, number][] = [];
    for (const [code, gid] of codes) {
      const last = groups[groups.length - 1];
      if (last && code === last[1] + 1 && gid === last[2] + last[1] - last[0] + 1) last[1] = code;
      else groups.push([code, code, gid]);
    }
    // Format 12: format, reserved, length, language, number of groups.
    const sub = new W().u16(12, 0).u32(16 + groups.length * 12, 0, groups.length);
    for (const [start, end, gid] of groups) sub.u32(start, end, gid);
    return new W().u16(0, 1, 3, 10).u32(12).raw(sub.done()).done();
  }
  const segments = [...codes.map(([code, gid]) => ({ start: code, end: code, delta: (gid - code) & 0xffff })), { start: 0xffff, end: 0xffff, delta: 1 }];
  const power = 2 ** Math.floor(Math.log2(segments.length));
  const sub = new W().u16(4, 16 + segments.length * 8, 0, segments.length * 2, power * 2, Math.log2(power), (segments.length - power) * 2);
  for (const s of segments) sub.u16(s.end);
  sub.u16(0);
  for (const s of segments) sub.u16(s.start);
  for (const s of segments) sub.u16(s.delta);
  for (const _ of segments) sub.u16(0);
  return new W().u16(0, 1, 3, 1).u32(12).raw(sub.done()).done();
}

function testFont(chars: string, post: PostSpec = { format: 3 }, outlines: "truetype" | "cff" = "truetype"): Uint8Array {
  const count = [...chars].length + 1;
  const head = new W().u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5).u16(0x000b, 1000).u32(0, 0, 0, 0).u16(0, -200, 1000, 1000, 0, 8, 2, 1, 0).done();
  const hhea = new W().u32(0x00010000).u16(800, -200, 0, 500, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, count).done();
  const hmtx = new W();
  for (let gid = 0; gid < count; gid += 1) hmtx.u16(500, 40);
  const os2 = new Uint8Array(96);
  new DataView(os2.buffer).setUint16(4, 400);
  const stringData = new TextEncoder().encode("Test Icons");
  const name = new W().u16(0, 1, 6 + 12).u16(3, 1, 0x409, 1, stringData.length, 0).raw(stringData).done();
  const glyphs = Array.from({ length: count }, () => BOX);
  const loca = new W().u32(0);
  const glyf = new W();
  for (const data of glyphs) { glyf.raw(data).pad(4); loca.u32(glyf.length); }
  const maxp = new W().u32(outlines === "cff" ? 0x00005000 : 0x00010000).u16(count, 4, 2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0).done();
  const tables: Record<string, Uint8Array> = {
    head, hhea, hmtx: hmtx.done(), cmap: cmapTable(chars), name, "OS/2": os2, post: postTable(count, post), maxp,
    ...(outlines === "truetype" ? { glyf: glyf.done(), loca: loca.done() } : { "CFF ": new Uint8Array([1, 0, 4, 4, 0, 0]) }),
  };
  const tags = Object.keys(tables).sort();
  const w = new W().u32(0x00010000).u16(tags.length, 16, 0, 0);
  let offset = 12 + tags.length * 16;
  for (const tag of tags) { w.tag(tag).u32(0, offset, tables[tag]!.length); offset += Math.ceil(tables[tag]!.length / 4) * 4; }
  for (const tag of tags) w.raw(tables[tag]!).pad();
  return w.done();
}

const pua = (start: number, count: number): string => [...Array(count)].map((_, i) => String.fromCodePoint(start + i)).join("");

/** An icon font: `Ab` plus 24 private-use letters, named in `post` format 2. */
const iconFont = () =>
  testFont("Ab" + pua(0xe000, 24), {
    format: 2,
    names: [undefined, undefined, undefined, "home", "search", "uniE005", "uE006", "glyph12", ".notdef", "x".repeat(64), "bad\u0001name", "arrow-right"],
  });

describe("symbols of an icon font", () => {
  it("lists the private-use letters with their glyph and a usable name", () => {
    const symbols = fontSymbols(iconFont());
    expect(symbols).toHaveLength(24);
    expect(symbols.map((s) => s.codePoint)).toEqual([...Array(24)].map((_, i) => 0xe000 + i));
    expect(symbols.map((s) => s.glyph)).toEqual([...Array(24)].map((_, i) => i + 3));
    expect(symbols[0]).toEqual({ codePoint: 0xe000, glyph: 3, name: "home" });
    expect(symbols[1]).toEqual({ codePoint: 0xe001, glyph: 4, name: "search" });
    expect(symbols[8]).toEqual({ codePoint: 0xe008, glyph: 11, name: "arrow-right" });
    // uniXXXX, uXXXXX, glyphNN, .notdef, over 63 letters and a control character are not shown.
    for (const i of [2, 3, 4, 5, 6, 7, 9, 10]) expect(symbols[i]).toEqual({ codePoint: 0xe000 + i, glyph: i + 3 });
  });

  it("takes names from `post` format 1 and from format 3 takes none", () => {
    // Format 1 has no list: glyph 3 is the space, glyph 4 the exclamation mark of every Macintosh font.
    expect(fontSymbols(testFont("A" + pua(0xe000, 3), { format: 1 }))).toEqual([
      { codePoint: 0xe000, glyph: 2, name: "nonmarkingreturn" },
      { codePoint: 0xe001, glyph: 3, name: "space" },
      { codePoint: 0xe002, glyph: 4, name: "exclam" },
    ]);
    // Format 2 counts the 258 Macintosh names first, then its own, whatever the number of glyphs.
    expect(fontSymbols(testFont("A" + pua(0xe000, 3), { format: 2, names: [0, 36, 257, "home", 12] })).map((symbol) => symbol.name)).toEqual(["dcroat", "home", "parenright"]);
    const format3 = testFont("A" + pua(0xe000, 2));
    expect(fontSymbols(format3)).toEqual([{ codePoint: 0xe000, glyph: 2 }, { codePoint: 0xe001, glyph: 3 }]);
  });

  it("gives no names for CFF outlines and reads the supplementary private areas", () => {
    const cff = testFont("A" + pua(0xe000, 4), { format: 2, names: [undefined, undefined, "home", "search", "star", "heart"] }, "cff");
    expect(fontSymbols(cff)).toEqual([0, 1, 2, 3].map((i) => ({ codePoint: 0xe000 + i, glyph: i + 2 })));
    const high = testFont("A" + pua(0xf0000, 2) + pua(0x100000, 1), { format: 2, names: [undefined, undefined, "top", "upper", "plane"] });
    expect(fontSymbols(high)).toEqual([
      { codePoint: 0xf0000, glyph: 2, name: "top" },
      { codePoint: 0xf0001, glyph: 3, name: "upper" },
      { codePoint: 0x100000, glyph: 4, name: "plane" },
    ]);
  });

  it("skips a private letter the character map leads to glyph 0", () => {
    const bytes = patched(testFont("A" + String.fromCodePoint(0xf0000) + String.fromCodePoint(0x100000)), (view, copy) => {
      // Format 12: subtable at cmap + 12, header 16 bytes, groups of 12; the F0000 group is the second one.
      view.setUint32(table(copy, "cmap").offset + 12 + 16 + 12 + 8, 0);
    });
    expect(fontSymbols(bytes)).toEqual([{ codePoint: 0x100000, glyph: 3 }]);
  });

  it("is a symbol font only when private letters are most of the map", () => {
    expect(isSymbolFont(load("box-regular.ttf"))).toBe(false); // a Latin text face
    expect(isSymbolFont(testFont("AB" + [...Array(25)].map((_, i) => String.fromCodePoint(0x5d0 + i)).join("")))).toBe(false); // Hebrew
    expect(isSymbolFont(testFont("AB" + [...Array(20)].map((_, i) => String.fromCodePoint(0x627 + i)).join("")))).toBe(false); // Arabic
    expect(isSymbolFont(iconFont())).toBe(true);
    expect(isSymbolFont(testFont("ABCDEFGHIJKLMNOPQRST" + pua(0xe000, 20)))).toBe(true); // exactly half, twenty symbols
    expect(isSymbolFont(testFont(pua(0xe000, 19)))).toBe(false); // nineteen symbols, however private
    expect(isSymbolFont(testFont("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" + pua(0xe000, 20)))).toBe(false); // twenty, but a text font
  });

  it("answers without throwing for damaged bytes, and a damaged `post` gives no names", () => {
    for (const bytes of [new Uint8Array(), load("box-regular.ttf").subarray(0, 10), new TextEncoder().encode("not a font")]) {
      expect(() => fontSymbols(bytes)).not.toThrow();
      expect(fontSymbols(bytes)).toEqual([]);
      expect(isSymbolFont(bytes)).toBe(false);
    }
    const broken = patched(iconFont(), (view, copy) => view.setUint16(table(copy, "post").offset + 32, 0xffff));
    expect(fontSymbols(broken)).toHaveLength(24);
    expect(fontSymbols(broken).every((s) => s.name === undefined)).toBe(true);
    expect(isSymbolFont(patched(iconFont(), (view, copy) => view.setUint32(table(copy, "cmap").offset, 0x9999)))).toBe(false);
  });

  it("reads the letters of a format 12 character map", () => {
    const letters = fontLetters(testFont("Ab" + pua(0xf0000, 2)));
    expect([0x41, 0x62, 0xf0000, 0xf0001].map((code) => letters(code))).toEqual([true, true, true, true]);
    expect([0x42, 0xf0002].map((code) => letters(code))).toEqual([false, false]);
  });

  it("does not call a symbol a missing letter in the font that has it", () => {
    const letters = fontLetters(iconFont());
    expect(letters(0xe000)).toBe(true);
    expect(lettersMissing(letters, `A${String.fromCodePoint(0xe000)}`)).toEqual([]);
    expect(lettersMissing(fontLetters(load("box-regular.ttf")), `A${String.fromCodePoint(0xe000)}`)).toEqual([
      String.fromCodePoint(0xe000),
    ]);
  });

  it("keeps the 65,535 glyph bound and reads ten thousand symbols in under 50 ms", () => {
    const wide = patched(iconFont(), (view, copy) => view.setUint16(table(copy, "maxp").offset + 4, 65535));
    expect(fontSymbols(wide)).toHaveLength(24);
    const empty = patched(iconFont(), (view, copy) => view.setUint16(table(copy, "maxp").offset + 4, 0));
    expect(fontSymbols(empty)).toEqual([]);
    const big = testFont(pua(0xe000, 6400) + pua(0xf0000, 3600)); // 10,000 symbols across both private areas
    const started = performance.now();
    const symbols = fontSymbols(big);
    const elapsed = performance.now() - started;
    expect(symbols).toHaveLength(10000);
    expect(symbols[6399]!.codePoint).toBe(0xf8ff);
    expect(symbols[9999]!.codePoint).toBe(0xf0000 + 3599);
    expect(elapsed).toBeLessThan(50);
  });
});

describe("a font file from a stranger", () => {
  it("reads the family, the weight and the letters of a static TrueType file", () => {
    const font = info(load("box-regular.ttf"));
    expect(font).toMatchObject({ family: "Box Sans", weight: 400, italic: false, outlines: "truetype", glyphCount: 67 });
    expect(font.weightRange).toBeUndefined();
    expect(font.missingPolish).toBe("ĄĆĘŁŃÓŚŹŻąćęłńóśźż");
    expect(info(load("box-bold.ttf")).weight).toBe(700);
  });

  it("finds no Polish letter missing in a file that has them", () => {
    expect(info(load("box-polish.ttf")).missingPolish).toBe("");
  });

  it("reads the weights a variable file has", () => {
    expect(info(load("box-variable.ttf"))).toMatchObject({ weight: 400, weightRange: [100, 900] });
  });

  it("reads an OpenType file with CFF outlines", () => {
    expect(info(load("box-cff.otf"))).toMatchObject({ family: "Box CFF", outlines: "cff" });
  });

  it("tells which letters of a text the file lacks, each once", () => {
    const letters = fontLetters(load("box-regular.ttf"));
    expect(lettersMissing(letters, "Zażółć żab!\n")).toEqual(["ż", "ó", "ł", "ć", "!"]);
  });

  it("refuses a file that forbids embedding, with its own code", () => {
    expect(code(load("box-restricted.ttf"))).toBe("FONT_NOT_EMBEDDABLE");
    const bits = (value: number) => code(patched(load("box-regular.ttf"), (view, copy) => view.setUint16(table(copy, "OS/2").offset + 8, value)));
    // Bits that also allow a use: the least restrictive one counts.
    expect(bits(0x0006)).toBe("ok");
    expect(bits(0x000a)).toBe("ok");
    expect(bits(0x0008)).toBe("ok");
    // Only bitmaps may be embedded: the outlines may not.
    expect(bits(0x0200)).toBe("FONT_NOT_EMBEDDABLE");
  });

  it("refuses the formats it cannot read", () => {
    const starts = (signature: string) => code(new Uint8Array([...new TextEncoder().encode(signature), ...new Uint8Array(64)]));
    for (const signature of ["wOFF", "wOF2", "ttcf"]) expect(starts(signature)).toBe("FONT_FORMAT");
    expect(code(new TextEncoder().encode("this is not a font at all"))).toBe("FONT_FORMAT");
    expect(code(new Uint8Array())).toBe("FONT_FORMAT");
  });

  it("refuses an oversized file before it reads it", () => {
    const big = new Uint8Array(FONT_LIMITS.maxFileBytes + 1);
    big.set(load("box-regular.ttf"));
    expect(code(big)).toBe("FONT_TOO_LARGE");
  });

  it("refuses more glyphs than the limit", () => {
    const bytes = patched(load("box-regular.ttf"), (view, copy) => view.setUint16(table(copy, "maxp").offset + 4, FONT_LIMITS.maxGlyphs + 1));
    expect(code(bytes)).toBe("FONT_TOO_LARGE");
  });

  it("refuses a table that lies outside the file", () => {
    const bytes = patched(load("box-regular.ttf"), (view, copy) => view.setUint32(table(copy, "glyf").record + 12, 0xfffffff0));
    expect(code(bytes)).toBe("FONT_DAMAGED");
  });

  it("refuses a composite glyph that contains itself, and one that expands past the limit", () => {
    const loop = patched(load("box-regular.ttf"), (view, copy) => {
      const loca = table(copy, "loca").offset;
      const start = table(copy, "glyf").offset + view.getUint32(loca + 4 * 11);
      view.setInt16(start, -1); // glyph 11 becomes a composite
      view.setUint16(start + 10, 0x0000); // byte arguments, no more components
      view.setUint16(start + 12, 11); // of itself
    });
    expect(code(loop)).toBe("FONT_DAMAGED");
    // Glyph 20+k holds two of glyph 19+k: 2^k boxes, past the point limit although the file is small.
    const bomb = patched(load("box-regular.ttf"), (view, copy) => {
      const loca = table(copy, "loca").offset;
      const glyf = table(copy, "glyf").offset;
      for (let glyph = 20; glyph < 40; glyph += 1) {
        const start = glyf + view.getUint32(loca + 4 * glyph);
        view.setInt16(start, -1);
        view.setUint16(start + 10, 0x0020); // more components follow
        view.setUint16(start + 12, glyph - 1);
        view.setUint16(start + 16, 0x0000);
        view.setUint16(start + 18, glyph - 1);
      }
    });
    expect(["FONT_DAMAGED", "FONT_TOO_LARGE"]).toContain(code(bomb));
  });

  it("gives an answer, never a throw, for truncated and changed bytes", () => {
    let seed = 20261224;
    const next = (limit: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    const started = performance.now();
    for (const name of ["box-regular.ttf", "box-variable.ttf", "box-cff.otf"]) {
      const bytes = load(name);
      for (let length = 0; length < bytes.length; length += 7) expect(() => inspectFontFile(bytes.subarray(0, length))).not.toThrow();
      expect(code(bytes.subarray(0, bytes.length - 40))).toBe("FONT_DAMAGED");
      for (let round = 0; round < 3000; round += 1) {
        const copy = bytes.slice();
        for (let change = 0; change <= next(6); change += 1) copy[next(copy.length)] = next(256);
        expect(() => {
          const result = inspectFontFile(copy);
          if (result.ok) lettersMissing(fontLetters(copy), "Abc ąę");
        }).not.toThrow();
      }
    }
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});
