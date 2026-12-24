#!/usr/bin/env node
/**
 * PF16 — Open/close 30x resource leak profile in Chromium with embedded image assets.
 *
 * Cycles `<Design>` open -> load project with PNG data-URL asset -> close/unmount 30 times,
 * recording JS heap (`Runtime.getHeapUsage`) and `assetLayers.imageCache` / WASM handles.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PF16_BUDGET, analyzeResourceTrend, evaluatePf16Budget } from "../../../packages/renderer/src/memoryLeaks.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const require = createRequire(path.join(webDir, "package.json"));
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/PF16");
const reportPath = path.join(evidenceDir, "leak-chromium-report.json");
// Committed evidence is written only with PF16_WRITE=1. PF16_OUT writes a scratch copy anywhere.
const writeEvidence = process.env.PF16_WRITE === "1";
const scratchOut = process.env.PF16_OUT || null;
const cycleCount = Number(process.env.PF16_CYCLES || 30);
const idleMs = Number(process.env.PF16_IDLE_MS || 3000);
const settleMs = Number(process.env.PF16_SETTLE_MS || 20000);

/**
 * Page-side probes, installed before any app script. Everything is tracked through WeakRefs so the
 * probe itself does not keep objects alive; counts are read after a forced GC.
 */
const PROBE_INIT = `(() => {
  const mems = [];
  const instances = [];
  const canvases = [];
  const idb = { opened: 0, closed: 0, live: new Set() };
  const bitmaps = { created: 0, closed: 0 };
  const OrigMemory = WebAssembly.Memory;
  const OrigInstance = WebAssembly.Instance;
  const origInstantiate = WebAssembly.instantiate;
  const origCompile = WebAssembly.compile;
  const compiles = { compile: 0, instantiateFromBytes: 0, instantiateFromModule: 0, other: [] };
  WebAssembly.compile = function (...a) { compiles.compile += 1; return origCompile.apply(this, a); };
  function track(inst) {
    try {
      const m = inst.exports && inst.exports.memory;
      if (m instanceof OrigMemory) mems.push(new WeakRef(m));
      instances.push(new WeakRef(inst));
    } catch {}
  }
  WebAssembly.instantiate = function (src, imports) {
    if (src instanceof WebAssembly.Module) compiles.instantiateFromModule += 1;
    else compiles.instantiateFromBytes += 1;
    const r = origInstantiate.call(this, src, imports);
    return r.then((out) => { track(out.instance || out); return out; });
  };
  const origCreate = Document.prototype.createElement;
  Document.prototype.createElement = function (name, opts) {
    const el = origCreate.call(this, name, opts);
    if (String(name).toLowerCase() === "canvas") canvases.push(new WeakRef(el));
    return el;
  };
  if (window.createImageBitmap) {
    const orig = window.createImageBitmap.bind(window);
    window.createImageBitmap = function (...a) {
      return orig(...a).then((bmp) => {
        bitmaps.created += 1;
        const c = bmp.close.bind(bmp);
        bmp.close = () => { bitmaps.closed += 1; c(); };
        return bmp;
      });
    };
  }
  if (window.indexedDB) {
    const origOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...a) {
      const req = origOpen.apply(this, a);
      idb.opened += 1;
      req.addEventListener("success", () => {
        const db = req.result;
        idb.live.add(db);
        const close = db.close.bind(db);
        db.close = () => { idb.live.delete(db); idb.closed += 1; close(); };
        db.addEventListener("close", () => idb.live.delete(db));
      });
      return req;
    };
  }
  const alive = (refs) => refs.filter((r) => r.deref() !== undefined);
  window.__pf16probe = {
    snapshot() {
      const liveMems = alive(mems).map((r) => r.deref());
      let wasmBytes = 0;
      for (const m of liveMems) { try { wasmBytes += m.buffer.byteLength; } catch {} }
      const liveCanvases = alive(canvases).map((r) => r.deref());
      return {
        wasmCompiles: { ...compiles },
        wasmInstancesCreated: instances.length,
        wasmInstancesLive: alive(instances).length,
        wasmMemoriesLive: liveMems.length,
        wasmMemoryBytes: wasmBytes,
        canvasesCreated: canvases.length,
        canvasesLive: liveCanvases.length,
        canvasesInDocument: document.querySelectorAll("canvas").length,
        canvasBackingPixels: liveCanvases.reduce((n, c) => n + c.width * c.height, 0),
        imageBitmapsCreated: bitmaps.created,
        imageBitmapsClosed: bitmaps.closed,
        idbOpened: idb.opened,
        idbClosed: idb.closed,
        idbLive: idb.live.size,
        rootChildren: document.getElementById("root")?.childElementCount ?? -1,
      };
    },
  };
})();`;

