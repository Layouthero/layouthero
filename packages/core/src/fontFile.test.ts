import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FONT_LIMITS, fontLetters, inspectFontFile, lettersMissing } from "./fontFile";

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
