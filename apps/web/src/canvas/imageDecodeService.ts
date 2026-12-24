// PF22: large image layers decode off the main thread through the bounded queue from
// `@layouthero/renderer`. A thumbnail is shown first, then the view-sized (or original) bitmap.
// Decoded bitmaps live in a byte-capped LRU and are closed when evicted, cancelled or released.
import {
  ImageDecodeQueue,
  probeImageSize,
  targetForView,
  type DecodedBitmap,
  type DecodeWork,
  type ImageSize,
  type ReleasableBitmap,
} from "@layouthero/renderer";

/** Decodes running at once. Two keeps the browser's decode threads busy without a burst of RAM. */
export const IMAGE_DECODE_PARALLEL = 2;
/** Longest edge of the first-paint thumbnail, in canvas px. */
export const IMAGE_THUMBNAIL_EDGE = 256;
/** An image whose longest source edge is at most this decodes through the plain `<img>` path. */
export const IMAGE_QUEUE_MIN_EDGE = 1024;
/** Decoded bitmaps kept at once (width x height x 4). Older ones are closed. */
export const IMAGE_DECODE_MAX_BYTES = 96 * 1024 * 1024;
/** Bytes read from the start of a file to learn its pixel size. PNG and WebP have it at the front. */
const PROBE_BYTES = 1024;
/** Read when that is not enough: a JPEG can carry a large EXIF block before its size. */
const PROBE_BYTES_MAX = 256 * 1024;

export type DecodeStage = "preview" | "final";

export interface DecodeEvent {
  type: "decoded" | "dropped" | "failed";
  key: string;
  url: string;
  stage: DecodeStage;
  kind: "thumbnail" | "original";
  width: number;
  height: number;
  atMs: number;
}

export interface ImageSource {
  size: ImageSize;
  /** Opaque data the decoder reads the asset from (the url in the browser). */
  payload(): Promise<unknown>;
}

export interface ImageDecodeServiceOptions {
  maxParallel?: number;
  maxBytes?: number;
  /** Test seam. The product decodes with `createImageBitmap`. */
  decode?: (work: DecodeWork) => Promise<DecodedBitmap>;
  now?: () => number;
}

interface CacheEntry {
  bitmap: ReleasableBitmap;
  bytes: number;
  url: string;
  kind: "thumbnail" | "original";
  stage: DecodeStage;
}

interface Inflight {
  owners: Set<string>;
  url: string;
  promise: Promise<ReleasableBitmap | null>;
}

export interface ImageDecodeServiceStats {
  cachedEntries: number;
  cachedBytes: number;
  maxBytes: number;
  inflight: number;
  evicted: number;
  queue: ImageDecodeQueue["stats"];
}

/** Pixels the worker read back with a bitmap. They go with the bitmap when it is let go. */
const decodedPixels = new WeakMap<object, Uint8Array>();

/** The RGBA of a bitmap the worker decoded, once: the caller hands it to the engine. */
export function takeDecodedPixels(image: object): Uint8Array | null {
  const pixels = decodedPixels.get(image) ?? null;
  decodedPixels.delete(image);
  return pixels;
}

interface WorkerReply {
  id: number;
  bitmap?: ImageBitmap;
  pixels?: ArrayBuffer;
  width?: number;
  height?: number;
  error?: string;
}

/** Straight-alpha RGBA of an image at its own size, as the browser shows it (EXIF turn applied). */
export interface WholePixels {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/** One decode worker: URL parse, base64 decode and pixel decode all stay off the main thread. */
class DecodeWorkerClient {
  private worker: Worker | null = null;
  private broken = false;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void }>();
  /** Images the worker holds. A data url is megabytes and every post copies it, so it goes over once. */
  private readonly sent = new Set<number>();

  available(): boolean {
    if (this.broken || typeof Worker === "undefined") return false;
    if (this.worker) return true;
    try {
      const worker = new Worker(new URL("./imageDecode.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        const waiter = this.pending.get(event.data.id);
        if (!waiter) {
          event.data.bitmap?.close();
          return;
        }
        this.pending.delete(event.data.id);
        const { bitmap, pixels } = event.data;
        if (bitmap && pixels) decodedPixels.set(bitmap, new Uint8Array(pixels));
        if (bitmap || pixels) waiter.resolve(event.data);
        else waiter.reject(new Error(event.data.error ?? "decode failed"));
      };
      worker.onerror = () => {
        this.broken = true;
        this.worker = null;
        this.sent.clear();
        for (const waiter of this.pending.values()) waiter.reject(new Error("decode worker failed"));
        this.pending.clear();
      };
      this.worker = worker;
      return true;
    } catch {
      this.broken = true;
      return false;
    }
  }

  decode(url: string, resize: { width: number; height: number } | null): Promise<ImageBitmap> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const image = urlId(url);
      const first = !this.sent.has(image);
      this.sent.add(image);
      this.pending.set(id, {
        resolve: (reply) => resolve(reply.bitmap!),
        reject: (error) => {
          this.sent.delete(image); // a retry sends the image again
          reject(error);
        },
      });
      this.worker!.postMessage({ type: "decode", id, image, ...(first ? { url } : {}), resize });
    });
  }

  pixels(url: string): Promise<WholePixels> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, {
        resolve: ({ width, height, pixels }) => resolve({ width: width!, height: height!, pixels: new Uint8Array(pixels!) }),
        reject,
      });
      this.worker!.postMessage({ type: "pixels", id, url });
    });
  }

  drop(images: readonly number[]): void {
    const held = images.filter((image) => this.sent.delete(image));
    if (held.length > 0) this.worker?.postMessage({ type: "drop", images: held });
  }
}