const pngB64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwMhIAAxAAgUBr5cUAAAAAElFTkSuQmCC";
const pngBytes = Buffer.from(pngB64, "base64");
const pngSha = crypto.createHash("sha256").update(pngBytes).digest("hex");

function findPlaywright() {
  const local = path.join(repoDir, "node_modules/playwright/index.js");
  if (fs.existsSync(local)) return local;
  if (process.env.PLAYWRIGHT_PATH && fs.existsSync(process.env.PLAYWRIGHT_PATH)) {
    return process.env.PLAYWRIGHT_PATH;
  }
  const root = path.join(os.homedir(), ".npm/_npx");
  if (fs.existsSync(root)) {
    for (const entry of fs.readdirSync(root)) {
      const candidate = path.join(root, entry, "node_modules/playwright/index.js");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error("playwright package not found. Set PLAYWRIGHT_PATH.");
}

function findChrome() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const root = path.join(os.homedir(), ".cache/ms-playwright");
  if (!fs.existsSync(root)) throw new Error(`no Playwright browser cache at ${root}`);
  const dirs = fs
    .readdirSync(root)
    .filter((entry) => /^chromium-\d+$/.test(entry))
    .sort((a, b) => Number(a.slice("chromium-".length)) - Number(b.slice("chromium-".length)));
  const latest = dirs.at(-1);
  if (!latest) throw new Error(`no Playwright Chromium under ${root}`);
  const exe = path.join(root, latest, "chrome-linux64/chrome");
  if (!fs.existsSync(exe)) throw new Error(`missing Chromium executable ${exe}`);
  return exe;
}

function startStaticServer(rootDir) {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
  };
  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0];
    const rel = reqPath === "/" ? "/index.html" : reqPath;
    const resolved = path.resolve(rootDir, `.${rel}`);
    if (!resolved.startsWith(rootDir) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", mimeTypes[path.extname(resolved)] ?? "application/octet-stream");
    fs.createReadStream(resolved).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return reject(new Error("bind failed"));
      resolve({
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise((done, fail) => server.close((e) => (e ? fail(e) : done()))),
      });
    });
  });
}

