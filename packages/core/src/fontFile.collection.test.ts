import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fontFromCollection, fontLetters, fontVerticalMetrics, inspectFontFile, type FontFileInfo } from "./fontFile";

const load = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, "__fixtures__/fonts", name)));

const infoOf = (bytes: Uint8Array): FontFileInfo => {
  const result = inspectFontFile(bytes);
  if (!result.ok) throw new Error(`${result.code}: ${result.detail}`);
  return result.info;
};

/** The tables of one file, in directory order. */
function tablesOf(bytes: Uint8Array): { tag: string; data: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: { tag: string; data: Uint8Array }[] = [];
  for (let i = 0; i < view.getUint16(4); i += 1) {
    const record = 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(record, record + 4));
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    out.push({ tag, data: bytes.subarray(offset, offset + length) });
  }
  return out;
}

const checksum = (data: Uint8Array): number => {
  let sum = 0;
  for (let at = 0; at < data.length; at += 4) {
    const word = new DataView(new Uint8Array([data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, data[at + 3] ?? 0]).buffer).getUint32(0);
    sum = (sum + word) >>> 0;
  }
  return sum >>> 0;
};

const align4 = (value: number): number => (value + 3) & ~3;

/**
 * Builds a collection from single files. Tables with the same bytes are stored once and shared;
 * a face may carry an extra DSIG table, which extraction must leave out.
 */
function buildCollection(sources: { bytes: Uint8Array; extra?: { tag: string; data: Uint8Array } }[], version: 1 | 2 = 1): Uint8Array {
  const faces = sources.map(({ bytes, extra }) => {
    const tables = tablesOf(bytes).map((entry) => ({ ...entry, data: entry.tag === "head" ? entry.data.slice() : entry.data }));
    const head = tables.find((entry) => entry.tag === "head")!;
    new DataView(head.data.buffer, head.data.byteOffset, head.data.byteLength).setUint32(8, 0);
    if (extra) tables.push({ ...extra });
    return tables;
  });
  const unique: { tag: string; data: Uint8Array }[] = [];
  const keyOf = (entry: { tag: string; data: Uint8Array }) => `${entry.tag}\n${[...entry.data].join(",")}`;
  const placed = faces.map((tables) =>
    tables.map((entry) => {
      const key = keyOf(entry);
      let index = unique.findIndex((candidate) => keyOf(candidate) === key);
      if (index < 0) {
        unique.push(entry);
        index = unique.length - 1;
      }
      return index;
    }),
  );
  const headerSize = 12 + 4 * faces.length;
  let cursor = align4(headerSize + faces.reduce((total, tables) => total + 12 + 16 * tables.length, 0));
  const offsets = unique.map((entry) => {
    const offset = cursor;
    cursor = align4(cursor + entry.data.length);
    return offset;
  });
  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode("ttcf"), 0);
  view.setUint32(4, version === 2 ? 0x00020000 : 0x00010000);
  view.setUint32(8, faces.length);
  let fontOffset = headerSize;
  faces.forEach((tables, faceIndex) => {
    view.setUint32(12 + 4 * faceIndex, fontOffset);
    const versionOf = new DataView(sources[faceIndex]!.bytes.buffer, sources[faceIndex]!.bytes.byteOffset, 4).getUint32(0);
    view.setUint32(fontOffset, versionOf);
    view.setUint16(fontOffset + 4, tables.length);
    const power = Math.max(1, 2 ** Math.floor(Math.log2(Math.max(1, tables.length))));
    view.setUint16(fontOffset + 6, 16 * power);
    view.setUint16(fontOffset + 8, Math.log2(power));
    view.setUint16(fontOffset + 10, 16 * tables.length - 16 * power);
    tables.forEach((entry, index) => {
      const record = fontOffset + 12 + 16 * index;
      out.set(new TextEncoder().encode(entry.tag), record);
      const uniqueIndex = placed[faceIndex]![index]!;
      view.setUint32(record + 4, checksum(unique[uniqueIndex]!.data));
      view.setUint32(record + 8, offsets[uniqueIndex]!);
      view.setUint32(record + 12, unique[uniqueIndex]!.data.length);
    });
    fontOffset += 12 + 16 * tables.length;
  });
  unique.forEach((entry, index) => out.set(entry.data, offsets[index]!));
  return out;
}

const collection = (): Uint8Array => buildCollection([{ bytes: load("box-regular.ttf") }, { bytes: load("box-bold.ttf") }]);