const decodeWorker = new DecodeWorkerClient();

/**
 * The pixels of a small image at its own size, read and decoded in the worker. Null when that did
 * not work (no worker, a damaged file): the caller's `<img>` path then decides what the file is.
 */
export function decodeWholePixels(url: string): Promise<WholePixels | null> {
  if (!decodeWorker.available()) return Promise.resolve(null);
  return decodeWorker.pixels(url).catch(() => null);
}

/** `payload` is the asset url. */
export function browserDecode(work: DecodeWork): Promise<DecodedBitmap> {
  const url = work.payload as string;
  const resize = work.kind === "thumbnail" ? { width: work.targetWidth, height: work.targetHeight } : null;
  const decoded = decodeWorker.available()
    ? decodeWorker.decode(url, resize)
    : // No Worker: same decode on the main thread (the createImageBitmap decode itself is still off-thread).
      fetch(url)
        .then((response) => response.blob())
        .then((blob) =>
          createImageBitmap(
            blob,
            resize ? { resizeWidth: resize.width, resizeHeight: resize.height, resizeQuality: "medium" } : {},
          ),
        );
  return decoded.then((bitmap) => ({
    id: work.id,
    sourceWidth: work.sourceSize?.width ?? bitmap.width,
    sourceHeight: work.sourceSize?.height ?? bitmap.height,
    width: bitmap.width,
    height: bitmap.height,
    kind: work.kind,
    pixels: new Uint8Array(0),
    bitmap,
  }));
}

export class ImageDecodeService {
  readonly queue: ImageDecodeQueue;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();
  private cachedBytes = 0;
  private evicted = 0;
  private readonly inflight = new Map<string, Inflight>();
  private readonly listeners = new Set<(event: DecodeEvent) => void>();
  private readonly redraw = new Set<() => void>();
  private readonly failed = new Set<string>();

  constructor(options: ImageDecodeServiceOptions = {}) {
    this.queue = new ImageDecodeQueue(options.maxParallel ?? IMAGE_DECODE_PARALLEL, options.decode ?? browserDecode);
    this.maxBytes = options.maxBytes ?? IMAGE_DECODE_MAX_BYTES;
    this.now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  }

  /** Called when a decode finished after the paint that asked for it. */
  onReady(listener: () => void): () => void {
    this.redraw.add(listener);
    return () => {
      this.redraw.delete(listener);
    };
  }

