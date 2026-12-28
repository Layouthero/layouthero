// PF23: area export, raster PDF and (V5-F14) a picture of layers or of an area in a Web Worker. The page posts the job, then the layers, stored
// assets and PDF pages in parts (exportParts.ts), then "go"; the worker opens its own WASM renderer,
// renders each area and posts progress and the result back. An SVG image is drawn by the page, which has the browser's
// SVG engine: the worker asks for its pixels and goes on with them. Cancel = the page terminates the worker.
import { openRustRenderer } from "@layouthero/renderer";
import type { Document, Node, PictureRequest } from "@layouthero/core";
import type { ExportAreaScale } from "@layouthero/core";
import { setLayoutStress, setLocale, type Locale } from "../i18n/index.ts";
import { exportAreasToPng, type ExportAreasResult, type ExportAssetInput } from "./exportAreas.ts";
import { withNodes, withPageNodes, type ExportPart } from "./exportParts.ts";
import { runExportAll, type ExportAllRunInput, type ExportAllRunResult } from "./rows/exportAllRun.ts";
import { runAssets, type AssetsRunInput, type AssetsRunResult } from "./assets/assetsRun.ts";
import { buildPdf, PdfExportError, type PdfErrorCode, type PdfPageInput } from "./pdf.ts";
import { exportPicture, type PictureRunResult, type PictureStage } from "./exportPicture.ts";
import { loadEncoder } from "./encoderLoader.ts";
import { drawSvgWith, type SvgPixels } from "../canvas/rendererAssets.ts";

export interface ExportJobMessage {
  type: "export";
  jobId: number;
  wasmUrl: string;
  locale: Locale;
  layoutStress: boolean;
  input: {
    /** The exported page only, without its layers. */
    document: Document;
    pageId: string;
    scale: ExportAreaScale;
    areaIds?: string[];
    generatedAt?: string;
  };
}

export interface PdfJobMessage {
  type: "pdf";
  jobId: number;
}

export interface PictureJobMessage {
  type: "picture";
  jobId: number;
  wasmUrl: string;
  locale: Locale;
  layoutStress: boolean;
  input: {
    /** The page of the picture only, without its layers. */
    document: Document;
    request: PictureRequest;
  };
}

export interface ExportAllJobMessage {
  type: "export-all";
  jobId: number;
  wasmUrl: string;
  locale: Locale;
  layoutStress: boolean;
  /** Every page without its layers. */
  input: Omit<ExportAllRunInput, "assets">;
}

export interface AssetsJobMessage {
  type: "assets";
  jobId: number;
  wasmUrl: string;
  locale: Locale;
  layoutStress: boolean;
  /** Every page without its layers. */
  input: Omit<AssetsRunInput, "assets">;
}

export type JobMessage = ExportJobMessage | PdfJobMessage | PictureJobMessage | ExportAllJobMessage | AssetsJobMessage;
export type WorkerRequest = JobMessage | ({ type: "part" } & ExportPart) | { type: "go" } | { type: "svg-pixels"; id: number; pixels: SvgPixels | null };

export type WorkerReply =
  | { type: "progress"; jobId: number; done: number; total: number; areaName: string }
  | { type: "export-done"; jobId: number; result: ExportAreasResult }
  | { type: "pdf-done"; jobId: number; bytes: Uint8Array }
  | { type: "picture-stage"; jobId: number; stage: PictureStage }
  | { type: "picture-done"; jobId: number; result: PictureRunResult }
  | { type: "export-all-progress"; jobId: number; done: number; total: number }
  | { type: "export-all-done"; jobId: number; result: ExportAllRunResult }
  | { type: "assets-progress"; jobId: number; done: number; total: number }
  | { type: "assets-done"; jobId: number; result: AssetsRunResult }
  | { type: "pdf-error"; jobId: number; code: PdfErrorCode; message: string }
  | { type: "svg"; jobId: number; id: number; url: string; edge?: number }
  | { type: "fatal"; jobId: number; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerReply, transfer?: Transferable[]) => void;
};

