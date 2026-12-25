// PF22 browser harness: the real decode service, supplyImageLayers and engine (lh_adapter.wasm) draw
// large generated images onto a 2D canvas the way CanvasViewport does: whenever the queue reports a
// bitmap the engine gets its pixels, a patch redraws those layers, and the dirty rectangles are put.
import { fromJson, type Document } from "@layouthero/core";
import { RendererSync } from "@layouthero/renderer";
import {
  clearAssetImageCache,
  documentImageLayerAssets,
  prepareImageLayers,
  releaseAssetImages,
  releaseImageLayerScope,
  subscribeImageRedraw,
  supplyImageLayers,
  type CanvasImageLayer,
} from "../../canvas/assetLayers.ts";
import { syncDocumentAssets } from "../../canvas/rendererAssets.ts";
import { loadCanvasRenderer } from "../../canvas/wasmArtifact.ts";
import {
  browserDecode,
  getImageDecodeService,
  ImageDecodeService,
  setImageDecodeMode,
  setImageDecodeServiceForTests,
  type DecodeEvent,
} from "../../canvas/imageDecodeService.ts";

export interface HarnessLayer {
  nodeId: string;
  sha256: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HarnessResult {
  mode: "queue" | "legacy";
  longTasks: number[];
  longTaskAt: Array<{ start: number; duration: number }>;
  t0: number;
  maxLongTaskMs: number;
  maxFrameGapMs: number;
  events: DecodeEvent[];
  paints: number;
  paintMs: number;
  paintLog: Array<[number, number]>;
  wallMs: number;
  finalPixels: Record<string, number[]>;
  cacheStats: ReturnType<ReturnType<typeof getImageDecodeService>["stats"]>;
  heapBytes: number | null;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function layersDocument(layers: readonly HarnessLayer[], width: number, height: number): Document {
  const node = (id: string, kind: string, box: { x: number; y: number; width: number; height: number }, more: object) => ({
    id, kind, name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: box.x, y: box.y, width: box.width, height: box.height, rotation: 0 },
    layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
  });
  const nodes = [
    node("ground", "rect", { x: 0, y: 0, width, height }, { paint: { solid: { r: 250, g: 250, b: 250, a: 255 } } }),
    ...layers.map((layer) => node(layer.nodeId, "image", layer, { asset_ref: layer.sha256 })),
  ];
  return fromJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "pf22", project_id: "pf22-project", title: "PF22", created_at: "0", updated_at: "0", artwork_theme: "light",
      pages: [{ id: "p", name: "p", nodes, ordered_root_ids: nodes.map((n) => n.id) }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  }));
}

/** The canvas of the page with an engine behind it, showing the frame without any image yet. */
async function openStage(layers: readonly HarnessLayer[], scope: string, onPaint: () => void = () => undefined) {
  const canvas = document.getElementById("c") as HTMLCanvasElement;
  const context = canvas.getContext("2d")!;
  const { width, height } = canvas;
  const renderer = await loadCanvasRenderer();
  const sync = new RendererSync(renderer, { profile: "shapes" });
  const project = layersDocument(layers, width, height);
  const assetUrls = Object.fromEntries(layers.map((layer) => [layer.sha256, layer.url]));
  const image = context.createImageData(width, height);
  let paints = 0;
  const paint = () => {
    draw();
    onPaint();
  };
  const draw = () => {
    paints += 1;
    prepareImageLayers(renderer, documentImageLayerAssets(project), assetUrls);
    const { scene, mode } = sync.sync(project, width, height, { key: "pf22" });
    if (mode === "full" || scene.stats.fullRedraw) {
      image.data.set(scene.rgba);
      context.putImageData(image, 0, 0);
      return;
    }
    for (const r of scene.stats.dirtyRects) {
      for (let y = r.y; y < r.y + r.height; y += 1) {
        const from = (y * width + r.x) * 4;
        image.data.set(scene.rgba.subarray(from, from + r.width * 4), from);
      }
      context.putImageData(image, 0, 0, r.x, r.y, r.width, r.height);
    }
  };
  paint();
  let current = 0;
  let queued = false;
  const supply = (which: readonly CanvasImageLayer[] = toDrawLayers(layers)) => {
    const mine = (current += 1);
    // React renders after the current task; so does this.
    const later = () => {
      if (queued) return;
      queued = true;
      setTimeout(() => {
        queued = false;
        paint();
      }, 0);
    };
    return supplyImageLayers(renderer, which, assetUrls, later, () => mine !== current, { scope, window: { x: 0, y: 0, width, height } });
  };
  return {
    canvas,
    context,
    supply,
    paints: () => paints,
    close: () => {
      current += 1;
      renderer.dispose();
    },
  };
}

