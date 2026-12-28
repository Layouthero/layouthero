/**
 * @vitest-environment node
 *
 * PF23: the area export and the raster PDF run in a Web Worker in real Chromium and give the same
 * bytes as the main-thread path. A harness page (served by the Vite dev server) runs the real
 * `startExportAreas` / `startPdf` on a generated document with image fills, image layers (one with a
 * non-destructive adjustment) and 8 areas at 2x. No assets are external; nothing is mocked.
 *
 * `PF23_WRITE=1` writes the measurements to docs/production-plan/evidence/PF23/measurements.json.
 * `LH_HARD_LONGTASKS=1` also requires that no task of the page takes more than 50 ms with the worker. Off by default:
 * run it on a quiet Mac before a release.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { chromium, type Browser, type Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let server: ViteDevServer | null = null;
let browser: Browser | null = null;
let skipReason = "";
let baseUrl = "";

beforeAll(async () => {
  try {
    if (!fs.existsSync(wasmPath)) throw new Error(`missing ${wasmPath}`);
    server = await createServer({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      server: { port: 0, host: "127.0.0.1" },
    });
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("no dev server address");
    baseUrl = `http://127.0.0.1:${address.port}`;
    // Software raster on purpose: the export must give the same bytes without a GPU.
    browser = await chromium.launch({ headless: true, args: ["--disable-gpu"] });
  } catch (error) {
    skipReason = `cannot start: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(`${baseUrl}/src/test/browser/pf23.html`, { waitUntil: "load" });
  await page.waitForFunction(() => Boolean((window as unknown as { __pf23?: unknown }).__pf23), null, { timeout: 120_000 });
  return page;
}

type Api = Record<string, (...args: unknown[]) => Promise<any>>;
async function call(page: Page, fn: string, ...args: unknown[]): Promise<any> {
  return page.evaluate(({ fn: name, args: a }) => ((window as unknown as { __pf23: Api }).__pf23[name] as (...x: unknown[]) => Promise<unknown>)(...a), { fn, args });
}

describe("PF23 worker export in Chromium", () => {
  it("worker and main thread give identical PNG files, manifest and PDF; the page stays responsive", async (ctx) => {
    if (skipReason) return ctx.skip();
    const load0 = os.loadavg()[0]!;
    const page = await open();
    try {
      // Warm both paths once so module loading and the WASM fetch do not dominate the timing.
      await call(page, "exportOnce", "worker", 1, 1);
      await call(page, "exportOnce", "main", 1, 1);
      const main = await call(page, "exportOnce", "main");
      const worker = await call(page, "exportOnce", "worker");

      expect(main.info).toMatchObject({ runner: "main" });
      expect(worker.info).toEqual({ runner: "worker" });
      expect(main.value.ok, JSON.stringify(main.value)).toBe(true);
      expect(worker.value.ok, JSON.stringify(worker.value)).toBe(true);
      expect(worker.value.files).toHaveLength(8);
      // Same bytes: every PNG, its recorded hash, the manifest and the warnings.
      expect(worker.value.files).toEqual(main.value.files);
      for (const file of worker.value.files) expect(file.sha).toBe(file.recorded);
      expect(worker.value.manifest).toBe(main.value.manifest);
      expect(worker.value.warnings).toEqual(main.value.warnings);
      // Progress: 0 of 8 first, 8 of 8 last, never going back.
      const done = worker.progress.map((p: { done: number }) => p.done);
      expect(done[0]).toBe(0);
      expect(done[done.length - 1]).toBe(8);
      expect([...done].sort((a: number, b: number) => a - b)).toEqual(done);

      // The export does not block the page.
      expectOffThePage(worker, main);
      expectNoLongTask(worker);
      expect(worker.maxFrameGapMs).toBeLessThan(main.maxFrameGapMs);

      // PDF: identical bytes on both runners.
      const pdfMain = await call(page, "pdfOnce", "main");
      const pdfWorker = await call(page, "pdfOnce", "worker");
      expect(pdfWorker.info).toEqual({ runner: "worker" });
      expect(pdfMain.value.ok).toBe(true);
      expect(pdfWorker.value).toEqual(pdfMain.value);

      const summary = {
        host: {
          platform: `${os.type()} ${os.release()} ${os.arch()}`,
          cpu: os.cpus()[0]?.model,
          cores: os.cpus().length,
          loadAvgBefore: Number(load0.toFixed(2)),
          loadAvgAfter: Number(os.loadavg()[0]!.toFixed(2)),
        },
        chromium: browser!.version(),
        document: "8 areas of 1000x800 at 2x (2000x1600 PNG each), image fills, 2 image layers per area (one with exposure/saturation/contrast)",
        main_thread_path: shape(main),
        worker_path: shape(worker),
        pdf_main_thread: { size: pdfMain.value.size, maxLongTaskMs: round(pdfMain.maxLongTaskMs), maxFrameGapMs: round(pdfMain.maxFrameGapMs), wallMs: Math.round(pdfMain.wallMs) },
        pdf_worker: { size: pdfWorker.value.size, maxLongTaskMs: round(pdfWorker.maxLongTaskMs), maxFrameGapMs: round(pdfWorker.maxFrameGapMs), wallMs: Math.round(pdfWorker.wallMs) },
        bytes_equal: { png_files: worker.value.files.length, pdf: true },
      };
      console.log(`PF23 ${JSON.stringify(summary)}`);
      if (process.env.PF23_WRITE === "1") {
        const dir = path.join(repoDir, "docs/production-plan/evidence/PF23");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "measurements.json"), `${JSON.stringify(summary, null, 2)}\n`);
      }
    } finally {
      await page.close();
    }
  }, 600_000);

  it("SVG images are drawn by the page for the worker, with the same bytes as on the page alone", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await open();
    try {
      const worker = await call(page, "exportSvg", "worker");
      const main = await call(page, "exportSvg", "main");
      expect(worker.info).toEqual({ runner: "worker" });
      expect(worker.value.ok, JSON.stringify(worker.value)).toBe(true);
      expect(worker.value).toEqual(main.value);
      expect(worker.maxFrameGapMs).toBeLessThan(main.maxFrameGapMs);
    } finally {
      await page.close();
    }
  }, 300_000);

  it.each(["all", "assets"] as const)("the files of %s with SVG images are made in the worker too, with the same bytes", async (which) => {
    if (skipReason) return;
    const page = await open();
    try {
      const worker = await call(page, "exportRowsSvg", which, "worker");
      const main = await call(page, "exportRowsSvg", which, "main");
      expect(worker.info).toEqual({ runner: "worker" });
      expect(worker.value.ok, JSON.stringify(worker.value)).toBe(true);
      expect(worker.value).toEqual(main.value);
      expect(worker.maxFrameGapMs).toBeLessThan(main.maxFrameGapMs);
    } finally {
      await page.close();
    }
  }, 300_000);

  it("a page with 20,000 layers and many unused files is handed to the worker in parts, with the same result", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await open();
    try {
      await call(page, "exportOnce", "worker", 1, 1);
      const worker = await call(page, "exportLarge", "worker", 20_000, 12, 4_000_000);
      const main = await call(page, "exportLarge", "main", 20_000, 12, 4_000_000);
      expect(worker.info).toEqual({ runner: "worker" });
      expect(worker.value.ok, JSON.stringify(worker.value)).toBe(true);
      expect(worker.value).toEqual(main.value);
      // No message holds more than a slice of the layers, and the files the page does not use stay here.
      expect(Math.max(...worker.posted.map((m: { nodes: number }) => m.nodes))).toBe(1000);
      expect(worker.posted.reduce((sum: number, m: { nodes: number }) => sum + m.nodes, 0)).toBe(20_004);
      expect(worker.posted.reduce((sum: number, m: { bytes: number }) => sum + m.bytes, 0)).toBe(worker.usedBytes);
      expect(worker.detached).toBe(0);
      // This page costs the main thread no long task either way, so the old way here is handing it over in one piece:
      // the long tasks of the page add up to less than one copy of all of it, timed in this run.
      expect(held(worker), `long tasks with the worker ${JSON.stringify(worker.longTasks)}, one copy of the page ${worker.wholeCopyMs.toFixed(0)} ms`).toBeLessThanOrEqual(worker.wholeCopyMs);
      expectNoLongTask(worker);
      console.log(`PF23 large ${JSON.stringify({ longTasks: worker.longTasks, startMs: round(worker.startMs), maxFrameGapMs: round(worker.maxFrameGapMs) })}`);
    } finally {
      await page.close();
    }
  }, 300_000);

  it("Cancel stops the worker: no result, no further progress, no files", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await open();
    try {
      const out = await call(page, "cancelExport");
      expect(out.value).toMatchObject({ ok: false, cancelled: true });
      expect(out.info).toEqual({ runner: "worker" });
      expect(out.progressAtCancel).toBeGreaterThanOrEqual(2);
      expect(out.progressAtCancel).toBeLessThan(8);
      // The worker is terminated: nothing more arrives after the cancel.
      expect(out.progressTotal).toBe(out.afterCancel);
      const pdf = await call(page, "cancelPdf");
      expect(pdf.value).toMatchObject({ ok: false, code: "cancelled", cancelled: true });
    } finally {
      await page.close();
    }
  }, 300_000);

  it("falls back to the main thread when Worker is unavailable and says why", async (ctx) => {
    if (skipReason) return ctx.skip();
    const page = await open();
    try {
      const out = await call(page, "noWorkerFallback");
      expect(out.info).toEqual({ runner: "main", reason: "no-worker" });
      expect(out.value.ok, JSON.stringify(out.value)).toBe(true);
      expect(out.value.files).toHaveLength(2);
    } finally {
      await page.close();
    }
  }, 300_000);
});

/** What the long tasks of a run add up to. */
const held = (run: { longTasks: number[] }) => run.longTasks.reduce((sum, ms) => sum + ms, 0);

