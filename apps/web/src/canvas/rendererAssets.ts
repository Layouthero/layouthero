// D06: hand project asset bytes to the Rust renderer so image fills draw real pixels. Pictures made
// outside the canvas (thumbnails, exports, width views) hand over their image layers the same way.
import { EMOJI_FONT, yieldTask, type CjkFont, type Document } from "@layouthero/core";
import { cjkFontsOf } from "@layouthero/export";
import { CJK_FONTS } from "@layouthero/core";
import { cjkAsset, keepFontFile, keptCjkFont, keptEmojiFont, keptFontFile, type RustRenderer } from "@layouthero/renderer";
import { cjkFontOfAsset, cjkFontState, emojiFontState, ensureCjkFont, ensureEmojiFont } from "./emojiFont.ts";
import { imageLayerEdges } from "./assetLayers.ts";
import { documentImageFillAssets } from "./imageFills.ts";

export type RendererAssetStatus = "ready" | "pending" | "undecodable";

export interface RendererAssetEntry {
  status: RendererAssetStatus;
  /** Why the asset cannot be drawn; set when `status` is `undecodable`. */
  reason?: string;
}

export interface RendererAssetSyncResult {
  /** False when the renderer predates image assets; nothing was registered. */
  supported: boolean;
  /** True when this call registered or removed anything, so earlier pixels are stale. */
  changed: boolean;
  /** Status of each requested asset. */
  entries: ReadonlyMap<string, RendererAssetEntry>;
  /** Resolves when async work (SVG rasterisation) finished; null when none is running. */
  settled: Promise<boolean> | null;
}

interface Registered {
  url: string;
  /** Longest edge an SVG was drawn at for image layers; 0 when it is used by fills only. */
  layerEdge: number;
  entry: RendererAssetEntry;
}

const perRenderer = new WeakMap<RustRenderer, Map<string, Registered>>();
/** The project fonts each renderer has. A font stays: the engine draws it only where a document names it. */
const fontsOf = new WeakMap<RustRenderer, Map<string, RendererAssetEntry>>();

/** The files of the project fonts a document lists, and the fonts of the build its texts are drawn with. */
export function documentFontAssets(document: Document): string[] {
  return [
    ...(document.fonts ?? []).map((font) => font.sha256),
    ...(document.script_fonts?.emoji ? [EMOJI_ASSET] : []),
    ...(document.script_fonts?.cjk ? cjkFontsOf(document).map(({ font }) => cjkAsset(font)) : []),
  ];
}

/** Reads the fonts of the build that `document` is drawn with, for a caller that only measures (V5-E03). */
export async function readFetchedFonts(document: Document): Promise<void> {
  await Promise.all(documentFontAssets(document).map((asset) => fetchedAsset(asset)?.ensure()));
}

/** The emoji font of the build is no asset of the project; the list above names it for documents that ask. */
const EMOJI_ASSET = `emoji:${EMOJI_FONT.sha256}`;
/** The fonts of the build each renderer was seen with since they were read: the first sight asks for a new picture. */
const withFetched = new WeakMap<RustRenderer, Set<string>>();

interface FetchedAsset {
  /** The language of the letters in a Japanese or Korean file; none for the emoji. */
  language?: CjkFont["language"];
  kept: boolean;
  failed: boolean;
  ensure: () => Promise<boolean>;
}

/** The font of the build that `asset` names, or null for any other asset. */
export function fetchedAsset(asset: string): FetchedAsset | null {
  if (asset === EMOJI_ASSET) return { kept: keptEmojiFont() !== undefined, failed: emojiFontState() === "failed", ensure: ensureEmojiFont };
  const font = cjkFontOfAsset(asset);
  return font ? { language: font.language, kept: keptCjkFont(font) !== undefined, failed: cjkFontState(font) === "failed", ensure: () => ensureCjkFont(font) } : null;
}

/** Longest edge, in px, an SVG is rasterised to for use as an image fill. */
export const SVG_FILL_EDGE = 2048;

