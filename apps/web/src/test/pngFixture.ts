// Test-only PNG encoder: builds fixture images from raw RGBA without any image library or file.
import zlib from "node:zlib";

export type Rgba4 = readonly [number, number, number, number];

/** Encode straight-alpha RGBA (`width * height * 4` bytes) as an 8-bit RGBA PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array | readonly number[]): Uint8Array {
  if (rgba.length !== width * height * 4) throw new Error("pixel buffer does not match the size");
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    for (let i = 0; i < stride; i += 1) raw[y * (stride + 1) + 1 + i] = rgba[y * stride + i]!;
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", zlib.deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/** Raw RGBA of a `width` x `height` image whose texel (x, y) is `texel(x, y)`. */
export function gridRgba(width: number, height: number, texel: (x: number, y: number) => Rgba4): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) out.set(texel(x, y), (y * width + x) * 4);
  }
  return out;
}

/** The 4x4 fixture used across D06 tests: texel (x, y) = [x*60+20, y*60+20, 200, 255]. */
export const GRID4_TEXEL = (x: number, y: number): Rgba4 => [x * 60 + 20, y * 60 + 20, 200, 255];
export const grid4Rgba = (): Uint8Array => gridRgba(4, 4, GRID4_TEXEL);
export const grid4Png = (): Uint8Array => encodePng(4, 4, grid4Rgba());

/** Decode an 8-bit RGBA PNG with any scanline filter (the Rust encoder uses adaptive filters). Test-only. */
export function decodePngForTest(bytes: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray } {
  const view = Buffer.from(bytes);
  if (view.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  while (offset < view.length) {
    const length = view.readUInt32BE(offset);
    const type = view.toString("ascii", offset + 4, offset + 8);
    const data = view.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6) throw new Error("only 8-bit RGBA is supported");
    } else if (type === "IDAT") {
      idat.push(data);
    }
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = new Uint8ClampedArray(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i += 1) {
      const x = raw[y * (stride + 1) + 1 + i]!;
      const left = i >= 4 ? out[y * stride + i - 4]! : 0;
      const up = y > 0 ? out[(y - 1) * stride + i]! : 0;
      const upLeft = y > 0 && i >= 4 ? out[(y - 1) * stride + i - 4]! : 0;
      let value: number;
      switch (filter) {
        case 0:
          value = x;
          break;
        case 1:
          value = x + left;
          break;
        case 2:
          value = x + up;
          break;
        case 3:
          value = x + ((left + up) >> 1);
          break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          value = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
          break;
        }
        default:
          throw new Error(`bad PNG filter ${filter}`);
      }
      out[y * stride + i] = value & 255;
    }
  }
  return { width, height, rgba: out };
}

/** `data:image/png;base64,...` for PNG bytes. Test-only. */
export function pngDataUrl(bytes: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
}