/** A photo-like picture as a file of this type; `alpha` leaves half of it see-through. */
async function smallFile(type: string, seed: number, width: number, height: number, alpha = false): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, `hsl(${seed * 47} 75% 40% / ${alpha ? 0.35 : 1})`);
  gradient.addColorStop(1, `hsl(${seed * 47 + 120} 75% 55%)`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  for (let i = 0; i < 200; i += 1) {
    context.fillStyle = `hsl(${(i * 31 + seed) % 360} 70% 50% / 0.4)`;
    context.fillRect((i * 97) % width, (i * 61) % height, 23, 9);
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.85 })).arrayBuffer());
}

/** The JPEG with an EXIF block that says "turn me by 90 degrees" (orientation 6). */
function turned(jpeg: Uint8Array): Uint8Array {
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, body.length + 2, ...body, ...jpeg.subarray(2)]);
}

/**
 * Small images of every kind the app stores, some on top of each other, plus damaged files. Reports
 * the finished picture and what the point where two layers overlap showed after every paint.
 */
async function smallImages(mode: "queue" | "legacy") {
  clearAssetImageCache();
  setImageDecodeMode(mode);
  const jpeg = await smallFile("image/jpeg", 1, 800, 600);
  const files: Array<[string, string, Uint8Array]> = [
    ["jpeg", "image/jpeg", jpeg],
    ["turned", "image/jpeg", turned(jpeg)],
    ["png", "image/png", await smallFile("image/png", 2, 640, 480)],
    ["alpha", "image/png", await smallFile("image/png", 3, 500, 500, true)],
    ["webp", "image/webp", await smallFile("image/webp", 4, 1024, 700)],
    ["webpAlpha", "image/webp", await smallFile("image/webp", 5, 300, 900, true)],
    ["tiny", "image/png", await smallFile("image/png", 6, 3, 2)],
    ["cutOff", "image/jpeg", jpeg.subarray(0, Math.floor(jpeg.length / 2))],
    ["noImage", "image/png", new Uint8Array([1, 2, 3, 4])],
    ...(await Promise.all(Array.from({ length: 12 }, async (_, i): Promise<[string, string, Uint8Array]> => [`more${i}`, "image/jpeg", await smallFile("image/jpeg", 10 + i, 900, 700)]))),
  ];
  // Every layer covers the right part of the one before it.
  const layers = files.map(([nodeId, type, bytes], index): HarnessLayer => ({
    nodeId, sha256: index.toString(16).padStart(64, "0"), url: `data:${type};base64,${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))}`,
    x: 20 + (index % 7) * 190, y: 20 + Math.floor(index / 7) * 210, width: 260, height: 190,
  }));
  const overlaps = layers.slice(1).filter((_, i) => (i + 1) % 7 !== 0).map((layer) => ({ id: layer.nodeId, x: Math.round(layer.x + 35), y: Math.round(layer.y + 95) }));
  const seen: Record<string, string[]> = Object.fromEntries(overlaps.map(({ id }) => [id, []]));
  let context: CanvasRenderingContext2D | null = null;
  const stage = await openStage(layers, "pf22small", () => {
    if (context) for (const { id, x, y } of overlaps) seen[id]!.push(Array.from(context.getImageData(x, y, 1, 1).data).join());
  });
  context = stage.context;
  await stage.supply();
  await sleep(300);
  const { width, height } = stage.canvas;
  const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", context.getImageData(0, 0, width, height).data));
  const paints = stage.paints();
  const middle = Object.fromEntries(layers.map((layer) => [layer.nodeId, Array.from(context!.getImageData(layer.x + 130, layer.y + 95, 1, 1).data)]));
  stage.close();
  releaseImageLayerScope("pf22small");
  return { hash: Array.from(sha, (b) => b.toString(16).padStart(2, "0")).join(""), seen, paints, middle };
}