export interface DecodedDataUrl {
  mime: string;
  bytes: Uint8Array;
}

export function decodeDataUrl(url: string): DecodedDataUrl | null {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
  if (!match) return null;
  const [, mime, base64, payload] = match;
  try {
    if (base64) {
      const binary = atob(payload!);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return { mime: mime!, bytes };
    }
    return { mime: mime!, bytes: new TextEncoder().encode(decodeURIComponent(payload!)) };
  } catch {
    return null;
  }
}

/** So many rows of a picture are read in one task: all of 4096 × 4096 at once stops the page for 0.1 s and more. */
const ROWS_AT_ONCE = 512;

/** Bounds of the edge an SVG is drawn at for image layers. */
const SVG_LAYER_EDGES = [512, 4096] as const;

export interface SvgPixels {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/**
 * Rasterise an SVG data URL to straight-alpha RGBA through the browser's own SVG engine: at its own
 * size (at most `SVG_FILL_EDGE`), or with `edge` as its longest edge.
 */
export async function rasterizeSvgDataUrl(url: string, edge?: number): Promise<SvgPixels | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const image = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = url;
  });
  if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
  const longest = Math.max(image.naturalWidth, image.naturalHeight);
  const scale = edge !== undefined ? edge / longest : longest > SVG_FILL_EDGE ? SVG_FILL_EDGE / longest : 1;
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  if (height <= ROWS_AT_ONCE) {
    const data = context.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  }
  // Drawn whole and only read in parts: a part drawn by itself has other edges in Chromium.
  const rgba = new Uint8Array(width * height * 4);
  for (let top = 0; top < height; top += ROWS_AT_ONCE) {
    await yieldTask();
    rgba.set(context.getImageData(0, top, width, Math.min(ROWS_AT_ONCE, height - top)).data, top * width * 4);
  }
  return { width, height, rgba };
}

/** The pictures the engine decodes by itself; one list, so that the page and its workers draw the same ones. */
const readByEngine = (mime: string): boolean => mime === "image/png" || mime === "image/jpeg" || mime === "image/gif";

let drawSvg = rasterizeSvgDataUrl;

/** Only a page has the browser's SVG engine: a worker draws an SVG through this, by asking its page for the pixels. */
export function drawSvgWith(draw: typeof rasterizeSvgDataUrl): void {
  drawSvg = draw;
}

/**
 * Make the renderer's asset registry hold exactly `needed` (a set of SHA-256 asset refs), taking
 * each asset's bytes from `urls` (data URLs of the stored project assets). PNG/JPEG are decoded
 * in Rust at once; SVG is rasterised in the browser and finishes asynchronously (`settled`).
 * An asset that is not in `urls` is simply not registered: fills paint the "missing" placeholder.
 *
 * `layerEdges` is the longest edge, in px, at which image layers show an asset. An SVG gets a second
 * copy of about that size, which only layers use: a fill may repeat the image at its own size.
 *
 * A font of the build that could not be read is left alone, as this runs at every redraw of the canvas;
 * `retryFonts` asks for it once more.
 */
