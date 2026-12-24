// 8-bit PNG in and out for the picture comparisons, without an image library.
import { crc32, deflateSync, inflateSync } from "node:zlib";

export interface Picture {
  width: number;
  height: number;
  rgba: Uint8Array;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PIXELS = 100_000_000;

export function encodePng({ width, height, rgba }: Picture): Uint8Array {
  const stride = width * 4;
  if (rgba.length !== stride * height) throw new Error("pixel buffer does not match the size");
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    out.set(data, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return new Uint8Array(Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]));
}

/** Reads the 8-bit RGB and RGBA files that Chromium and `encodePng` write. */
export function decodePng(bytes: Uint8Array): Picture {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (file.length < 33 || !file.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  const width = file.readUInt32BE(16);
  const height = file.readUInt32BE(20);
  const channels = file[25] === 6 ? 4 : file[25] === 2 ? 3 : 0;
  if (file[24] !== 8 || channels === 0 || file[28] !== 0) throw new Error("only 8-bit RGB and RGBA PNG files are read");
  if (width === 0 || height === 0 || width * height > MAX_PIXELS) throw new Error("the picture is too large");
  const parts: Buffer[] = [];
  for (let at = 8; at + 12 <= file.length; at += 12 + file.readUInt32BE(at)) {
    if (file.toString("ascii", at + 4, at + 8) === "IDAT") parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  }
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (stride + 1) * height });
  if (raw.length !== (stride + 1) * height) throw new Error("the PNG file is damaged");
  const rgba = new Uint8Array(width * height * 4).fill(255);
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? line[i - channels]! : 0;
      const up = above[i]!;
      const corner = i >= channels ? above[i - channels]! : 0;
      if (filter === 1) line[i]! += left;
      else if (filter === 2) line[i]! += up;
      else if (filter === 3) line[i]! += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        line[i]! += a <= b && a <= c ? left : b <= c ? up : corner;
      }
    }
    for (let x = 0; x < width; x += 1) for (let c = 0; c < channels; c += 1) rgba[(y * width + x) * 4 + c] = line[x * channels + c]!;
    above = line;
  }
  return { width, height, rgba };
}

/** The same picture on a canvas of another height; added rows are transparent, so they count as different. */
export function withHeight(picture: Picture, height: number): Picture {
  const rgba = new Uint8Array(picture.width * height * 4);
  rgba.set(picture.rgba.subarray(0, Math.min(rgba.length, picture.rgba.length)));
  return { width: picture.width, height, rgba };
}

/** Faded picture with every changed pixel in red. Both pictures have one size. */
export function markChanges(before: Picture, after: Picture, tolerance: number): Picture {
  const rgba = new Uint8Array(before.rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    let changed = false;
    for (let c = 0; c < 4; c += 1) changed ||= Math.abs(before.rgba[i + c]! - after.rgba[i + c]!) > tolerance;
    for (let c = 0; c < 3; c += 1) rgba[i + c] = changed ? (c === 0 ? 220 : 0) : 255 - ((255 - after.rgba[i + c]!) >> 2);
    rgba[i + 3] = 255;
  }
  return { width: before.width, height: before.height, rgba };
}
