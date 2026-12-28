// V5-E03: the emoji font keeps its signs because `patch-emoji-font.mts` writes a cmap format 14 table that
// makes U+FE0F the default variation of every base. Without the table WebKit gives a sign with a variation
// selector to the system font; with it, the cluster stays in this font.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMOJI_FONT } from "../../packages/core/src/emojiFont.ts";
import { addDefaultVariationSequences } from "./patch-emoji-font.mts";

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** A cmap with one format 12 subtable (16-byte header, as the shipped font's) over `bases`. */
function cmapWith(bases: Array<[number, number]>): Uint8Array {
  const length = 16 + bases.length * 12;
  const out = new Uint8Array(4 + 8 + length);
  const data = view(out);
  data.setUint16(2, 1);
  data.setUint16(4, 0);
  data.setUint16(6, 4);
  data.setUint32(8, 12);
  data.setUint16(12, 12);
  data.setUint32(16, length);
  data.setUint32(20, 0);
  data.setUint32(24, bases.length);
  bases.forEach(([start, end], i) => {
    data.setUint32(28 + i * 12, start);
    data.setUint32(32 + i * 12, end);
    data.setUint32(36 + i * 12, i + 1);
  });
  return out;
}

function fontWith(cmap: Uint8Array): Uint8Array {
  const head = new Uint8Array(54);
  const tables: Array<[string, Uint8Array]> = [
    ["cmap", cmap],
    ["head", head],
  ];
  const padded = (length: number): number => (length + 3) & ~3;
  const out = new Uint8Array(12 + tables.length * 16 + tables.reduce((sum, [, table]) => sum + padded(table.length), 0));
  const data = view(out);
  data.setUint32(0, 0x00010000);
  data.setUint16(4, tables.length);
  data.setUint16(6, 32);
  data.setUint16(8, 1);
  data.setUint16(10, 0);
  let offset = 12 + tables.length * 16;
  tables.forEach(([tag, table], i) => {
    out.set(table, offset);
    const at = 12 + i * 16;
    for (let c = 0; c < 4; c += 1) out[at + c] = tag.charCodeAt(c);
    data.setUint32(at + 4, 0);
    data.setUint32(at + 8, offset);
    data.setUint32(at + 12, table.length);
    offset += padded(table.length);
  });
  return out;
}

/** The encoding records of a font's character map, in the order they stand. */
function cmapRecords(font: Uint8Array): Array<[number, number]> {
  const data = view(font);
  for (let i = 0; i < data.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    if (String.fromCharCode(...font.subarray(at, at + 4)) !== "cmap") continue;
    const cmap = font.subarray(data.getUint32(at + 8), data.getUint32(at + 8) + data.getUint32(at + 12));
    const viewOf = view(cmap);
    return Array.from({ length: viewOf.getUint16(2) }, (_, s) => [viewOf.getUint16(4 + s * 8), viewOf.getUint16(4 + s * 8 + 2)]);
  }
  return [];
}

function format14Of(font: Uint8Array): { at: number; bases: number[] } | null {
  const data = view(font);
  for (let i = 0; i < data.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    if (String.fromCharCode(...font.subarray(at, at + 4)) !== "cmap") continue;
    const cmapAt = data.getUint32(at + 8);
    const cmap = font.subarray(cmapAt, cmapAt + data.getUint32(at + 12));
    const viewOf = view(cmap);
    for (let s = 0; s < viewOf.getUint16(2); s += 1) {
      const sub = viewOf.getUint32(4 + s * 8 + 4);
      if (viewOf.getUint16(sub) !== 14) continue;
      expect(viewOf.getUint16(4 + s * 8)).toBe(0);
      expect(viewOf.getUint16(4 + s * 8 + 2)).toBe(5);
      expect(viewOf.getUint32(sub + 6)).toBe(1);
      expect(int3(cmap, sub + 10)).toBe(0xfe0f);
      expect(viewOf.getUint32(sub + 17)).toBe(0);
      const def = viewOf.getUint32(sub + 13);
      const count = viewOf.getUint32(sub + def);
      const bases: number[] = [];
      for (let k = 0; k < count; k += 1) {
        const first = int3(cmap, sub + def + 4 + 4 * k);
        const extra = cmap[sub + def + 7 + 4 * k]!;
        for (let code = first; code <= first + extra; code += 1) bases.push(code);
      }
      return { at: sub, bases };
    }
  }
  return null;
}

const int3 = (bytes: Uint8Array, at: number): number => (bytes[at]! << 16) | (bytes[at + 1]! << 8) | bytes[at + 2]!;

describe("the format 14 table of the emoji font", () => {
  it("lists every base of the character map under U+FE0F", () => {
    const patched = addDefaultVariationSequences(fontWith(cmapWith([[0x20, 0x20], [0x30, 0x39], [0x2764, 0x2764], [0x1f3f3, 0x1f3f3]])));
    const found = format14Of(patched);
    expect(found).not.toBeNull();
    expect(found!.bases).toEqual([0x20, ...Array.from({ length: 10 }, (_, i) => 0x30 + i), 0x2764, 0x1f3f3]);
    // The new record stands in its sorted place, not at the front.
    expect(cmapRecords(patched)).toEqual([[0, 4], [0, 5]]);
    // The format 12 table the patch read is still there, with its groups.
    const data = view(patched);
    const cmapAt = (() => {
      for (let i = 0; i < data.getUint16(4); i += 1) if (String.fromCharCode(...patched.subarray(12 + i * 16, 16 + i * 16)) === "cmap") return data.getUint32(12 + i * 16 + 8);
      throw new Error("no cmap");
    })();
    expect(view(patched.subarray(cmapAt)).getUint16(2)).toBe(2);
  });

  it("leaves a font without a character map alone", () => {
    const font = new Uint8Array(12);
    view(font).setUint16(4, 0);
    expect(addDefaultVariationSequences(font)).toBe(font);
  });

  it("is what the fetched font carries", () => {
    const file = path.resolve(import.meta.dirname, "../../apps/web/public/fonts", `emoji-${EMOJI_FONT.sha256.slice(0, 16)}.ttf`);
    if (!fs.existsSync(file)) return;
    const bytes = new Uint8Array(fs.readFileSync(file));
    expect(bytes.length).toBe(EMOJI_FONT.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(EMOJI_FONT.sha256);
    const found = format14Of(bytes);
    expect(found).not.toBeNull();
    expect(found!.bases.length).toBeGreaterThan(1000);
    expect(found!.bases).toContain(0x2764);
    expect(found!.bases).toContain(0x1f3f3);
    expect(cmapRecords(bytes)).toEqual([[0, 3], [0, 4], [0, 5], [3, 1], [3, 10]]);
  });
});