export function syncRendererAssets(
  renderer: RustRenderer,
  urls: Readonly<Record<string, string>>,
  needed: ReadonlySet<string>,
  layerEdges?: ReadonlyMap<string, number>,
  retryFonts = false,
): RendererAssetSyncResult {
  const entries = new Map<string, RendererAssetEntry>();
  if (!renderer.registerAsset || !renderer.registerAssetRgba) {
    return { supported: false, changed: false, entries, settled: null };
  }
  let known = perRenderer.get(renderer);
  if (!known) {
    known = new Map();
    perRenderer.set(renderer, known);
  }
  let changed = false;
  let fonts = fontsOf.get(renderer);
  if (!fonts) {
    fonts = new Map();
    fontsOf.set(renderer, fonts);
  }
  for (const sha of [...known.keys()]) {
    if (needed.has(sha) && urls[sha]) continue;
    known.delete(sha);
    renderer.removeAsset?.(sha);
    renderer.removeAsset?.(`${sha}#view`);
    changed = true;
  }
  const pending: Array<Promise<boolean>> = [];
  let seen = withFetched.get(renderer);
  if (!seen) {
    seen = new Set();
    withFetched.set(renderer, seen);
  }
  for (const asset of needed) {
    const font = fetchedAsset(asset);
    if (!font) continue;
    // The renderer takes a read font by itself (`fontLoader`); here it is read and the picture drawn again.
    if (!font.kept && (retryFonts || !font.failed)) {
      pending.push(font.ensure().then((found) => {
        if (found) seen.add(asset);
        return found;
      }));
    } else if (font.kept && !seen.has(asset)) {
      seen.add(asset);
      changed = true;
    }
  }
  for (const sha of needed) {
    const url = urls[sha];
    if (!url) continue;
    if (url.startsWith("data:font/")) {
      let entry = fonts.get(sha);
      if (!entry) {
        const decoded = decodeDataUrl(url);
        const result = decoded ? renderer.registerAsset(sha, decoded.bytes) : { ok: false as const, error: "unreadable data" };
        if (decoded && result.ok) keepFontFile(sha, decoded.bytes);
        entry = result.ok ? { status: "ready" } : { status: "undecodable", reason: result.error };
        fonts.set(sha, entry);
        changed = true;
      }
      entries.set(sha, entry);
      continue;
    }
    const existing = known.get(sha);
    const shown = layerEdges?.get(sha);
    const layerEdge = shown === undefined ? 0 : Math.min(SVG_LAYER_EDGES[1], Math.max(SVG_LAYER_EDGES[0], Math.ceil(shown * 2)));
    const sharp = !url.startsWith("data:image/svg+xml") || (existing?.layerEdge ?? 0) >= layerEdge;
    if (existing && existing.url === url && sharp) {
      entries.set(sha, existing.entry);
      continue;
    }
    const decoded = decodeDataUrl(url);
    const record: Registered = { url, layerEdge, entry: { status: "undecodable", reason: "unreadable data" } };
    known.set(sha, record);
    changed = true;
    if (!decoded) {
      renderer.removeAsset?.(sha);
    } else if (decoded.mime === "image/svg+xml") {
      record.entry = { status: "pending" };
      // Until the raster is ready the fill paints the missing placeholder.
      renderer.removeAsset?.(sha);
      pending.push(
        Promise.all([drawSvg(url), layerEdge > 0 ? drawSvg(url, layerEdge) : null]).then(([raster, view]) => {
          if (known!.get(sha) !== record) return false;
          if (!raster) {
            record.entry = { status: "undecodable", reason: "SVG could not be rasterised" };
            return true;
          }
          let result: ReturnType<NonNullable<RustRenderer["registerAssetRgba"]>>;
          try {
            result = renderer.registerAssetRgba!(sha, raster.width, raster.height, raster.rgba);
            if (view) renderer.registerAssetRgba!(`${sha}#view`, view.width, view.height, view.rgba);
          } catch {
            // The canvas was closed while the browser drew the SVG: there is no engine left to give it to.
            known!.delete(sha);
            return false;
          }
          record.entry = result.ok
            ? { status: "ready" }
            : { status: "undecodable", reason: result.error };
          return true;
        }),
      );
    } else if (readByEngine(decoded.mime)) {
      const result = renderer.registerAsset(sha, decoded.bytes);
      record.entry = result.ok ? { status: "ready" } : { status: "undecodable", reason: result.error };
    } else {
      renderer.removeAsset?.(sha);
      record.entry = { status: "undecodable", reason: `unsupported type ${decoded.mime}` };
    }
    entries.set(sha, record.entry);
  }
  const settled =
    pending.length === 0 ? null : Promise.all(pending).then((flags) => flags.some(Boolean));
  return { supported: true, changed, entries, settled };
}

/**
 * {@link syncRendererAssets} for every image fill and image layer of `document`, at full quality,
 * for a picture rasterised at `scale`. Await `settled` before the picture.
 */
