// PNG/JPEG validation — M2-02.
// Magic-byte header verification, dimension extraction, size caps.
// SVG XML validation is regex/string based (no DOM dependency) so it runs in
// Node and browser alike.

import { doctypeEnd } from "./svg";

export interface ImageInfo {
  mime_type: "image/png" | "image/jpeg" | "image/gif";
  width: number;
  height: number;
  byte_size: number;
}

export interface ImageValidationResult {
  ok: boolean;
  info?: ImageInfo;
  errors: string[];
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = new Uint8Array([0xff, 0xd8, 0xff]);

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per image

function readUint32BE(data: Uint8Array, offset: number): number {
  return (
    (data[offset] << 24) |
    (data[offset + 1] << 16) |
    (data[offset + 2] << 8) |
    data[offset + 3]
  );
}

export function validateImage(bytes: Uint8Array): ImageValidationResult {
  const errors: string[] = [];

  if (bytes.length === 0) {
    errors.push("Empty file: no image data.");
    return { ok: false, errors };
  }

  if (bytes.length > MAX_IMAGE_BYTES) {
    errors.push(
      `Image exceeds maximum size (${bytes.length} bytes > ${MAX_IMAGE_BYTES} bytes).`,
    );
    return { ok: false, errors };
  }

  // PNG detection.
  if (bytes.length >= 8 && PNG_SIGNATURE.every((v, i) => bytes[i] === v)) {
    return validatePng(bytes);
  }

  // JPEG detection.
  if (bytes.length >= 3 && JPEG_SIGNATURE.every((v, i) => bytes[i] === v)) {
    return validateJpeg(bytes);
  }

  // GIF detection: GIF87a / GIF89a.
  if (bytes.length >= 6 && (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61)) {
    const info = gifInfo(bytes);
    if (!info) return { ok: false, errors: ["GIF file is damaged or has no frame."] };
    return { ok: true, info: { mime_type: "image/gif", width: info.width, height: info.height, byte_size: bytes.length }, errors: [] };
  }

  errors.push("Unrecognized image format: not a valid PNG, JPEG or GIF file.");
  return { ok: false, errors };
}

function validatePng(bytes: Uint8Array): ImageValidationResult {
  const errors: string[] = [];

  // PNG: signature (8 bytes) then IHDR chunk.
  // IHDR: length (4) + "IHDR" (4) + width (4) + height (4) + ...
  if (bytes.length < 24) {
    errors.push("PNG file truncated: missing IHDR chunk.");
    return { ok: false, errors };
  }

  const ihdrLength = readUint32BE(bytes, 8);
  const ihdrType = new TextDecoder().decode(bytes.slice(12, 16));
  if (ihdrType !== "IHDR") {
    errors.push("PNG file missing IHDR chunk after signature.");
    return { ok: false, errors };
  }

  if (ihdrLength < 13) {
    errors.push("PNG IHDR chunk too small.");
    return { ok: false, errors };
  }

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);

  if (width === 0 || height === 0) {
    errors.push(`PNG has zero dimension: ${width}x${height}.`);
    return { ok: false, errors };
  }

  return {
    ok: true,
    info: {
      mime_type: "image/png",
      width,
      height,
      byte_size: bytes.length,
    },
    errors: [],
  };
}

