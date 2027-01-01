import { fontLoader } from "./projectFontFiles.ts";
import type { ShapeScene, ShapeOptions } from "./vector.ts";
import { documentInUse, toJson, type Document } from "@layouthero/core";
import {
  instantiateRustWasmHost,
  type AssetRegistration,
  type FrameStats,
  type MotionRect,
  type RustFramePayload,
  type RustWasmHost,
  type RustWasmPayload,
} from "./wasmHost.ts";

export const GEOMETRY_TOLERANCE_CSS_PX = 0.5;

/**
 * Canvas-space shape a click can land on for a path node, rotated or not
 * (ED31): the closed regions that have a visible fill, the convex stroke
 * polygons (segments, joins, square caps) and the round stroke discs
 * `[cx, cy, r]` (round caps and joins). Sent only for path nodes; every other
 * node is hit-tested by its box.
 */
export interface NodeHitShape {
  regions: Array<Array<[number, number]>>;
  polys: Array<Array<[number, number]>>;
  discs: Array<[number, number, number]>;
}

/** One stretch of a link on one line: an upright box, turned by `rotation` degrees about its own centre. */
export interface ProjectedLink {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

/** The link of one layer inside an instance: an upright box in canvas px, turned by `rotation` degrees about its centre. */
export interface ProjectedInnerLink {
  /** The id of the layer in its component. */
  layer: string;
  url: string;
  /** The words of a text, or the name of the layer. */
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

/** The box is upright; the picture shows it turned by `rotation` degrees about its centre. */
export interface ProjectedNode {
  id: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Turn on the page, with the turn of the layers around it. Absent when upright. */
  rotation?: number;
  painted: boolean;
  hit?: NodeHitShape;
  /** Where the links of a text stand (`text.runs.1`), in the px of this box. */
  links?: ProjectedLink[];
  /** The layers inside an instance that have a link (`links.site.1`), where the engine drew them. Only on an instance. */
  innerLinks?: ProjectedInnerLink[];
  /** The way of ids from the page instance to a nested instance. Only on a nested instance. */
  path?: string[];
  /**
   * Of a component instance with a painted layer past its box: the upright box around both. Those layers have no
   * node of their own here.
   */
  spill?: { x: number; y: number; width: number; height: number };
}

/** Characters a diagnostic points at: scalar indexes `[start, end)` into the node's logical text. */
export interface RendererCharRange {
  start: number;
  end: number;
  codepoint: string;
}

export interface RendererDiagnostic {
  code: string;
  nodeId: string | null;
  message: string;
  /** Present for `MISSING_GLYPH`. The text itself is never edited. */
  ranges?: RendererCharRange[];
}

/** The columns and rows of a grid as `[start, size]` in CSS px, counted from the box of the grid. */
export interface RendererGrid {
  id: string;
  columns: [start: number, size: number][];
  rows: [start: number, size: number][];
}

export interface RendererScene {
  revision: number;
  width: number;
  height: number;
  layoutContentHash: string;
  nodes: ProjectedNode[];
  diagnostics: RendererDiagnostic[];
  /** Where each grid put its columns and rows; absent without a grid. */
  grids?: RendererGrid[];
  png: Uint8Array;
  rgba: Uint8Array;
}

/**
 * Interaction-path scene (PF05). `rgba` is a zero-copy view borrowed from the
 * session-owned WASM buffer and is only valid until the next renderer call;
 * `png` is empty because the interaction path does not encode PNG. Copy `rgba`
 * (e.g. `rgba.slice()`) if you need to retain it across calls.
 */
export interface RendererFrameScene extends RendererScene {
  stats: FrameStats;
  /** `nodes` holds only the layers that moved; everything else is as in the frame before. */
  movedOnly?: true;
}

/**
 * Window of the page world to rasterize (D05). `width` and `height` are raster pixels, whole numbers
 * within 1..4096. `x` and `y` are the place on the page, in CSS px, of the first pixel; they may be
 * negative or far from 0. The projection's `width`/`height` stay the layout viewport.
 */
export interface RenderRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Raster pixels per CSS px of the page (P1-B-01): zoom times device pixel ratio on the canvas, the
   * chosen scale in an export. Default 1, and then `x` and `y` are whole numbers. The first pixel lies
   * on the grid `n / scale` next to `x`, `y`.
   */
  scale?: number;
}

/** A retained Play display list. Its raster is borrowed until the next renderer call. */
export interface MotionProjection {
  bounds: Record<string, MotionRect[]>;
  halo: number;
  draw(region: RenderRegion, frames: Record<string, number>): { rgba: Uint8Array; ended: Record<string, number> };
  dispose(): void;
}

export interface FrameOptions {
  profile?: "rectangles" | "shapes";
  /** When false, build the display list but defer rasterization (PF04). */
  raster?: boolean;
  /** Rasterize only this window of the world (D05); see {@link RenderRegion}. */
  region?: RenderRegion;
  /**
   * The open frame shows an earlier state of this document (PF04): the engine keeps the pixels of
   * unchanged layers, and `stats.dirtyRects` says what it drew. The picture is the same without it.
   */
  reuse?: boolean;
  /**
   * The pixels go to a file: draw every effect in full, also a blur that a live preview leaves out
   * because of its cost (`BLUR_PREVIEW_REDUCED`). Pictures with a `png` always have every effect.
   */
  fullEffects?: boolean;
  /** How images are brought to another size in a picture for a file; the canvas and the default are smooth. */
  resampling?: "smooth" | "sharp" | "pixels";
}

/** A single node field diff sent instead of the full document (PF06). */
export interface NodeFieldChange {
  id: string;
  fields: Record<string, unknown>;
}

export interface PatchRequest {
  baseRevision: number;
  revision: number;
  width: number;
  height: number;
  profile?: "rectangles" | "shapes";
  /**
   * A frame of a gesture: the engine shifts layers that were only moved instead of laying out the page
   * again, and then answers with `movedOnly`. The edit at the end of the gesture comes without it.
   */
  live?: true;
  changes: NodeFieldChange[];
}

export interface RustRenderer {
  project(document: Document, width: number, height: number): RendererScene;
  projectWire(wireJson: string, width: number, height: number): RendererScene;
  /** M1-09 ellipse and pinned-font text. Rectangle calls stay on `project`. */
  projectShapes(document: Document, width: number, height: number): RendererScene;
  projectShapesWire(wireJson: string, width: number, height: number): RendererScene;
  /**
   * `projectShapes` that rasterizes only `region` of the world: `scene.width/height` and `rgba`
   * are the region, scene boxes and hit shapes stay in world coordinates, and `hitTest` takes
   * world coordinates. Layout runs at the full `width`/`height` viewport.
   */
  projectShapesRegion?(
    document: Document,
    width: number,
    height: number,
    region: RenderRegion,
  ): RendererScene;
  /** Interaction-path projection returning a session-owned pixel buffer (PF05). */
  projectFrame?(
    document: Document,
    width: number,
    height: number,
    options?: FrameOptions,
  ): RendererFrameScene;
  projectFrameWire?(
    wireJson: string,
    width: number,
    height: number,
    options?: FrameOptions,
  ): RendererFrameScene;
  /**
   * The page as shapes, for a vector file (V5-F14). `width` and `height` are the layout viewport;
   * the open frame stays as it is. Absent on renderers that predate it.
   */
  vectorShapes?(document: Document, width: number, height: number, options?: ShapeOptions): ShapeScene;
  /** `bytes` as a zlib stream, packed by the engine; absent on renderers that predate it. */
  deflate?(bytes: Uint8Array): Uint8Array;
  /** Rasterize a pending layout-only projection (PF04). */
  rasterFrame?(): RendererFrameScene;
  /** Incremental revision + field diff upload (PF06). */
  patchFrame?(request: PatchRequest): RendererFrameScene;
  /**
   * Show another region of the frame that is open, or the same one at another scale. The document,
   * the layout and the scene boxes stay, so only pixels come back; `rgba` is borrowed as in
   * {@link RendererFrameScene}. After an error the frame shows what it did.
   */
  showRegion?(region: RenderRegion): { width: number; height: number; rgba: Uint8Array };
  /** Retain the just-projected page for Play motion, independently of the ordinary projection. */
  keepMotionProjection?(): MotionProjection;
  hitTest(x: number, y: number): string | null;
  /**
   * Give the renderer the decoded pixels of an image asset (D06). `assetRef` is the asset's
   * SHA-256, as stored in `asset_ref`; image fills draw these pixels. PNG/JPEG/GIF/WebP bytes
   * are decoded in Rust. Never throws on bad bytes: the result says why and fills show an error
   * placeholder. Absent on renderers that predate image assets.
   */
  registerAsset?(assetRef: string, bytes: Uint8Array): AssetRegistration;
  /** Same, for RGBA the host decoded itself (a rasterised SVG). `rgba` is `width*height*4` bytes. */
  registerAssetRgba?(
    assetRef: string,
    width: number,
    height: number,
    rgba: Uint8Array,
  ): AssetRegistration;
  /** Forget one asset; fills that use it show the missing placeholder. */
  removeAsset?(assetRef: string): void;
  /** Forget every asset. */
  clearAssets?(): void;
  /**
   * The layers that every later projection draws as flat grey boxes of their own size, without content and
   * effects: what a picture for an agent does not show. `[]` draws everything again. Absent from an engine
   * that cannot.
   */
  withhold?(ids: readonly string[]): void;
  dispose(): void;
}

export interface RustRendererOptions {
  instantiateHost?: (wasmBytes: Uint8Array) => Promise<RustWasmHost>;
}

function regionWire({ x, y, width, height, scale }: RenderRegion): RenderRegion {
  // JSON writes NaN as null, and the engine would read that as "no scale".
  if (scale !== undefined && !Number.isFinite(scale)) throw new Error("invalid region: the scale is not a number");
  return { x, y, width, height, ...(scale === undefined ? {} : { scale }) };
}

/**
 * Open a Rust-backed projection session from `lh_adapter.wasm` bytes.
 * Works identically in Node and browser environments with no global scripts or Node Buffer.
 */
export async function openRustRenderer(
  wasmBytes: Uint8Array,
  options?: RustRendererOptions,
): Promise<RustRenderer> {
  const instantiate = options?.instantiateHost ?? instantiateRustWasmHost;
  const host = await instantiate(wasmBytes);
  let nextMotionId = 0;
  let disposed = false;

  function ensureLive(): void {
    if (disposed) {
      throw new Error("renderer session disposed");
    }
  }

  const loadFonts = fontLoader((sha256, bytes) => void host.putAsset?.(sha256, bytes));

  function remember(payload: RustWasmPayload): RendererScene {
    return {
      revision: payload.revision,
      width: payload.width,
      height: payload.height,
      layoutContentHash: payload.layoutContentHash,
      nodes: payload.nodes,
      diagnostics: payload.diagnostics,
      ...(payload.grids ? { grids: payload.grids } : {}),
      png: decodeBase64(payload.pngBase64),
      rgba: decodeBase64(payload.rgbaBase64),
    };
  }

  function projectWire(
    wireJson: string,
    width: number,
    height: number,
    profile: "rectangles" | "shapes" = "rectangles",
    region?: RenderRegion,
  ): RendererScene {
    ensureLive();
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      throw new Error("invalid viewport: non-finite size");
    }
    const payload: {
      document: unknown;
      width: number;
      height: number;
      profile?: "shapes";
      region?: RenderRegion;
    } = {
      document: JSON.parse(wireJson) as unknown,
      width,
      height,
    };
    if (profile === "shapes") {
      payload.profile = "shapes";
    }
    if (region) {
      payload.region = regionWire(region);
    }
    loadFonts(wireJson);
    return remember(host.projectPayload(JSON.stringify(payload)));
  }

