import { toJson, type Document } from "@layouthero/core";
import type { ShapeScene } from "./vector.ts";
import { withPlainNumbers } from "./plannedNumbers.ts";
import type { ProjectedNode, RendererDiagnostic, RendererGrid } from "./session.ts";

export interface RustWasmPayload {
  ok: boolean;
  error?: string;
  revision: number;
  width: number;
  height: number;
  layoutContentHash: string;
  nodes: ProjectedNode[];
  diagnostics: RendererDiagnostic[];
  grids?: RendererGrid[];
  pngBase64: string;
  rgbaBase64: string;
}

export interface RustHitResult {
  ok: boolean;
  error?: string;
  id: string | null;
}

/** A surface region refreshed by a dirty-rect update, in CSS px (PF07). */
export interface FrameDirtyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Render-work counters returned by the interaction path (PF04/PF07/PF08). */
export interface FrameStats {
  mode: string;
  drawn: number;
  culled: number;
  pixelsRedrawn: number;
  fullRedraw: boolean;
  dirtyRects: FrameDirtyRect[];
}

/**
 * Interaction-path response (PF05). Pixels are described by `rgbaPtr`/`rgbaLen`
 * offsets into the exported WASM memory, owned by the session, instead of a
 * base64 string. Read them with {@link RustWasmHost.readRgba}.
 */
export interface RustFramePayload {
  ok: boolean;
  error?: string;
  revision: number;
  width: number;
  height: number;
  layoutContentHash: string;
  nodes: ProjectedNode[];
  diagnostics: RendererDiagnostic[];
  grids?: RendererGrid[];
  stats: FrameStats;
  /** Set when `nodes` holds only the layers that moved (a `live` patch). */
  movedOnly?: boolean;
  rgbaPtr: number;
  rgbaLen: number;
}

/** Response of `lh_region`: only the pixels are new, the scene stays. */
export interface RustRegionPayload {
  ok: boolean;
  error?: string;
  width: number;
  height: number;
  rgbaPtr: number;
  rgbaLen: number;
}

/**
 * Result of registering an image asset for image fills (D06). A failure is an expected state
 * (corrupt bytes), so it is returned and not thrown; the renderer paints its error placeholder.
 */
export type AssetRegistration =
  | { ok: true; width: number; height: number }
  | { ok: false; error: string };

export interface MotionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type MotionPayload = {
  bounds: Record<string, MotionRect[]>;
  halo: number;
} & RustRegionPayload & { ended: Record<string, number> };

export interface RustWasmHost {
  /** Decode PNG/JPEG/GIF/WebP `bytes` in Rust and keep them under `assetRef` (D06). */
  putAsset?(assetRef: string, bytes: Uint8Array): AssetRegistration;
  /** Keep host-decoded straight-alpha RGBA (for example a rasterised SVG) under `assetRef`. */
  putAssetRgba?(assetRef: string, width: number, height: number, rgba: Uint8Array): AssetRegistration;
  removeAsset?(assetRef: string): void;
  clearAssets?(): void;
  /** Layers that later projections draw as grey boxes; absent from an engine that cannot. */
  withhold?(ids: readonly string[]): void;
  projectPayload(payloadJson: string): RustWasmPayload;
  /** The page of a document as shapes (V5-F14); the open session is not touched. */
  vectorShapes?(payloadJson: string): ShapeScene;
  /** `bytes` as a zlib stream (V5-F14), so a PDF file is the same in every browser. */
  deflate?(bytes: Uint8Array): Uint8Array;
  /** Full interaction-path projection; returns a session-owned pixel buffer. */
  projectFrame(payloadJson: string): RustFramePayload;
  /** Rasterize a pending layout-only projection (`raster:false`). */
  rasterFrame(): RustFramePayload;
  /** Incremental revision + field diff upload (PF06). */
  patchFrame(payloadJson: string): RustFramePayload;
  /** Draw another region of the page, or the same one at another scale, without a new layout (P1-B-01). */
  showRegion?(regionJson: string): RustRegionPayload;
  motion?(requestJson: string): MotionPayload;
  /**
   * Fresh zero-copy view of the session-owned RGBA buffer. Always re-reads the
   * current memory buffer so a prior WASM memory growth cannot leave a detached
   * view (PF05 negative test). The view is borrowed until the next host call.
   */
  readRgba(ptr: number, len: number): Uint8Array;
  hitTest(x: number, y: number): RustHitResult;
  /** Bidi embedding levels from the Rust text engine, one per UTF-16 unit (ED35 caret movement). */
  bidiLevels?(text: string, direction: "auto" | "ltr" | "rtl"): RustBidiLevels;
  /** Outline the first visible stroke of a layer, as operations plus what goes (F07P-03). */
  outlineStroke?(document: Document, nodeId: string): RustOutlinePlan;
  /** Flatten sibling layers into the first, as operations plus what goes (F07P-04). */
  flatten?(document: Document, layerIds: string[]): RustOutlinePlan;
  /** Bundled faces accepted as `text_composition.fallback_font_id` (the engine's registry). */
  fallbackFonts?(): RustFallbackFonts;
  /** A copy of the file of a bundled face (0 is the primary one), or `null` when there is no such face. */
  fontBytes?(index: number): Uint8Array<ArrayBuffer> | null;
  dispose(): void;
}

