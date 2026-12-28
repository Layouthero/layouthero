// PF23: runs the area export, the raster PDF and (V5-F14) a picture in a Web Worker when the browser can, on the main
// thread otherwise. The caller gets progress, a cancel handle and which runner was used (the UI says
// so). The worker path produces the same bytes as the main-thread path (tested in Chromium).
import type { RustRenderer } from "@layouthero/renderer";
import type { Document, ExportAreaScale } from "@layouthero/core";
import { translateNow, getLocaleSnapshot, getLayoutStressSnapshot } from "../i18n/index.ts";
import { readAppVersion, versionedAssetUrl } from "../offline/version.ts";
import { rasterizeSvgDataUrl } from "../canvas/rendererAssets.ts";
import { loadCanvasRenderer, WASM_ASSET_PATH } from "../canvas/wasmArtifact.ts";
import {
  exportAreasToPng,
  exportReferencedAssets,
  type ExportAreasProgress,
  type ExportAreasResult,
  type ExportAssetInput,
} from "./exportAreas.ts";
import { buildPdf, PdfExportError, type PdfPageInput } from "./pdf.ts";
import { assetPart, documentShell, nodeParts, pagesShell, pdfPart, postParts, type PartMaker } from "./exportParts.ts";
import type { ExportAllRunInput, ExportAllRunResult } from "./rows/exportAllRun.ts";
import type { AssetsRunInput, AssetsRunResult } from "./assets/assetsRun.ts";
import type { JobMessage, WorkerReply, WorkerRequest } from "./exportAreas.worker.ts";
import type { PictureRunInput, PictureRunResult, PictureStage } from "./exportPicture.ts";

/** Why the export is not running in a worker. Shown to the user. */
export type MainThreadReason = "no-worker" | "no-offscreen" | "main-thread-requested" | "worker-failed";

export interface ExportRunInfo {
  runner: "worker" | "main";
  /** Set when `runner` is `main`. */
  reason?: MainThreadReason;
}

export interface ExportRun<T> {
  /** Resolves with the outcome; a cancelled run resolves with `cancelled`, it never rejects for that. */
  promise: Promise<T>;
  cancel(): void;
  info: ExportRunInfo;
}

export interface ExportAreasRunInput {
  document: Document;
  pageId: string;
  scale: ExportAreaScale;
  assets: ExportAssetInput[];
  areaIds?: string[];
  generatedAt?: string;
  includeShadows?: boolean;
}

export interface ExportRunOptions {
  onProgress?: (progress: ExportAreasProgress) => void;
  /** A renderer supplied by the caller (tests, previews) always runs on the main thread. */
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  /** Force the main-thread path (the byte-equality test and the before/after measurement). */
  forceMainThread?: boolean;
}

export function workerReason(forceMain: boolean): MainThreadReason | null {
  if (forceMain) return "main-thread-requested";
  if (typeof Worker === "undefined") return "no-worker";
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap !== "function") return "no-offscreen";
  return null;
}

function cancelledResult(): ExportAreasResult {
  return { ok: false, error: translateNow("exportAreas.progress.cancelled"), cancelled: true };
}

function newWorker(): Worker {
  return new Worker(new URL("./exportAreas.worker.ts", import.meta.url), { type: "module" });
}

function wasmUrl(): string {
  return new URL(versionedAssetUrl(WASM_ASSET_PATH, readAppVersion()), globalThis.location?.href ?? "http://localhost/").href;
}

let jobCounter = 0;

/** Post a job and its parts. `failed` runs when a part cannot be copied (out of memory). */
function postJob(worker: Worker, job: JobMessage, parts: readonly PartMaker[], alive: () => boolean, failed: () => void): void {
  const post = (message: WorkerRequest, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
  post(job);
  void postParts(parts, (part, transfer) => post({ type: "part", ...part }, transfer), alive).then(
    (complete) => complete && post({ type: "go" }),
    () => alive() && failed(),
  );
}

/**
 * Answers the worker's requests for the pixels of an SVG image, which only the page can draw. One at a time, with a turn
 * for the page between them, so that many images do not add up to one long stop.
 */
function svgForWorker(alive: () => boolean): (worker: Worker, request: Extract<WorkerReply, { type: "svg" }>) => void {
  let last: Promise<void> = Promise.resolve();
  return (worker, { id, url, edge }) => {
    last = last.then(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!alive()) return;
      const pixels = await rasterizeSvgDataUrl(url, edge).catch(() => null);
      const answer: WorkerRequest = { type: "svg-pixels", id, pixels };
      if (alive()) worker.postMessage(answer, pixels ? [pixels.rgba.buffer] : []);
    });
  };
}