describe("fontFromCollection", () => {
  it("takes each face out and the reader sees the original file", () => {
    const ttc = collection();
    for (const [name, postscript] of [
      ["box-regular.ttf", "BoxSans-Regular"],
      ["box-bold.ttf", "BoxSans-Bold"],
    ] as const) {
      const extracted = fontFromCollection(ttc, postscript);
      if (!extracted.ok) throw new Error(`${extracted.code}: ${extracted.detail}`);
      expect(infoOf(extracted.bytes)).toEqual(infoOf(load(name)));
      expect(fontVerticalMetrics(extracted.bytes)).toEqual(fontVerticalMetrics(load(name)));
      const before = fontLetters(load(name));
      const after = fontLetters(extracted.bytes);
      for (let code = 0; code < 0x300; code += 1) expect(after(code)).toBe(before(code));
      // Every table is the original one, except the head's checkSumAdjustment, which belongs to the new file.
      const original = new Map(tablesOf(load(name)).map((entry) => [entry.tag, entry.data]));
      const taken = tablesOf(extracted.bytes);
      expect(taken.map((entry) => entry.tag)).toEqual([...original.keys()]);
      for (const entry of taken) {
        const source = original.get(entry.tag)!;
        if (entry.tag === "head") {
          expect(entry.data.slice(0, 8)).toEqual(source.slice(0, 8));
          expect(entry.data.slice(12)).toEqual(source.slice(12));
        } else {
          expect([...entry.data]).toEqual([...source]);
        }
      }
    }
  });

  it("reads a version 2 collection and leaves a DSIG table out", () => {
    const ttc = buildCollection(
      [{ bytes: load("box-regular.ttf"), extra: { tag: "DSIG", data: new Uint8Array([1, 2, 3, 4]) } }],
      2,
    );
    const extracted = fontFromCollection(ttc, "BoxSans-Regular");
    if (!extracted.ok) throw new Error(`${extracted.code}: ${extracted.detail}`);
    expect(tablesOf(extracted.bytes).map((entry) => entry.tag)).not.toContain("DSIG");
    expect(infoOf(extracted.bytes)).toEqual(infoOf(load("box-regular.ttf")));
  });

  it("reads a face whose directory lies after the tables it shares", () => {
    const good = collection();
    const from = new DataView(good.buffer).getUint32(16);
    const directory = good.slice(from, from + 12 + 16 * new DataView(good.buffer).getUint16(from + 4));
    const ttc = new Uint8Array(good.length + directory.length);
    ttc.set(good);
    ttc.set(directory, good.length);
    new DataView(ttc.buffer).setUint32(16, good.length);
    const extracted = fontFromCollection(ttc, "BoxSans-Bold");
    if (!extracted.ok) throw new Error(`${extracted.code}: ${extracted.detail}`);
    expect(infoOf(extracted.bytes)).toEqual(infoOf(load("box-bold.ttf")));
  });

  it("returns a file that is not a collection as it is", () => {
    const regular = load("box-regular.ttf");
    const result = fontFromCollection(regular, "BoxSans-Regular");
    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.bytes]).toEqual([...regular]);
  });

  it("refuses a name no face has, of its own", () => {
    const result = fontFromCollection(collection(), "NoSuchFace-Regular");
    expect(result).toMatchObject({ ok: false, code: "FONT_FACE_NOT_FOUND" });
  });

  it("refuses damaged collections without throwing", () => {
    const good = collection();
    const patched = (change: (view: DataView, copy: Uint8Array) => void): Uint8Array => {
      const copy = good.slice();
      change(new DataView(copy.buffer), copy);
      return copy;
    };
    const damaged: Uint8Array[] = [
      good.subarray(0, 10), // cut header
      good.subarray(0, good.length - 20), // cut tables
      patched((view) => view.setUint32(8, 0)), // no faces
      patched((view) => view.setUint32(8, 300)), // too many faces
      patched((view) => view.setUint32(12, 0xffffffff)), // first face past the end
      patched((view) => view.setUint32(12 + 4, 0xffffffff)), // second face past the end
      patched((_view, copy) => {
        // first face's first table: length past the end
        new DataView(copy.buffer).setUint32(20 + 12 + 12, 0xfffffff0);
      }),
      patched((_view, copy) => {
        // second face's first table points at its own second table: overlap within the face
        const view = new DataView(copy.buffer);
        const secondFace = view.getUint32(16);
        view.setUint32(secondFace + 12 + 8, view.getUint32(secondFace + 12 + 16 + 8));
      }),
      patched((view) => view.setUint32(4, 0x00030000)), // unknown version
    ];
    for (const bytes of damaged) {
      expect(() => fontFromCollection(bytes, "BoxSans-Regular")).not.toThrow();
      const result = fontFromCollection(bytes, "BoxSans-Regular");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(["FONT_DAMAGED", "FONT_TOO_LARGE", "FONT_FORMAT"]).toContain(result.code);
    }
  });

  it("refuses a collection with more than 4,096 tables", () => {
    // 52 faces of 80 tables each, every table in its own 4-byte slot: the total passes 4,096 on the last face.
    const faces = 52;
    const headerSize = 12 + 4 * faces + faces * (12 + 16 * 80);
    const header = new Uint8Array(headerSize + faces * 80 * 4);
    const view = new DataView(header.buffer);
    header.set(new TextEncoder().encode("ttcf"), 0);
    view.setUint32(4, 0x00010000);
    view.setUint32(8, faces);
    let at = 12 + 4 * faces;
    for (let face = 0; face < faces; face += 1) {
      view.setUint32(12 + 4 * face, at);
      view.setUint32(at, 0x00010000);
      view.setUint16(at + 4, 80);
      for (let table = 0; table < 80; table += 1) {
        const record = at + 12 + 16 * table;
        header.set([0x54, 0x41, 0x47, 0x30 + table], record);
        view.setUint32(record + 8, headerSize + (face * 80 + table) * 4);
        view.setUint32(record + 12, 4);
      }
      at += 12 + 16 * 80;
    }
    const result = fontFromCollection(header, "BoxSans-Regular");
    expect(result).toMatchObject({ ok: false, code: "FONT_TOO_LARGE" });
  });
});