function transferables(chunks: Uint8Array[]): Transferable[] {
  return chunks
    .filter((bytes) => bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
    .map((bytes) => bytes.buffer as ArrayBuffer);
}

const AWAKE_MS = 50;

// One worker serves one job.
let job: JobMessage | null = null;
const nodes: Node[] = [];
const pageNodes = new Map<string, Node[]>();
const assets: ExportAssetInput[] = [];
const pdfPages: PdfPageInput[] = [];

const waiting = new Map<number, (pixels: SvgPixels | null) => void>();
let asked = 0;
drawSvgWith(
  (url, edge) =>
    new Promise((resolve) => {
      asked += 1;
      waiting.set(asked, resolve);
      scope.postMessage({ type: "svg", jobId: job!.jobId, id: asked, url, ...(edge === undefined ? {} : { edge }) });
    }),
);

/** The engine of this worker, speaking the language the page speaks. */
async function openRenderer(message: ExportJobMessage | PictureJobMessage | ExportAllJobMessage | AssetsJobMessage) {
  setLocale(message.locale);
  setLayoutStress(message.layoutStress);
  const response = await fetch(message.wasmUrl);
  if (!response.ok) throw new Error(`WASM artifact: HTTP ${response.status}`);
  return openRustRenderer(new Uint8Array(await response.arrayBuffer()));
}

async function runPicture(message: PictureJobMessage): Promise<void> {
  const renderer = await openRenderer(message);
  try {
    const result = await exportPicture(
      { ...message.input, document: withNodes(message.input.document, nodes), assets },
      { renderer, encoders: loadEncoder, onStage: (stage) => scope.postMessage({ type: "picture-stage", jobId: message.jobId, stage }) },
    );
    scope.postMessage({ type: "picture-done", jobId: message.jobId, result }, result.ok ? transferables([result.bytes]) : []);
  } finally {
    renderer.dispose();
  }
}

async function runAll(message: ExportAllJobMessage): Promise<void> {
  const renderer = await openRenderer(message);
  try {
    const result = await runExportAll(
      { ...message.input, document: withPageNodes(message.input.document, pageNodes), assets },
      { renderer, encoders: loadEncoder, onProgress: (done, total) => scope.postMessage({ type: "export-all-progress", jobId: message.jobId, done, total }) },
    );
    scope.postMessage({ type: "export-all-done", jobId: message.jobId, result }, result.ok && result.kind === "made" ? transferables([result.zip]) : []);
  } finally {
    renderer.dispose();
  }
}

async function runAssetsJob(message: AssetsJobMessage): Promise<void> {
  const renderer = await openRenderer(message);
  try {
    const result = await runAssets(
      { ...message.input, document: withPageNodes(message.input.document, pageNodes), assets },
      { renderer, encoders: loadEncoder, onProgress: (done, total) => scope.postMessage({ type: "assets-progress", jobId: message.jobId, done, total }) },
    );
    scope.postMessage(
      { type: "assets-done", jobId: message.jobId, result },
      result.ok ? transferables(result.zip ? [result.zip] : result.files.map((file) => file.bytes)) : [],
    );
  } finally {
    renderer.dispose();
  }
}

async function runExport(message: ExportJobMessage): Promise<void> {
  const renderer = await openRenderer(message);
  try {
    const result = await exportAreasToPng({
      ...message.input,
      document: withNodes(message.input.document, nodes),
      assets,
      renderer,
      onProgress: (progress) => scope.postMessage({ type: "progress", jobId: message.jobId, ...progress }),
    });
    scope.postMessage(
      { type: "export-done", jobId: message.jobId, result },
      result.ok ? transferables(result.files.map((file) => file.bytes)) : [],
    );
  } finally {
    renderer.dispose();
  }
}

async function runPdf(message: PdfJobMessage): Promise<void> {
  try {
    const bytes = await buildPdf(pdfPages, {
      onProgress: (done, total) => scope.postMessage({ type: "progress", jobId: message.jobId, done, total, areaName: "" }),
    });
    scope.postMessage({ type: "pdf-done", jobId: message.jobId, bytes }, transferables([bytes]));
  } catch (cause) {
    if (cause instanceof PdfExportError) {
      scope.postMessage({ type: "pdf-error", jobId: message.jobId, code: cause.code, message: cause.message });
      return;
    }
    throw cause;
  }
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "part") {
    for (const node of message.nodes ?? []) nodes.push(node);
    if (message.pageId !== undefined && message.nodes) pageNodes.set(message.pageId, [...(pageNodes.get(message.pageId) ?? []), ...message.nodes]);
    if (message.asset) assets.push(message.asset);
    if (message.pdfPage) pdfPages.push(message.pdfPage);
    return;
  }
  if (message.type === "svg-pixels") {
    waiting.get(message.id)?.(message.pixels);
    waiting.delete(message.id);
    return;
  }
  if (message.type !== "go") {
    job = message;
    return;
  }
  const current = job;
  if (!current) return;
  const run =
    current.type === "export" ? runExport(current) : current.type === "picture" ? runPicture(current) : current.type === "export-all" ? runAll(current) : current.type === "assets" ? runAssetsJob(current) : runPdf(current);
  // Firefox can leave a finished WebAssembly compile waiting in a worker that has nothing else to do, and the job
  // then never ends. A timer that does nothing keeps the worker turning until the job is over.
  const awake = setInterval(() => {}, AWAKE_MS);
  void run
    .catch((cause: unknown) => {
      scope.postMessage({ type: "fatal", jobId: current.jobId, message: cause instanceof Error ? cause.message : String(cause) });
    })
    .finally(() => clearInterval(awake));
};