function runOnMain(input: ExportAreasRunInput, options: ExportRunOptions, reason: MainThreadReason): ExportRun<ExportAreasResult> {
  const controller = new AbortController();
  const promise = (async (): Promise<ExportAreasResult> => {
    let renderer: RustRenderer | null = null;
    try {
      renderer = await (options.loadRenderer ?? loadCanvasRenderer)(controller.signal);
      if (controller.signal.aborted) return cancelledResult();
      return await exportAreasToPng({
        ...input,
        renderer,
        signal: controller.signal,
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      });
    } catch (cause) {
      if (controller.signal.aborted) return cancelledResult();
      throw cause;
    } finally {
      renderer?.dispose();
    }
  })();
  return { promise, cancel: () => controller.abort(), info: { runner: "main", reason } };
}

/** Render the export areas to PNG files. */
export function startExportAreas(input: ExportAreasRunInput, options: ExportRunOptions = {}): ExportRun<ExportAreasResult> {
  const reason =
    options.loadRenderer !== undefined
      ? ("main-thread-requested" as const)
      : options.forceMainThread
        ? ("main-thread-requested" as const)
        : workerReason(false);
  if (reason) return runOnMain(input, options, reason);
  const referenced = exportReferencedAssets(input.document, input.pageId, input.assets);

  let worker: Worker | null = null;
  let settled = false;
  let fallback: ExportRun<ExportAreasResult> | null = null;
  let resolveRun: (result: ExportAreasResult) => void = () => {};
  const info: ExportRunInfo = { runner: "worker" };
  const promise = new Promise<ExportAreasResult>((resolve) => {
    resolveRun = resolve;
  });
  const finish = (result: ExportAreasResult) => {
    if (settled) return;
    settled = true;
    worker?.terminate();
    worker = null;
    resolveRun(result);
  };
  const jobId = (jobCounter += 1);
  const toMain = () => {
    worker?.terminate();
    worker = null;
    info.runner = "main";
    info.reason = "worker-failed";
    fallback = runOnMain(input, options, "worker-failed");
    void fallback.promise.then(finish, (cause) => {
      settled = true;
      resolveRun({ ok: false, error: translateNow("exportAreas.msg.renderFailed", { message: cause instanceof Error ? cause.message : String(cause) }) });
    });
  };
  try {
    worker = newWorker();
  } catch {
    return runOnMain(input, options, "worker-failed");
  }
  const drawSvg = svgForWorker(() => !settled && !fallback);
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const message = event.data;
    if (message.jobId !== jobId) return;
    if (message.type === "svg") drawSvg(event.currentTarget as Worker, message);
    else if (message.type === "progress") options.onProgress?.({ done: message.done, total: message.total, areaName: message.areaName });
    else if (message.type === "export-done") finish(message.result);
    else if (message.type === "fatal") toMain();
  };
  worker.onerror = () => {
    if (!settled && !fallback) toMain();
  };
  const { assets: _assets, document, ...rest } = input;
  postJob(
    worker,
    {
      type: "export",
      jobId,
      wasmUrl: wasmUrl(),
      locale: getLocaleSnapshot(),
      layoutStress: getLayoutStressSnapshot(),
      input: { ...rest, document: documentShell(document, input.pageId) },
    },
    [...nodeParts(document, input.pageId), ...referenced.map(assetPart)],
    () => !settled && !fallback,
    toMain,
  );
  return {
    promise,
    info,
    cancel: () => {
      if (settled) return;
      fallback?.cancel();
      finish(cancelledResult());
    },
  };
}

export type PdfRunResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: PdfExportError["code"] | "failed"; cancelled?: true };

export interface PdfRunOptions {
  onProgress?: (done: number, total: number) => void;
  forceMainThread?: boolean;
}

