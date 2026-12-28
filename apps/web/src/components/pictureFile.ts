/**
 * A picture from the computer, in a form the project can keep. The project format knows PNG, JPEG and SVG. Any other
 * picture the browser can open is drawn once and kept as PNG, or as JPEG when an opaque picture would be too large
 * for the project. A photo the camera marked as turned is kept upright: the engine and the exports read pixels.
 */
import { MAX_ASSET_BYTES, gifInfo, type GifInfo } from "@layouthero/core";

/** What a file dialog offers as a picture. A file the browser cannot open may be chosen too: a sentence says what to do. */
export const PICTURE_ACCEPT = ".svg,.png,.jpg,.jpeg,.webp,.avif,.gif,.bmp,.heic,.heif,.tif,.tiff";

export type PictureFormat = "PNG" | "JPEG" | "WebP" | "GIF" | "AVIF" | "HEIC" | "BMP" | "TIFF";

const TYPES: Record<PictureFormat, string> = {
  PNG: "image/png",
  JPEG: "image/jpeg",
  WebP: "image/webp",
  GIF: "image/gif",
  AVIF: "image/avif",
  HEIC: "image/heic",
  BMP: "image/bmp",
  TIFF: "image/tiff",
};

/** A larger file is not even opened. */
const MAX_SOURCE_BYTES = 100 * 1024 * 1024;
/** The longest side of a picture that has to be made smaller to fit in the project. */
const SMALLER_EDGE = 4096;
const JPEG_QUALITY = 0.92;

/** What the file is, by its first bytes: names are often wrong (a WebP saved as .jpg). */
export function pictureFormatOf(data: Uint8Array): PictureFormat | null {
  const word = (at: number) => String.fromCharCode(...data.subarray(at, at + 4));
  if (data[0] === 0x89 && word(0).slice(1) === "PNG") return "PNG";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "JPEG";
  if (word(0) === "RIFF" && word(8) === "WEBP") return "WebP";
  if (word(0) === "GIF8") return "GIF";
  if (word(4) === "ftyp") return /^avi[fs]$/.test(word(8)) ? "AVIF" : /^(he|mif|msf)/.test(word(8)) ? "HEIC" : null;
  if (word(0) === "II*\0" || word(0) === "MM\0*") return "TIFF";
  // "BM", the length of the file, then four zero bytes.
  if (word(0).startsWith("BM") && word(6) === "\0\0\0\0") return "BMP";
  return null;
}

/** The turn a camera wrote into a JPEG (EXIF tag 0x0112): 1 is upright. */
export function jpegOrientation(data: Uint8Array): number {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 2;
  while (at + 4 <= view.byteLength && view.getUint8(at) === 0xff) {
    const marker = view.getUint8(at + 1);
    if (marker === 0xda || marker === 0xd9) return 1;
    const end = Math.min(at + 2 + view.getUint16(at + 2), view.byteLength);
    if (marker === 0xe1 && at + 18 <= end && view.getUint32(at + 4) === 0x45786966) {
      const start = at + 10;
      const little = view.getUint16(start) === 0x4949;
      const first = start + view.getUint32(start + 4, little);
      if (first + 2 > end) return 1;
      const count = view.getUint16(first, little);
      for (let entry = first + 2; entry + 12 <= Math.min(end, first + 2 + count * 12); entry += 12) {
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
      }
      return 1;
    }
    at = end;
  }
  return 1;
}

/** More than one picture in the file: only the first can be a layer. */
export function isAnimated(format: PictureFormat, data: Uint8Array): boolean {
  if (format === "WebP") return String.fromCharCode(...data.subarray(12, 16)) === "VP8X" && (data[20]! & 0x02) !== 0;
  if (format !== "GIF") return false;
  const info = gifInfo(data);
  return info !== null && info.frames > 1;
}

/** Why a moving GIF is kept as its first frame instead of as a GIF, or null when it is kept as a GIF. */
export function gifStillReason(data: Uint8Array): "too-large" | "too-many-frames" | null {
  if (data.length > MAX_ASSET_BYTES) return "too-large";
  const info = gifInfo(data);
  if (info && info.frames > 1 && info.frames > 1000) return "too-many-frames";
  // gifInfo returns null past 1,000 frames; count blocks only to tell that apart from damage.
  if (!info && data.length >= 6 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
    let frames = 0;
    for (let at = 0; at + 8 < data.length && frames <= 1000; at += 1) {
      if (data[at] === 0x21 && data[at + 1] === 0xf9 && data[at + 2] === 0x04 && data[at + 7] === 0) frames += 1;
    }
    if (frames > 1000) return "too-many-frames";
  }
  return null;
}