  subscribe(listener: (event: DecodeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: Omit<DecodeEvent, "atMs">): void {
    const full = { ...event, atMs: this.now() };
    for (const listener of [...this.listeners]) listener(full);
  }

  /** The cached bitmap for this url at this stage target, or null. Marks it recently used. */
  peek(url: string, width: number, height: number): ReleasableBitmap | null {
    const key = cacheKey(url, width, height);
    const entry = this.cache.get(key);
    if (!entry) return null;
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.bitmap;
  }

  /** Best bitmap now: the view-sized one, else any cached thumbnail of this url. */
  best(url: string, size: ImageSize, viewEdgePx: number): { bitmap: ReleasableBitmap; final: boolean } | null {
    const finalTarget = targetForView(size, viewEdgePx, 1);
    const final = this.peek(url, finalTarget.width, finalTarget.height);
    if (final) return { bitmap: final, final: true };
    const preview = this.previewTarget(size);
    const thumb = preview ? this.peek(url, preview.width, preview.height) : null;
    return thumb ? { bitmap: thumb, final: false } : null;
  }

  /** The thumbnail target, or null when the source is already about that small. */
  previewTarget(size: ImageSize): { width: number; height: number } | null {
    const edge = Math.max(size.width, size.height);
    if (edge <= IMAGE_THUMBNAIL_EDGE * 2) return null;
    const target = targetForView(size, IMAGE_THUMBNAIL_EDGE);
    return target.kind === "thumbnail" ? { width: target.width, height: target.height } : null;
  }

  /**
   * Ask for a decode on behalf of `owner` (a layer in a canvas). Identical requests from other
   * owners share one decode; the decode is cancelled only when no owner wants it any more.
   */
  request(
    owner: string,
    url: string,
    source: ImageSource,
    size: ImageSize,
    stage: DecodeStage,
    viewEdgePx: number,
  ): Promise<ReleasableBitmap | null> {
    const preview = stage === "preview" ? this.previewTarget(size) : null;
    const target = preview ?? targetForView(size, viewEdgePx, 1);
    const key = cacheKey(url, target.width, target.height);
    if (this.failed.has(url)) return Promise.resolve(null);
    const cached = this.peek(url, target.width, target.height);
    if (cached) return Promise.resolve(cached);
    const running = this.inflight.get(key);
    if (running) {
      running.owners.add(owner);
      return running.promise;
    }
    const entry: Inflight = { owners: new Set([owner]), url, promise: Promise.resolve(null) };
    this.inflight.set(key, entry);
    entry.promise = (async () => {
      try {
        const payload = await source.payload();
        if (this.inflight.get(key) !== entry) return null;
        const decodeEdge = preview ? IMAGE_THUMBNAIL_EDGE : viewEdgePx;
        const decoded = await this.queue.enqueue({
          id: key,
          bytes: new Uint8Array(0),
          viewEdgePx: decodeEdge,
          thumbnailRatio: preview ? 2 : 1,
          sourceSize: size,
          payload,
        });
        if (!decoded?.bitmap) {
          this.emit({ type: "dropped", key, url, stage, kind: "thumbnail", width: target.width, height: target.height });
          return null;
        }
        if (this.inflight.get(key) !== entry) {
          decoded.bitmap.close?.();
          return null;
        }
        this.store(key, url, decoded, stage);
        this.emit({ type: "decoded", key, url, stage, kind: decoded.kind, width: decoded.width, height: decoded.height });
        return decoded.bitmap;
      } catch {
        this.failed.add(url);
        this.emit({ type: "failed", key, url, stage, kind: "thumbnail", width: target.width, height: target.height });
        return null;
      } finally {
        if (this.inflight.get(key) === entry) this.inflight.delete(key);
      }
    })();
    void entry.promise.then((bitmap) => {
      if (bitmap || this.failed.has(url)) for (const listener of [...this.redraw]) listener();
    });
    return entry.promise;
  }

  private store(key: string, url: string, decoded: DecodedBitmap, stage: DecodeStage): void {
    const bitmap = decoded.bitmap!;
    const bytes = decoded.width * decoded.height * 4;
    const previous = this.cache.get(key);
    if (previous) {
      this.cache.delete(key);
      this.cachedBytes -= previous.bytes;
      if (previous.bitmap !== bitmap) previous.bitmap.close?.();
    }
    this.cache.set(key, { bitmap, bytes, url, kind: decoded.kind, stage });
    this.cachedBytes += bytes;
    // Evict the least recently used entries, never the one just stored.
    for (const [oldKey, old] of this.cache) {
      if (this.cachedBytes <= this.maxBytes || oldKey === key) break;
      this.cache.delete(oldKey);
      this.cachedBytes -= old.bytes;
      old.bitmap.close?.();
      this.evicted += 1;
    }
  }

  /** True when a decode of this url failed (and was not retried since). */
  hasFailed(url: string): boolean {
    return this.failed.has(url);
  }

  forgetFailure(url: string): void {
    this.failed.delete(url);
  }

  /** The owner no longer needs its pending decodes (the layer left the viewport or was removed). */
  release(owner: string): void {
    for (const [key, entry] of [...this.inflight]) {
      if (!entry.owners.delete(owner)) continue;
      if (entry.owners.size === 0) {
        this.inflight.delete(key);
        this.queue.cancel(key);
      }
    }
  }

  /** Keep only the pending decodes of the owners in `wanted` (and that share this `prefix`). */
  reconcile(prefix: string, wanted: ReadonlySet<string>): void {
    const owners = new Set<string>();
    for (const entry of this.inflight.values()) for (const owner of entry.owners) owners.add(owner);
    for (const owner of owners) {
      if (owner.startsWith(prefix) && !wanted.has(owner)) this.release(owner);
    }
  }

  /** Cancel everything pending for the urls and close their bitmaps (document or viewport closed). */
  dropUrls(urls: readonly string[]): number {
    const set = new Set(urls);
    let dropped = 0;
    for (const url of set) this.failed.delete(url);
    forgetUrls(set);
    for (const [key, entry] of [...this.inflight]) {
      if (!set.has(entry.url)) continue;
      this.inflight.delete(key);
      this.queue.cancel(key);
    }
    for (const [key, entry] of [...this.cache]) {
      if (!set.has(entry.url)) continue;
      this.cache.delete(key);
      this.cachedBytes -= entry.bytes;
      entry.bitmap.close?.();
      dropped += 1;
    }
    return dropped;
  }

  clear(): void {
    for (const key of [...this.inflight.keys()]) this.queue.cancel(key);
    this.inflight.clear();
    for (const entry of this.cache.values()) entry.bitmap.close?.();
    this.cache.clear();
    this.cachedBytes = 0;
    this.failed.clear();
  }

  stats(): ImageDecodeServiceStats {
    return {
      cachedEntries: this.cache.size,
      cachedBytes: this.cachedBytes,
      maxBytes: this.maxBytes,
      inflight: this.inflight.size,
      evicted: this.evicted,
      queue: { ...this.queue.stats },
    };
  }
}

// Asset urls are data urls of megabytes. They are never concatenated into keys (that copies and
// re-hashes the whole string on every lookup); each url gets a small id instead.
const urlIds = new Map<string, number>();
let nextUrlId = 1;
function urlId(url: string): number {
  let id = urlIds.get(url);
  if (id === undefined) {
    id = nextUrlId++;
    urlIds.set(url, id);
  }
  return id;
}
function cacheKey(url: string, width: number, height: number): string {
  return `${urlId(url)}|${width}x${height}`;
}
/** Let go of the url texts here and of the image files in the worker. */
function forgetUrls(urls: Iterable<string>): void {
  const ids: number[] = [];
  for (const url of urls) {
    const id = urlIds.get(url);
    if (id === undefined) continue;
    urlIds.delete(url);
    ids.push(id);
  }
  decodeWorker.drop(ids);
}

// ---------------------------------------------------------------------------------------------
// Source probing: learn the pixel size without decoding.

const sources = new Map<string, ImageSource | null>();

function base64Prefix(url: string, comma: number, wanted: number): Uint8Array | null {
  const chars = Math.min(url.length - comma - 1, Math.ceil((wanted * 4) / 3) + 3);
  const aligned = chars - (chars % 4);
  try {
    const binary = atob(url.slice(comma + 1, comma + 1 + aligned));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function probeBytes(first: Uint8Array | null, read: (wanted: number) => Uint8Array | null): ImageSize | null {
  if (!first) return null;
  const size = probeImageSize(first);
  if (size || first[0] !== 0xff || first[1] !== 0xd8) return size;
  const more = read(PROBE_BYTES_MAX);
  return more ? probeImageSize(more) : null;
}

/**
 * Pixel size of a PNG/JPEG/WebP asset url, or null when it is another format or the browser has no
 * `createImageBitmap` (the caller then keeps the plain `<img>` path). Data urls are probed from
 * their first bytes synchronously; blob urls are read locally once. Network urls always keep the
 * `<img>` path, so a probe never costs an extra request.
 */
export async function probeImageSource(url: string): Promise<ImageSource | null> {
  if (typeof createImageBitmap !== "function" || typeof fetch !== "function") return null;
  if (sources.has(url)) return sources.get(url) ?? null;
  // A paint asks for every layer in one task, so only a file whose first bytes do not say reads on.
  let size: ImageSize | null = null;
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    if (comma > 0 && url.slice(0, comma).endsWith(";base64")) {
      size = probeBytes(base64Prefix(url, comma, PROBE_BYTES), (wanted) => base64Prefix(url, comma, wanted));
    }
  } else if (url.startsWith("blob:")) {
    try {
      size = probeImageSize(new Uint8Array(await (await (await fetch(url)).blob()).slice(0, PROBE_BYTES_MAX).arrayBuffer()));
    } catch {
      size = null;
    }
  }
  const source: ImageSource | null = size ? { size, payload: async () => url } : null;
  sources.set(url, source);
  return source;
}

export function forgetImageSources(urls: readonly string[]): void {
  for (const url of urls) sources.delete(url);
}

export function clearImageSources(): void {
  sources.clear();
}

let shared: ImageDecodeService | null = null;
let mode: "queue" | "legacy" = "queue";

export function getImageDecodeService(): ImageDecodeService {
  shared ??= new ImageDecodeService();
  return shared;
}

/** Test seam: swap the shared service (or reset with null). */
export function setImageDecodeServiceForTests(service: ImageDecodeService | null): void {
  shared?.clear();
  shared = service;
}

/** `legacy` keeps every layer on the plain `<img>` path. Used by tests and the before/after measurement. */
export function setImageDecodeMode(next: "queue" | "legacy"): void {
  mode = next;
}

export function imageDecodeMode(): "queue" | "legacy" {
  return mode;
}
