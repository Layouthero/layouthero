/**
 * PF04 — JS ↔ WASM cost profile.
 *
 * Breaks one projection operation into disjoint wall-clock stages measured at
 * the host boundary: encode, transfer (in + out), layout, raster, decode, read
 * and presentation. Layout and raster are separated by projecting with
 * `raster:false` (parse + validate + layout + display list) and then calling
 * `lh_raster` (rasterization). Each stage therefore includes the small JS↔WASM
 * boundary overhead of its own call; the segments do not overlap.
 *
 * This harness records failed samples and byte counts too, and never converts
 * layout-only time into a frame rate (PF04 negative test).
 */
import type { Document } from "@layouthero/core";
import { toJson } from "@layouthero/core";

export type ProfileStage =
  | "encode"
  | "transferIn"
  | "layout"
  | "raster"
  | "transferOut"
  | "decode"
  | "read"
  | "presentation";

export const PROFILE_STAGES: readonly ProfileStage[] = [
  "encode",
  "transferIn",
  "layout",
  "raster",
  "transferOut",
  "decode",
  "read",
  "presentation",
];

export interface StageSample {
  frame: number;
  ok: boolean;
  error?: string;
  encodeMs: number;
  transferInMs: number;
  layoutMs: number;
  rasterMs: number;
  transferOutMs: number;
  decodeMs: number;
  readMs: number;
  presentationMs: number;
  totalMs: number;
  inputBytes: number;
  outputBytes: number;
  rgbaBytes: number;
}

export interface StageStats {
  medianMs: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
}

export interface ProfileSummary {
  host: string;
  frames: number;
  okFrames: number;
  failedFrames: number;
  stages: Record<ProfileStage, StageStats>;
  total: StageStats;
  bytes: { inputMedian: number; outputMedian: number; rgbaMedian: number };
  failures: Array<{ frame: number; error: string; inputBytes: number }>;
  samples: StageSample[];
}

export interface ProfileRequest {
  document: Document;
  width: number;
  height: number;
  profile?: "rectangles" | "shapes";
}

export interface ProfileOptions {
  frames?: number;
  warmup?: number;
  /** Optional presentation step (e.g. putImageData). Returns elapsed ms. */
  present?: (rgba: Uint8Array, width: number, height: number) => number;
  /** Inject a failing request on these frame indices to record failed samples. */
  failFrames?: Map<number, { width: number; height: number }>;
  now?: () => number;
}

interface RawExports {
  memory: WebAssembly.Memory;
  lh_alloc: (len: number) => number;
  lh_dealloc: (ptr: number, len: number) => void;
  lh_project: (inPtr: number, inLen: number, outPtr: number, outLen: number) => number;
  lh_raster: (outPtr: number, outLen: number) => number;
  lh_dispose: () => void;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function defaultNow(): number {
  return performance.now();
}

function readOut(exports: RawExports, scratch: number): { text: string; bytes: number } {
  const view = new DataView(exports.memory.buffer);
  const ptr = view.getUint32(scratch, true);
  const len = view.getUint32(scratch + 4, true);
  try {
    if (ptr === 0 || len === 0) {
      throw new Error("renderer returned empty response");
    }
    const slice = new Uint8Array(exports.memory.buffer, ptr, len).slice();
    return { text: textDecoder.decode(slice), bytes: len };
  } finally {
    if (ptr !== 0 && len !== 0) {
      exports.lh_dealloc(ptr, len);
    }
    exports.lh_dealloc(scratch, 8);
  }
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1];
  return next !== undefined ? sorted[base]! + rest * (next - sorted[base]!) : sorted[base]!;
}

function stats(values: number[]): StageStats {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    medianMs: quantile(sorted, 0.5),
    p95Ms: quantile(sorted, 0.95),
    minMs: sorted[0] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}

function stageValue(sample: StageSample, stage: ProfileStage): number {
  switch (stage) {
    case "encode":
      return sample.encodeMs;
    case "transferIn":
      return sample.transferInMs;
    case "layout":
      return sample.layoutMs;
    case "raster":
      return sample.rasterMs;
    case "transferOut":
      return sample.transferOutMs;
    case "decode":
      return sample.decodeMs;
    case "read":
      return sample.readMs;
    case "presentation":
      return sample.presentationMs;
  }
}

/**
 * Instantiate `lh_adapter.wasm` and profile `frames` projection operations,
 * returning raw samples plus median/p95 per stage and overall. Failed frames
 * (e.g. an invalid viewport) are recorded with their byte counts, not dropped.
 */