  function projectDocument(
    document: Document,
    width: number,
    height: number,
    profile: "rectangles" | "shapes",
    region?: RenderRegion,
  ): RendererScene {
    ensureLive();
    const shown = documentInUse(document);
    const before = toJson(shown);
    const projected = projectWire(before, width, height, profile, region);
    if (toJson(shown) !== before) {
      throw new Error("renderer mutated the canonical document");
    }
    return projected;
  }

  function rememberFrame(payload: RustFramePayload): RendererFrameScene {
    return {
      revision: payload.revision,
      width: payload.width,
      height: payload.height,
      layoutContentHash: payload.layoutContentHash,
      nodes: payload.nodes,
      diagnostics: payload.diagnostics,
      ...(payload.grids ? { grids: payload.grids } : {}),
      png: new Uint8Array(0),
      rgba: host.readRgba(payload.rgbaPtr, payload.rgbaLen),
      stats: payload.stats,
      ...(payload.movedOnly ? { movedOnly: true as const } : {}),
    };
  }

  function projectFrameWire(
    wireJson: string,
    width: number,
    height: number,
    options?: FrameOptions,
  ): RendererFrameScene {
    ensureLive();
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      throw new Error("invalid viewport: non-finite size");
    }
    const rest: { width: number; height: number; profile?: "shapes"; raster?: false; reuse?: true; fullEffects?: true; resampling?: "sharp" | "pixels"; region?: RenderRegion } = { width, height };
    if (options?.profile === "shapes") rest.profile = "shapes";
    if (options?.raster === false) rest.raster = false;
    if (options?.reuse) rest.reuse = true;
    if (options?.fullEffects) rest.fullEffects = true;
    if (options?.resampling && options.resampling !== "smooth") rest.resampling = options.resampling;
    if (options?.region) rest.region = regionWire(options.region);
    loadFonts(wireJson);
    // The document is JSON already; a large page is not parsed and written again to wrap it.
    return rememberFrame(host.projectFrame(`{"document":${wireJson},${JSON.stringify(rest).slice(1)}`));
  }

  return {
    project(document, width, height) {
      return projectDocument(document, width, height, "rectangles");
    },
    projectWire(wireJson, width, height) {
      return projectWire(wireJson, width, height, "rectangles");
    },
    projectShapes(document, width, height) {
      return projectDocument(document, width, height, "shapes");
    },
    projectShapesWire(wireJson, width, height) {
      return projectWire(wireJson, width, height, "shapes");
    },
    projectShapesRegion(document, width, height, region) {
      return projectDocument(document, width, height, "shapes", region);
    },
    projectFrame(document, width, height, options) {
      ensureLive();
      const shown = documentInUse(document);
      const before = toJson(shown);
      const projected = projectFrameWire(before, width, height, options);
      if (toJson(shown) !== before) {
        throw new Error("renderer mutated the canonical document");
      }
      return projected;
    },
    projectFrameWire(wireJson, width, height, options) {
      return projectFrameWire(wireJson, width, height, options);
    },
    ...(host.deflate
      ? {
          deflate(bytes: Uint8Array): Uint8Array {
            ensureLive();
            return host.deflate!(bytes);
          },
        }
      : {}),
    ...(host.vectorShapes
      ? {
          vectorShapes(document: Document, width: number, height: number, options: ShapeOptions = {}) {
            ensureLive();
            if (!Number.isFinite(width) || !Number.isFinite(height)) {
              throw new Error("invalid viewport: non-finite size");
            }
            const wire = toJson(documentInUse(document));
            const { originals = [], pictures = true, pictureScale = 2, shown, text = false, softPictures = false, largestPicture, displayScale, resampling = "smooth" } = options;
            const rest = {
              width,
              height,
              resampling,
              options: {
                originals,
                pictures,
                picture_scale: pictureScale,
                text,
                soft_pictures: softPictures,
                ...(largestPicture === undefined ? {} : { largest_picture: largestPicture }),
                ...(displayScale === undefined ? {} : { display_scale: displayScale }),
                ...(shown ? { shown: [shown.x, shown.y, shown.width, shown.height] } : {}),
              },
            };
            loadFonts(wire);
            return host.vectorShapes!(`{"document":${wire},${JSON.stringify(rest).slice(1)}`);
          },
        }
      : {}),
    rasterFrame() {
      ensureLive();
      return rememberFrame(host.rasterFrame());
    },
    patchFrame(request) {
      ensureLive();
      if (!Number.isFinite(request.width) || !Number.isFinite(request.height)) {
        throw new Error("invalid viewport: non-finite size");
      }
      return rememberFrame(host.patchFrame(JSON.stringify(request)));
    },
    ...(host.showRegion
      ? {
          showRegion(region: RenderRegion) {
            ensureLive();
            const shown = host.showRegion!(JSON.stringify(regionWire(region)));
            return {
              width: shown.width,
              height: shown.height,
              rgba: host.readRgba(shown.rgbaPtr, shown.rgbaLen),
            };
          },
        }
      : {}),
    ...(host.motion
      ? {
          keepMotionProjection() {
            ensureLive();
            const id = ++nextMotionId;
            const call = (request: object) => host.motion!(JSON.stringify({ ...request, id }));
            const { bounds, halo } = call({ action: "keep" });
            return {
              bounds,
              halo,
              draw(region: RenderRegion, frames: Record<string, number>) {
                const shown = call({ action: "draw", region: regionWire(region), frames });
                return { rgba: host.readRgba(shown.rgbaPtr, shown.rgbaLen), ended: shown.ended };
              },
              dispose() {
                if (!disposed) call({ action: "release" });
              },
            };
          },
        }
      : {}),
    hitTest(x, y) {
      ensureLive();
      return host.hitTest(x, y).id;
    },
    registerAsset(assetRef, bytes) {
      ensureLive();
      if (!host.putAsset) return { ok: false, error: "renderer host has no image asset support" };
      return host.putAsset(assetRef, bytes);
    },
    registerAssetRgba(assetRef, width, height, rgba) {
      ensureLive();
      if (!host.putAssetRgba) return { ok: false, error: "renderer host has no image asset support" };
      return host.putAssetRgba(assetRef, width, height, rgba);
    },
    removeAsset(assetRef) {
      ensureLive();
      host.removeAsset?.(assetRef);
    },
    clearAssets() {
      ensureLive();
      host.clearAssets?.();
    },
    ...(host.withhold
      ? {
          withhold(ids: readonly string[]) {
            ensureLive();
            host.withhold!(ids);
          },
        }
      : {}),
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      host.dispose();
    },
  };
}