function validateJpeg(bytes: Uint8Array): ImageValidationResult {
  const errors: string[] = [];

  // JPEG: SOI (FFD8) then scan for SOF markers (FFC0-FFCE, excluding FFD0-FFD7 and FFD9-FFFD).
  // Dimensions are in SOF0 (FFC0) or other SOF markers.
  let offset = 2; // after SOI

  while (offset < bytes.length - 1) {
    // Find next 0xFF marker.
    while (offset < bytes.length && bytes[offset] !== 0xff) offset++;
    if (offset >= bytes.length - 1) break;

    const marker = bytes[offset + 1];

    // SOS (FFDA) starts scan data; stop looking.
    if (marker === 0xda) break;

    // RST markers (FFD0-FFD7) have no length parameter.
    if (marker >= 0xd0 && marker <= 0xd7) {
      offset += 2;
      continue;
    }

    // Other markers have a 2-byte length following.
    if (offset + 3 > bytes.length) break;
    const segLength = (bytes[offset + 2] << 8) | bytes[offset + 3];

    // SOF markers: FFC0-FFCE (except FFD0-FFD7).
    // DHT (FFC4), JPG (FFC8) and DAC (FFCC) lie in the same range but are no frame headers; a DHT often comes first.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      // SOF: length, precision(1), height(2), width(2), ...
      if (offset + 2 + segLength <= bytes.length) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];

        if (width === 0 || height === 0) {
          errors.push(`JPEG has zero dimension: ${width}x${height}.`);
          return { ok: false, errors };
        }

        return {
          ok: true,
          info: {
            mime_type: "image/jpeg",
            width,
            height,
            byte_size: bytes.length,
          },
          errors: [],
        };
      }
      break;
    }

    offset += 2 + segLength;
  }

  errors.push("JPEG file missing SOF frame header; dimensions unavailable.");
  return { ok: false, errors };
}

/** The most frames a GIF may hold. */
export const MAX_GIF_FRAMES = 1_000;

/** The application blocks that say how often a GIF plays. */
export const GIF_LOOP_BLOCKS: ReadonlySet<string> = new Set(["NETSCAPE2.0", "ANIMEXTS1.0"]);

/** What a GIF holds, from its blocks only: no pixel is decoded. Mirrors `gif.rs` in the Rust core. */
export interface GifInfo {
  width: number;
  height: number;
  frames: number;
  /** `null`: no loop block. `0`: forever. Any other number: that many times again after the first. */
  loop_count: number | null;
  /** The sum of the frame delays in milliseconds; a delay of 0 or 10 ms counts as 100 ms, as browsers do. */
  duration_ms: number;
}

/**
 * Walk a GIF's blocks and say what it holds, or null when it is damaged: every length is checked
 * against the end of the bytes, so a cut or hostile file errors and never loops forever.
 */
export function gifInfo(bytes: Uint8Array): GifInfo | null {
  return readGif(bytes);
}

/** End time of each complete frame. A corrupt tail plays only the readable prefix, once. */
export function gifPlayback(bytes: Uint8Array): { ends: number[]; loopCount: number | null } | null {
  const ends: number[] = [];
  const info = readGif(bytes, (end) => ends.push(end));
  return ends.length > 1 && ends.length <= MAX_GIF_FRAMES ? { ends, loopCount: info?.loop_count ?? null } : null;
}

function readGif(bytes: Uint8Array, onFrame?: (end: number) => void): GifInfo | null {
  if (bytes.length < 13) return null;
  const header = new TextDecoder().decode(bytes.subarray(0, 6));
  if (header !== "GIF87a" && header !== "GIF89a") return null;
  const u16 = (at: number): number => bytes[at]! | (bytes[at + 1]! << 8);
  const width = u16(6);
  const height = u16(8);
  if (width === 0 || height === 0) return null;
  let at = 13;
  if (bytes[10]! & 0x80) {
    const table = 3 * 2 ** ((bytes[10]! & 0x07) + 1);
    if (at + table > bytes.length) return null;
    at += table;
  }
  let frames = 0;
  let duration = 0;
  let loopCount: number | null = null;
  let pendingDelay: number | null = null;
  const subBlocks = (): boolean => {
    for (;;) {
      if (at >= bytes.length) return false;
      const size = bytes[at]!;
      at += 1;
      if (size === 0) return true;
      if (at + size > bytes.length) return false;
      at += size;
    }
  };
  while (at < bytes.length) {
    const introducer = bytes[at]!;
    at += 1;
    if (introducer === 0x3b) return frames > 0 ? { width, height, frames, loop_count: loopCount, duration_ms: duration } : null;
    if (introducer === 0x21) {
      if (at >= bytes.length) return null;
      const label = bytes[at]!;
      at += 1;
      if (label === 0xf9) {
        if (at + 6 > bytes.length || bytes[at] !== 4 || bytes[at + 5] !== 0) return null;
        pendingDelay = u16(at + 2);
        at += 6;
      } else if (label === 0xff) {
        if (at >= bytes.length || bytes[at] !== 11 || at + 12 > bytes.length) return null;
        const id = new TextDecoder().decode(bytes.subarray(at + 1, at + 12));
        at += 12;
        if (GIF_LOOP_BLOCKS.has(id)) {
          if (at >= bytes.length) return null;
          if (bytes[at] === 3 && at + 4 <= bytes.length && bytes[at + 1] === 1) loopCount = u16(at + 2);
        }
        if (!subBlocks()) return null;
      } else if (!subBlocks()) return null;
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
      at += 1; // LZW minimum code size.
      if (!subBlocks()) return null;
      frames += 1;
      duration += pendingDelay === null || pendingDelay <= 1 ? 100 : pendingDelay * 10;
      onFrame?.(duration);
      if (frames > MAX_GIF_FRAMES) return null;
      pendingDelay = null;
    } else return null;
  }
  // A clean end right after a whole frame is as good as a trailer.
  return frames > 0 ? { width, height, frames, loop_count: loopCount, duration_ms: duration } : null;
}

