#!/usr/bin/env node
// V5-E03: the emoji font, made to keep its signs. The shipped font has no glyph for U+FE0F (the variation
// selector that asks for the colour form), so a browser that cannot be told otherwise — WebKit — gives the
// whole cluster to the system emoji font. A cmap format 14 table says that every base of the font takes
// U+FE0F as its default variation, which keeps the cluster in this font. The table is written here, on a
// downloaded copy, before the file is pinned by hash and size; `packages/export/src/emojiSubset.ts` carries
// the character map through untouched, so an export's cut font keeps it too.
// Run: node scripts/fonts/patch-emoji-font.mts <input.ttf> <output.ttf>
import { readFileSync, writeFileSync } from "node:fs";

const VS16 = 0xfe0f;

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

interface Tables {
  [tag: string]: Uint8Array;
}

function readTables(font: Uint8Array): Tables {
  const data = view(font);
  const tables: Tables = {};
  for (let i = 0; i < data.getUint16(4); i += 1) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...font.subarray(at, at + 4));
    const offset = data.getUint32(at + 8);
    tables[tag] = font.subarray(offset, offset + data.getUint32(at + 12));
  }
  return tables;
}

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i]! << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>> 0;
  }
  return sum;
}

function writeFont(version: Uint8Array, tables: Tables): Uint8Array {
  const tags = Object.keys(tables).sort();
  const padded = (length: number): number => (length + 3) & ~3;
  const size = tags.reduce((sum, tag) => sum + padded(tables[tag]!.length), 12 + tags.length * 16);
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
    const table = tables[tag]!;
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

/** The format 12 groups of a character map, or null when it has no format 12 subtable. */
function format12Groups(cmap: Uint8Array): Array<[number, number, number]> | null {
  const data = view(cmap);
  for (let i = 0; i < data.getUint16(2); i += 1) {
    const sub = data.getUint32(4 + i * 8 + 4);
    if (data.getUint16(sub) !== 12) continue;
    // The header is always 16 bytes: format, reserved, length, language, count.
    const groups: Array<[number, number, number]> = [];
    for (let g = 0; g < data.getUint32(sub + 12); g += 1) {
      const at = sub + 16 + g * 12;
      groups.push([data.getUint32(at), data.getUint32(at + 4), data.getUint32(at + 8)]);
    }
    return groups;
  }
  return null;
}

/**
 * A cmap format 14 table: one record for U+FE0F, whose default-variation block lists every base of the
 * format 12 map. Header: uint16 format, uint32 length, uint32 records; a record is a 3-byte selector
 * and two uint32 offsets; the block holds uint32 values and runs of a 3-byte first base and a byte of
 * additional count.
 */
function format14(groups: Array<[number, number, number]>): Uint8Array {
  const bases = new Set<number>();
  for (const [start, end] of groups) for (let code = start; code <= end; code += 1) bases.add(code);
  const chunks: Array<[number, number]> = [];
  for (const base of [...bases].sort((a, b) => a - b)) {
    const last = chunks[chunks.length - 1];
    if (last && last[0] + last[1] === base && last[1] < 255) last[1] += 1;
    else chunks.push([base, 1]);
  }
  const block = new Uint8Array(4 + chunks.length * 4);
  const blockView = view(block);
  blockView.setUint32(0, chunks.length);
  chunks.forEach(([first, count], i) => {
    block.set([(first >> 16) & 0xff, (first >> 8) & 0xff, first & 0xff], 4 + i * 4);
    block[7 + i * 4] = count - 1;
  });
  const out = new Uint8Array(10 + 11 + block.length);
  const data = view(out);
  data.setUint16(0, 14);
  data.setUint32(2, out.length);
  data.setUint32(6, 1);
  out.set([(VS16 >> 16) & 0xff, (VS16 >> 8) & 0xff, VS16 & 0xff], 10);
  data.setUint32(13, 21);
  data.setUint32(17, 0);
  out.set(block, 21);
  return out;
}

/** `font` with a cmap format 14 table saying every base of it takes U+FE0F as its default variation. */
export function addDefaultVariationSequences(font: Uint8Array): Uint8Array {
  const tables = readTables(font);
  const cmap = tables.cmap;
  if (!cmap) return font;
  const groups = format12Groups(cmap);
  if (!groups) return font;
  const data = view(cmap);
  const count = data.getUint16(2);
  // The encoding records stay sorted by platform, then encoding, with the new one in its place.
  const records: Array<[number, number, number]> = [];
  for (let i = 0; i < count; i += 1) {
    const at = 4 + i * 8;
    records.push([data.getUint16(at), data.getUint16(at + 2), data.getUint32(at + 4) + 8]);
  }
  const place = records.findIndex(([platform, encoding]) => platform > 0 || (platform === 0 && encoding > 5));
  records.splice(place < 0 ? records.length : place, 0, [0, 5, cmap.length + 8]);
  const rebuilt = new Uint8Array(4 + records.length * 8 + (cmap.length - 4 - count * 8) + format14(groups).length);
  const rebuiltView = view(rebuilt);
  rebuiltView.setUint16(0, 0);
  rebuiltView.setUint16(2, records.length);
  records.forEach(([platform, encoding, offset], i) => {
    rebuiltView.setUint16(4 + i * 8, platform);
    rebuiltView.setUint16(4 + i * 8 + 2, encoding);
    rebuiltView.setUint32(4 + i * 8 + 4, offset);
  });
  rebuilt.set(cmap.subarray(4 + count * 8), 4 + records.length * 8);
  rebuilt.set(format14(groups), 4 + records.length * 8 + cmap.length - 4 - count * 8);
  tables.cmap = rebuilt;
  return writeFont(font.subarray(0, 4), tables);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error("usage: patch-emoji-font.mts <input.ttf> <output.ttf>");
  const patched = addDefaultVariationSequences(new Uint8Array(readFileSync(input)));
  writeFileSync(output, patched);
  console.log(`emoji font: patched ${input} into ${output} (${patched.length} bytes)`);
}
