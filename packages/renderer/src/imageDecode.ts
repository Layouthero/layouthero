/**
 * PF22 — bounded image decode.
 *
 * At most `maxParallel` decodes run at once. A view smaller than half the
 * source's long edge receives a thumbnail buffer. Export always asks for the
 * original pixel size. Cancelling a job frees its slot and drops a result that
 * arrives afterwards.
 */

export interface ImageSize {
  width: number;
  height: number;
}

/** A browser bitmap (`ImageBitmap`) the owner must `close()` when it is no longer drawn. */
export interface ReleasableBitmap {
  width: number;
  height: number;
  close?: () => void;
}

export interface DecodedBitmap {
  id: string;
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  height: number;
  kind: "thumbnail" | "original";
  /** RGBA bytes. Empty when the decoder returned a `bitmap` instead (the product canvas path). */
  pixels: Uint8Array;
  /** Set by a browser decoder (`createImageBitmap`); the queue closes it when it drops a late result. */
  bitmap?: ReleasableBitmap;
}

export interface DecodeRequest {
  id: string;
  bytes: Uint8Array;
  /** Longest edge of the view, in CSS pixels. Export ignores this. */
  viewEdgePx: number;
  /**
   * Source pixel size when the caller already probed it (any format, see `probeImageSize`).
   * Without it the size is read from the PNG header in `bytes`.
   */
  sourceSize?: ImageSize;
  /**
   * A view smaller than `source edge / thumbnailRatio` gets a thumbnail. Default 2 (a view needs
   * about half the pixels). The product uses 1 for the final bitmap: decode at the view size
   * whenever it is smaller than the source, the original only when the view needs every pixel.
   */
  thumbnailRatio?: number;
  /** Opaque data for the decoder (the product passes the asset `Blob`). */
  payload?: unknown;
}

export interface DecodeWork extends DecodeRequest {
  targetWidth: number;
  targetHeight: number;
  kind: "thumbnail" | "original";
}

export interface DecodeStats {
  started: number;
  completed: number;
  droppedLate: number;
  cancelled: number;
  peakParallel: number;
  thumbnail: number;
  original: number;
  failed: number;
}

type Decoder = (work: DecodeWork) => Promise<DecodedBitmap>;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

export function readPngSize(bytes: Uint8Array): ImageSize {
  if (bytes.length < 24) {
    throw new Error("PNG is shorter than an IHDR.");
  }
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) {
      throw new Error("Not a PNG.");
    }
  }
  const type = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (type !== "IHDR") {
    throw new Error("PNG is missing IHDR.");
  }
  const width = readU32(bytes, 16);
  const height = readU32(bytes, 20);
  if (width < 1 || height < 1) {
    throw new Error("PNG IHDR has an empty size.");
  }
  return { width, height };
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) << 24) |
    ((bytes[offset + 1] ?? 0) << 16) |
    ((bytes[offset + 2] ?? 0) << 8) |
    (bytes[offset + 3] ?? 0)
  ) >>> 0;
}

/** Minimal PNG header with a real IHDR size. The IDAT is intentionally absent. */
export function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set(PNG_SIGNATURE, 0);
  bytes[8] = 0;
  bytes[9] = 0;
  bytes[10] = 0;
  bytes[11] = 13;
  bytes[12] = 73;
  bytes[13] = 72;
  bytes[14] = 68;
  bytes[15] = 82;
  bytes[16] = (width >>> 24) & 255;
  bytes[17] = (width >>> 16) & 255;
  bytes[18] = (width >>> 8) & 255;
  bytes[19] = width & 255;
  bytes[20] = (height >>> 24) & 255;
  bytes[21] = (height >>> 16) & 255;
  bytes[22] = (height >>> 8) & 255;
  bytes[23] = height & 255;
  return bytes;
}

/**
 * Pixel size of a PNG, JPEG or WebP from its first bytes (a few hundred KB are enough for a
 * JPEG with a large EXIF block). Returns null for any other format or truncated data; the
 * caller then keeps the plain `<img>` path.
 */
export function probeImageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length >= 24 && PNG_SIGNATURE.every((value, index) => bytes[index] === value)) {
    try {
      return readPngSize(bytes);
    } catch {
      return null;
    }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return probeJpeg(bytes);
  if (
    bytes.length >= 30 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 12) === "WEBP"
  ) {
    return probeWebp(bytes);
  }
  return null;
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  let out = "";
  for (let index = from; index < to; index += 1) out += String.fromCharCode(bytes[index] ?? 0);
  return out;
}