export function syncDocumentAssets(
  renderer: RustRenderer,
  document: Document,
  urls: Readonly<Record<string, string>>,
  scale = 1,
): RendererAssetSyncResult {
  const edges = new Map([...imageLayerEdges(document)].map(([sha, edge]) => [sha, edge * scale]));
  return syncRendererAssets(renderer, urls, new Set([...documentImageFillAssets(document), ...edges.keys(), ...documentFontAssets(document)]), edges, true);
}

export type WorkerAssetEntry =
  | { kind: "bytes"; sha256: string; bytes: Uint8Array }
  | { kind: "rgba"; sha256: string; width: number; height: number; rgba: Uint8Array };

export type WorkerFontEntry =
  | { type: "font"; sha256: string; bytes: Uint8Array }
  | { type: "emoji-font"; sha256: string; bytes: Uint8Array }
  | { type: "cjk-font"; language: string; weight: number; sha256: string; bytes: Uint8Array };

/** Reads fetched build fonts and project fonts so a worker renderer draws the exact same letters. */
export async function collectWorkerFonts(
  document: Document,
  urls?: Readonly<Record<string, string>>,
): Promise<WorkerFontEntry[]> {
  await readFetchedFonts(document);
  const fonts: WorkerFontEntry[] = [];
  const seen = new Set<string>();
  for (const { sha256 } of document.fonts ?? []) {
    if (seen.has(sha256)) continue;
    const url = urls?.[sha256];
    const decoded = url?.startsWith("data:font/") ? decodeDataUrl(url) : null;
    const bytes = decoded?.bytes ?? keptFontFile(sha256);
    if (!bytes) continue;
    seen.add(sha256);
    // The picture is drawn elsewhere, but this thread measures the delivery with the same files.
    keepFontFile(sha256, bytes);
    fonts.push({ type: "font", sha256, bytes });
  }
  if (document.script_fonts?.emoji) {
    const bytes = keptEmojiFont();
    if (bytes) fonts.push({ type: "emoji-font", sha256: EMOJI_FONT.sha256, bytes });
  }
  if (document.script_fonts?.cjk) {
    for (const font of CJK_FONTS) {
      const bytes = keptCjkFont(font);
      if (bytes) fonts.push({ type: "cjk-font", language: font.language, weight: font.weight, sha256: font.sha256, bytes });
    }
  }
  return fonts;
}

/** Decodes image assets (and rasterises SVGs on the main thread) so a worker renderer draws the same pixels. */
export async function collectWorkerPictureAssets(
  document: Document,
  urls: Readonly<Record<string, string>>,
  scale = 1,
): Promise<WorkerAssetEntry[]> {
  const edges = new Map([...imageLayerEdges(document)].map(([sha, edge]) => [sha, edge * scale]));
  const needed = new Set([...documentImageFillAssets(document), ...edges.keys()]);
  const out: WorkerAssetEntry[] = [];
  for (const sha of needed) {
    const url = urls[sha];
    if (!url) continue;
    const decoded = decodeDataUrl(url);
    if (!decoded) continue;
    if (decoded.mime === "image/svg+xml") {
      const shown = edges.get(sha);
      const layerEdge = shown === undefined ? 0 : Math.min(SVG_LAYER_EDGES[1], Math.max(SVG_LAYER_EDGES[0], Math.ceil(shown * 2)));
      const [raster, view] = await Promise.all([rasterizeSvgDataUrl(url), layerEdge > 0 ? rasterizeSvgDataUrl(url, layerEdge) : null]);
      if (raster) out.push({ kind: "rgba", sha256: sha, width: raster.width, height: raster.height, rgba: raster.rgba });
      if (view) out.push({ kind: "rgba", sha256: `${sha}#view`, width: view.width, height: view.height, rgba: view.rgba });
    } else if (readByEngine(decoded.mime)) {
      out.push({ kind: "bytes", sha256: sha, bytes: decoded.bytes });
    }
  }
  return out;
}