/** Build the raster PDF (one page per area). Identical bytes on both runners. */
export function startPdf(pages: PdfPageInput[], options: PdfRunOptions = {}): ExportRun<PdfRunResult> {
  const reason = options.forceMainThread ? ("main-thread-requested" as const) : typeof Worker === "undefined" ? ("no-worker" as const) : null;
  const runMain = (why: MainThreadReason): ExportRun<PdfRunResult> => {
    const controller = new AbortController();
    const promise = buildPdf(pages, {
      signal: controller.signal,
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    }).then(
      (bytes): PdfRunResult => ({ ok: true, bytes }),
      (cause: unknown): PdfRunResult =>
        cause instanceof PdfExportError
          ? { ok: false, code: cause.code, ...(cause.code === "cancelled" ? { cancelled: true as const } : {}) }
          : { ok: false, code: "failed" },
    );
    return { promise, cancel: () => controller.abort(), info: { runner: "main", reason: why } };
  };
  if (reason) return runMain(reason);
  let worker: Worker;
  try {
    worker = newWorker();
  } catch {
    return runMain("worker-failed");
  }
  const jobId = (jobCounter += 1);
  let settled = false;
  let resolveRun: (result: PdfRunResult) => void = () => {};
  const promise = new Promise<PdfRunResult>((resolve) => {
    resolveRun = resolve;
  });
  const info: ExportRunInfo = { runner: "worker" };
  let fallback: ExportRun<PdfRunResult> | null = null;
  const finish = (result: PdfRunResult) => {
    if (settled) return;
    settled = true;
    worker.terminate();
    resolveRun(result);
  };
  const toMain = () => {
    worker.terminate();
    info.runner = "main";
    info.reason = "worker-failed";
    fallback = runMain("worker-failed");
    void fallback.promise.then((result) => {
      settled = true;
      resolveRun(result);
    });
  };
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const message = event.data;
    if (message.jobId !== jobId) return;
    if (message.type === "progress") options.onProgress?.(message.done, message.total);
    else if (message.type === "pdf-done") finish({ ok: true, bytes: message.bytes });
    else if (message.type === "pdf-error") finish({ ok: false, code: message.code });
    else if (message.type === "fatal") toMain();
  };
  worker.onerror = () => {
    if (!settled && !fallback) toMain();
  };
  postJob(worker, { type: "pdf", jobId }, pages.map(pdfPart), () => !settled && !fallback, toMain);
  return {
    promise,
    info,
    cancel: () => {
      if (settled) return;
      fallback?.cancel();
      finish({ ok: false, code: "cancelled", cancelled: true });
    },
  };
}

export interface PictureRunOptions {
  onStage?: (stage: PictureStage) => void;
  forceMainThread?: boolean;
}

function cancelledPicture(): PictureRunResult {
  return { ok: false, message: translateNow("core.picture.cancelled"), cancelled: true };
}

function failedPicture(): PictureRunResult {
  return { ok: false, message: translateNow("picture.failed") };
}

function pictureOnMain(input: PictureRunInput, options: PictureRunOptions, reason: MainThreadReason): ExportRun<PictureRunResult> {
  const controller = new AbortController();
  const promise = (async (): Promise<PictureRunResult> => {
    let renderer: RustRenderer | null = null;
    try {
      // Loaded here so that the drawing and the encoders are not part of what the app starts with.
      const [{ exportPicture }, { loadEncoder }] = await Promise.all([import("./exportPicture.ts"), import("./encoderLoader.ts")]);
      renderer = await loadCanvasRenderer(controller.signal);
      return await exportPicture(input, {
        renderer,
        encoders: loadEncoder,
        signal: controller.signal,
        ...(options.onStage ? { onStage: options.onStage } : {}),
      });
    } catch (cause) {
      return controller.signal.aborted ? cancelledPicture() : failedPicture();
    } finally {
      renderer?.dispose();
    }
  })();
  return { promise, cancel: () => controller.abort(), info: { runner: "main", reason } };
}