function probeJpeg(bytes: Uint8Array): ImageSize | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    let marker = bytes[offset + 1] ?? 0;
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1] ?? 0;
    }
    offset += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const length = ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (offset + 7 > bytes.length) return null;
      const height = ((bytes[offset + 3] ?? 0) << 8) | (bytes[offset + 4] ?? 0);
      const width = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (length < 2) return null;
    offset += length;
  }
  return null;
}

function probeWebp(bytes: Uint8Array): ImageSize | null {
  const chunk = ascii(bytes, 12, 16);
  const u24 = (at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
  if (chunk === "VP8X") return { width: u24(24) + 1, height: u24(27) + 1 };
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const bits = (bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff;
    const height = ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

export function targetForView(source: ImageSize, viewEdgePx: number, ratio = 2): {
  width: number;
  height: number;
  kind: "thumbnail" | "original";
} {
  const sourceEdge = Math.max(source.width, source.height);
  if (viewEdgePx > 0 && viewEdgePx * ratio < sourceEdge) {
    const scale = viewEdgePx / sourceEdge;
    return {
      width: Math.max(1, Math.round(source.width * scale)),
      height: Math.max(1, Math.round(source.height * scale)),
      kind: "thumbnail",
    };
  }
  return { width: source.width, height: source.height, kind: "original" };
}

export async function decodePngHeaderBitmap(work: DecodeWork): Promise<DecodedBitmap> {
  const source = readPngSize(work.bytes);
  const pixels = new Uint8Array(work.targetWidth * work.targetHeight * 4);
  pixels[0] = work.kind === "thumbnail" ? 2 : 1;
  return {
    id: work.id,
    sourceWidth: source.width,
    sourceHeight: source.height,
    width: work.targetWidth,
    height: work.targetHeight,
    kind: work.kind,
    pixels,
  };
}

export class ImageDecodeQueue {
  readonly stats: DecodeStats = {
    started: 0,
    completed: 0,
    droppedLate: 0,
    cancelled: 0,
    peakParallel: 0,
    thumbnail: 0,
    original: 0,
    failed: 0,
  };

  private running = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly generation = new Map<string, number>();
  private activeNow = 0;
  private readonly maxParallel: number;
  private readonly decode: Decoder;

  constructor(maxParallel: number, decode: Decoder = decodePngHeaderBitmap) {
    if (maxParallel < 1) {
      throw new Error("maxParallel must be at least 1.");
    }
    this.maxParallel = maxParallel;
    this.decode = decode;
  }

  cancel(id: string): void {
    this.generation.set(id, (this.generation.get(id) ?? 0) + 1);
    this.stats.cancelled += 1;
  }

  /** Jobs holding a slot right now. */
  get active(): number {
    return this.activeNow;
  }

  /** Jobs waiting for a slot. */
  get waiting(): number {
    return this.waiters.length;
  }

  enqueue(request: DecodeRequest): Promise<DecodedBitmap | null> {
    return this.run(request, "view");
  }

  /** Full export ignores the small view and decodes the original pixel size. */
  exportOriginal(request: DecodeRequest): Promise<DecodedBitmap | null> {
    return this.run(request, "original");
  }

  private token(id: string): number {
    return this.generation.get(id) ?? 0;
  }

  private async run(request: DecodeRequest, mode: "view" | "original"): Promise<DecodedBitmap | null> {
    const ticket = this.token(request.id);
    await this.acquire();
    if (this.token(request.id) !== ticket) {
      this.stats.droppedLate += 1;
      this.release();
      return null;
    }
    const source = request.sourceSize ?? readPngSize(request.bytes);
    const target = mode === "original"
      ? { width: source.width, height: source.height, kind: "original" as const }
      : targetForView(source, request.viewEdgePx, request.thumbnailRatio);
    this.stats.started += 1;
    this.activeNow += 1;
    this.stats.peakParallel = Math.max(this.stats.peakParallel, this.activeNow);
    try {
      const decoded = await this.decode({
        ...request,
        targetWidth: target.width,
        targetHeight: target.height,
        kind: target.kind,
      });
      if (this.token(request.id) !== ticket) {
        this.stats.droppedLate += 1;
        decoded.bitmap?.close?.();
        return null;
      }
      this.stats.completed += 1;
      if (decoded.kind === "thumbnail") this.stats.thumbnail += 1;
      else this.stats.original += 1;
      return decoded;
    } catch (error) {
      this.stats.failed += 1;
      throw error;
    } finally {
      this.activeNow -= 1;
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.running < this.maxParallel) {
      this.running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiters.push(() => {
        this.running += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.running -= 1;
    const next = this.waiters.shift();
    if (next) next();
  }
}