async function run(mode: "queue" | "legacy", layers: HarnessLayer[]): Promise<HarnessResult> {
  clearAssetImageCache();
  setImageDecodeMode(mode);
  const stage = await openStage(layers, "pf22");
  const { context } = stage;
  await nextFrame();

  const longTasks: number[] = [];
  const longTaskAt: Array<{ start: number; duration: number }> = [];
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      longTasks.push(entry.duration);
      longTaskAt.push({ start: entry.startTime, duration: entry.duration });
    }
  });
  observer.observe({ type: "longtask", buffered: false });
  let maxFrameGap = 0;
  let lastFrame = performance.now();
  let running = true;
  const heartbeat = () => {
    const now = performance.now();
    maxFrameGap = Math.max(maxFrameGap, now - lastFrame);
    lastFrame = now;
    if (running) requestAnimationFrame(heartbeat);
  };
  requestAnimationFrame(heartbeat);
  await nextFrame();

  const service = getImageDecodeService();
  const events: DecodeEvent[] = [];
  const finalPixels: Record<string, number[]> = {};
  const sample = (layer: HarnessLayer) =>
    Array.from(context.getImageData(Math.round(layer.x + layer.width / 2), Math.round(layer.y + layer.height / 2), 1, 1).data);
  service.subscribe((event) => events.push(event));

  let paintMs = 0;
  const paintLog: Array<[number, number]> = [];
  const paint = () => {
    const started = performance.now();
    void stage.supply().then(() => {
      paintMs += performance.now() - started;
      paintLog.push([Math.round(started - t0), Math.round(performance.now() - started)]);
    });
  };
  const off = subscribeImageRedraw(paint);
  const t0 = performance.now();
  paint();
  // Wait until nothing is decoding and the queue is idle for a while.
  let quiet = 0;
  while (quiet < 6) {
    await sleep(100);
    const stats = service.stats();
    const busy = stats.inflight > 0 || service.queue.active > 0 || service.queue.waiting > 0;
    quiet = busy ? 0 : quiet + 1;
    if (performance.now() - t0 > 60_000) break;
  }
  if (mode === "legacy") {
    // Nothing is queued in this mode: wait until the last image is on the canvas.
    const last = layers.filter((layer) => layer.x < stage.canvas.width).at(-1)!;
    while (sample(last)[0] === 250 && performance.now() - t0 < 60_000) await sleep(100);
    await sleep(300);
  }
  const wallMs = performance.now() - t0;
  await nextFrame();
  await nextFrame();
  for (const layer of layers) if (!finalPixels[layer.nodeId]) finalPixels[layer.nodeId] = sample(layer);
  off();
  const paints = stage.paints();
  stage.close();
  running = false;
  for (const entry of observer.takeRecords()) {
    longTasks.push(entry.duration);
    longTaskAt.push({ start: entry.startTime, duration: entry.duration });
  }
  observer.disconnect();
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const result: HarnessResult = {
    mode,
    longTasks,
    longTaskAt,
    t0,
    maxLongTaskMs: longTasks.reduce((a, b) => Math.max(a, b), 0),
    maxFrameGapMs: maxFrameGap,
    events,
    paints,
    paintMs,
    paintLog,
    wallMs,
    finalPixels,
    cacheStats: service.stats(),
    heapBytes: heap,
  };
  return result;
}

/**
 * Separate from the timed run (reading pixels forces a canvas flush): paint again from a cold cache
 * and, when the first thumbnail of a layer is on screen, read the pixel and check no final exists yet.
 * The final of a layer waits until its pixel is read: reading takes two frames, a small image decodes
 * faster than that.
 */