const BASE64_LOOKUP = buildBase64Lookup();

function buildBase64Lookup(): Int16Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
}

export function decodeBase64(value: string): Uint8Array {
  if (value.length === 0) {
    return new Uint8Array(0);
  }
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(value);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return decodeBase64Pure(value);
}

function decodeBase64Pure(value: string): Uint8Array {
  if (value.length % 4 !== 0) {
    throw new Error("invalid base64 length");
  }
  let padding = 0;
  if (value.endsWith("==")) {
    padding = 2;
  } else if (value.endsWith("=")) {
    padding = 1;
  }
  const outputLength = (value.length / 4) * 3 - padding;
  const out = new Uint8Array(outputLength);
  let outOffset = 0;
  for (let i = 0; i < value.length; i += 4) {
    const c0 = value.charCodeAt(i);
    const c1 = value.charCodeAt(i + 1);
    const c2 = value.charCodeAt(i + 2);
    const c3 = value.charCodeAt(i + 3);
    const v0 = c0 < 256 ? BASE64_LOOKUP[c0] : -1;
    const v1 = c1 < 256 ? BASE64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? 0 : c2 < 256 ? BASE64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? 0 : c3 < 256 ? BASE64_LOOKUP[c3] : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error("invalid base64 character");
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outOffset++] = (triple >>> 16) & 0xff;
    if (c2 !== 61) {
      out[outOffset++] = (triple >>> 8) & 0xff;
    }
    if (c3 !== 61) {
      out[outOffset++] = triple & 0xff;
    }
  }
  return out;
}
