/**
 * PF25 — performance regression detector, proven on the real renderer in headless Chromium.
 *
 * What is measured (per frame, median, on a fixture document of fake rectangles):
 *   - stage `layout`: `lh_project` with `raster:false` in the real `lh_adapter.wasm`
 *     (JSON parse, layout, display list);
 *   - stage `raster`: `lh_raster` in the same wasm (the real rasterizer).
 * What is NOT measured: React commits, canvas presentation, DOM/layout of the page, IndexedDB,
 * incremental `lh_patch`, GPU. Chromium is only the wasm host, so the identity (hardware class,
 * browser version, suite id) matches how a CI gate would key its limits.
 *
 * How the slowdown is injected: not in this script. `lh-adapter` has a test-only cargo feature
 * `perf-slowdown` that repeats the real rasterizer inside `rasterize_pending`. The production wasm
 * has neither that code nor the `lh_perf_slowdown_passes` export; this script asserts both facts.
 *
 * Detector: limits are frozen from an in-run baseline (reference build, factor x baseline, never
 * absolute ms). Rounds interleave baseline, candidate (the same unmodified bytes) and the slowed
 * build; each stage keeps the lowest per-round median to cut host-load noise. The run must show:
 * unmodified candidate = pass, slowed build = fail naming `raster`, other machine = incomparable.
 *
 * Every run records the 1-minute load average. The host is shared: do not read budgets from it.
 * The same check (smaller, in Node) runs in CI as packages/renderer/src/perfRegressionReal.test.ts.
 *
 * Build both wasm files first:
 *   cargo build --locked --release --target wasm32-unknown-unknown -p lh-adapter --features perf-slowdown
 *   cp target/wasm32-unknown-unknown/release/lh_adapter.wasm target/pf25-slowdown/lh_adapter_slow.wasm
 *   cargo build --locked --release --target wasm32-unknown-unknown -p lh-adapter
 * Run: node --experimental-strip-types apps/web/scripts/pf25-regression.mts
 * Evidence JSON is written to docs/production-plan/evidence/PF25/real-renderer-report.json only
 * with PF25_WRITE=1.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { comparePerformance } from "../../../packages/renderer/src/perfRegression.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const require = createRequire(path.join(webDir, "package.json"));
const { chromium } = require(path.join(repoDir, "node_modules/playwright/index.js")) as { chromium: typeof import("playwright").chromium };

const hardwareClass = "desktop-i5-7400-4c-24g-linux-x64";
const prodWasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const slowWasmPath = path.join(repoDir, "target/pf25-slowdown/lh_adapter_slow.wasm");
const reportPath = path.join(repoDir, "docs/production-plan/evidence/PF25/real-renderer-report.json");
for (const file of [prodWasmPath, slowWasmPath]) if (!fs.existsSync(file)) throw new Error(`missing ${file}; see script header`);

const chromeRoot = path.join(os.homedir(), ".cache/ms-playwright");
const chromiumDir = fs.readdirSync(chromeRoot).filter((entry) => /^chromium-\d+$/.test(entry)).sort().at(-1);
if (!chromiumDir) throw new Error(`no chromium in ${chromeRoot}`);
const executablePath = path.join(chromeRoot, chromiumDir, "chrome-linux64/chrome");

// Bundle the shared measurement module into one browser script.
const { build } = await import(pathToFileURL(require.resolve("vite")).href);
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pf25-"));
const entry = path.join(outDir, "entry.ts");
fs.writeFileSync(
  entry,
  `import * as real from ${JSON.stringify(path.join(repoDir, "packages/renderer/src/perfRegressionReal.ts"))};
(window as unknown as { __pf25: typeof real }).__pf25 = real;`,
);
await build({
  root: outDir,
  configFile: false,
  logLevel: "silent",
  resolve: { alias: { "@layouthero/core": path.join(repoDir, "packages/core/src/index.ts") } },
  build: { outDir: path.join(outDir, "dist"), minify: false, target: "es2023", lib: { entry, formats: ["iife"], name: "pf25bundle", fileName: () => "bundle.js" } },
});
const bundle = fs.readFileSync(path.join(outDir, "dist/bundle.js"), "utf8");

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage();
await page.goto("about:blank");
await page.addScriptTag({ content: bundle });
const browserVersion = browser.version();
const loadAvg = () => Number((os.loadavg()[0] ?? 0).toFixed(2));
const toB64 = (file: string) => fs.readFileSync(file).toString("base64");

const loadStart = loadAvg();
const result = await page.evaluate(
  async ({ prod, slow, identity }) => {
    const real = (window as any).__pf25;
    const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const prodBytes = bytes(prod);
    const slowBytes = bytes(slow);
    const report = await real.runRealRegression(
      { baseline: prodBytes, candidate: prodBytes, slowed: slowBytes },
      { document: real.buildPerfFixtureDocument({ nodes: 600 }), width: 1024, height: 640, frames: 15, warmup: 3, rounds: 5, factor: 2, identity },
    );
    return {
      report,
      prodHasSlowdownExport: await real.wasmHasSlowdownExport(prodBytes),
      slowHasSlowdownExport: await real.wasmHasSlowdownExport(slowBytes),
    };
  },
  { prod: toB64(prodWasmPath), slow: toB64(slowWasmPath), identity: { hardwareClass, browserVersion, suiteId: "pf25-real-wasm-render-v1" } },
);
await browser.close();
fs.rmSync(outDir, { recursive: true, force: true });
const loadEnd = loadAvg();

// The in-page report cannot read os.loadavg(); the host-side readings around the run replace it.
(result.report as { loadAvg1m: unknown }).loadAvg1m = { start: loadStart, end: loadEnd };
const otherMachine = comparePerformance(result.report.limits, { ...result.report.baseline, hardwareClass: "unregistered-laptop-x" });
const out = {
  cpu: os.cpus()[0]?.model,
  measuredAt: new Date().toISOString(),
  executablePath,
  browserVersion,
  prodWasmBytes: fs.statSync(prodWasmPath).size,
  slowWasmBytes: fs.statSync(slowWasmPath).size,
  ...result,
  otherMachine,
};
console.log(JSON.stringify(out, null, 2));
if (process.env.PF25_WRITE === "1") fs.writeFileSync(reportPath, `${JSON.stringify(out, null, 2)}\n`);

const { report } = result;
if (result.prodHasSlowdownExport) throw new Error("production wasm exports lh_perf_slowdown_passes");
if (!result.slowHasSlowdownExport) throw new Error("slowed wasm lacks lh_perf_slowdown_passes: not a perf-slowdown build");
if (report.candidateDecision.verdict !== "pass") throw new Error(`unmodified build was flagged: ${JSON.stringify(report.candidateDecision)}`);
if (report.slowedDecision.verdict !== "fail" || report.slowedDecision.stage !== "raster") {
  throw new Error(`slowed build should fail the raster stage: ${JSON.stringify(report.slowedDecision)}`);
}
if (otherMachine.verdict !== "incomparable") throw new Error(`other machine should be incomparable: ${JSON.stringify(otherMachine)}`);
