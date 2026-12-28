// The sRGB color profile written into JPG and WebP files, so that other programs read their colors as the
// editor shows them. It is made here from the numbers of the sRGB standard (IEC 61966-2-1), as an ICC version 2
// display profile with the colorants adapted to D50.

type XYZ = readonly [number, number, number];

const D50: XYZ = [0.9642, 1, 0.8249];
const RED: XYZ = [0.43607, 0.22249, 0.01392];
const GREEN: XYZ = [0.38515, 0.71687, 0.0971];
const BLUE: XYZ = [0.14307, 0.06061, 0.7141];
const CURVE_POINTS = 1024;

const ascii = (value: string) => Uint8Array.from(value, (letter) => letter.charCodeAt(0));

/** A block that starts with its type and four zero bytes. */
function typed(type: string, length: number): { bytes: Uint8Array; view: DataView } {
  const bytes = new Uint8Array(8 + length);
  bytes.set(ascii(type));
  return { bytes, view: new DataView(bytes.buffer) };
}

const fixed = (view: DataView, at: number, value: number) => view.setInt32(at, Math.round(value * 65536));

function xyz(value: XYZ): Uint8Array {
  const { bytes, view } = typed("XYZ ", 12);
  value.forEach((part, index) => fixed(view, 8 + 4 * index, part));
  return bytes;
}

/** How much light each of the sRGB values gives. */
function curve(): Uint8Array {
  const { bytes, view } = typed("curv", 4 + 2 * CURVE_POINTS);
  view.setUint32(8, CURVE_POINTS);
  for (let index = 0; index < CURVE_POINTS; index += 1) {
    const value = index / (CURVE_POINTS - 1);
    const light = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    view.setUint16(12 + 2 * index, Math.round(light * 65535));
  }
  return bytes;
}

function description(value: string): Uint8Array {
  // The ASCII name, then an empty Unicode name and an empty ScriptCode name.
  const { bytes, view } = typed("desc", 4 + value.length + 1 + 8 + 3 + 67);
  view.setUint32(8, value.length + 1);
  bytes.set(ascii(value), 12);
  return bytes;
}

function plain(value: string): Uint8Array {
  const { bytes } = typed("text", value.length + 1);
  bytes.set(ascii(value), 8);
  return bytes;
}

let profile: Uint8Array | null = null;

export function srgbProfile(): Uint8Array {
  if (profile) return profile;
  const gamma = curve();
  const tags: ReadonlyArray<readonly [string, Uint8Array]> = [
    ["desc", description("sRGB IEC61966-2.1")],
    ["cprt", plain("No copyright, use freely.")],
    ["wtpt", xyz(D50)],
    ["rXYZ", xyz(RED)],
    ["gXYZ", xyz(GREEN)],
    ["bXYZ", xyz(BLUE)],
    ["rTRC", gamma],
    ["gTRC", gamma],
    ["bTRC", gamma],
  ];
  const blocks = new Map<Uint8Array, number>();
  let size = 128 + 4 + 12 * tags.length;
  for (const [, data] of tags) {
    if (blocks.has(data)) continue;
    blocks.set(data, size);
    size += Math.ceil(data.length / 4) * 4;
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size);
  view.setUint32(8, 0x02100000); // version 2.1
  out.set(ascii("mntrRGB XYZ "), 12);
  [2026, 1, 1].forEach((part, index) => view.setUint16(24 + 2 * index, part)); // a fixed date: the same bytes every time
  out.set(ascii("acsp"), 36);
  D50.forEach((part, index) => fixed(view, 68 + 4 * index, part));
  view.setUint32(128, tags.length);
  tags.forEach(([name, data], index) => {
    const at = 132 + 12 * index;
    out.set(ascii(name), at);
    view.setUint32(at + 4, blocks.get(data)!);
    view.setUint32(at + 8, data.length);
  });
  for (const [data, at] of blocks) out.set(data, at);
  return (profile = out);
}
