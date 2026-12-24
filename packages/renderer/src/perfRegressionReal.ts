/**
 * PF25 — regression detector driven by the real renderer (Rust/WASM `lh_adapter`).
 *
 * Measured: `lh_project` with `raster:false` (stage `layout`: JSON parse, layout, display list)
 * and `lh_raster` (stage `raster`: the rasterizer into the session RGBA buffer), per frame, on a
 * fixture document, through {@link profileRendererOperation}.
 * Not measured: React commits, canvas presentation, DOM, IndexedDB, incremental `lh_patch`.
 *
 * The slowdown under test is a real build, not a loop in this file: `lh-adapter` compiled with the
 * cargo feature `perf-slowdown` repeats the real rasterizer inside `rasterize_pending`. The
 * production wasm has no such code and no `lh_perf_slowdown_passes` export.
 *
 * Thresholds are relative to an in-run baseline (never absolute ms). Rounds interleave the
 * reference build, the candidate and the slowed build, and each stage keeps the lowest per-round
 * median, which removes most host-load noise without hiding a real slowdown.
 */
import { fromJson, type Document } from "@layouthero/core";
import { profileRendererOperation } from "./profile.ts";
import { comparePerformance, freezePerfLimits, type PerfDecision, type PerfIdentity, type PerfLimits, type PerfReport } from "./perfRegression.ts";

export const PF25_REAL_SUITE_ID = "pf25-real-wasm-render-v1";
export const PF25_STAGES = ["layout", "raster"] as const;

export interface PerfFixtureOptions {
  nodes: number;
}

/** Fake grid of rectangles under one canvas frame; same wire shape as the PF13 scale fixture. */
export function buildPerfFixtureDocument(options: PerfFixtureOptions): Document {
  const count = Math.max(1, options.nodes);
  const cols = Math.max(10, Math.ceil(Math.sqrt(count)));
  const ids = Array.from({ length: count }, (_, i) => `perf-${i}`);
  const node = (id: string, i: number) => ({
    id,
    kind: "rect",
    name: `Item ${i + 1}`,
    parent_id: "canvas",
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 8 + (i % cols) * 22, y: 8 + Math.floor(i / cols) * 18, width: 18, height: 14, rotation: 0.0 },
    layout: "none",
    size_mode: ["fixed", "fixed"],
    min: [0.0, 0.0],
    max: [100000.0, 100000.0],
    paint: { solid: { r: 40 + ((i * 19) % 180), g: 60 + ((i * 37) % 170), b: 100 + ((i * 23) % 140), a: 255 } },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  });
  const root = {
    ...node("canvas", 0),
    kind: "frame",
    name: "Canvas",
    parent_id: null,
    children: ids,
    geometry: { x: 0.0, y: 0.0, width: 640.0, height: 400.0, rotation: 0.0 },
    paint: { solid: { r: 245, g: 246, b: 248, a: 255 } },
  };
  return fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-pf25-fixture",
        project_id: "proj-pf25-fixture",
        title: "PF25 fixture",
        created_at: "2026-12-21T00:00:00Z",
        updated_at: "2026-12-21T00:00:00Z",
        pages: [{ id: "page-pf25", name: "Perf", nodes: [root, ...ids.map(node)], ordered_root_ids: ["canvas"] }],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    }),
  );
}

export interface RealMeasureOptions {
  document: Document;
  width: number;
  height: number;
  frames: number;
  warmup: number;
}

/** Median per-frame stage times of one fresh wasm instance. */
export async function measureRealStages(wasmBytes: Uint8Array, options: RealMeasureOptions): Promise<Record<string, number>> {
  const summary = await profileRendererOperation(
    wasmBytes,
    { document: options.document, width: options.width, height: options.height },
    { frames: options.frames, warmup: options.warmup },
  );
  if (summary.failedFrames > 0 || summary.okFrames !== options.frames) {
    throw new Error(`real render failed: ${JSON.stringify(summary.failures.slice(0, 1))}`);
  }
  return { layout: summary.stages.layout.medianMs, raster: summary.stages.raster.medianMs };
}

export interface RealBuilds {
  /** Reference build: sets the in-run baseline and the frozen limits. */
  baseline: Uint8Array;
  /** Build under test. Pass the same unmodified bytes to prove "no false positive". */
  candidate: Uint8Array;
  /** Build compiled with `--features perf-slowdown`. */
  slowed: Uint8Array;
}

export interface RealRunOptions extends Omit<RealMeasureOptions, "document"> {
  document: Document;
  rounds: number;
  /** Limit = baseline × factor (relative, in-run). */
  factor: number;
  identity: PerfIdentity;
  loadAvg1m?: () => number;
}

export interface RealRunReport {
  identity: PerfIdentity;
  factor: number;
  rounds: number;
  baseline: PerfReport;
  candidate: PerfReport;
  slowed: PerfReport;
  limits: PerfLimits;
  candidateDecision: PerfDecision;
  slowedDecision: PerfDecision;
  ratios: { candidate: Record<string, number>; slowed: Record<string, number> };
  loadAvg1m: { start: number | null; end: number | null };
  perRound: Array<{ round: number; baseline: Record<string, number>; candidate: Record<string, number>; slowed: Record<string, number> }>;
}

function lowest(rounds: Array<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const stage of PF25_STAGES) out[stage] = Math.min(...rounds.map((r) => r[stage] ?? Number.POSITIVE_INFINITY));
  return out;
}

/** Interleaves baseline / candidate / slowed rounds and returns decisions against frozen limits. */
export async function runRealRegression(builds: RealBuilds, options: RealRunOptions): Promise<RealRunReport> {
  const load = options.loadAvg1m ?? (() => null as unknown as number);
  const start = load();
  const perRound: RealRunReport["perRound"] = [];
  for (let round = 0; round < options.rounds; round += 1) {
    const base = await measureRealStages(builds.baseline, options);
    const candidate = await measureRealStages(builds.candidate, options);
    const slowed = await measureRealStages(builds.slowed, options);
    perRound.push({ round, baseline: base, candidate, slowed });
  }
  const mk = (stages: Record<string, number>): PerfReport => ({ ...options.identity, stages });
  const baseline = mk(lowest(perRound.map((r) => r.baseline)));
  const candidate = mk(lowest(perRound.map((r) => r.candidate)));
  const slowed = mk(lowest(perRound.map((r) => r.slowed)));
  const limits = freezePerfLimits(baseline, options.factor);
  const ratio = (report: PerfReport) =>
    Object.fromEntries(PF25_STAGES.map((s) => [s, report.stages[s]! / baseline.stages[s]!]));
  return {
    identity: options.identity,
    factor: options.factor,
    rounds: options.rounds,
    baseline,
    candidate,
    slowed,
    limits,
    candidateDecision: comparePerformance(limits, candidate),
    slowedDecision: comparePerformance(limits, slowed),
    ratios: { candidate: ratio(candidate), slowed: ratio(slowed) },
    loadAvg1m: { start: Number.isFinite(start) ? start : null, end: (() => { const e = load(); return Number.isFinite(e) ? e : null; })() },
    perRound,
  };
}

/** True when the wasm exports the test-only slowdown marker (i.e. it is NOT a production build). */
export async function wasmHasSlowdownExport(wasmBytes: Uint8Array): Promise<boolean> {
  return WebAssembly.Module.exports(await WebAssembly.compile(wasmBytes as BufferSource)).some(
    (entry) => entry.name === "lh_perf_slowdown_passes",
  );
}