export interface RustFallbackFonts {
  ok: boolean;
  error?: string;
  fonts: { id: string; name: string }[];
}

export interface RustBidiLevels {
  ok: boolean;
  error?: string;
  base_level: number;
  levels: number[];
}

export interface RustOutlinePlan {
  ok: boolean;
  operations?: unknown[];
  losses?: { kind: string; name: string; what: string }[];
  code?: string;
  error?: string;
}

interface RawWasmExports {
  memory: WebAssembly.Memory;
  lh_alloc: (len: number) => number;
  lh_dealloc: (ptr: number, len: number) => void;
  lh_open: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_project: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_raster: (outPtr: number, outLen: number) => number;
  lh_patch: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_motion?: RawWasmExports["lh_project"];
  lh_region?: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_vector?: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_hit: (xBits: number, yBits: number, outPtr: number, outLen: number) => number;
  lh_bidi?: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_outline_stroke?: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_flatten?: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_fallback_fonts?: (outPtr: number, outLen: number) => number;
  lh_font_bytes?: (index: number, outPtr: number, outLen: number) => number;
  lh_dispose: () => void;
  lh_asset_put?: (
    idPtr: number,
    idLen: number,
    dataPtr: number,
    dataLen: number,
    outPtr: number,
    outLen: number,
  ) => number;
  lh_asset_put_rgba?: (
    idPtr: number,
    idLen: number,
    width: number,
    height: number,
    dataPtr: number,
    dataLen: number,
    outPtr: number,
    outLen: number,
  ) => number;
  lh_asset_remove?: (idPtr: number, idLen: number) => void;
  lh_asset_clear?: () => void;
  lh_withhold?: (ptr: number, len: number) => number;
  lh_deflate?: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBufferSource(wasmBytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(wasmBytes.byteLength);
  copy.set(wasmBytes);
  return copy.buffer;
}

/**
 * PF16/D72: every open used to compile the artifact again (`WebAssembly.instantiate(bytes)`), and the
 * browser kept ~10 MB of renderer memory per compile until a plateau after ~20 opens. The canvas, the
 * font list and the bidi resolver all fetch their own copy of the same bytes, so the cache is keyed by
 * content (length plus two independent 32-bit hashes) instead of by array identity. A failed compile is
 * dropped so the next call retries. Bounded so a long session with several artifact versions stays small.
 */
const MODULE_CACHE_LIMIT = 4;
const moduleCache = new Map<string, Promise<WebAssembly.Module>>();

// The canvas reuses one byte array per open, so hash each array once.
const keyByArray = new WeakMap<Uint8Array, string>();

function wasmContentKey(bytes: Uint8Array): string {
  const known = keyByArray.get(bytes);
  if (known !== undefined) return known;
  const key = hashWasmContent(bytes);
  keyByArray.set(bytes, key);
  return key;
}

function hashWasmContent(bytes: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i]!;
    a = Math.imul(a ^ byte, 0x01000193);
    b = (Math.imul(b, 0x2c1b3c6d) + byte) | 0;
  }
  return `${bytes.length}:${a >>> 0}:${b >>> 0}`;
}

function compiledModule(wasmBytes: Uint8Array): Promise<WebAssembly.Module> {
  const key = wasmContentKey(wasmBytes);
  const hit = moduleCache.get(key);
  if (hit) {
    // Refresh recency.
    moduleCache.delete(key);
    moduleCache.set(key, hit);
    return hit;
  }
  const pending = WebAssembly.compile(toBufferSource(wasmBytes));
  moduleCache.set(key, pending);
  pending.catch(() => {
    if (moduleCache.get(key) === pending) moduleCache.delete(key);
  });
  while (moduleCache.size > MODULE_CACHE_LIMIT) {
    const oldest = moduleCache.keys().next().value;
    if (oldest === undefined) break;
    moduleCache.delete(oldest);
  }
  return pending;
}