/**
 * With the worker the long tasks of the page add up to at most half of what the same export costs it on the main
 * thread, timed in this run. A number of ms would say more about the machine than about where the work runs: on a
 * slow shared one a task of a few ms is stretched past the 50 ms from which the browser records it.
 */
function expectOffThePage(worker: { longTasks: number[] }, main: { longTasks: number[] }): void {
  expect(held(worker), `long tasks with the worker ${JSON.stringify(worker.longTasks)}, on the main thread ${JSON.stringify(main.longTasks)}`).toBeLessThanOrEqual(held(main) / 2);
}

/** The requirement itself: no task of the page over 50 ms. A measurement for a quiet Mac, not for a shared runner. */
function expectNoLongTask(worker: { maxLongTaskMs: number; longTasks: number[] }): void {
  if (process.env.LH_HARD_LONGTASKS === "1") expect(worker.maxLongTaskMs, `long tasks with the worker ${JSON.stringify(worker.longTasks)}`).toBeLessThanOrEqual(50);
}

function round(value: number): number {
  return Number(value.toFixed(1));
}

function shape(m: { maxLongTaskMs: number; longTasks: number[]; maxFrameGapMs: number; wallMs: number; firstProgressMs: number | null; startMs: number; info: unknown }) {
  return {
    runner: m.info,
    wallMs: Math.round(m.wallMs),
    maxLongTaskMs: round(m.maxLongTaskMs),
    longTasksMs: m.longTasks.map(round),
    maxFrameGapMs: round(m.maxFrameGapMs),
    startCallMs: round(m.startMs),
    firstProgressMs: m.firstProgressMs === null ? null : Math.round(m.firstProgressMs),
  };
}