export async function profileRendererOperation(
  wasmBytes: Uint8Array,
  request: ProfileRequest,
  options?: ProfileOptions,
): Promise<ProfileSummary> {
  const now = options?.now ?? defaultNow;
  const frames = options?.frames ?? 100;
  const warmup = options?.warmup ?? 3;
  const imports: WebAssembly.Imports = {
    __wbindgen_placeholder__: { __wbindgen_describe: () => 0 },
    __wbindgen_externref_xform__: {
      __wbindgen_externref_statics_end: () => {},
      __wbindgen_externref_table_set_null: () => {},
      __wbindgen_externref_table_grow: () => 0,
    },
  };
  const copy = new Uint8Array(wasmBytes.byteLength);
  copy.set(wasmBytes);
  const { instance } = await WebAssembly.instantiate(copy.buffer, imports);
  const raw = instance.exports as Record<string, unknown>;
  const exports: RawExports = {
    memory: raw.memory as WebAssembly.Memory,
    lh_alloc: raw.lh_alloc as RawExports["lh_alloc"],
    lh_dealloc: raw.lh_dealloc as RawExports["lh_dealloc"],
    lh_project: raw.lh_project as RawExports["lh_project"],
    lh_raster: raw.lh_raster as RawExports["lh_raster"],
    lh_dispose: raw.lh_dispose as RawExports["lh_dispose"],
  };

  const documentJson = toJson(request.document);
  const samples: StageSample[] = [];
  const failures: ProfileSummary["failures"] = [];

  const runFrame = (frame: number, record: boolean): StageSample => {
    const fail = options?.failFrames?.get(frame);
    const width = fail ? fail.width : request.width;
    const height = fail ? fail.height : request.height;
    const sample: StageSample = {
      frame,
      ok: true,
      encodeMs: 0,
      transferInMs: 0,
      layoutMs: 0,
      rasterMs: 0,
      transferOutMs: 0,
      decodeMs: 0,
      readMs: 0,
      presentationMs: 0,
      totalMs: 0,
      inputBytes: 0,
      outputBytes: 0,
      rgbaBytes: 0,
    };
    const start = now();
    let inputPtr = 0;
    let inputLen = 0;
    try {
      const payload: Record<string, unknown> = {
        document: JSON.parse(documentJson) as unknown,
        width,
        height,
        raster: false,
      };
      if (request.profile === "shapes") payload.profile = "shapes";
      const t0 = now();
      const payloadJson = JSON.stringify(payload);
      const bytes = textEncoder.encode(payloadJson);
      sample.encodeMs = now() - t0;
      sample.inputBytes = bytes.length;
      inputLen = bytes.length;

      const t1 = now();
      inputPtr = exports.lh_alloc(bytes.length) >>> 0;
      if (bytes.length > 0 && inputPtr === 0) throw new Error("renderer allocation failed");
      if (bytes.length > 0) {
        new Uint8Array(exports.memory.buffer, inputPtr, bytes.length).set(bytes);
      }
      sample.transferInMs = now() - t1;

      const scratch = exports.lh_alloc(8) >>> 0;
      const t2 = now();
      const code = exports.lh_project(inputPtr, inputLen, scratch, scratch + 4);
      sample.layoutMs = now() - t2;

      const t3 = now();
      const out = readOut(exports, scratch);
      sample.transferOutMs = now() - t3;
      sample.outputBytes += out.bytes;
      const t4 = now();
      const parsed = JSON.parse(out.text) as { ok: boolean; error?: string };
      sample.decodeMs = now() - t4;
      if (code !== 0 || parsed.ok === false) {
        throw new Error(parsed.error || "renderer call failed");
      }

      const scratch2 = exports.lh_alloc(8) >>> 0;
      const t5 = now();
      const rasterCode = exports.lh_raster(scratch2, scratch2 + 4);
      sample.rasterMs = now() - t5;
      const t6 = now();
      const rasterOut = readOut(exports, scratch2);
      sample.transferOutMs += now() - t6;
      sample.outputBytes += rasterOut.bytes;
      const t7 = now();
      const rasterParsed = JSON.parse(rasterOut.text) as {
        ok: boolean;
        error?: string;
        rgbaPtr: number;
        rgbaLen: number;
        width: number;
        height: number;
      };
      sample.decodeMs += now() - t7;
      if (rasterCode !== 0 || rasterParsed.ok === false) {
        throw new Error(rasterParsed.error || "renderer raster failed");
      }

      const t8 = now();
      const rgba = new Uint8Array(
        exports.memory.buffer,
        rasterParsed.rgbaPtr,
        rasterParsed.rgbaLen,
      );
      sample.readMs = now() - t8;
      sample.rgbaBytes = rasterParsed.rgbaLen;

      if (options?.present) {
        sample.presentationMs = options.present(rgba, rasterParsed.width, rasterParsed.height);
      }
      sample.totalMs = now() - start;
      return sample;
    } catch (error) {
      sample.ok = false;
      sample.error = error instanceof Error ? error.message : String(error);
      sample.totalMs = now() - start;
      if (record) {
        failures.push({ frame, error: sample.error, inputBytes: sample.inputBytes });
      }
      return sample;
    } finally {
      if (inputPtr !== 0) {
        exports.lh_dealloc(inputPtr, inputLen);
      }
    }
  };

  try {
    for (let i = 0; i < warmup; i += 1) {
      runFrame(-1 - i, false);
    }
    for (let frame = 0; frame < frames; frame += 1) {
      const sample = runFrame(frame, true);
      samples.push(sample);
    }
  } finally {
    exports.lh_dispose();
  }

  const okSamples = samples.filter((s) => s.ok);
  const stages = {} as Record<ProfileStage, StageStats>;
  for (const stage of PROFILE_STAGES) {
    stages[stage] = stats(okSamples.map((s) => stageValue(s, stage)));
  }
  const medianOf = (values: number[]): number => quantile([...values].sort((a, b) => a - b), 0.5);
  return {
    host: "node-wasm",
    frames,
    okFrames: okSamples.length,
    failedFrames: samples.length - okSamples.length,
    stages,
    total: stats(okSamples.map((s) => s.totalMs)),
    bytes: {
      inputMedian: medianOf(okSamples.map((s) => s.inputBytes)),
      outputMedian: medianOf(okSamples.map((s) => s.outputBytes)),
      rgbaMedian: medianOf(okSamples.map((s) => s.rgbaBytes)),
    },
    failures,
    samples,
  };
}