export interface KeptPicture {
  data: Uint8Array;
  kind: "png" | "jpeg" | "gif";
  /** What the file on the computer was. */
  from: PictureFormat;
  /** The pixels were drawn again: another format, a turned photo or a smaller file. */
  redrawn: boolean;
  animated: boolean;
  /** Set when the picture has fewer pixels than the file. */
  smaller: { width: number; height: number } | null;
  /** What a kept GIF holds, from its blocks only. */
  gif?: GifInfo;
  /** Why a moving GIF was drawn as its first frame instead of being kept as a GIF. */
  still?: { reason: "too-large" | "too-many-frames" };
}

export type PictureResult = { ok: true; picture: KeptPicture } | { ok: false; reason: "too-large" | "unreadable"; from: PictureFormat };

/** `null` when the file is not a picture this module knows. */
export async function pictureToKeep(data: Uint8Array): Promise<PictureResult | null> {
  const from = pictureFormatOf(data);
  if (from === null) return null;
  const plain = from === "PNG" || from === "JPEG";
  const fits = data.length <= MAX_ASSET_BYTES;
  if (plain && fits && (from === "PNG" || jpegOrientation(data) === 1)) {
    return { ok: true, picture: { data, kind: from === "PNG" ? "png" : "jpeg", from, redrawn: false, animated: false, smaller: null } };
  }
  if (from === "GIF" && fits) {
    const info = gifInfo(data);
    if (info && info.frames >= 2) return { ok: true, picture: { data, kind: "gif", from, redrawn: false, animated: true, smaller: null, gif: info } };
  }
  const still = from === "GIF" ? gifStillReason(data) : null;
  if (data.length > MAX_SOURCE_BYTES) return { ok: false, reason: "too-large", from };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([data.slice()], { type: TYPES[from] }), { imageOrientation: "from-image" });
  } catch {
    // A damaged photo stays as it is, so the checks of the import can say what is wrong with it.
    if (plain && fits) return { ok: true, picture: { data, kind: from === "PNG" ? "png" : "jpeg", from, redrawn: false, animated: false, smaller: null } };
    return { ok: false, reason: plain ? "too-large" : "unreadable", from };
  }
  try {
    const drawn = await smallestThatFits(bitmap, from);
    if (!drawn) return { ok: false, reason: "too-large", from };
    return { ok: true, picture: { ...drawn, from, redrawn: true, animated: isAnimated(from, data), ...(still ? { still: { reason: still } } : {}) } };
  } finally {
    bitmap.close();
  }
}

/** Whole pixels first, without loss where that fits; fewer pixels only when nothing else does. */
async function smallestThatFits(bitmap: ImageBitmap, from: PictureFormat): Promise<Pick<KeptPicture, "data" | "kind" | "smaller"> | null> {
  const edge = Math.max(bitmap.width, bitmap.height);
  for (const scale of edge > SMALLER_EDGE ? [1, SMALLER_EDGE / edge] : [1]) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const smaller = scale === 1 ? null : { width: canvas.width, height: canvas.height };
    // A photo is already without its finest detail: as PNG it would only be many times larger.
    for (const kind of from === "JPEG" ? (["jpeg"] as const) : (["png", "jpeg"] as const)) {
      if (kind === "jpeg" && from !== "JPEG" && hasTransparency(context, canvas)) continue;
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, TYPES[kind === "png" ? "PNG" : "JPEG"], JPEG_QUALITY));
      if (blob && blob.size <= MAX_ASSET_BYTES) return { data: new Uint8Array(await blob.arrayBuffer()), kind, smaller };
    }
  }
  return null;
}

function hasTransparency(context: CanvasRenderingContext2D, { width, height }: HTMLCanvasElement): boolean {
  // In strips: a large picture as one array would need hundreds of megabytes.
  for (let top = 0; top < height; top += 256) {
    const { data } = context.getImageData(0, top, width, Math.min(256, height - top));
    for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return true;
  }
  return false;
}
