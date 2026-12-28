// V5-F14: what of a stored photo can stand in an SVG. The pixels and their colour profile go as they are. What a
// camera or a program wrote beside them (place, time, device, comments, a second picture) stays behind: only the
// parts named here are kept. A file that cannot be read to its end gives null, and the
// engine's picture of it goes in instead; so does one that a camera wrote on its side, which not every program turns.
// A stored picture that is handed over as a file of its own loses the same parts, and keeps its turn and its frames.
import { GIF_LOOP_BLOCKS } from "@layouthero/core";
import { crc32 } from "./crc32";
import { isSvg, svgDrawing } from "./svgBytes";

const says = (bytes: Uint8Array, at: number, value: string): boolean => [...value].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** The parts in one piece; the bytes themselves when they are all there is. */
function joined(parts: readonly Uint8Array[], whole: Uint8Array): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length === whole.length) return whole;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The turn EXIF asks for (tag 0x0112); 1 is upright. `tiff` starts at the TIFF header. */
function turn(tiff: Uint8Array): number {
  if (tiff.length < 8) return 1;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = says(tiff, 0, "II");
  const directory = view.getUint32(4, little);
  if (directory + 2 > tiff.length) return 1;
  let left = view.getUint16(directory, little);
  for (let at = directory + 2; left > 0 && at + 12 <= tiff.length; at += 12, left -= 1) {
    if (view.getUint16(at, little) === 0x0112) return view.getUint16(at + 8, little);
  }
  return 1;
}

const restart = (marker: number): boolean => marker >= 0xd0 && marker <= 0xd7;

/** Whether a segment is part of the picture. Of the application segments only JFIF, the colour profile and Adobe's
 * note on the colours are; EXIF, XMP and IPTC are others of them, and 0xfe is a comment. */
function pictured(marker: number, bytes: Uint8Array, at: number): boolean {
  if (marker === 0xfe) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  if (marker === 0xe0) return says(bytes, at, "JFIF\0");
  if (marker === 0xe2) return says(bytes, at, "ICC_PROFILE\0");
  return marker === 0xee && says(bytes, at, "Adobe");
}

/** The chunks a PNG is drawn with. Text (tEXt, zTXt, iTXt), EXIF and dates are not among them. */
const PNG_PICTURE = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "cICP", "mDCv", "cLLi", "bKGD", "pHYs"]);

const PNG_FRAMES = new Set(["acTL", "fcTL", "fdAT"]);

/** A TIFF block that says the turn of the picture and nothing else. */
const turnOnly = (value: number): Uint8Array => new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);

const exifSegment = (value: number): Uint8Array => new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, ...turnOnly(value)]);

function exifChunk(value: number): Uint8Array {
  const out = new Uint8Array(12 + 26);
  const view = new DataView(out.buffer);
  view.setUint32(0, 26);
  out.set([0x65, 0x58, 0x49, 0x66], 4);
  out.set(turnOnly(value), 8);
  view.setUint32(34, crc32(out.subarray(4, 34)));
  return out;
}

/** `ownFile`: the copy stands on its own, so a turned picture keeps its turn and a moving one its frames. */
export function jpegToEmbed(bytes: Uint8Array, ownFile = false): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts = [bytes.subarray(0, 2)];
  let written = false;
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1; // A byte that fills.
      continue;
    }
    if (marker === 0xd9) {
      const whole = [...parts, bytes.subarray(at, at + 2)];
      // With a segment of its own written, the same length need not be the same file.
      return written ? joined(whole, new Uint8Array(0)) : joined(whole, bytes);
    }
    if (marker === 0x01 || restart(marker)) {
      parts.push(bytes.subarray(at, at + 2));
      at += 2;
      continue;
    }
    if (at + 4 > bytes.length) return null;
    const end = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
    if (end < at + 4 || end > bytes.length) return null;
    if (marker === 0xe1 && says(bytes, at + 4, "Exif\0\0")) {
      const turned = turn(bytes.subarray(at + 10, end));
      if (turned !== 1) {
        if (!ownFile) return null;
        parts.push(exifSegment(turned));
        written = true;
      }
    }
    if (pictured(marker, bytes, at + 4)) parts.push(bytes.subarray(at, end));
    at = end;
    if (marker === 0xda) {
      // The coded picture runs to the next marker that is not a restart.
      while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && bytes[at + 1] !== 0xff && !restart(bytes[at + 1]!))) at += 1;
      parts.push(bytes.subarray(end, at));
    }
  }
  return null;
}