async function buildUiHarness(outDir) {
  const viteEntry = require.resolve("vite");
  const reactEntry = require.resolve("@vitejs/plugin-react");
  const { build } = await import(pathToFileURL(viteEntry).href);
  const reactMod = await import(pathToFileURL(reactEntry).href);
  const workDir = path.dirname(outDir);

  fs.writeFileSync(
    path.join(workDir, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>PF16 Leak Harness</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>`,
  );

  fs.writeFileSync(
    path.join(workDir, "main.tsx"),
    `import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { DocumentStore, fromJson } from "@layouthero/core";
import ${JSON.stringify(path.join(webDir, "src/index.css"))};
import { applyCanvasCommand, previewCanvasCommand } from ${JSON.stringify(path.join(webDir, "src/canvas/connectCanvas.ts"))};
import { getAssetImageCacheStats } from ${JSON.stringify(path.join(webDir, "src/canvas/assetLayers.ts"))};
import { instantiateRustWasmHost, openRustRenderer } from "@layouthero/renderer";
import { loadCanvasWasmBytes } from ${JSON.stringify(path.join(webDir, "src/canvas/wasmArtifact.ts"))};
import { Design } from ${JSON.stringify(path.join(webDir, "src/routes/Design.tsx"))};

const PNG_SHA = ${JSON.stringify(pngSha)};
const PNG_BYTES = Uint8Array.from(atob(${JSON.stringify(pngB64)}), (ch) => ch.charCodeAt(0));

function makeDocJson(cycle: number) {
  return JSON.stringify({
    manifest: {
      format_version: 1,
      document_id: "doc-pf16-" + cycle,
      project_id: "proj-pf16",
      title: "Cycle " + cycle,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      active_branch: null,
      revision: 1,
      pages: [
        {
          id: "page-1",
          name: "Main",
          ordered_root_ids: ["canvas"],
          nodes: [
            {
              id: "canvas",
              kind: "frame",
              name: "Canvas",
              parent_id: null,
              children: ["img-1"],
              visible: true,
              locked: false,
              geometry: { x: 0, y: 0, width: 320, height: 240, rotation: 0 },
              layout: "none",
              size_mode: ["fixed", "fixed"],
              min: [0, 0],
              max: [10000, 10000],
              paint: { solid: { r: 245, g: 246, b: 248, a: 255 } },
              asset_ref: null,
              component_ref: null,
              overrides: {},
              semantic_role: null,
            },
            {
              id: "img-1",
              kind: "image",
              name: "Photo",
              parent_id: "canvas",
              children: [],
              visible: true,
              locked: false,
              geometry: { x: 20, y: 20, width: 120, height: 90, rotation: 0 },
              layout: "none",
              size_mode: ["fixed", "fixed"],
              min: [0, 0],
              max: [10000, 10000],
              paint: "none",
              asset_ref: PNG_SHA,
              component_ref: null,
              overrides: {},
              semantic_role: null,
            },
          ],
        },
      ],
    },
    tokens: [],
    components: [],
  });
}

const assetPersistence = {
  load: async () => ({
    ok: true,
    value: {
      assets: [
        {
          projectId: "proj-pf16",
          sha256: PNG_SHA,
          mimeType: "image/png",
          byteSize: PNG_BYTES.length,
          width: 2,
          height: 2,
          license: null,
          source: null,
          bytes: PNG_BYTES,
          createdAt: "2026-12-19T00:00:00Z",
          updatedAt: "2026-12-19T00:00:00Z",
        },
      ],
      rejected: [],
    },
  }),
  save: async () => ({ ok: false, error: { kind: "failed", message: "pf16 harness is read-only" } }),
  remove: async () => ({ ok: false, error: { kind: "failed", message: "pf16 harness is read-only" } }),
};

let activeRoot: Root | null = null;
const container = document.getElementById("root")!;

declare global {
  interface Window {
    __pf16: {
      openCycle: (cycle: number) => void;
      closeCycle: () => void;
      cacheStats: () => ReturnType<typeof getAssetImageCacheStats>;
      wasmOnlyCycle: () => Promise<void>;
      wasmReuseCycle: () => Promise<void>;
      canvasOnlyCycle: () => void;
      engineCycle: (size: number) => Promise<void>;
      fetchOnlyCycle: () => Promise<void>;
    };
  }
}

window.__pf16 = {
  openCycle: (cycle: number) => {
    const store = new DocumentStore({ document: fromJson(makeDocJson(cycle)) });
    const doc = store.getDocument();
    const pageId = doc.manifest.pages[0]!.id.value;
    activeRoot = createRoot(container);
    activeRoot.render(
      <Design
        document={doc}
        pageId={pageId}
        assetPersistence={assetPersistence}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => applyCanvasCommand(store, batch)}
      />,
    );
  },
  closeCycle: () => {
    activeRoot?.unmount();
    activeRoot = null;
  },
  cacheStats: () => getAssetImageCacheStats(),
  // Control: instantiate + dispose the engine only (no React, no canvas), to split wasm cost from the rest.
  wasmOnlyCycle: async () => {
    const host = await instantiateRustWasmHost(await loadCanvasWasmBytes());
    host.dispose();
  },
  // Control: compile once, instantiate the shared module each cycle (raw exports; no host wrapper).
  wasmReuseCycle: async () => {
    sharedModule ??= WebAssembly.compile((await loadCanvasWasmBytes()) as BufferSource);
    const imports = {
      __wbindgen_placeholder__: { __wbindgen_describe: () => 0 },
      __wbindgen_externref_xform__: {
        __wbindgen_externref_statics_end() {},
        __wbindgen_externref_table_set_null() {},
        __wbindgen_externref_table_grow: () => 0,
      },
    };
    const instance = await WebAssembly.instantiate(await sharedModule, imports);
    if (${JSON.stringify(process.env.PF16_TOUCH ?? "")} === "buffer") void (instance.exports.memory as WebAssembly.Memory).buffer.byteLength;
    (instance.exports.lh_dispose as () => void)();
  },
};
(window.__pf16 as any).engineCycle = async (size: number) => {
  // Control: real session (open + register image + rasterize one frame) without React or canvas.
  const renderer = await openRustRenderer(await loadCanvasWasmBytes());
  try {
    renderer.registerAsset?.(PNG_SHA, PNG_BYTES);
    renderer.projectShapes(fromJson(makeDocJson(1)), size, size);
  } finally {
    renderer.dispose();
  }
};
(window.__pf16 as any).fetchOnlyCycle = async () => {
  // Control: fetch the engine artifact into a Uint8Array and drop it.
  const bytes = await loadCanvasWasmBytes();
  void bytes.byteLength;
};
(window.__pf16 as any).canvasOnlyCycle = () => {
  // Control: a 1080x1080 RGBA surface written with putImageData and dropped, no engine, no React.
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d")!;
  ctx.putImageData(new ImageData(1080, 1080), 0, 0);
};
let sharedModule: Promise<WebAssembly.Module> | null = null;
`,
  );

  await build({
    root: workDir,
    configFile: false,
    mode: "production",
    logLevel: "silent",
    plugins: [reactMod.default()],
    resolve: {
      alias: {
        react: path.join(webDir, "node_modules/react"),
        "react-dom/client": path.join(webDir, "node_modules/react-dom/client"),
        "react-dom": path.join(webDir, "node_modules/react-dom"),
        "@layouthero/core": path.join(repoDir, "packages/core/src/index.ts"),
        "@layouthero/renderer": path.join(repoDir, "packages/renderer/src/index.ts"),
      },
    },
    build: { outDir, emptyOutDir: true, minify: false, target: "es2023" },
  });
}

async function run() {
  if (!fs.existsSync(wasmPath)) throw new Error(`missing wasm ${wasmPath}`);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-pf16-"));
  const outDir = path.join(workDir, "dist");
  let server;
  let browser;
  try {
    await buildUiHarness(uiDirOr(outDir));
    fs.copyFileSync(wasmPath, path.join(outDir, "lh_adapter.wasm"));
    server = await startStaticServer(outDir);
    const playwrightMod = await import(pathToFileURL(findPlaywright()).href);
    const { chromium } = playwrightMod.default ?? playwrightMod;
    browser = await chromium.launch({
      executablePath: findChrome(),
      headless: true,
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
    const page = await context.newPage();
    await page.addInitScript(PROBE_INIT);
    // The default UI locale is Polish; the harness waits on the English status text.
    await page.addInitScript(`try { localStorage.setItem("layouthero:locale-v1", "en"); } catch {}`);
    page.on("pageerror", (e) => console.error("[pageerror]", e.message));
    page.on("console", (m) => m.type() === "error" && console.error("[console]", m.text()));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    await page.goto(server.url, { waitUntil: "domcontentloaded" });

    const browserPid = findPlaywrightBrowserPid();
    const probe = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      await cdp.send("HeapProfiler.collectGarbage");
      const heap = await cdp.send("Runtime.getHeapUsage");
      const metrics = Object.fromEntries(
        (await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]),
      );
      const counters = await cdp.send("Memory.getDOMCounters");
      const probed = await page.evaluate(() => window.__pf16probe.snapshot());
      return {
        heap,
        metrics,
        counters,
        probed,
        rssBytes: browserPid ? processTreeRss(browserPid) : 0,
        processes: browserPid ? processTreeBreakdown(browserPid) : {},
      };
    };
    // Idle baseline: harness page loaded, nothing mounted.
    await new Promise((r) => setTimeout(r, idleMs));
    const idleProbe = await probe();
    const loadAtStart = os.loadavg();
    const snapshots = [];
    const wasmOnly = process.env.PF16_MODE === "wasm-only" || process.env.PF16_MODE === "wasm-reuse" || process.env.PF16_MODE === "canvas-only" || process.env.PF16_MODE === "engine" || process.env.PF16_MODE === "fetch-only";
    for (let cycle = 1; cycle <= cycleCount; cycle += 1) {
      if (wasmOnly) {
        await page.evaluate(([m, size]) => (m === "engine" ? window.__pf16.engineCycle(size) : m === "canvas-only" ? window.__pf16.canvasOnlyCycle() : m === "fetch-only" ? window.__pf16.fetchOnlyCycle() : m === "wasm-reuse" ? window.__pf16.wasmReuseCycle() : window.__pf16.wasmOnlyCycle()), [process.env.PF16_MODE, Number(process.env.PF16_SIZE || 1080)]);
        await new Promise((r) => setTimeout(r, 150));
        const p = await probe();
        snapshots.push({
          cycle,
          rssBytes: p.rssBytes,
          heapUsedBytes: p.heap.usedSize,
          loadAvg1: os.loadavg()[0],
          handles: { "wasm.instancesLive": p.probed.wasmInstancesLive, "wasm.memoriesLive": p.probed.wasmMemoriesLive },
          attribution: { ...p.probed, processes: p.processes, ...(process.env.PF16_SMAPS === "1" ? { rendererMappings: rendererMappings(browserPid) } : {}) },
        });
        continue;
      }
      await page.evaluate((c) => window.__pf16.openCycle(c), cycle);
      await page.getByText("The canvas is ready.").waitFor({ timeout: 20_000 }).catch(async (error) => {
        console.error("[body]", (await page.evaluate(() => document.body.innerText)).slice(0, 600));
        throw error;
      });
      await page.waitForFunction(() => window.__pf16.cacheStats().entries > 0, null, {
        timeout: 10_000,
      });
      const openProbe = await page.evaluate(() => window.__pf16probe.snapshot());
      await page.evaluate(() => window.__pf16.closeCycle());
      // Let queued effects/timers/microtasks settle before the forced GC.
      await new Promise((r) => setTimeout(r, 150));
      const p = await probe();
      const cacheStats = await page.evaluate(() => window.__pf16.cacheStats());
      snapshots.push({
        cycle,
        rssBytes: p.rssBytes,
        heapUsedBytes: p.heap.usedSize,
        heapTotalBytes: p.heap.totalSize,
        loadAvg1: os.loadavg()[0],
        handles: {
          "assetLayers.imageCache.entries": cacheStats.entries,
          "assetLayers.imageCache.activeRefs": cacheStats.activeRefs,
          "wasm.instancesLive": p.probed.wasmInstancesLive,
          "wasm.memoriesLive": p.probed.wasmMemoriesLive,
          "dom.nodes": p.counters.nodes,
          "dom.jsEventListeners": p.counters.jsEventListeners,
          "dom.documents": p.counters.documents,
          "canvas.live": p.probed.canvasesLive,
          "idb.live": p.probed.idbLive,
        },
        attribution: {
          jsHeapUsed: p.metrics.JSHeapUsedSize,
          jsHeapTotal: p.metrics.JSHeapTotalSize,
          wasmMemoryBytes: p.probed.wasmMemoryBytes,
          whileOpen: { wasmMemoryBytes: openProbe.wasmMemoryBytes, wasmInstancesLive: openProbe.wasmInstancesLive, canvasesLive: openProbe.canvasesLive, canvasBackingPixels: openProbe.canvasBackingPixels },
          canvasBackingPixels: p.probed.canvasBackingPixels,
          ...p.probed,
          processes: p.processes,
          ...(process.env.PF16_SMAPS === "1" ? { rendererMappings: rendererMappings(browserPid) } : {}),
          metricNodes: p.metrics.Nodes,
          metricListeners: p.metrics.JSEventListeners,
          metricDocuments: p.metrics.Documents,
        },
      });
    }
    // Settle: nothing mounted, wait for the allocator's background purge, then measure again.
    await new Promise((r) => setTimeout(r, settleMs));
    const settled = await probe();
    const heapClasses = process.env.PF16_HEAPSNAP === "1" ? await heapClassSummary(cdp) : undefined;
    const idle = {
      rssBytes: idleProbe.rssBytes,
      heapUsedBytes: idleProbe.heap.usedSize,
      counters: idleProbe.counters,
      processes: idleProbe.processes,
      probed: idleProbe.probed,
    };

    const analysis = analyzeResourceTrend(snapshots);
    // Optional PSS cap: summed over the browser process tree at the last cycle (needs smaps_rollup).
    const lastProcesses = snapshots[snapshots.length - 1]?.attribution?.processes ?? {};
    const pssParts = Object.values(lastProcesses).map((e) => e.pssBytes);
    const pssBytes = pssParts.length > 0 && pssParts.some((v) => v > 0) ? pssParts.reduce((a, b) => a + b, 0) : null;
    const budget = evaluatePf16Budget(analysis, { pssBytes });
    const rising = snapshots.map((snap, index) => ({
      ...snap,
      cycle: index + 1,
      heapUsedBytes: snap.heapUsedBytes + index * 1024,
      handles: {
        ...snap.handles,
        "assetLayers.imageCache.entries": index + 1,
      },
    }));
    const negative = analyzeResourceTrend(rising);

    const report = {
      schemaVersion: "1.0.0",
      card: "PF16",
      cycles: cycleCount,
      loadAvg: { atStart: loadAtStart, atEnd: os.loadavg(), note: "os.loadavg() 1/5/15 min" },
      idleBaseline: idle,
      ...(heapClasses ? { heapClassesAtEnd: heapClasses } : {}),
      afterSettle: {
        waitedMs: settleMs,
        rssBytes: settled.rssBytes,
        heapUsedBytes: settled.heap.usedSize,
        processes: settled.processes,
        counters: settled.counters,
        probed: settled.probed,
      },
      pngSha256: pngSha,
      chromiumVersion: browser.version(),
      environment: {
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model ?? "unknown",
        cores: os.cpus().length,
        totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
        nodeVersion: process.version,
      },
      analysis,
      budget: { ...budget, definition: PF16_BUDGET, pssBytes },
      negativeAttribution: {
        leaked: negative.leaked,
        leakingOwners: negative.leakingOwners,
      },
      snapshots,
    };
    const json = `${JSON.stringify(report, null, 2)}\n`;
    if (writeEvidence) {
      fs.mkdirSync(evidenceDir, { recursive: true });
      fs.writeFileSync(reportPath, json);
    }
    if (scratchOut) fs.writeFileSync(scratchOut, json);
    console.log(json);
  } finally {
    if (browser) await browser.close();
    if (server) await server.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function findPlaywrightBrowserPid() {
  let best = null;
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let cmd = "";
    try {
      cmd = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8");
    } catch {
      continue;
    }
    if (!cmd.includes("ms-playwright/chromium") || cmd.includes("--type=")) continue;
    if (!cmd.includes("remote-debugging-pipe")) continue;
    const mtime = fs.statSync(`/proc/${entry}`).mtimeMs;
    if (!best || mtime > best.mtime) best = { pid: Number(entry), mtime };
  }
  return best?.pid ?? null;
}

function readVmRss(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const match = text.match(/^VmRSS:\s+(\d+)\s+kB/m);
    return match ? Number(match[1]) * 1024 : 0;
  } catch {
    return 0;
  }
}

function processTreeRss(rootPid) {
  const parentOf = new Map();
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
      const match = stat.match(/^(\d+)\s+\(.*\)\s+\S+\s+(\d+)/);
      if (match) parentOf.set(Number(match[1]), Number(match[2]));
    } catch {
      // Process exited while scanning.
    }
  }
  const want = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, parent] of parentOf) {
      if (want.has(parent) && !want.has(pid)) {
        want.add(pid);
        grew = true;
      }
    }
  }
  let total = 0;
  for (const pid of want) total += readVmRss(pid);
  return total;
}

/**
 * Per-process-type memory of the Chromium tree: `VmRSS` (counts shared pages once per process, so the
 * sum overstates) and `Pss` (shared pages split between sharers) from smaps_rollup, plus anonymous bytes.
 */
function processTreeBreakdown(rootPid) {
  const parentOf = new Map();
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
      const match = stat.match(/^(\d+)\s+\(.*\)\s+\S+\s+(\d+)/);
      if (match) parentOf.set(Number(match[1]), Number(match[2]));
    } catch {
      // gone
    }
  }
  const want = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, parent] of parentOf) {
      if (want.has(parent) && !want.has(pid)) {
        want.add(pid);
        grew = true;
      }
    }
  }
  const byType = {};
  for (const pid of want) {
    let type = "browser";
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
      const m = cmd.match(/--type=([a-z-]+)/);
      if (m) type = m[1];
      if (type === "utility") {
        const sub = cmd.match(/--utility-sub-type=([\w.]+)/);
        if (sub) type = `utility:${sub[1].split(".").pop()}`;
      }
      const roll = fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
      const num = (k) => Number((roll.match(new RegExp(`^${k}:\\s+(\\d+) kB`, "m")) ?? [])[1] ?? 0) * 1024;
      const entry = (byType[type] ??= { processes: 0, rssBytes: 0, pssBytes: 0, anonymousBytes: 0 });
      entry.processes += 1;
      entry.rssBytes += num("Rss");
      entry.pssBytes += num("Pss");
      entry.anonymousBytes += num("Anonymous");
    } catch {
      // gone or unreadable
    }
  }
  return byType;
}

/** Largest-Rss mappings of the busiest renderer process (diagnosis aid, `PF16_SMAPS=1`). */
function rendererMappings(rootPid, top = 8) {
  const kids = [];
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8");
      if (cmd.includes("--type=renderer")) kids.push(Number(entry));
    } catch {}
  }
  let best = null;
  for (const pid of kids) {
    let rss = 0;
    try {
      rss = Number((fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8").match(/^Anonymous:\s+(\d+) kB/m) ?? [])[1] ?? 0);
    } catch {}
    if (!best || rss > best.rss) best = { pid, rss };
  }
  if (!best) return [];
  const text = fs.readFileSync(`/proc/${best.pid}/smaps`, "utf8");
  const maps = [];
  let cur = null;
  for (const line of text.split("\n")) {
    const head = line.match(/^([0-9a-f]+)-([0-9a-f]+)\s+(\S+)\s+\S+\s+\S+\s+\S+\s*(.*)$/);
    if (head) {
      cur = { range: `${head[1]}-${head[2]}`, perms: head[3], name: head[4] || "[anon]", sizeKb: (parseInt(head[2], 16) - parseInt(head[1], 16)) / 1024, rssKb: 0 };
      maps.push(cur);
    } else if (cur && line.startsWith("Rss:")) {
      cur.rssKb = Number(line.split(/\s+/)[1]);
    }
  }
  const anon = maps.filter((m) => m.name === "[anon]" || m.name.startsWith("[heap]") || m.name.includes("memfd") || m.name.includes("shmem") || m.name.includes("(deleted)"));
  const sum = (list) => list.reduce((n, m) => n + m.rssKb, 0);
  return {
    pid: best.pid,
    anonMappings: anon.length,
    anonRssKb: sum(anon),
    anonLargeOver1MbCount: anon.filter((m) => m.rssKb > 1024).length,
    anonLargeOver1MbRssKb: sum(anon.filter((m) => m.rssKb > 1024)),
    anonSmallRssKb: sum(anon.filter((m) => m.rssKb <= 1024)),
    top: anon.sort((a, b) => b.rssKb - a.rssKb).slice(0, top).map((m) => `${m.range} ${m.perms} size=${m.sizeKb}K rss=${m.rssKb}K`),
  };
}

/** Heap snapshot via CDP, reduced to counts/bytes of the classes that can hold engine memory. */
async function heapClassSummary(cdp) {
  const chunks = [];
  const onChunk = (e) => chunks.push(e.chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  const snap = JSON.parse(chunks.join(""));
  const fields = snap.snapshot.meta.node_fields;
  const stride = fields.length;
  const iName = fields.indexOf("name");
  const iSize = fields.indexOf("self_size");
  const iType = fields.indexOf("type");
  const types = snap.snapshot.meta.node_types[0];
  const wanted = new Set([
    "ArrayBuffer", "WebAssembly.Memory", "WebAssembly.Instance", "WebAssembly.Module", "Uint8Array",
    "Uint8ClampedArray", "ImageData", "ImageBitmap", "HTMLCanvasElement", "IDBDatabase", "CanvasRenderingContext2D",
  ]);
  const out = {};
  for (let i = 0; i < snap.nodes.length; i += stride) {
    const name = snap.strings[snap.nodes[i + iName]];
    const key = name === "JSArrayBufferData" || name === "system / JSArrayBufferData" ? "backingStores" : wanted.has(name) ? name : null;
    if (!key) continue;
    const entry = (out[key] ??= { count: 0, selfBytes: 0 });
    entry.count += 1;
    entry.selfBytes += snap.nodes[i + iSize];
    void types[snap.nodes[i + iType]];
  }
  return out;
}

function uiDirOr(p) {
  return p;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
