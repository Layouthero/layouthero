// PF23 browser harness: runs the real export runner (worker or main thread) on a generated
// document and reports the bytes, long tasks and progress. Nothing is mocked.
import { FORMAT_VERSION, parseId, planExportAll, sha256Hex, type Document, type Node } from "@layouthero/core";
import { planHandOver } from "@layouthero/export";
import { startAssets, startExportAll, startExportAreas, startPdf, type ExportRun } from "../../export/exportRunner.ts";
import type { ExportAreasResult, ExportAssetInput } from "../../export/exportAreas.ts";

const FILL_SHA = "a".repeat(64);
const LAYER_SHA = "b".repeat(64);
const ADJUST_SHA = "c".repeat(64);

async function gradientPng(width: number, height: number, seed: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, `rgb(${(seed * 70) % 256},40,200)`);
  gradient.addColorStop(1, `rgb(250,${(seed * 90) % 256},30)`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  context.fillStyle = "rgba(255,255,255,0.6)";
  for (let i = 0; i < 12; i += 1) context.fillRect((i * width) / 12, (i * height) / 12, width / 24, height / 24);
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}

function node(id: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 235, g: 238, b: 245, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function buildDocument(areas: number): Document {
  const fill = {
    fills: [{ id: "img", visible: true, opacity: 1, blend: "normal", paint: { kind: "image" as const, asset_ref: FILL_SHA, status: "ok" as const } }],
  };
  const nodes: Node[] = [];
  const areaList = [];
  for (let i = 0; i < areas; i += 1) {
    const ox = (i % 4) * 1100;
    const oy = Math.floor(i / 4) * 900;
    nodes.push(node(`bg${i}`, ox, oy, 1000, 800, { surface: fill }));
    nodes.push(node(`photo${i}`, ox + 40, oy + 40, 520, 390, { kind: "image", asset_ref: LAYER_SHA }));
    nodes.push(
      node(`tone${i}`, ox + 600, oy + 60, 360, 270, {
        kind: "image",
        asset_ref: ADJUST_SHA,
        surface: { image_adjust: { exposure: 0.2, saturation: -0.3, contrast: 0.25, decode: "ok", last_good: null } },
      } as Partial<Node>),
    );
    nodes.push(node(`card${i}`, ox + 80, oy + 500, 400, 200, { paint: { kind: "solid", r: 30, g: 90, b: 200, a: 255 } }));
    areaList.push({ id: parseId(`area-${i}`), name: `Area ${i + 1}`, rect: { x: ox, y: oy, width: 1000, height: 800 } });
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-pf23"), project_id: parseId("proj-pf23"), title: "PF23",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id), export_areas: areaList }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

async function assets(): Promise<ExportAssetInput[]> {
  return [
    { sha256: FILL_SHA, mimeType: "image/png", bytes: await gradientPng(1200, 900, 1) },
    { sha256: LAYER_SHA, mimeType: "image/png", bytes: await gradientPng(1600, 1200, 2) },
    { sha256: ADJUST_SHA, mimeType: "image/png", bytes: await gradientPng(900, 700, 3) },
  ];
}

interface Measured<T> {
  value: T;
  longTasks: number[];
  maxLongTaskMs: number;
  maxFrameGapMs: number;
  wallMs: number;
  /** Time from the call to the first progress event, in ms. */
  firstProgressMs: number | null;
  progress: Array<{ done: number; total: number; atMs: number }>;
  info: { runner: string; reason?: string };
  /** Time the main thread spent in the calling task (start up + structured clone). */
  startMs: number;
}

async function measure<T>(start: (onProgress: (done: number, total: number) => void) => ExportRun<T>, afterStart?: (run: ExportRun<T>, p: Array<{ done: number; total: number; atMs: number }>) => Promise<void>): Promise<Measured<T>> {
  const longTasks: number[] = [];
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push(entry.duration);
  });
  observer.observe({ type: "longtask" });
  let maxGap = 0;
  let last = performance.now();
  let running = true;
  const beat = () => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
    if (running) requestAnimationFrame(beat);
  };
  requestAnimationFrame(beat);
  await new Promise((r) => requestAnimationFrame(r));
  const progress: Array<{ done: number; total: number; atMs: number }> = [];
  const t0 = performance.now();
  const run = start((done, total) => progress.push({ done, total, atMs: performance.now() - t0 }));
  const startMs = performance.now() - t0;
  if (afterStart) await afterStart(run, progress);
  const value = await run.promise;
  const wallMs = performance.now() - t0;
  await new Promise((r) => requestAnimationFrame(r));
  running = false;
  // A task that ended just now may not be delivered yet; without this the one long task of a short run is lost.
  for (const entry of observer.takeRecords()) longTasks.push(entry.duration);
  observer.disconnect();
  return {
    value, longTasks, maxLongTaskMs: longTasks.reduce((a, b) => Math.max(a, b), 0), maxFrameGapMs: maxGap, wallMs,
    firstProgressMs: progress[0]?.atMs ?? null, progress, info: { ...run.info }, startMs,
  };
}