/** Make one picture of layers or of an export area. The file is complete or there is none. */
export function startPicture(input: PictureRunInput, options: PictureRunOptions = {}): ExportRun<PictureRunResult> {
  const reason = workerReason(options.forceMainThread === true);
  if (reason) return pictureOnMain(input, options, reason);
  const pageId = input.request.page_id;
  const referenced = exportReferencedAssets(input.document, pageId, input.assets);
  let worker: Worker;
  try {
    worker = newWorker();
  } catch {
    return pictureOnMain(input, options, "worker-failed");
  }
  const jobId = (jobCounter += 1);
  let settled = false;
  let fallback: ExportRun<PictureRunResult> | null = null;
  let resolveRun: (result: PictureRunResult) => void = () => {};
  const promise = new Promise<PictureRunResult>((resolve) => {
    resolveRun = resolve;
  });
  const info: ExportRunInfo = { runner: "worker" };
  const finish = (result: PictureRunResult) => {
    if (settled) return;
    settled = true;
    worker.terminate();
    resolveRun(result);
  };
  const toMain = () => {
    worker.terminate();
    info.runner = "main";
    info.reason = "worker-failed";
    fallback = pictureOnMain(input, options, "worker-failed");
    void fallback.promise.then(finish);
  };
  const drawSvg = svgForWorker(() => !settled && !fallback);
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const message = event.data;
    if (message.jobId !== jobId) return;
    if (message.type === "svg") drawSvg(worker, message);
    else if (message.type === "picture-stage") options.onStage?.(message.stage);
    else if (message.type === "picture-done") finish(message.result);
    else if (message.type === "fatal") toMain();
  };
  worker.onerror = () => {
    if (!settled && !fallback) toMain();
  };
  postJob(
    worker,
    {
      type: "picture",
      jobId,
      wasmUrl: wasmUrl(),
      locale: getLocaleSnapshot(),
      layoutStress: getLayoutStressSnapshot(),
      input: { document: documentShell(input.document, pageId), request: input.request },
    },
    [...nodeParts(input.document, pageId), ...referenced.map(assetPart)],
    () => !settled && !fallback,
    toMain,
  );
  return {
    promise,
    info,
    cancel: () => {
      if (settled) return;
      fallback?.cancel();
      finish(cancelledPicture());
    },
  };
}

export interface ExportAllRunOptions {
  onProgress?: (done: number, total: number) => void;
  /** A renderer supplied by the caller (tests) always runs on the main thread. */
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  forceMainThread?: boolean;
}

const cancelledAll = (): ExportAllRunResult => ({ ok: false, cancelled: true, message: translateNow("exportAreas.progress.cancelled") });
const failedAll = (): ExportAllRunResult => ({ ok: false, message: translateNow("exportAll.failed") });

function allOnMain(input: ExportAllRunInput, options: ExportAllRunOptions, reason: MainThreadReason): ExportRun<ExportAllRunResult> {
  const controller = new AbortController();
  const promise = (async (): Promise<ExportAllRunResult> => {
    let renderer: RustRenderer | null = null;
    try {
      const [{ runExportAll }, { loadEncoder }] = await Promise.all([import("./rows/exportAllRun.ts"), import("./encoderLoader.ts")]);
      renderer = await (options.loadRenderer ?? loadCanvasRenderer)(controller.signal);
      return await runExportAll(input, {
        renderer,
        encoders: loadEncoder,
        signal: controller.signal,
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      });
    } catch {
      return controller.signal.aborted ? cancelledAll() : failedAll();
    } finally {
      renderer?.dispose();
    }
  })();
  return { promise, cancel: () => controller.abort(), info: { runner: "main", reason } };
}

/** "Export all": say which files will be missing, or make them and the ZIP. */
export function startExportAll(input: ExportAllRunInput, options: ExportAllRunOptions = {}): ExportRun<ExportAllRunResult> {
  const reason = options.loadRenderer !== undefined ? ("main-thread-requested" as const) : workerReason(options.forceMainThread === true);
  if (reason) return allOnMain(input, options, reason);
  const referenced = new Map<string, ExportAssetInput>();
  for (const page of input.document.manifest.pages) {
    for (const asset of exportReferencedAssets(input.document, page.id.value, input.assets)) referenced.set(asset.sha256, asset);
  }
  let worker: Worker;
  try {
    worker = newWorker();
  } catch {
    return allOnMain(input, options, "worker-failed");
  }
  const jobId = (jobCounter += 1);
  let settled = false;
  let fallback: ExportRun<ExportAllRunResult> | null = null;
  let resolveRun: (result: ExportAllRunResult) => void = () => {};
  const promise = new Promise<ExportAllRunResult>((resolve) => {
    resolveRun = resolve;
  });
  const info: ExportRunInfo = { runner: "worker" };
  const finish = (result: ExportAllRunResult) => {
    if (settled) return;
    settled = true;
    worker.terminate();
    resolveRun(result);
  };
  const toMain = () => {
    worker.terminate();
    info.runner = "main";
    info.reason = "worker-failed";
    fallback = allOnMain(input, options, "worker-failed");
    void fallback.promise.then(finish);
  };
  const drawSvg = svgForWorker(() => !settled && !fallback);
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const message = event.data;
    if (message.jobId !== jobId) return;
    if (message.type === "svg") drawSvg(worker, message);
    else if (message.type === "export-all-progress") options.onProgress?.(message.done, message.total);
    else if (message.type === "export-all-done") finish(message.result);
    else if (message.type === "fatal") toMain();
  };
  worker.onerror = () => {
    if (!settled && !fallback) toMain();
  };
  const { assets: _assets, document, ...rest } = input;
  postJob(
    worker,
    {
      type: "export-all",
      jobId,
      wasmUrl: wasmUrl(),
      locale: getLocaleSnapshot(),
      layoutStress: getLayoutStressSnapshot(),
      input: { ...rest, document: pagesShell(document) },
    },
    [...document.manifest.pages.flatMap((page) => nodeParts(document, page.id.value)), ...[...referenced.values()].map(assetPart)],
    () => !settled && !fallback,
    toMain,
  );
  return {
    promise,
    info,
    cancel: () => {
      if (settled) return;
      fallback?.cancel();
      finish(cancelledAll());
    },
  };
}