/** Test seam: number of compiled artifacts currently retained. */
export function compiledWasmModuleCountForTests(): number {
  return moduleCache.size;
}

/** Test seam: forget every compiled artifact. */
export function clearCompiledWasmModulesForTests(): void {
  moduleCache.clear();
}

function readExports(instance: WebAssembly.Instance): RawWasmExports {
  const raw = instance.exports as Record<string, unknown>;
  if (
    !(raw.memory instanceof WebAssembly.Memory) ||
    typeof raw.lh_alloc !== "function" ||
    typeof raw.lh_dealloc !== "function" ||
    typeof raw.lh_open !== "function" ||
    typeof raw.lh_project !== "function" ||
    typeof raw.lh_raster !== "function" ||
    typeof raw.lh_hit !== "function" ||
    typeof raw.lh_dispose !== "function"
  ) {
    throw new Error("invalid LayoutHero renderer WASM exports");
  }
  return {
    memory: raw.memory,
    lh_alloc: raw.lh_alloc as RawWasmExports["lh_alloc"],
    lh_dealloc: raw.lh_dealloc as RawWasmExports["lh_dealloc"],
    lh_open: raw.lh_open as RawWasmExports["lh_open"],
    lh_project: raw.lh_project as RawWasmExports["lh_project"],
    lh_raster: raw.lh_raster as RawWasmExports["lh_raster"],
    lh_patch: (typeof raw.lh_patch === "function"
      ? raw.lh_patch
      : () => {
          throw new Error("renderer WASM artifact predates incremental patch (lh_patch)");
        }) as RawWasmExports["lh_patch"],
    lh_hit: raw.lh_hit as RawWasmExports["lh_hit"],
    lh_dispose: raw.lh_dispose as RawWasmExports["lh_dispose"],
    ...(typeof raw.lh_motion === "function" ? { lh_motion: raw.lh_motion as RawWasmExports["lh_project"] } : {}),
    ...(typeof raw.lh_region === "function"
      ? { lh_region: raw.lh_region as NonNullable<RawWasmExports["lh_region"]> }
      : {}),
    ...(typeof raw.lh_vector === "function" ? { lh_vector: raw.lh_vector as NonNullable<RawWasmExports["lh_vector"]> } : {}),
    ...(typeof raw.lh_bidi === "function" ? { lh_bidi: raw.lh_bidi as NonNullable<RawWasmExports["lh_bidi"]> } : {}),
    ...(typeof raw.lh_outline_stroke === "function"
      ? { lh_outline_stroke: raw.lh_outline_stroke as NonNullable<RawWasmExports["lh_outline_stroke"]> }
      : {}),
    ...(typeof raw.lh_flatten === "function"
      ? { lh_flatten: raw.lh_flatten as NonNullable<RawWasmExports["lh_flatten"]> }
      : {}),
    ...(typeof raw.lh_fallback_fonts === "function"
      ? { lh_fallback_fonts: raw.lh_fallback_fonts as NonNullable<RawWasmExports["lh_fallback_fonts"]> }
      : {}),
    ...(typeof raw.lh_font_bytes === "function"
      ? { lh_font_bytes: raw.lh_font_bytes as NonNullable<RawWasmExports["lh_font_bytes"]> }
      : {}),
    ...(typeof raw.lh_asset_put === "function"
      ? { lh_asset_put: raw.lh_asset_put as NonNullable<RawWasmExports["lh_asset_put"]> }
      : {}),
    ...(typeof raw.lh_asset_put_rgba === "function"
      ? { lh_asset_put_rgba: raw.lh_asset_put_rgba as NonNullable<RawWasmExports["lh_asset_put_rgba"]> }
      : {}),
    ...(typeof raw.lh_asset_remove === "function"
      ? { lh_asset_remove: raw.lh_asset_remove as NonNullable<RawWasmExports["lh_asset_remove"]> }
      : {}),
    ...(typeof raw.lh_asset_clear === "function"
      ? { lh_asset_clear: raw.lh_asset_clear as NonNullable<RawWasmExports["lh_asset_clear"]> }
      : {}),
    ...(typeof raw.lh_withhold === "function"
      ? { lh_withhold: raw.lh_withhold as NonNullable<RawWasmExports["lh_withhold"]> }
      : {}),
    ...(typeof raw.lh_deflate === "function" ? { lh_deflate: raw.lh_deflate as NonNullable<RawWasmExports["lh_deflate"]> } : {}),
  };
}