async function digest(result: ExportAreasResult) {
  if (!result.ok) return { ok: false as const, error: result.error, cancelled: result.cancelled === true };
  const files = [];
  for (const file of result.files) files.push({ name: file.fileName, sha: await sha256Hex(file.bytes), size: file.byteSize, width: file.width, height: file.height, recorded: file.sha256 });
  return { ok: true as const, files, manifest: result.manifestText, warnings: result.warnings.map((w) => w.message) };
}

const DOC_AREAS = 8;
const GENERATED_AT = "2026-12-21T00:00:00.000Z";
let cached: { document: Document; assets: ExportAssetInput[] } | null = null;
async function fixture(areas = DOC_AREAS) {
  if (!cached || cached.document.manifest.pages[0]!.export_areas!.length !== areas) cached = { document: buildDocument(areas), assets: await assets() };
  return cached;
}

async function exportOnce(mode: "worker" | "main", areas = DOC_AREAS, scale: 1 | 2 = 2) {
  const { document, assets: list } = await fixture(areas);
  const measured = await measure<ExportAreasResult>((onProgress) =>
    startExportAreas(
      { document, pageId: "page-1", scale, assets: list, generatedAt: GENERATED_AT },
      { forceMainThread: mode === "main", onProgress: (p) => onProgress(p.done, p.total) },
    ),
  );
  return { ...measured, value: await digest(measured.value) };
}

/** A page whose image fill and image layer are an SVG drawing: only the page can draw it. */
async function svgFixture() {
  const { document, assets: list } = await fixture(2);
  const circles = Array.from({ length: 200 }, (_, i) => `<circle cx="${(i * 37) % 600}" cy="${(i * 91) % 450}" r="${6 + (i % 20)}" fill="hsl(${(i * 47) % 360} 70% 50%)" fill-opacity=".7"/>`).join("");
  const bytes = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450">${circles}</svg>`);
  const drawn = list.map((asset) => (asset.sha256 === ADJUST_SHA ? asset : { ...asset, mimeType: "image/svg+xml", bytes }));
  return { document, assets: drawn };
}

/** As `exportOnce`, with SVG images. */
async function exportSvg(mode: "worker" | "main") {
  const { document, assets: drawn } = await svgFixture();
  const measured = await measure<ExportAreasResult>((onProgress) =>
    startExportAreas({ document, pageId: "page-1", scale: 2, assets: drawn, generatedAt: GENERATED_AT }, { forceMainThread: mode === "main", onProgress: (p) => onProgress(p.done, p.total) }),
  );
  return { ...measured, value: await digest(measured.value) };
}

/** "Export all" and "Assets" of the same page, whose areas have a PNG and a JPG row each. */
async function exportRowsSvg(which: "all" | "assets", mode: "worker" | "main") {
  const { document: plain, assets: list } = await svgFixture();
  const document = structuredClone(plain);
  for (const area of document.manifest.pages[0]!.export_areas!) area.export_settings = [{}, { format: "jpg", suffix: "-photo" }];
  const limits = { files: 100, bytes: 100_000_000 };
  const options = (onProgress: (done: number, total: number) => void) => ({ forceMainThread: mode === "main", onProgress });
  const sums = async (files: { path: string; bytes: Uint8Array }[]) => Promise.all(files.map(async ({ path, bytes }) => [path, await sha256Hex(bytes)]));
  if (which === "all") {
    const run = await measure((onProgress) => startExportAll({ document, entries: planExportAll(document), assets: list, limits, check: false }, options(onProgress)));
    const { value } = run;
    return { ...run, value: value.ok && value.kind === "made" ? { ok: true, files: value.files.length, sum: await sha256Hex(value.zip) } : { ok: false, value } };
  }
  const run = await measure((onProgress) => startAssets({ ...planHandOver(document, { audience: "person" }), assets: list, limits, zip: false }, options(onProgress)));
  const { value } = run;
  return { ...run, value: value.ok ? { ok: true, files: await sums(value.files), missing: value.missing.length } : { ok: false, value } };
}

/** What one copy of `value` costs on this machine, the median of five. */
function copyMs(value: unknown): number {
  const times = [0, 1, 2, 3, 4].map(() => {
    const from = performance.now();
    structuredClone(value);
    return performance.now() - from;
  });
  return times.sort((a, b) => a - b)[2]!;
}

/**
 * One small area of a page with many layers, in a project that stores many more files than the page
 * shows. Also reports what was posted to the worker, message by message.
 */
