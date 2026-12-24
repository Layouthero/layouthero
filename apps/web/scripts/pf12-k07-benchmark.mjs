#!/usr/bin/env node
/**
 * PF12 — K07 interaction budget benchmark (500 elements at 1440x900 in Chromium).
 *
 * Separately exercises `pan`, `zoom`, and `drag` over a real 500-node document
 * rendered with `lh_adapter.wasm` inside `<Design>` and records raw samples for:
 * Gating (owner decision 2026-12-21, K07 16.7 ms budget unchanged):
 * - commitToPaintMs: input event dispatch -> end of the last putImageData of that frame (or end of
 *   the synchronous event work when the frame draws nothing, e.g. CSS-camera pan/zoom); p95 <= 16.7ms
 * - missedFrameRatio: share of rAF intervals during the gesture longer than 1.5 x the measured vsync
 *   period (rAF timestamps of a continuous rAF loop); <= 5%
 * Informational only (floored by the vsync period, never gates):
 * - visibleFrameMs: input event dispatch -> next rAF after paint
 * - drawMs: canvas draw (`putImageData`) time during frame updates (p95 <= 12ms)
 * - commandMs: `previewCanvasCommand` / `applyCanvasCommand` duration (p95 < 100ms)
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { K07_THRESHOLDS, evaluateK07Interaction } from "../../../packages/renderer/src/k07Budget.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const require = createRequire(path.join(webDir, "package.json"));
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/PF12");
// The tracked report is written only with PF12_WRITE=1 (file name from PF12_LABEL, default
// "k07-chromium-report.json"); every other run writes to the OS temp dir.
const label = process.env.PF12_LABEL ? `k07-chromium-report-${process.env.PF12_LABEL}.json` : "k07-chromium-report.json";
const reportPath =
  process.env.PF12_WRITE === "1"
    ? path.join(evidenceDir, label)
    : path.join(os.tmpdir(), `pf12-${process.pid}-${label}`);
if (process.env.PF12_WRITE === "1") fs.mkdirSync(evidenceDir, { recursive: true });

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

function createGridDocumentJson(nodeCount = 500) {
  const cols = 25;
  const childCount = Math.max(1, nodeCount - 1);
  const childIds = [];
  const nodes = [];

  for (let i = 0; i < childCount; i += 1) {
    const id = `rect-${i}`;
    childIds.push(id);
    const col = i % cols;
    const row = Math.floor(i / cols);
    nodes.push({
      id,
      kind: "rect",
      name: `Item ${i + 1}`,
      parent_id: "canvas",
      children: [],
      visible: true,
      locked: false,
      geometry: {
        x: 20 + col * 56,
        y: 20 + row * 40,
        width: 48,
        height: 32,
        rotation: 0.0,
      },
      layout: "none",
      size_mode: ["fixed", "fixed"],
      min: [0.0, 0.0],
      max: [10000.0, 10000.0],
      paint: {
        solid: {
          r: 40 + ((i * 23) % 180),
          g: 70 + ((i * 41) % 160),
          b: 120 + ((i * 17) % 120),
          a: 255,
        },
      },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    });
  }

  const rootNode = {
    id: "canvas",
    kind: "frame",
    name: "Canvas",
    parent_id: null,
    children: childIds,
    visible: true,
    locked: false,
    geometry: {
      x: 0.0,
      y: 0.0,
      width: 1460.0,
      height: 920.0,
      rotation: 0.0,
    },
    layout: "none",
    size_mode: ["fixed", "fixed"],
    min: [0.0, 0.0],
    max: [10000.0, 10000.0],
    paint: { solid: { r: 245, g: 246, b: 248, a: 255 } },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };

  return JSON.stringify({
    manifest: {
      format_version: 1,
      document_id: `doc-pf12-${nodeCount}`,
      project_id: `proj-pf12-${nodeCount}`,
      title: `PF12 ${nodeCount} nodes`,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: "page-pf12",
          name: "Benchmark",
          nodes: [rootNode, ...nodes],
          ordered_root_ids: ["canvas"],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  });
}

function startStaticServer(rootDir) {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
  };
  const misses = [];
  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0];
    const rel = reqPath === "/" ? "/index.html" : reqPath;
    const resolved = path.resolve(rootDir, `.${rel}`);
    if (!resolved.startsWith(rootDir)) {
      res.statusCode = 403;
      res.end("forbidden");
      return;
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      misses.push(reqPath);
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
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("failed to bind server"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        misses,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

async function buildHarness(outDir) {
  const viteEntry = require.resolve("vite");
  const reactEntry = require.resolve("@vitejs/plugin-react");
  const { build } = await import(pathToFileURL(viteEntry).href);
  const reactMod = await import(pathToFileURL(reactEntry).href);
  const workDir = path.dirname(outDir);

  fs.writeFileSync(
    path.join(workDir, "index.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
    <title>PF12 K07 Benchmark Harness</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`,
  );

  fs.writeFileSync(
    path.join(workDir, "main.tsx"),
    `import * as React from "react";
import { createRoot } from "react-dom/client";
import { DocumentStore, fromJson } from "@layouthero/core";
import ${JSON.stringify(path.join(webDir, "src/index.css"))};
import { loadCanvasRenderer } from ${JSON.stringify(path.join(webDir, "src/canvas/wasmArtifact.ts"))};
import { applyCanvasCommand, previewCanvasCommand } from ${JSON.stringify(path.join(webDir, "src/canvas/connectCanvas.ts"))};
import { Design } from ${JSON.stringify(path.join(webDir, "src/routes/Design.tsx"))};

declare global {
  interface Window {
    __pf12Metrics: {
      drawMs: number[];
      commandMs: number[];
      // Drag trace: [start, end] of apply, patch, putImageData (absolute performance.now()), and long tasks.
      applySpans: [number, number][];
      patchSpans: [number, number][];
      putSpans: [number, number][];
      longTasks: [number, number][];
      reset: () => void;
    };
  }
}

const drawMs: number[] = [];
const commandMs: number[] = [];
const applySpans: [number, number][] = [];
const patchSpans: [number, number][] = [];
const putSpans: [number, number][] = [];
const longTasks: [number, number][] = [];
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) longTasks.push([e.startTime, e.startTime + e.duration]);
  }).observe({ type: "longtask", buffered: true });
} catch {
  // long task entries are not available: the trace simply has none
}

// Same renderer the app loads; patchFrame is timed so a slow commit can be split into its phases.
async function loadTimedRenderer(signal?: AbortSignal) {
  const real = await loadCanvasRenderer(signal);
  return new Proxy(real, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      if (prop !== "patchFrame") return (value as (...a: unknown[]) => unknown).bind(target);
      return (...args: unknown[]) => {
        const t0 = performance.now();
        try {
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        } finally {
          patchSpans.push([t0, performance.now()]);
        }
      };
    },
  });
}

// The app reads the store's immutable snapshot (useEditorSession), not the copying getDocument().
const readDocument = (store: DocumentStore) => store.getSnapshot() as ReturnType<DocumentStore["getDocument"]>;

const origPutImageData = CanvasRenderingContext2D.prototype.putImageData;
CanvasRenderingContext2D.prototype.putImageData = function (
  ...args: Parameters<CanvasRenderingContext2D["putImageData"]>
) {
  const t0 = performance.now();
  try {
    return origPutImageData.apply(this, args);
  } finally {
    const t1 = performance.now();
    drawMs.push(t1 - t0);
    putSpans.push([t0, t1]);
  }
};

window.__pf12Metrics = {
  drawMs,
  commandMs,
  applySpans,
  patchSpans,
  putSpans,
  longTasks,
  reset: () => {
    drawMs.length = 0;
    commandMs.length = 0;
    applySpans.length = 0;
    patchSpans.length = 0;
    putSpans.length = 0;
    longTasks.length = 0;
  },
};

function Harness({ fixtureText }: { fixtureText: string }) {
  const [session] = React.useState(() => new DocumentStore({ document: fromJson(fixtureText) }));
  const [doc, setDoc] = React.useState(() => readDocument(session));
  const pageId = doc.manifest.pages[0]?.id.value ?? "";

  return (
    <Design
      document={doc}
      pageId={pageId}
      loadRenderer={loadTimedRenderer}
      onPreview={(batch) => {
        const t0 = performance.now();
        try {
          return previewCanvasCommand(session, batch);
        } finally {
          commandMs.push(performance.now() - t0);
        }
      }}
      onCommand={(batch) => {
        const t0 = performance.now();
        try {
          const result = applyCanvasCommand(session, batch);
          if (result.ok) setDoc(readDocument(session));
          return result;
        } finally {
          const t1 = performance.now();
          commandMs.push(t1 - t0);
          applySpans.push([t0, t1]);
        }
      }}
    />
  );
}

function Boot() {
  const [text, setText] = React.useState<string | null>(null);
  React.useEffect(() => {
    fetch("/pf12-doc.json").then((r) => r.text()).then(setText);
  }, []);
  if (!text) return <p>Loading benchmark fixture…</p>;
  return <Harness fixtureText={text} />;
}

createRoot(document.getElementById("root")!).render(<Boot />);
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
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      target: "es2023",
    },
  });
}

function round(v, digits = 3) {
  return Number(v.toFixed(digits));
}

function summarize(values) {
  if (values.length === 0) {
    return { n: 0, min: 0, mean: 0, p50: 0, p95: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  const sum = sorted.reduce((acc, x) => acc + x, 0);
  return {
    n: sorted.length,
    min: round(sorted[0]),
    mean: round(sum / sorted.length),
    p50: round(pct(0.5)),
    p95: round(pct(0.95)),
    max: round(sorted[sorted.length - 1]),
  };
}

function evaluateInteraction(name, g, drawSamples, commandSamples, vsyncPeriodMs) {
  const ev = evaluateK07Interaction({
    interaction: name,
    elementCount: 500,
    viewport: { width: 1440, height: 900 },
    visibleFrameMs: g.eventToFrame,
    commitToPaintMs: g.commitToPaint,
    frameIntervalsMs: g.frameIntervals,
    vsyncPeriodMs,
    drawMs: drawSamples,
    commandMs: commandSamples,
  });
  const sum = (c) => ({ thresholdMs: c.thresholdMs, comparator: c.comparator, ...Object.fromEntries(Object.entries(c.summary).map(([k, v]) => [k, round(v)])), status: c.status });
  return {
    interaction: name,
    elementCount: 500,
    viewport: "1440x900",
    status: ev.status,
    gatingStatus: ev.gatingStatus,
    openReasons: ev.openReasons,
    checks: {
      commitToPaint: sum(ev.commitToPaint),
      missedFrame: { ...ev.missedFrame, ratio: round(ev.missedFrame.ratio, 4), vsyncPeriodMs: round(ev.missedFrame.vsyncPeriodMs) },
      draw: sum(ev.draw),
      command: sum(ev.command),
      visibleFrameInformational: { informational: true, ...sum(ev.visibleFrame) },
    },
    raw: {
      commitToPaintMs: g.commitToPaint.map((v) => round(v)),
      frameIntervalsMs: g.frameIntervals.map((v) => round(v)),
      visibleFrameMs: g.eventToFrame.map((v) => round(v)),
      drawMs: drawSamples.map((v) => round(v)),
      commandMs: commandSamples.map((v) => round(v)),
    },
  };
}

async function nextPaintFrame(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const t0 = performance.now();
        requestAnimationFrame(() => {
          setTimeout(() => resolve(performance.now() - t0), 0);
        });
      }),
  );
}

async function run() {
  if (!fs.existsSync(wasmPath)) throw new Error(`missing wasm ${wasmPath}`);
  const executablePath = findChrome();
  const playwrightPath = findPlaywright();
  const playwrightMod = await import(pathToFileURL(playwrightPath).href);
  const playwright = playwrightMod.default ?? playwrightMod;
  const { chromium } = playwright;

  const loadAvgBefore = os.loadavg();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-pf12-"));
  const outDir = path.join(workDir, "dist");
  let server;
  let browser;
  try {
    await buildHarness(outDir);
    fs.copyFileSync(wasmPath, path.join(outDir, "lh_adapter.wasm"));
    fs.writeFileSync(path.join(outDir, "pf12-doc.json"), createGridDocumentJson(500));
    server = await startStaticServer(outDir);
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

    const consoleLines = [];
    page.on("console", (msg) => consoleLines.push(`${msg.type()}: ${msg.text()}`));
    page.on("pageerror", (err) => consoleLines.push(`pageerror: ${err.message}`));
    await page.goto(server.url, { waitUntil: "networkidle" });
    try {
      await page.getByText(/The canvas is ready\.|Płótno gotowe\./).waitFor({ timeout: 30000 });
    } catch (error) {
      const body = (await page.locator("body").innerText()).slice(0, 600);
      throw new Error(`renderer did not become ready: ${error.message}\nbody: ${body}\nmissing assets: ${server.misses.join(", ")}\nconsole: ${consoleLines.slice(0, 8).join(" | ")}`);
    }

    const center = await page.evaluate(() => {
      const view = document.querySelector('[data-camera]');
      if (!view) throw new Error("missing canvas");
      const r = view.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top };
    });

    // Helper: dispatch wheel inside browser to avoid Playwright mouse queuing skew, await next frame.
    const measureWheelSamples = async (count, ctrlKey, dxFn, dyFn) => {
      const samples = await page.evaluate(
        async ({ count, ctrlKey, center, dxs, dys }) => {
          const view = document.querySelector('[data-camera]');
          if (!view) throw new Error("missing canvas");
          const frames = [];
          const commit = [];
          const stamps = [];
          let running = true;
          const tick = (ts) => {
            stamps.push(ts);
            if (running) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          for (let i = 0; i < count; i += 1) {
            const t0 = performance.now();
            view.dispatchEvent(
              new WheelEvent("wheel", {
                bubbles: true,
                cancelable: true,
                clientX: center.x,
                clientY: center.y,
                deltaX: dxs[i],
                deltaY: dys[i],
                deltaMode: 0,
                ctrlKey,
              }),
            );
            const tSync = performance.now() - t0;
            await new Promise((resolve) =>
              requestAnimationFrame(() => setTimeout(resolve, 0)),
            );
            const t1 = performance.now();
            frames.push(t1 - t0);
            const ends = window.__pf12Metrics.putSpans.filter(([s, e]) => s >= t0 && e <= t1).map(([, e]) => e);
            commit.push(ends.length > 0 ? Math.max(...ends) - t0 : tSync);
          }
          running = false;
          const frameIntervals = stamps.slice(1).map((v, i) => v - stamps[i]);
          return { eventToFrame: frames, commitToPaint: commit, frameIntervals };
        },
        {
          count,
          ctrlKey,
          center,
          dxs: Array.from({ length: count }, (_, i) => dxFn(i)),
          dys: Array.from({ length: count }, (_, i) => dyFn(i)),
        },
      );
      return samples;
    };

    // Vsync period of this headless Chromium: median rAF interval on the idle page (not assumed 16.667).
    const vsyncPeriodMs = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const stamps = [];
          const tick = (ts) => {
            stamps.push(ts);
            if (stamps.length < 90) requestAnimationFrame(tick);
            else {
              const d = stamps.slice(1).map((v, i) => v - stamps[i]).sort((a, b) => a - b);
              resolve(d[Math.floor(d.length / 2)]);
            }
          };
          requestAnimationFrame(tick);
        }),
    );

    // 1. PAN (warmup 5 + 32 measured wheel pan gestures)
    await measureWheelSamples(5, false, () => 12, () => 8);
    await page.evaluate(() => window.__pf12Metrics.reset());
    const panGesture = await measureWheelSamples(
      32,
      false,
      (i) => (i % 2 === 0 ? 18 : -18),
      (i) => (i % 4 < 2 ? 10 : -10),
    );
    const panBuckets = await page.evaluate(() => ({
      drawMs: [...window.__pf12Metrics.drawMs],
      commandMs: [...window.__pf12Metrics.commandMs],
    }));

    // 2. ZOOM (warmup 5 + 32 measured ctrl+wheel zoom gestures)
    await measureWheelSamples(5, true, () => 0, (i) => (i % 2 === 0 ? -40 : 40));
    await page.evaluate(() => window.__pf12Metrics.reset());
    const zoomGesture = await measureWheelSamples(
      32,
      true,
      () => 0,
      (i) => (i % 2 === 0 ? -36 : 36),
    );
    const zoomBuckets = await page.evaluate(() => ({
      drawMs: [...window.__pf12Metrics.drawMs],
      commandMs: [...window.__pf12Metrics.commandMs],
    }));

    // 3. DRAG: select Item 1 from the layer tree, then drag its on-canvas bounds.
    await page.getByRole("treeitem", { name: /Item 1\b/ }).first().click();
    await page.locator(".lh-canvas-selection").waitFor({ timeout: 10000 });
    const viewBox = await page.locator('[data-camera]').boundingBox();
    if (!viewBox) throw new Error("canvas has no box");
    const readLocal = () =>
      page.evaluate(() => {
        const view = document.querySelector('[data-camera]');
        const box = document.querySelector(".lh-canvas-selection");
        if (!view || !box) throw new Error("missing canvas selection");
        const [wx, wy, ww, wh] = (box.getAttribute("data-selection-bounds") ?? "").split(",").map(Number);
        const [cx, cy, zoom] = (view.getAttribute("data-camera") ?? "0,0,1").split(",").map(Number);
        return {
          x: (wx + ww / 2 - cx) * zoom,
          y: (wy + wh / 2 - cy) * zoom,
          camera: view.getAttribute("data-camera"),
          bounds: box.getAttribute("data-selection-bounds"),
        };
      });
    let local = await readLocal();
    for (let step = 0; step < 50; step += 1) {
      const dx = local.x < 48 ? -80 : local.x > viewBox.width - 48 ? 80 : 0;
      const dy = local.y < 48 ? -80 : local.y > viewBox.height - 48 ? 80 : 0;
      if (dx === 0 && dy === 0) break;
      await page.mouse.move(viewBox.x + viewBox.width / 2, viewBox.y + viewBox.height / 2);
      await page.mouse.wheel(dx, dy);
      await nextPaintFrame(page);
      local = await readLocal();
    }
    const originX = viewBox.x + local.x;
    const originY = viewBox.y + local.y;
    await page.evaluate(() => window.__pf12Metrics.reset());
    // Drag is driven inside the page (PointerEvents dispatched one per frame) so the samples are not
    // bounded by two Playwright round trips per move (that floor was ~33 ms and hid the real cost).
    const runDrag = (originX, originY, steps) =>
      page.evaluate(
      async ({ originX, originY, steps }) => {
        const view = document.querySelector("[data-camera]");
        const box = document.querySelector(".lh-canvas-selection");
        if (!view || !box) throw new Error("missing canvas selection");
        const boundsBefore = box.getAttribute("data-selection-bounds");
        const base = { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 };
        const fire = (type, x, y, buttons) =>
          view.dispatchEvent(new PointerEvent(type, { ...base, clientX: x, clientY: y, buttons }));
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        const intervals = [];
        const eventToFrame = [];
        const commitToPaint = [];
        const windows = [];
        const stamps = [];
        let running = true;
        const tick = (ts) => {
          stamps.push(ts);
          if (running) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        const commitOf = (t0, t1, tSync) => {
          const ends = window.__pf12Metrics.putSpans.filter(([s, e]) => s >= t0 && e <= t1).map(([, e]) => e);
          return ends.length > 0 ? Math.max(...ends) - t0 : tSync;
        };
        fire("pointerdown", originX, originY, 1);
        await nextFrame();
        let last = performance.now();
        for (let i = 1; i <= steps; i += 1) {
          const t0 = performance.now();
          fire("pointermove", originX + i * 4, originY, 1);
          const tSync = performance.now() - t0;
          await nextFrame();
          const t1 = performance.now();
          commitToPaint.push(commitOf(t0, t1, tSync));
          windows.push([t0, t1]);
          eventToFrame.push(t1 - t0);
          intervals.push(t1 - last);
          last = t1;
        }
        const t0 = performance.now();
        fire("pointerup", originX + steps * 4, originY, 0);
        const tSyncUp = performance.now() - t0;
        await nextFrame();
        const tUp = performance.now();
        windows.push([t0, tUp]);
        eventToFrame.push(tUp - t0);
        commitToPaint.push(commitOf(t0, tUp, tSyncUp));
        running = false;
        const frameIntervals = stamps.slice(1).map((v, i) => v - stamps[i]);
        const boundsAfter = document.querySelector(".lh-canvas-selection")?.getAttribute("data-selection-bounds");
        // What ran inside each sample's window: the trace that explains a slow one.
        const m = window.__pf12Metrics;
        const inside = (spans, [a, b]) => spans.filter(([s, e]) => e >= a && s <= b).map(([s, e]) => [+(s - a).toFixed(1), +(e - s).toFixed(1)]);
        const trace = windows.map((w, i) => ({
          sample: i,
          kind: i === windows.length - 1 ? "pointerup (commit)" : "pointermove",
          ms: +(w[1] - w[0]).toFixed(1),
          // [offset from the event, duration]
          apply: inside(m.applySpans, w),
          patch: inside(m.patchSpans, w),
          put: inside(m.putSpans, w),
          longTasks: inside(m.longTasks, w),
        }));
        return { eventToFrame, commitToPaint, frameIntervals, intervals, boundsBefore, boundsAfter, trace };
      },
      { originX, originY, steps },
    );
    const dragRun = await runDrag(originX, originY, 32);
    if (dragRun.boundsBefore === dragRun.boundsAfter) {
      throw new Error(`drag did not move the selection (${dragRun.boundsBefore})`);
    }
    const dragGesture = { eventToFrame: dragRun.eventToFrame, commitToPaint: dragRun.commitToPaint, frameIntervals: dragRun.frameIntervals };
    // The slowest samples with what ran inside them; the rest of the trace is dropped.
    const dragTrace = [...dragRun.trace].sort((a, b) => b.ms - a.ms).slice(0, 5);
    const dragBuckets = await page.evaluate(() => ({
      drawMs: [...window.__pf12Metrics.drawMs],
      commandMs: [...window.__pf12Metrics.commandMs],
    }));

    const cpuModel = os.cpus()[0]?.model ?? "unknown";
    const report = {
      schemaVersion: "1.0.0",
      card: "PF12",
      measuredAt: new Date().toISOString(),
      loadAvgBefore,
      loadAvgAfter: os.loadavg(),
      environment: {
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: cpuModel,
        cores: os.cpus().length,
        totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
        nodeVersion: process.version,
        chromiumVersion: browser.version(),
        wasmBytes: fs.statSync(wasmPath).size,
      },
      thresholds: {
        gating: {
          commitToPaintP95Ms: K07_THRESHOLDS.commitToPaintP95Ms,
          missedFrameRatioMax: K07_THRESHOLDS.missedFrameRatioMax,
          missedFrameFactor: K07_THRESHOLDS.missedFrameFactor,
          drawP95Ms: K07_THRESHOLDS.drawP95Ms,
          commandP95Ms: K07_THRESHOLDS.commandP95Ms,
        },
        informationalOnly: { visibleFrameP95Ms: K07_THRESHOLDS.visibleFrameP95Ms },
      },
      vsyncPeriodMs: round(vsyncPeriodMs),
      interactions: {
        pan: evaluateInteraction("pan", panGesture, panBuckets.drawMs, panBuckets.commandMs, vsyncPeriodMs),
        zoom: evaluateInteraction("zoom", zoomGesture, zoomBuckets.drawMs, zoomBuckets.commandMs, vsyncPeriodMs),
        drag: evaluateInteraction("drag", dragGesture, dragBuckets.drawMs, dragBuckets.commandMs, vsyncPeriodMs),
      },
    };
    report.dragTrace = dragTrace;
    // Diagnostic, not a metric: the drag above contains exactly one commit (its pointerup) and it is the
    // first commit of the page's life. The same drag repeated on the warm page shows what a later commit costs.
    await page.evaluate(() => window.__pf12Metrics.reset());
    const warmDrags = [];
    for (let i = 0; i < 4; i += 1) {
      await page.getByRole("treeitem", { name: /Item 1\b/ }).first().click();
      await page.locator(".lh-canvas-selection").waitFor({ timeout: 10000 });
      const again = await readLocal();
      const rerun = await runDrag(viewBox.x + again.x, viewBox.y + again.y, 8);
      warmDrags.push(rerun.trace[rerun.trace.length - 1]);
    }
    report.warmCommits = warmDrags;
    report.overallStatus = Object.values(report.interactions).every((x) => x.status === "PASS")
      ? "PASS"
      : "OPEN";
    // The owner-approved gate (commitToPaintMs p95 + missedFrameRatio); overallStatus also needs draw/command samples.
    report.gatingStatus = Object.values(report.interactions).every((x) => x.gatingStatus === "PASS")
      ? "PASS"
      : "OPEN";

    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    if (server) await server.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