/** Whether a text is an SVG drawing: a declaration, comments and a document type may stand before the drawing. */
export function isSvgText(text: string): boolean {
  const space = /[\ufeff\s]*/y;
  for (let at = 0; ; ) {
    space.lastIndex = at;
    space.test(text);
    at = space.lastIndex;
    const other = NO_ELEMENT.find(([start]) => start !== "<![CDATA[" && text.startsWith(start, at));
    let end = -1;
    if (other) {
      const found = text.indexOf(other[1], at + other[0].length);
      if (found >= 0) end = found + other[1].length;
    } else if (/^<!doctype/i.test(text.slice(at, at + 9))) end = doctypeEnd(text, at);
    else return /^<(?:[\w.-]+:)?svg[\s>/]/i.test(text.slice(at, at + 64));
    if (end < 0) return false;
    at = end;
  }
}

/** Parts of an XML file that are no elements: a comment, plain text and an instruction such as `<?xml … ?>`. */
const NO_ELEMENT = [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"]] as const;

/**
 * Very light SVG XML sanity check without a DOM parser. Drawing programs write a declaration and comments before the
 * root, and elements of their own with a prefix (`<rdf:RDF>`) inside it. The file is read once, from start to end.
 */
export function validateSvgXml(input: string): boolean {
  if (typeof input !== "string" || !input.trim().startsWith("<")) return false;
  const stack: string[] = [];
  let root = false;
  for (let at = input.indexOf("<"); at >= 0; at = input.indexOf("<", at)) {
    const other = NO_ELEMENT.find(([start]) => input.startsWith(start, at));
    if (other) {
      const end = input.indexOf(other[1], at + other[0].length);
      if (end < 0) return false;
      at = end + other[1].length;
      continue;
    }
    const end = /^<!doctype/i.test(input.slice(at, at + 9)) ? doctypeEnd(input, at) : tagEnd(input, at);
    if (end < 0) return false;
    const tag = input.slice(at, end);
    at = end;
    if (tag[1] === "!") continue;
    const name = /^<\/?([^\s/>]+)/.exec(tag)?.[1]?.toLowerCase();
    if (!name) return false;
    if (tag[1] === "/") {
      if (stack.pop() !== name) return false;
      continue;
    }
    if (!root && name !== "svg") return false;
    root = true;
    if (!tag.endsWith("/>")) stack.push(name);
  }
  return root && stack.length === 0;
}

/** Where the tag that starts at `from` ends: a `>` inside quotes is part of a value. -1 when it does not end. */
function tagEnd(text: string, from: number): number {
  let quote = "";
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at]!;
    if (quote) {
      if (sign === quote) quote = "";
    } else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === ">") return at + 1;
  }
  return -1;
}