function readOut(exports: RawWasmExports, scratch: number): string {
  const view = new DataView(exports.memory.buffer);
  const ptr = view.getUint32(scratch, true);
  const len = view.getUint32(scratch + 4, true);
  try {
    if (ptr === 0 || len === 0) {
      throw new Error("renderer returned empty response");
    }
    const bytes = new Uint8Array(exports.memory.buffer, ptr, len).slice();
    return textDecoder.decode(bytes);
  } finally {
    if (ptr !== 0 && len !== 0) {
      exports.lh_dealloc(ptr, len);
    }
    exports.lh_dealloc(scratch, 8);
  }
}

function callJson<T extends { ok: boolean; error?: string }>(
  exports: RawWasmExports,
  fn: (...args: number[]) => number,
  args: number[],
): T {
  const scratch = exports.lh_alloc(8) >>> 0;
  if (scratch === 0) {
    throw new Error("renderer allocation failed");
  }
  let code: number;
  try {
    code = fn(...args, scratch, scratch + 4);
  } catch (error) {
    try {
      exports.lh_dealloc(scratch, 8);
    } catch {
      // Ignore secondary dealloc failure if the WASM instance trapped.
    }
    throw error;
  }
  const json = readOut(exports, scratch);
  const parsed = JSON.parse(json) as T & { code?: unknown };
  if (code !== 0 || parsed.ok === false) {
    const failure = new Error(parsed.error || "renderer call failed");
    // A refusal that names its reason keeps the name, so that the interface can say it in the person's language.
    throw typeof parsed.code === "string" ? Object.assign(failure, { code: parsed.code }) : failure;
  }
  return parsed;
}

function floatPairToBits(x: number, y: number): [number, number] {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat32(0, x, true);
  view.setFloat32(4, y, true);
  return [view.getUint32(0, true), view.getUint32(4, true)];
}

/**
 * Instantiate the browser- and Node-safe Rust projection WASM host directly
 * without relying on global scripts or Node-only APIs.
 */