/** A PNG that stands still: the engine paints the first frame of a moving one. */
export function pngToEmbed(bytes: Uint8Array, ownFile = false): Uint8Array | null {
  if (!says(bytes, 0, "\x89PNG\r\n\x1a\n")) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [bytes.subarray(0, 8)];
  let picture = false;
  let written = false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (kind === "acTL" && !ownFile) return null; // The file moves.
    if (kind === "eXIf") {
      const turned = turn(bytes.subarray(at + 8, end - 4));
      if (turned !== 1) {
        if (!ownFile) return null;
        parts.push(exifChunk(turned));
        written = true;
      }
    }
    picture ||= kind === "IDAT";
    if (PNG_PICTURE.has(kind) || (ownFile && PNG_FRAMES.has(kind))) parts.push(bytes.subarray(at, end));
    at = end;
    if (kind === "IEND") return picture ? joined(parts, written ? new Uint8Array(0) : bytes) : null;
  }
  return null;
}

const isGif = (bytes: Uint8Array): boolean => {
  const header = new TextDecoder().decode(bytes.subarray(0, 6));
  return header === "GIF87a" || header === "GIF89a";
};

/**
 * A GIF without what a program wrote beside its frames: comment blocks and application blocks go,
 * except the loop block, which says how often it plays. Every frame
 * stays byte for byte. Null when the blocks cannot be read to their end.
 */
export function gifToEmbed(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 13) return null;
  let at = 13;
  const parts: Uint8Array[] = [bytes.subarray(0, 13)];
  let framed = false;
  if (bytes[10]! & 0x80) {
    const table = 3 * 2 ** ((bytes[10]! & 0x07) + 1);
    if (at + table > bytes.length) return null;
    parts.push(bytes.subarray(at, at + table));
    at += table;
  }
  const subBlocks = (start: number): number | null => {
    let cursor = start;
    for (;;) {
      if (cursor >= bytes.length) return null;
      const size = bytes[cursor]!;
      cursor += 1;
      if (size === 0) return cursor;
      if (cursor + size > bytes.length) return null;
      cursor += size;
    }
  };
  while (at < bytes.length) {
    const start = at;
    const introducer = bytes[at]!;
    at += 1;
    if (introducer === 0x3b) {
      parts.push(bytes.subarray(start, at));
      return joined(parts, bytes);
    }
    if (introducer === 0x21) {
      if (at >= bytes.length) return null;
      const label = bytes[at]!;
      at += 1;
      if (label === 0xf9) {
        if (at + 6 > bytes.length || bytes[at] !== 4 || bytes[at + 5] !== 0) return null;
        parts.push(bytes.subarray(start, at + 6));
        at += 6;
      } else if (label === 0xff) {
        if (at >= bytes.length || bytes[at] !== 11 || at + 12 > bytes.length) return null;
        const id = new TextDecoder().decode(bytes.subarray(at + 1, at + 12));
        const end = subBlocks(at + 12);
        if (end === null) return null;
        // Only the count itself stays: another sub-block of it could hold anything.
        const count = at + 12;
        if (GIF_LOOP_BLOCKS.has(id) && bytes[count] === 3 && bytes[count + 1] === 1) parts.push(bytes.subarray(start, count + 4), new Uint8Array([0]));
        at = end;
      } else {
        const end = subBlocks(at);
        if (end === null) return null;
        at = end; // A comment, or another extension: it goes.
      }
    } else if (introducer === 0x2c) {
      if (at + 9 > bytes.length) return null;
      const packed = bytes[at + 8]!;
      at += 9;
      if (packed & 0x80) {
        const table = 3 * 2 ** ((packed & 0x07) + 1);
        if (at + table > bytes.length) return null;
        at += table;
      }
      if (at >= bytes.length) return null;
      at += 1;
      const end = subBlocks(at);
      if (end === null) return null;
      parts.push(bytes.subarray(start, end));
      framed = true;
      at = end;
    } else return null;
  }
  // `gifInfo` takes a file that ends after a whole frame, so it is cleaned as well.
  return framed ? joined([...parts, new Uint8Array([0x3b])], new Uint8Array(0)) : null;
}