async function previewProof(layers: HarnessLayer[]) {
  clearAssetImageCache();
  setImageDecodeMode("queue");
  const seen = new Map<string, () => void>();
  const read = new Map(layers.map((layer) => [layer.url, new Promise<void>((done) => seen.set(layer.url, done))]));
  const service = new ImageDecodeService({
    decode: async (work) => {
      if (work.thumbnailRatio === 1) await read.get(work.payload as string);
      return browserDecode(work);
    },
  });
  setImageDecodeServiceForTests(service);
  const events: DecodeEvent[] = [];
  service.subscribe((event) => events.push(event));
  const proofs: Record<string, { pixel: number[]; finalDecodedBefore: boolean }> = {};
  const stage = await openStage(layers, "pf22-proof");
  const { canvas, context } = stage;
  const paint = () => void stage.supply();
  const off = subscribeImageRedraw(paint);
  paint();
  const pending = new Set(layers.filter((l) => l.x < canvas.width).map((l) => l.nodeId));
  const until = performance.now() + 60_000;
  while (pending.size > 0 && performance.now() < until) {
    await sleep(20);
    for (const layer of layers) {
      if (!pending.has(layer.nodeId)) continue;
      const preview = events.find((e) => e.type === "decoded" && e.stage === "preview" && e.url === layer.url);
      if (!preview) continue;
      await nextFrame();
      await nextFrame();
      const finalDecodedBefore = events.some((e) => e.type === "decoded" && e.stage === "final" && e.url === layer.url);
      const pixel = Array.from(context.getImageData(Math.round(layer.x + layer.width / 2), Math.round(layer.y + layer.height / 2), 1, 1).data);
      proofs[layer.nodeId] = { pixel, finalDecodedBefore };
      pending.delete(layer.nodeId);
      seen.get(layer.url)!();
    }
  }
  off();
  stage.close();
  releaseImageLayerScope("pf22-proof");
  releaseAssetImages(layers.map((layer) => layer.url));
  setImageDecodeServiceForTests(null);
  return proofs;
}

const toDrawLayers = (layers: HarnessLayer[]): CanvasImageLayer[] =>
  layers.map(({ nodeId, sha256, x, y, width, height }) => ({ nodeId, name: nodeId, sha256, x, y, width, height }));

/**
 * All layers are asked for, two decodes start, then every layer but the last leaves the canvas.
 * The late bitmaps must be dropped and the last layer must still get its slot.
 */
async function cancelProof(layers: HarnessLayer[]) {
  clearAssetImageCache();
  setImageDecodeMode("queue");
  const stage = await openStage(layers, "pf22-cancel");
  const service = getImageDecodeService();
  const before = service.stats().queue;
  const events: DecodeEvent[] = [];
  const off = service.subscribe((event) => events.push(event));
  const draw = toDrawLayers(layers);
  await stage.supply(draw);
  while (service.queue.active < 2) await sleep(0);
  const waiting = service.queue.waiting;
  const kept = layers.at(-1)!;
  const moved = draw.map((layer) => (layer.nodeId === kept.nodeId ? layer : { ...layer, x: layer.x + 10_000 }));
  await stage.supply(moved);
  const until = performance.now() + 30_000;
  while ((service.stats().inflight > 0 || service.queue.active > 0 || service.queue.waiting > 0) && performance.now() < until) await sleep(10);
  off();
  const after = service.stats();
  const result = {
    waiting,
    decoded: [...new Set(events.filter((event) => event.type === "decoded").map((event) => layers.findIndex((l) => l.url === event.url)))],
    started: after.queue.started - before.started,
    droppedLate: after.queue.droppedLate - before.droppedLate,
    active: service.queue.active,
    stillWaiting: service.queue.waiting,
    cachedEntries: after.cachedEntries,
  };
  stage.close();
  await closeDocument(layers);
  return result;
}

/** The export of a layer while the canvas holds nothing but its thumbnail: pixels along one row. */
async function exportProof(layer: HarnessLayer, xs: number[]) {
  clearAssetImageCache();
  setImageDecodeMode("queue");
  const service = getImageDecodeService();
  const source = { size: { width: layer.width, height: layer.height }, payload: async () => layer.url };
  await service.request("pf22-export:x", layer.url, source, source.size, "preview", layer.width);
  const renderer = await loadCanvasRenderer();
  const project = layersDocument([{ ...layer, x: 0, y: 0 }], layer.width, layer.height);
  await syncDocumentAssets(renderer, project, { [layer.sha256]: layer.url }).settled;
  const { rgba } = renderer.projectShapes(project, layer.width, layer.height);
  renderer.dispose();
  const cached = [...new Set(service.stats().cachedEntries ? [service.best(layer.url, source.size, layer.width)!.bitmap.width] : [])];
  const pixels = xs.map((x) => Array.from(rgba.subarray((32 * layer.width + x) * 4, (32 * layer.width + x) * 4 + 4)));
  releaseAssetImages([layer.url]);
  return { cached, pixels };
}

async function closeDocument(layers: HarnessLayer[]) {
  releaseImageLayerScope("pf22");
  releaseAssetImages(layers.map((layer) => layer.url));
  return getImageDecodeService().stats();
}

(window as unknown as { __pf22: unknown }).__pf22 = { run, smallImages, previewProof, cancelProof, exportProof, closeDocument, getStats: () => getImageDecodeService().stats() };