export async function instantiateRustWasmHost(wasmBytes: Uint8Array): Promise<RustWasmHost> {
  if (!(wasmBytes instanceof Uint8Array) || wasmBytes.byteLength === 0) {
    throw new Error("wasmBytes must be a non-empty Uint8Array");
  }

  // lh-core's wasm target links getrandom/wasm-bindgen. The rectangle path does
  // not draw random ids; these stubs only satisfy the unused import table.
  const imports: WebAssembly.Imports = {
    __wbindgen_placeholder__: {
      __wbindgen_describe(): number {
        return 0;
      },
    },
    __wbindgen_externref_xform__: {
      __wbindgen_externref_statics_end(): void {},
      __wbindgen_externref_table_set_null(): void {},
      __wbindgen_externref_table_grow(): number {
        return 0;
      },
    },
  };

  const instance = await WebAssembly.instantiate(await compiledModule(wasmBytes), imports);
  const exports = readExports(instance);
  let disposed = false;

  function ensureLive(): void {
    if (disposed) {
      throw new Error("renderer session disposed");
    }
  }

  function callWithInput<T extends { ok: boolean; error?: string }>(
    fn: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number,
    payloadJson: string,
  ): T {
    const bytes = textEncoder.encode(payloadJson);
    const ptr = exports.lh_alloc(bytes.length) >>> 0;
    if (bytes.length > 0 && ptr === 0) {
      throw new Error("renderer allocation failed");
    }
    if (bytes.length > 0) {
      new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
    }
    try {
      return callJson<T>(exports, fn, [ptr, bytes.length]);
    } finally {
      if (ptr !== 0) {
        exports.lh_dealloc(ptr, bytes.length);
      }
    }
  }

  const ASSET_UNSUPPORTED = "renderer WASM artifact predates image assets (lh_asset_put)";

  /** Copy `chunks` into WASM memory, call `fn`, parse the JSON result without throwing on status 1. */
  function callAsset(
    chunks: readonly Uint8Array[],
    fn: (ptrs: number[], scratch: number) => number,
  ): AssetRegistration {
    const ptrs: number[] = [];
    const allocated: Array<[number, number]> = [];
    const scratch = exports.lh_alloc(8) >>> 0;
    if (scratch === 0) {
      return { ok: false, error: "renderer allocation failed" };
    }
    let code: number;
    try {
      for (const chunk of chunks) {
        const ptr = exports.lh_alloc(chunk.length) >>> 0;
        if (chunk.length > 0 && ptr === 0) {
          throw new Error("renderer allocation failed");
        }
        if (chunk.length > 0) {
          new Uint8Array(exports.memory.buffer, ptr, chunk.length).set(chunk);
        }
        ptrs.push(ptr);
        allocated.push([ptr, chunk.length]);
      }
      code = fn(ptrs, scratch);
    } catch (error) {
      exports.lh_dealloc(scratch, 8);
      for (const [ptr, len] of allocated) if (ptr !== 0) exports.lh_dealloc(ptr, len);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    for (const [ptr, len] of allocated) if (ptr !== 0) exports.lh_dealloc(ptr, len);
    const parsed = JSON.parse(readOut(exports, scratch)) as {
      ok: boolean;
      error?: string;
      width?: number;
      height?: number;
    };
    if (code !== 0 || !parsed.ok) {
      return { ok: false, error: parsed.error || "image decode failed" };
    }
    return { ok: true, width: parsed.width ?? 0, height: parsed.height ?? 0 };
  }

  return {
    putAsset(assetRef: string, bytes: Uint8Array): AssetRegistration {
      ensureLive();
      const put = exports.lh_asset_put;
      if (!put) return { ok: false, error: ASSET_UNSUPPORTED };
      const id = textEncoder.encode(assetRef);
      return callAsset([id, bytes], ([idPtr, dataPtr], scratch) =>
        put(idPtr!, id.length, dataPtr!, bytes.length, scratch, scratch + 4),
      );
    },
    putAssetRgba(assetRef: string, width: number, height: number, rgba: Uint8Array): AssetRegistration {
      ensureLive();
      const put = exports.lh_asset_put_rgba;
      if (!put) return { ok: false, error: ASSET_UNSUPPORTED };
      const id = textEncoder.encode(assetRef);
      return callAsset([id, rgba], ([idPtr, dataPtr], scratch) =>
        put(idPtr!, id.length, width >>> 0, height >>> 0, dataPtr!, rgba.length, scratch, scratch + 4),
      );
    },
    removeAsset(assetRef: string): void {
      ensureLive();
      const remove = exports.lh_asset_remove;
      if (!remove) return;
      const id = textEncoder.encode(assetRef);
      const ptr = exports.lh_alloc(id.length) >>> 0;
      new Uint8Array(exports.memory.buffer, ptr, id.length).set(id);
      try {
        remove(ptr, id.length);
      } finally {
        exports.lh_dealloc(ptr, id.length);
      }
    },
    clearAssets(): void {
      ensureLive();
      exports.lh_asset_clear?.();
    },
    ...(exports.lh_withhold
      ? {
          withhold(ids: readonly string[]): void {
            ensureLive();
            const bytes = textEncoder.encode(JSON.stringify(ids));
            const ptr = exports.lh_alloc(bytes.length) >>> 0;
            if (ptr === 0) throw new Error("renderer allocation failed");
            new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
            try {
              if (exports.lh_withhold!(ptr, bytes.length) !== 0) throw new Error("the renderer did not take the layers to withhold");
            } finally {
              exports.lh_dealloc(ptr, bytes.length);
            }
          },
        }
      : {}),
    projectPayload(payloadJson: string): RustWasmPayload {
      ensureLive();
      return callWithInput<RustWasmPayload>(exports.lh_open, payloadJson);
    },
    projectFrame(payloadJson: string): RustFramePayload {
      ensureLive();
      return callWithInput<RustFramePayload>(exports.lh_project, payloadJson);
    },
    ...(exports.lh_deflate
      ? {
          deflate(bytes: Uint8Array): Uint8Array {
            ensureLive();
            const ptr = exports.lh_alloc(bytes.length) >>> 0;
            const scratch = exports.lh_alloc(8) >>> 0;
            try {
              if (scratch === 0 || (bytes.length > 0 && ptr === 0)) throw new Error("renderer allocation failed");
              if (bytes.length > 0) new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
              if (exports.lh_deflate!(ptr, bytes.length, scratch, scratch + 4) !== 0) throw new Error("the renderer could not pack the bytes");
              const view = new DataView(exports.memory.buffer);
              const [out, len] = [view.getUint32(scratch, true), view.getUint32(scratch + 4, true)];
              const packed = new Uint8Array(exports.memory.buffer, out, len).slice();
              exports.lh_dealloc(out, len);
              return packed;
            } finally {
              if (scratch !== 0) exports.lh_dealloc(scratch, 8);
              if (ptr !== 0) exports.lh_dealloc(ptr, bytes.length);
            }
          },
        }
      : {}),
    ...(exports.lh_vector
      ? {
          vectorShapes(payloadJson: string): ShapeScene {
            ensureLive();
            const { nodes, losses, pictures, outlined } = callWithInput<ShapeScene & { ok: boolean; error?: string }>(exports.lh_vector!, payloadJson);
            return { nodes, losses, pictures, ...(outlined ? { outlined } : {}) };
          },
        }
      : {}),
    rasterFrame(): RustFramePayload {
      ensureLive();
      return callJson<RustFramePayload>(exports, exports.lh_raster, []);
    },
    patchFrame(payloadJson: string): RustFramePayload {
      ensureLive();
      return callWithInput<RustFramePayload>(exports.lh_patch, payloadJson);
    },
    ...(exports.lh_region
      ? {
          showRegion(regionJson: string): RustRegionPayload {
            ensureLive();
            return callWithInput<RustRegionPayload>(exports.lh_region!, regionJson);
          },
        }
      : {}),
    ...(exports.lh_motion
      ? {
          motion(requestJson: string) {
            ensureLive();
            return callWithInput<MotionPayload>(exports.lh_motion!, requestJson);
          },
        }
      : {}),
    readRgba(ptr: number, len: number): Uint8Array {
      ensureLive();
      if (len === 0) {
        return new Uint8Array(0);
      }
      // Always build a fresh view over the current memory buffer: a previous
      // WASM memory growth detaches older views (PF05 negative test).
      return new Uint8Array(exports.memory.buffer, ptr, len);
    },
    hitTest(x: number, y: number): RustHitResult {
      ensureLive();
      const [xBits, yBits] = floatPairToBits(x, y);
      return callJson<RustHitResult>(exports, exports.lh_hit, [xBits, yBits]);
    },
    // The document goes in twice: the plan answers in the interface's form, the layout reads only the file's.
    outlineStroke(document: Document, nodeId: string): RustOutlinePlan {
      ensureLive();
      if (!exports.lh_outline_stroke) {
        throw new Error("renderer WASM artifact predates outlining strokes (lh_outline_stroke)");
      }
      return withPlainNumbers(callWithInput<RustOutlinePlan>(exports.lh_outline_stroke, `{"document":${JSON.stringify(document)},"file":${toJson(document)},"node_id":${JSON.stringify(nodeId)}}`));
    },
    flatten(document: Document, layerIds: string[]): RustOutlinePlan {
      ensureLive();
      if (!exports.lh_flatten) {
        throw new Error("renderer WASM artifact predates flattening (lh_flatten)");
      }
      return withPlainNumbers(callWithInput<RustOutlinePlan>(exports.lh_flatten, `{"document":${JSON.stringify(document)},"file":${toJson(document)},"layer_ids":${JSON.stringify(layerIds)}}`));
    },
    bidiLevels(text: string, direction: "auto" | "ltr" | "rtl"): RustBidiLevels {
      ensureLive();
      if (!exports.lh_bidi) {
        throw new Error("renderer WASM artifact predates bidi levels (lh_bidi)");
      }
      return callWithInput<RustBidiLevels>(exports.lh_bidi, JSON.stringify({ text, direction }));
    },
    fallbackFonts(): RustFallbackFonts {
      ensureLive();
      if (!exports.lh_fallback_fonts) {
        throw new Error("renderer WASM artifact predates the fallback font list (lh_fallback_fonts)");
      }
      return callJson<RustFallbackFonts>(exports, exports.lh_fallback_fonts, []);
    },
    fontBytes(index: number): Uint8Array<ArrayBuffer> | null {
      ensureLive();
      if (!exports.lh_font_bytes) {
        throw new Error("renderer WASM artifact predates the font files (lh_font_bytes)");
      }
      const scratch = exports.lh_alloc(8);
      try {
        if (exports.lh_font_bytes(index, scratch, scratch + 4) !== 0) return null;
        const out = new DataView(exports.memory.buffer);
        const start = out.getUint32(scratch, true);
        // The bytes are part of the engine, so they are copied and not given back.
        return new Uint8Array(exports.memory.buffer.slice(start, start + out.getUint32(scratch + 4, true)) as ArrayBuffer);
      } finally {
        exports.lh_dealloc(scratch, 8);
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      exports.lh_dispose();
    },
  };
}