async function exportLarge(mode: "worker" | "main", layers: number, unusedFiles: number, unusedBytes: number) {
  const { document, assets: used } = await fixture(1);
  const page = document.manifest.pages[0]!;
  const extra = Array.from({ length: layers }, (_, i) =>
    node(`many${i}`, (i % 200) * 5, 200 + Math.floor(i / 200) * 5, 4, 4, { paint: { kind: "solid", r: i % 256, g: 90, b: 160, a: 255 } }),
  );
  const nodes = [...page.nodes, ...extra];
  const large = { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes, ordered_root_ids: nodes.map((n) => n.id) }] } };
  const unused = Array.from({ length: unusedFiles }, (_, i): ExportAssetInput => ({
    sha256: i.toString(16).padStart(64, "0"), mimeType: "image/png", bytes: new Uint8Array(unusedBytes).fill(i + 1),
  }));
  const posted: Array<{ nodes: number; bytes: number }> = [];
  const original = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (this: Worker, message: any, ...rest: any[]) {
    const files: ExportAssetInput[] = message.asset ? [message.asset] : (message.input?.assets ?? []);
    posted.push({ nodes: (message.nodes ?? message.input?.document.manifest.pages[0]?.nodes ?? []).length, bytes: files.reduce((sum, file) => sum + file.bytes.byteLength, 0) });
    return (original as (...args: unknown[]) => void).call(this, message, ...rest);
  } as typeof original;
  try {
    const measured = await measure<ExportAreasResult>((onProgress) =>
      startExportAreas(
        { document: large, pageId: "page-1", scale: 1, assets: [...unused, ...used], generatedAt: GENERATED_AT },
        { forceMainThread: mode === "main", onProgress: (p) => onProgress(p.done, p.total) },
      ),
    );
    const usedBytes = used.reduce((sum, file) => sum + file.bytes.byteLength, 0);
    return { ...measured, value: await digest(measured.value), posted, usedBytes, wholeCopyMs: copyMs(large), detached: [...unused, ...used].filter((file) => file.bytes.byteLength === 0).length };
  } finally {
    Worker.prototype.postMessage = original;
  }
}

async function pdfOnce(mode: "worker" | "main", areas = 4) {
  const { document, assets: list } = await fixture(areas);
  const exported = await startExportAreas({ document, pageId: "page-1", scale: 2, assets: list, generatedAt: GENERATED_AT }, {}).promise;
  if (!exported.ok) throw new Error(exported.error);
  const pages = exported.files.map((f) => ({ png: f.bytes, widthPx: f.width / f.scale, heightPx: f.height / f.scale }));
  const measured = await measure((onProgress) => startPdf(pages, { forceMainThread: mode === "main", onProgress }));
  const value = measured.value;
  return { ...measured, value: value.ok ? { ok: true, size: value.bytes.byteLength, sha: await sha256Hex(value.bytes) } : value };
}

async function cancelExport() {
  const { document, assets: list } = await fixture(DOC_AREAS);
  let cancelledAt = 0;
  const m = await measure<ExportAreasResult>(
    (onProgress) => startExportAreas({ document, pageId: "page-1", scale: 2, assets: list }, { onProgress: (p) => onProgress(p.done, p.total) }),
    async (run, progress) => {
      const until = performance.now() + 60_000;
      while (progress.length < 2 && performance.now() < until) await new Promise((r) => setTimeout(r, 5));
      cancelledAt = progress.length;
      run.cancel();
    },
  );
  const afterCancel = m.progress.length;
  await new Promise((r) => setTimeout(r, 400));
  return { value: await digest(m.value), progressAtCancel: cancelledAt, progressTotal: m.progress.length, afterCancel, info: m.info, wallMs: m.wallMs };
}

async function cancelPdf() {
  const { document, assets: list } = await fixture(4);
  const exported = await startExportAreas({ document, pageId: "page-1", scale: 2, assets: list, generatedAt: GENERATED_AT }, {}).promise;
  if (!exported.ok) throw new Error(exported.error);
  const pages = exported.files.map((f) => ({ png: f.bytes, widthPx: f.width / f.scale, heightPx: f.height / f.scale }));
  const run = startPdf(pages);
  run.cancel();
  return { value: await run.promise, info: { ...run.info } };
}

async function noWorkerFallback() {
  const { document, assets: list } = await fixture(2);
  const saved = (globalThis as unknown as { Worker: unknown }).Worker;
  (globalThis as unknown as { Worker: unknown }).Worker = undefined;
  try {
    const run = startExportAreas({ document, pageId: "page-1", scale: 1, assets: list, generatedAt: GENERATED_AT }, {});
    const value = await digest(await run.promise);
    return { value, info: { ...run.info } };
  } finally {
    (globalThis as unknown as { Worker: unknown }).Worker = saved;
  }
}

(window as unknown as { __pf23: unknown }).__pf23 = { exportOnce, exportSvg, exportRowsSvg, exportLarge, pdfOnce, cancelExport, cancelPdf, noWorkerFallback };