const cancelledAssets = (): AssetsRunResult => ({ ok: false, cancelled: true, message: translateNow("exportAreas.progress.cancelled") });

function assetsOnMain(input: AssetsRunInput, options: ExportAllRunOptions, reason: MainThreadReason): ExportRun<AssetsRunResult> {
  const controller = new AbortController();
  const promise = (async (): Promise<AssetsRunResult> => {
    let renderer: RustRenderer | null = null;
    try {
      const [{ runAssets }, { loadEncoder }] = await Promise.all([import("./assets/assetsRun.ts"), import("./encoderLoader.ts")]);
      renderer = await (options.loadRenderer ?? loadCanvasRenderer)(controller.signal);
      return await runAssets(input, {
        renderer,
        encoders: loadEncoder,
        signal: controller.signal,
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      });
    } catch {
      return controller.signal.aborted ? cancelledAssets() : { ok: false, message: translateNow("exportAll.failed") };
    } finally {
      renderer?.dispose();
    }
  })();
  return { promise, cancel: () => controller.abort(), info: { runner: "main", reason } };
}

/** "Assets": make the listed files, one by one or as one ZIP. */
export function startAssets(input: AssetsRunInput, options: ExportAllRunOptions = {}): ExportRun<AssetsRunResult> {
  const reason = options.loadRenderer !== undefined ? ("main-thread-requested" as const) : workerReason(options.forceMainThread === true);
  if (reason) return assetsOnMain(input, options, reason);
  let worker: Worker;
  try {
    worker = newWorker();
  } catch {
    return assetsOnMain(input, options, "worker-failed");
  }
  const jobId = (jobCounter += 1);
  let settled = false;
  let fallback: ExportRun<AssetsRunResult> | null = null;
  let resolveRun: (result: AssetsRunResult) => void = () => {};
  const promise = new Promise<AssetsRunResult>((resolve) => {
    resolveRun = resolve;
  });
  const info: ExportRunInfo = { runner: "worker" };
  const finish = (result: AssetsRunResult) => {
    if (settled) return;
    settled = true;
    worker.terminate();
    resolveRun(result);
  };
  const toMain = () => {
    worker.terminate();
    info.runner = "main";
    info.reason = "worker-failed";
    fallback = assetsOnMain(input, options, "worker-failed");
    void fallback.promise.then(finish);
  };
  const drawSvg = svgForWorker(() => !settled && !fallback);
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const message = event.data;
    if (message.jobId !== jobId) return;
    if (message.type === "svg") drawSvg(worker, message);
    else if (message.type === "assets-progress") options.onProgress?.(message.done, message.total);
    else if (message.type === "assets-done") finish(message.result);
    else if (message.type === "fatal") toMain();
  };
  worker.onerror = () => {
    if (!settled && !fallback) toMain();
  };
  const { assets, document, ...rest } = input;
  postJob(
    worker,
    {
      type: "assets",
      jobId,
      wasmUrl: wasmUrl(),
      locale: getLocaleSnapshot(),
      layoutStress: getLayoutStressSnapshot(),
      input: { ...rest, document: pagesShell(document) },
    },
    [...document.manifest.pages.flatMap((page) => nodeParts(document, page.id.value)), ...assets.map(assetPart)],
    () => !settled && !fallback,
    toMain,
  );
  return {
    promise,
    info,
    cancel: () => {
      if (settled) return;
      fallback?.cancel();
      finish(cancelledAssets());
    },
  };
}