/** Whether a GIF carries a comment or an application block other than the loop block. */
function gifMarks(bytes: Uint8Array): PhotoMarks | null {
  const kept = gifToEmbed(bytes);
  if (kept === null) return null;
  return { place: false, camera: false, extra: kept.length !== bytes.length };
}

/** What a stored picture says beside its pixels: a place, something of the camera, anything else that can go. */
export interface PhotoMarks {
  place: boolean;
  camera: boolean;
  extra: boolean;
}

const isPng = (bytes: Uint8Array): boolean => says(bytes, 0, "\x89PNG\r\n\x1a\n");
const text = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes);

/** The tags of the first directory of a TIFF block that say a place, or something of the camera. */
function markTiff(tiff: Uint8Array, marks: PhotoMarks): void {
  if (tiff.length < 8) return;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = says(tiff, 0, "II");
  const directory = view.getUint32(4, little);
  if (directory + 2 > tiff.length) {
    marks.camera = true; // EXIF that cannot be read is not nothing.
    return;
  }
  let left = view.getUint16(directory, little);
  let other = false;
  let place = false;
  for (let at = directory + 2; left > 0 && at + 12 <= tiff.length; at += 12, left -= 1) {
    const tag = view.getUint16(at, little);
    if (tag === 0x8825) place = true;
    else if (tag !== 0x0112) other = true;
  }
  marks.place ||= place;
  marks.camera ||= other;
}

const EXIF = "Exif\0\0";

/** Looks for EXIF and XMP places in what follows the end of a picture, where a camera puts further pictures. */
function markTrailing(rest: Uint8Array, marks: PhotoMarks): void {
  if (rest.length === 0) return;
  marks.extra = true;
  const all = text(rest);
  for (let at = all.indexOf(EXIF); at >= 0; at = all.indexOf(EXIF, at + 1)) markTiff(rest.subarray(at + EXIF.length), marks);
  if (all.includes("GPSLatitude")) marks.place = true;
}

function jpegMarks(bytes: Uint8Array): PhotoMarks | null {
  const marks: PhotoMarks = { place: false, camera: false, extra: false };
  let at = 2;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      markTrailing(bytes.subarray(at + 2), marks);
      return marks;
    }
    if (marker === 0x01 || restart(marker)) {
      at += 2;
      continue;
    }
    if (at + 4 > bytes.length) return null;
    const end = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
    if (end < at + 4 || end > bytes.length) return null;
    const body = bytes.subarray(at + 4, end);
    if (marker === 0xe1 && says(body, 0, EXIF)) markTiff(body.subarray(EXIF.length), marks);
    else if (!pictured(marker, bytes, at + 4)) {
      if (text(body).includes("GPSLatitude")) marks.place = true;
      else marks.extra = true;
    }
    at = end;
    if (marker === 0xda) {
      while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && bytes[at + 1] !== 0xff && !restart(bytes[at + 1]!))) at += 1;
    }
  }
  return null;
}

function pngMarks(bytes: Uint8Array): PhotoMarks | null {
  const marks: PhotoMarks = { place: false, camera: false, extra: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length; ) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, end - 4);
    if (kind === "eXIf") markTiff(body, marks);
    else if (!PNG_PICTURE.has(kind) && !PNG_FRAMES.has(kind)) {
      if (text(body).includes("GPSLatitude")) marks.place = true;
      else marks.extra = true;
    }
    at = end;
    if (kind === "IEND") {
      markTrailing(bytes.subarray(at), marks);
      return marks;
    }
  }
  return null;
}

/** Null for a file that is no PNG, JPEG, GIF or SVG, or cannot be read to its end. */
export function photoMarks(bytes: Uint8Array): PhotoMarks | null {
  if (isPng(bytes)) return pngMarks(bytes);
  if (isGif(bytes)) return gifMarks(bytes);
  if (isSvg(bytes)) {
    const drawing = svgDrawing(bytes);
    return drawing && { place: false, camera: false, extra: drawing !== bytes };
  }
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? jpegMarks(bytes) : null;
}

/** The stored picture without what a camera or a program wrote beside it; null where that cannot be checked. */
export function withoutPhotoData(bytes: Uint8Array): Uint8Array | null {
  if (isGif(bytes)) return gifToEmbed(bytes);
  if (isPng(bytes)) return pngToEmbed(bytes, true);
  return isSvg(bytes) ? svgDrawing(bytes) : jpegToEmbed(bytes, true);
}
