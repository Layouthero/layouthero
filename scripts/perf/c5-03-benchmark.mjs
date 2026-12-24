#!/usr/bin/env node
/**
 * C5-03 comparable alpha performance gate.
 *
 * Reuses the existing release binaries. Does not modify package.json,
 * lockfiles, or source packages.
 *
 *   target/release/lh-bench   N0-07 own fixture (benchmarks/native/bench)
 *   target/release/lh-gpu     N0-09 GPU probe (not the same fixture)
 *
 * Warm: one process, 100 layout samples (lh-bench argument).
 * Cold: a declared number of fresh OS processes, each with 1 sample.
 *       Default cold count is 10 (C5_COLD). This is not 100.
 *
 * lh-bench times only run_layout. Fixture build and add_node are outside
 * that timer. Its peak_rss_mib() is hard-coded to 0, so RSS is read from
 * /proc/<pid>/status on this host.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(REPO, "docs/competitive/evidence/C5-03");
const BENCH = path.join(REPO, "target/release/lh-bench");
const GPU = path.join(REPO, "target/release/lh-gpu");
const DIST = path.join(REPO, "apps/web/dist");

const WIDTH = 390;
const SIZES = (process.env.C5_SIZES || "500,5000,50000")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);
const WARM = Number(process.env.C5_WARM || 100);
const COLD = Number(process.env.C5_COLD || 10);
const SKIP_BROWSER = process.env.C5_SKIP_BROWSER === "1";
const SKIP_GPU = process.env.C5_SKIP_GPU === "1";

const CHROME = process.env.CHROMIUM_PATH
  || `${os.homedir()}/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`;
const FIREFOX = process.env.FIREFOX_PATH
  || `${os.homedir()}/.cache/ms-playwright/firefox-1586/firefox/firefox-bin`;
const WEBKIT = process.env.WEBKIT_PATH
  || `${os.homedir()}/.cache/ms-playwright/webkit-2405/pw_run.sh`;

function sha256(file) {
  const hash = createHash("sha256");
  hash.update(readFileSync(file));
  return hash.digest("hex");
}

function constructedNodes(requested) {
  const frameCount = 20;
  const leavesPerFrame = Math.floor(Math.max(requested - 1 - frameCount, 1) / frameCount);
  return {
    frameCount,
    leavesPerFrame,
    constructed: 1 + frameCount + frameCount * leavesPerFrame,
  };
}

function percentile(samples, fraction) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.ceil(sorted.length * fraction) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function median(samples) {
  return percentile(samples, 0.5);
}

function round(n, digits = 4) {
  if (n == null || Number.isNaN(n)) return null;
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function hostSnapshot() {
  const cpuinfo = readText("/proc/cpuinfo");
  const model = cpuinfo.match(/model name\s+:\s+(.+)/)?.[1]?.trim() ?? "unknown";
  const osRelease = readText("/etc/os-release");
  const pretty = osRelease.match(/PRETTY_NAME="([^"]+)"/)?.[1] ?? osRelease.split("\n")[0] ?? "unknown";
  const meminfo = readText("/proc/meminfo");
  const kb = (key) => {
    const m = meminfo.match(new RegExp(`${key}:\\s+(\\d+)`));
    return m ? Number(m[1]) : null;
  };
  let gpuPci = [];
  try {
    gpuPci = execFileSync("lspci", ["-nn"], { encoding: "utf8" })
      .split("\n")
      .filter((line) => /VGA|3D|Display/i.test(line));
  } catch (error) {
    gpuPci = [`lspci failed: ${error.message}`];
  }
  let freq = [];
  for (const cpu of os.cpus()) {
    freq.push(cpu.speed);
  }
  return {
    uname: execFileSync("uname", ["-a"], { encoding: "utf8" }).trim(),
    os: pretty,
    kernel: os.release(),
    arch: os.arch(),
    node: process.version,
    cpuModel: model,
    logicalCpus: os.cpus().length,
    cpuSpeedMHzAtSnapshot: freq,
    memTotalKiB: kb("MemTotal"),
    memAvailableKiB: kb("MemAvailable"),
    swapTotalKiB: kb("SwapTotal"),
    gpuPci,
  };
}

function sampleProc(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const num = (key) => {
      const m = status.match(new RegExp(`${key}:\\s+(\\d+)`));
      return m ? Number(m[1]) : null;
    };
    return {
      rssKiB: num("VmRSS"),
      hwmKiB: num("VmHWM"),
      peakVirtualKiB: num("VmPeak"),
      threads: num("Threads"),
    };
  } catch {
    return null;
  }
}

function childPids(pid) {
  try {
    return readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

function gnuTimePeakKiB(file) {
  const text = readText(file);
  const match = text.match(/Maximum resident set size \(kbytes\):\s+(\d+)/);
  return match ? Number(match[1]) : null;
}

function runProcess(bin, args, { timeoutMs, label }) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const timeFile = path.join(os.tmpdir(), `c5-03-${process.pid}-${label}.txt`);
    const child = spawn("/usr/bin/time", ["-v", "-o", timeFile, "--", bin, ...args], { cwd: REPO });
    let stdout = "";
    let stderr = "";
    const memory = [];
    const capture = () => {
      for (const pid of childPids(child.pid)) {
        const snap = sampleProc(pid);
        if (!snap) continue;
        memory.push({
          offsetMs: round(Number(process.hrtime.bigint() - started) / 1e6, 1),
          pid: Number(pid),
          ...snap,
        });
      }
    };
    const timer = setInterval(capture, 20);
    const killer = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("spawn", capture);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearInterval(timer);
      clearTimeout(killer);
      resolve({
        label,
        args,
        error: error.message,
        code: null,
        signal: null,
        stdout,
        stderr,
        wallMs: Number(process.hrtime.bigint() - started) / 1e6,
        memory,
      });
    });
    child.on("close", (code, signal) => {
      clearInterval(timer);
      clearTimeout(killer);
      capture();
      const peakFromTime = gnuTimePeakKiB(timeFile);
      resolve({
        label,
        args,
        code,
        signal,
        stdout,
        stderr: stderr.trim(),
        wallMs: Number(process.hrtime.bigint() - started) / 1e6,
        memory,
        peakRssKiBFromTime: peakFromTime,
      });
    });
  });
}

function memorySummary(samples, peakFromTime = null) {
  const rss = samples.map((s) => s.rssKiB).filter((n) => Number.isFinite(n));
  const hwm = samples.map((s) => s.hwmKiB).filter((n) => Number.isFinite(n));
  const half = rss.slice(Math.floor(rss.length / 2));
  const sampledPeak = hwm.length ? Math.max(...hwm) : null;
  return {
    samples: samples.length,
    peakRssKiB: peakFromTime ?? sampledPeak,
    peakRssSampledKiB: sampledPeak,
    peakRssSource: peakFromTime != null ? "gnu-time-maximum-resident-set" : "proc-VmHWM",
    steadyRssMedianKiB: half.length ? median(half) : null,
    minRssKiB: rss.length ? Math.min(...rss) : null,
  };
}

function parseBench(stdout) {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error("lh-bench did not print JSON");
  }
  return JSON.parse(stdout.slice(start, end + 1));
}

function checkBench(parsed, requested, samples) {
  const shape = constructedNodes(requested);
  const issues = [];
  if (parsed.node_count !== requested) issues.push(`node_count ${parsed.node_count} != requested ${requested}`);
  if (parsed.width !== WIDTH) issues.push(`width ${parsed.width} != ${WIDTH}`);
  if (parsed.full_warm_ms?.length !== samples) issues.push(`full samples ${parsed.full_warm_ms?.length} != ${samples}`);
  if (parsed.incremental_ms?.length !== samples) issues.push(`incremental samples ${parsed.incremental_ms?.length} != ${samples}`);
  if (parsed.hash_match !== true) issues.push("hash_match is not true");
  if (parsed.affected_count !== shape.constructed) {
    issues.push(`affected_count ${parsed.affected_count} != constructed nodes ${shape.constructed}`);
  }
  return {
    ok: issues.length === 0,
    issues,
    constructed: shape,
    mutationChangedHash: parsed.full_hash !== parsed.changed_hash,
  };
}

function summarizeSamples(samples) {
  return {
    n: samples.length,
    min: round(Math.min(...samples)),
    p50: round(median(samples)),
    p95: round(percentile(samples, 0.95)),
    max: round(Math.max(...samples)),
  };
}

async function measureSize(requested) {
  const warm = await runProcess(BENCH, [String(requested), String(WIDTH), String(WARM)], {
    timeoutMs: 30 * 60 * 1000,
    label: `warm-${requested}`,
  });
  let parsed = null;
  let check = null;
  let error = warm.error ?? null;
  if (warm.code !== 0) {
    error = error || `exit ${warm.code} signal ${warm.signal}`;
  } else {
    try {
      parsed = parseBench(warm.stdout);
      check = checkBench(parsed, requested, WARM);
    } catch (err) {
      error = err.message;
    }
  }
  const coldRuns = [];
  for (let i = 0; i < COLD; i += 1) {
    const run = await runProcess(BENCH, [String(requested), String(WIDTH), "1"], {
      timeoutMs: 10 * 60 * 1000,
      label: `cold-${requested}-${i}`,
    });
    let coldParsed = null;
    let coldError = run.error ?? null;
    if (run.code !== 0) coldError = coldError || `exit ${run.code} signal ${run.signal}`;
    else {
      try {
        coldParsed = parseBench(run.stdout);
      } catch (err) {
        coldError = err.message;
      }
    }
    coldRuns.push({
      index: i,
      wallMs: round(run.wallMs, 3),
      code: run.code,
      signal: run.signal,
      error: coldError,
      fullMs: coldParsed?.full_warm_ms?.[0] ?? null,
      incrementalMs: coldParsed?.incremental_ms?.[0] ?? null,
      affectedCount: coldParsed?.affected_count ?? null,
      hashMatch: coldParsed?.hash_match ?? null,
      fullHash: coldParsed?.full_hash ?? null,
      changedHash: coldParsed?.changed_hash ?? null,
      memory: memorySummary(run.memory, run.peakRssKiBFromTime),
    });
  }
  const coldFull = coldRuns.map((r) => r.fullMs).filter((n) => n != null);
  const coldInc = coldRuns.map((r) => r.incrementalMs).filter((n) => n != null);
  const coldWall = coldRuns.map((r) => r.wallMs).filter((n) => n != null);
  return {
    requestedNodes: requested,
    warm: {
      command: `${path.relative(REPO, BENCH)} ${requested} ${WIDTH} ${WARM}`,
      code: warm.code,
      signal: warm.signal,
      error,
      wallMs: round(warm.wallMs, 3),
      stderr: warm.stderr,
      memory: memorySummary(warm.memory, warm.peakRssKiBFromTime),
      memorySamples: warm.memory,
      parsed,
      check,
    },
    cold: {
      declaredProcessSamples: COLD,
      definition: "Each cold sample is a new OS process of lh-bench <nodes> 390 1. fullMs is that process's only timed run_layout sample. wallMs includes process start, fixture build, add_node, the full sample, the oracle, and the incremental sample.",
      runs: coldRuns,
      full: coldFull.length ? summarizeSamples(coldFull) : null,
      incremental: coldInc.length ? summarizeSamples(coldInc) : null,
      wall: coldWall.length ? summarizeSamples(coldWall) : null,
    },
  };
}

function startStatic(dir) {
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const decoded = decodeURIComponent(url.pathname);
    const root = path.resolve(dir);
    let file = path.resolve(root, `.${decoded}`);
    if (!file.startsWith(root)) {
      res.statusCode = 403;
      res.end("forbidden");
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (path.extname(decoded)) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      file = path.join(root, "index.html");
    }
    res.setHeader("Content-Type", mime[path.extname(file).toLowerCase()] || "application/octet-stream");
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

async function interactionProbe(page) {
  const log = [];
  const stamp = (name, extra = {}) => {
    log.push({ name, atMs: round(performance.now(), 3), ...extra });
  };
  page.on("console", (msg) => {
    if (msg.type() === "error") log.push({ name: "console-error", text: msg.text() });
  });
  page.on("pageerror", (err) => {
    log.push({ name: "pageerror", text: String(err).split("\n")[0] });
  });

  const navStart = performance.now();
  await page.goto("/projects", { waitUntil: "domcontentloaded" });
  await page.getByText(/LayoutHero/i).first().waitFor({ timeout: 20000 });
  stamp("projects-visible", { wallMs: round(performance.now() - navStart, 3) });

  const createStart = performance.now();
  await page.getByRole("link", { name: /Utwórz projekt/i }).click();
  await page.locator("#project-name").fill(`C5-03 probe ${Date.now()}`);
  await page.getByRole("button", { name: /Utwórz projekt/i }).click();
  await page.waitForURL(/\/plan/, { timeout: 20000 });
  stamp("plan-visible", { wallMs: round(performance.now() - createStart, 3) });

  const designStart = performance.now();
  await page.getByRole("link", { name: "Design", exact: true }).click();
  const canvas = page.getByRole("application", { name: "Design canvas" });
  await canvas.waitFor({ timeout: 20000 });
  stamp("design-canvas-visible", { wallMs: round(performance.now() - designStart, 3) });

  const box = await canvas.boundingBox();
  if (!box) throw new Error("Design canvas has no bounding box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  const beforeWheel = await canvas.getAttribute("data-camera");
  const wheelStart = performance.now();
  await page.mouse.wheel(48, 32);
  await page.waitForFunction((prev) => {
    const el = document.querySelector('[aria-label="Design canvas"]');
    return el && el.getAttribute("data-camera") !== prev;
  }, beforeWheel, { timeout: 5000 });
  const afterWheel = await canvas.getAttribute("data-camera");
  stamp("wheel-pan", {
    wallMs: round(performance.now() - wheelStart, 3),
    before: beforeWheel,
    after: afterWheel,
  });

  await page.getByRole("button", { name: "Hand (H)" }).click();
  const beforeHand = await canvas.getAttribute("data-camera");
  const handStart = performance.now();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction((prev) => {
    const el = document.querySelector('[aria-label="Design canvas"]');
    return el && el.getAttribute("data-camera") !== prev;
  }, beforeHand, { timeout: 5000 });
  const afterHand = await canvas.getAttribute("data-camera");
  stamp("hand-drag-pan", {
    wallMs: round(performance.now() - handStart, 3),
    before: beforeHand,
    after: afterHand,
  });

  await page.getByRole("button", { name: "Text (T)" }).click();
  const textStart = performance.now();
  await page.mouse.click(box.x + 160, box.y + 140);
  const textarea = page.getByLabel(/Treść tekstu/);
  await textarea.waitFor({ timeout: 8000 });
  stamp("text-caret-visible", { wallMs: round(performance.now() - textStart, 3) });

  const pageMetrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const memory = performance.memory
      ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
        }
      : null;
    const samples = [];
    return new Promise((resolve) => {
      let last = performance.now();
      let n = 0;
      const frame = (t) => {
        samples.push(t - last);
        last = t;
        n += 1;
        if (n < 30) requestAnimationFrame(frame);
        else {
          resolve({
            memory,
            navigation: nav
              ? {
                  domContentLoadedEventEnd: nav.domContentLoadedEventEnd,
                  loadEventEnd: nav.loadEventEnd,
                  type: nav.type,
                }
              : null,
            idleRafDeltaMs: samples,
          });
        }
      };
      requestAnimationFrame(frame);
    });
  });

  return { events: log, pageMetrics, canvasBox: box };
}

async function measureBrowser() {
  if (SKIP_BROWSER) {
    return { skipped: true, reason: "C5_SKIP_BROWSER=1" };
  }
  if (!existsSync(path.join(DIST, "index.html"))) {
    return {
      skipped: true,
      reason: "apps/web/dist/index.html is missing. Browser matrix not measured.",
    };
  }
  let playwright;
  try {
    playwright = await import("playwright");
  } catch (error) {
    return { skipped: true, reason: `playwright import failed: ${error.message}` };
  }
  const { server, port } = await startStatic(DIST);
  const baseURL = `http://127.0.0.1:${port}`;
  const browsers = [
    { name: "chromium", launcher: playwright.chromium, executablePath: CHROME },
    { name: "firefox", launcher: playwright.firefox, executablePath: FIREFOX },
    { name: "webkit", launcher: playwright.webkit, executablePath: WEBKIT },
  ];
  const results = [];
  try {
    for (const item of browsers) {
      const row = {
        browser: item.name,
        executablePath: item.executablePath,
        executablePresent: existsSync(item.executablePath),
        viewport: { width: 1440, height: 900 },
        fixture: "blank new project, not the 500/5k/50k lh-bench fixture",
        status: "not-run",
      };
      if (!row.executablePresent) {
        row.status = "inconclusive";
        row.reason = "browser executable missing";
        results.push(row);
        continue;
      }
      let browser;
      try {
        browser = await item.launcher.launch({
          headless: true,
          executablePath: item.executablePath,
        });
        const context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
          baseURL,
        });
        const page = await context.newPage();
        const probe = await interactionProbe(page);
        const raf = probe.pageMetrics.idleRafDeltaMs || [];
        row.status = "measured";
        row.events = probe.events;
        row.navigation = probe.pageMetrics.navigation;
        row.jsHeap = probe.pageMetrics.memory;
        row.idleRaf = raf.length
          ? { ...summarizeSamples(raf), note: "30 idle requestAnimationFrame deltas on the blank canvas after the interaction. Not a 500/5k/50k frame budget." }
          : null;
        row.canvasBox = probe.canvasBox;
        await context.close();
      } catch (error) {
        row.status = "inconclusive";
        row.reason = String(error && error.message ? error.message : error).split("\n")[0];
      } finally {
        if (browser) await browser.close().catch(() => {});
      }
      results.push(row);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  return {
    baseURL,
    dist: path.relative(REPO, DIST),
    distIndexMtime: statSync(path.join(DIST, "index.html")).mtime.toISOString(),
    viewportMeasured: "1440x900 only",
    results,
  };
}

function matrixRows(nativeSizes, gpu, browser) {
  const rows = [];
  for (const size of nativeSizes) {
    const warmOk = size.warm.check?.ok === true && !size.warm.error;
    rows.push({
      lane: "native-lh-bench-cpu-layout",
      size: size.requestedNodes,
      status: warmOk ? "measured" : "failed",
      detail: warmOk
        ? `100 warm samples, ${COLD} declared cold processes, width ${WIDTH}`
        : (size.warm.error || size.warm.check?.issues?.join("; ") || "failed"),
    });
    rows.push({
      lane: "browser-matched-fixture",
      size: size.requestedNodes,
      status: "inconclusive",
      detail: "The shipping web UI was not given the lh-bench 500/5k/50k document. Injecting that fixture would require source or storage changes outside this evidence script.",
    });
    rows.push({
      lane: "native-ui-shell",
      size: size.requestedNodes,
      status: "inconclusive",
      detail: "This host is Linux x86_64. No macOS, iOS, or Android native shell was available, and lh-bench is a headless layout binary rather than a native UI.",
    });
  }
  rows.push({
    lane: "native-lh-gpu",
    size: "unmatched",
    status: gpu.status,
    detail: gpu.detail,
  });
  if (browser.skipped) {
    rows.push({
      lane: "browser-interaction-blank-document",
      size: "blank",
      status: "inconclusive",
      detail: browser.reason,
    });
  } else {
    for (const result of browser.results || []) {
      rows.push({
        lane: `browser-interaction-${result.browser}`,
        size: "blank-document",
        status: result.status,
        detail: result.status === "measured"
          ? "1440x900 blank project. Not a matched 500/5k/50k fixture."
          : result.reason,
      });
    }
  }
  rows.push({
    lane: "browser-viewport-matrix",
    size: "n/a",
    status: "partial",
    detail: "This run measured interaction at 1440x900 only. 768 and 390 performance were not re-measured. M5-04 recorded brand/onboarding visibility, not these timings.",
  });
  return rows;
}

function nativeTable(sizes) {
  return sizes.map((size) => {
    const parsed = size.warm.parsed;
    return {
      requestedNodes: size.requestedNodes,
      constructedNodes: size.warm.check?.constructed?.constructed ?? constructedNodes(size.requestedNodes).constructed,
      warmSamples: parsed?.full_warm_ms?.length ?? 0,
      fullP50Ms: parsed ? round(median(parsed.full_warm_ms)) : null,
      fullP95Ms: parsed ? round(parsed.full_warm_p95_ms) : null,
      incrementalP50Ms: parsed ? round(median(parsed.incremental_ms)) : null,
      incrementalP95Ms: parsed ? round(parsed.incremental_p95_ms) : null,
      affectedCount: parsed?.affected_count ?? null,
      hashMatch: parsed?.hash_match ?? null,
      mutationChangedHash: size.warm.check?.mutationChangedHash ?? null,
      fullHash: parsed?.full_hash ?? null,
      changedHash: parsed?.changed_hash ?? null,
      warmWallMs: size.warm.wallMs,
      warmPeakRssKiB: size.warm.memory.peakRssKiB,
      warmSteadyRssMedianKiB: size.warm.memory.steadyRssMedianKiB,
      coldN: size.cold.declaredProcessSamples,
      coldFullP95Ms: size.cold.full?.p95 ?? null,
      coldIncrementalP95Ms: size.cold.incremental?.p95 ?? null,
      coldWallP95Ms: size.cold.wall?.p95 ?? null,
      coldPeakRssKiB: Math.max(...size.cold.runs.map((r) => r.memory.peakRssKiB ?? 0)),
      validationOk: size.warm.check?.ok === true && !size.warm.error,
      validationIssues: size.warm.check?.issues ?? (size.warm.error ? [size.warm.error] : []),
    };
  });
}

function k07(table) {
  const by = Object.fromEntries(table.map((row) => [row.requestedNodes, row]));
  const judge = (actual, limit) => (actual == null ? "not-measured" : actual <= limit ? "within-published-threshold" : "above-published-threshold");
  return {
    note: "K07 thresholds from docs/competitive/BENCHMARKS.md, compared on this host only. Not a cross-machine claim and not a statement that this CPU is the reference machine.",
    rows: [
      { metric: "500 full layout p95", actualMs: by[500]?.fullP95Ms ?? null, thresholdMs: 2.5, comparison: judge(by[500]?.fullP95Ms, 2.5) },
      { metric: "5000 full layout p95", actualMs: by[5000]?.fullP95Ms ?? null, thresholdMs: 30, comparison: judge(by[5000]?.fullP95Ms, 30) },
      { metric: "5000 incremental p95", actualMs: by[5000]?.incrementalP95Ms ?? null, thresholdMs: 8, comparison: judge(by[5000]?.incrementalP95Ms, 8) },
      { metric: "50000 full layout p95", actualMs: by[50000]?.fullP95Ms ?? null, thresholdMs: null, comparison: "stress-report-only" },
      { metric: "visible frame p95 <= 16.7 and draw <= 12", actualMs: null, thresholdMs: 16.7, comparison: "not-measured-on-matched-fixture" },
    ],
  };
}

function writeReadme(report) {
  const lines = [];
  lines.push("# C5-03 — Comparable alpha performance gate");
  lines.push("");
  lines.push("Measured on this machine with the existing `lh-bench` fixture. Numbers below come from this run. They are not copied from C1-06.");
  lines.push("");
  lines.push("## Command");
  lines.push("");
  lines.push("```sh");
  lines.push("node scripts/perf/c5-03-benchmark.mjs");
  lines.push("```");
  lines.push("");
  lines.push("Optional: `C5_WARM` (default 100), `C5_COLD` (default 10), `C5_SIZES` (default `500,5000,50000`), `C5_SKIP_GPU=1`, `C5_SKIP_BROWSER=1`.");
  lines.push("");
  lines.push("## Host");
  lines.push("");
  lines.push(`- OS: ${report.host.os}`);
  lines.push(`- Kernel: ${report.host.uname}`);
  lines.push(`- Node: ${report.host.node}`);
  lines.push(`- CPU: ${report.host.cpuModel} (${report.host.logicalCpus} threads)`);
  lines.push(`- Memory: ${report.host.memTotalKiB} KiB total, ${report.host.memAvailableKiB} KiB available at start`);
  lines.push(`- GPU PCI: ${(report.host.gpuPci || []).join("; ") || "none recorded"}`);
  lines.push(`- lh-bench: \`${report.binaries.lhBench.sha256}\` (${report.binaries.lhBench.bytes} bytes, mtime ${report.binaries.lhBench.mtime})`);
  lines.push(`- lh-gpu: \`${report.binaries.lhGpu.sha256}\` (${report.binaries.lhGpu.bytes} bytes, mtime ${report.binaries.lhGpu.mtime})`);
  lines.push("");
  lines.push("## Method");
  lines.push("");
  lines.push("- Same operation at every size: `lh-bench <nodes> 390 <samples>` from `benchmarks/native/bench`. The builder makes 20 row frames under one column root. Integer division means the constructed tree is smaller than the requested count (500 → 481, 5000 → 4981, 50000 → 49981). `affected_count` must equal that constructed count.");
  lines.push(`- Warm: ${report.method.warmSamples} samples in one process. The binary's p95 includes the early samples; they are not discarded.`);
  lines.push(`- Cold: ${report.method.coldProcessSamples} fresh processes per size, declared in this script. Each process runs one timed layout sample. This is not 100 cold samples.`);
  lines.push("- `lh-bench` times `run_layout` only. Process wall clock and RSS are recorded separately. The binary's own `peak_rss_mib()` returns 0 and is not used.");
  const unchanged = report.native.filter((row) => row.mutationChangedHash === false).map((row) => row.requestedNodes);
  lines.push(unchanged.length
    ? `- The bench mutates the last node's width. On requested sizes ${unchanged.join(", ")}, full_hash stayed equal to changed_hash while hash_match stayed true, so that check does not prove a visible edit. It only shows the dirty-seeded run matched a full recompute.`
    : "- hash_match compares the dirty-seeded run with a full recompute. See mutationChangedHash in report.json.");
  lines.push("- Incremental timing is the existing dirty-seeded full recompute, not a sparse incremental layout.");
  lines.push("");
  lines.push("## Native layout");
  lines.push("");
  lines.push("| Requested | Constructed | Warm full p50 / p95 ms | Warm incremental p50 / p95 ms | Cold full p95 ms | Cold wall p95 ms | Warm peak RSS KiB | Steady RSS KiB | Processed |");
  lines.push("|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const row of report.native) {
    lines.push(`| ${row.requestedNodes} | ${row.constructedNodes} | ${row.fullP50Ms} / ${row.fullP95Ms} | ${row.incrementalP50Ms} / ${row.incrementalP95Ms} | ${row.coldFullP95Ms} | ${row.coldWallP95Ms} | ${row.warmPeakRssKiB} | ${row.warmSteadyRssMedianKiB} | ${row.affectedCount} |`);
  }
  lines.push("");
  lines.push("Validation requires 100 warm samples, `hash_match: true`, and `affected_count` equal to the constructed node count.");
  lines.push("");
  lines.push("## K07 on this host");
  lines.push("");
  lines.push(report.k07.note);
  lines.push("");
  lines.push("| Metric | Actual ms | Published threshold ms | Comparison |");
  lines.push("|---|---:|---:|---|");
  for (const row of report.k07.rows) {
    lines.push(`| ${row.metric} | ${row.actualMs ?? "—"} | ${row.thresholdMs ?? "—"} | ${row.comparison} |`);
  }
  lines.push("");
  lines.push("## GPU");
  lines.push("");
  lines.push(`Status: **${report.gpu.status}**. ${report.gpu.detail}`);
  lines.push("");
  if (report.gpu.stdout) {
    lines.push("```");
    lines.push(report.gpu.stdout.trim());
    lines.push("```");
    lines.push("");
  }
  lines.push("## Browser and interaction");
  lines.push("");
  if (report.browser.skipped) {
    lines.push(`Browser lane skipped: ${report.browser.reason}`);
  } else {
    lines.push("Interaction was measured on a blank new project at 1440×900. It is not the 500/5k/50k fixture.");
    lines.push("");
    lines.push("| Browser | Status | Projects visible ms | Create→plan ms | Design canvas ms | Wheel pan ms | Hand drag ms | Text caret ms |");
    lines.push("|---|---|---:|---:|---:|---:|---:|---:|");
    for (const result of report.browser.results) {
      const ev = Object.fromEntries((result.events || []).filter((e) => e.wallMs != null).map((e) => [e.name, e.wallMs]));
      lines.push(`| ${result.browser} | ${result.status} | ${ev["projects-visible"] ?? "—"} | ${ev["plan-visible"] ?? "—"} | ${ev["design-canvas-visible"] ?? "—"} | ${ev["wheel-pan"] ?? "—"} | ${ev["hand-drag-pan"] ?? "—"} | ${ev["text-caret-visible"] ?? "—"} |`);
      if (result.reason) lines.push(`| ${result.browser} note | ${result.reason} | | | | | | |`);
    }
  }
  lines.push("");
  lines.push("## Matrix");
  lines.push("");
  lines.push("| Lane | Size | Status | Detail |");
  lines.push("|---|---|---|---|");
  for (const row of report.matrix) {
    lines.push(`| ${row.lane} | ${row.size} | ${row.status} | ${row.detail} |`);
  }
  lines.push("");
  lines.push("## Gaps");
  lines.push("");
  for (const gap of report.gaps) {
    lines.push(`- ${gap}`);
  }
  lines.push("");
  lines.push("## Files");
  lines.push("");
  lines.push("- `raw.json` — warm sample arrays, cold runs, memory summaries, GPU and browser payloads");
  lines.push("- `report.json` — this summary");
  lines.push("- `memory-log.jsonl` — RSS samples while `lh-bench` and `lh-gpu` ran");
  lines.push("- `interaction-log.json` — browser events");
  lines.push("");
  writeFileSync(path.join(OUT, "README.md"), `${lines.join("\n")}\n`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(BENCH)) throw new Error(`missing ${BENCH}`);
  const host = hostSnapshot();
  const binaries = {
    lhBench: {
      path: path.relative(REPO, BENCH),
      sha256: sha256(BENCH),
      bytes: statSync(BENCH).size,
      mtime: statSync(BENCH).mtime.toISOString(),
    },
    lhGpu: existsSync(GPU)
      ? {
          path: path.relative(REPO, GPU),
          sha256: sha256(GPU),
          bytes: statSync(GPU).size,
          mtime: statSync(GPU).mtime.toISOString(),
        }
      : null,
  };

  const sizes = [];
  for (const requested of SIZES) {
    process.stderr.write(`native ${requested} warm=${WARM} cold=${COLD}\n`);
    sizes.push(await measureSize(requested));
  }

  let gpu = { status: "inconclusive", detail: "not run", stdout: "", stderr: "" };
  if (SKIP_GPU) {
    gpu = { status: "inconclusive", detail: "C5_SKIP_GPU=1", stdout: "", stderr: "" };
  } else if (!existsSync(GPU)) {
    gpu = { status: "inconclusive", detail: "target/release/lh-gpu is missing", stdout: "", stderr: "" };
  } else {
    process.stderr.write("gpu probe\n");
    const run = await runProcess(GPU, [], { timeoutMs: 90000, label: "lh-gpu" });
    const text = `${run.stdout}\n${run.stderr}`.trim();
    const available = /GPU p95:/.test(text);
    const unavailable = /GPU unavailable|GPU probe failed|GPU render skipped/i.test(text);
    gpu = {
      status: run.signal === "SIGKILL"
        ? "inconclusive"
        : available
          ? "measured-unmatched-workload"
          : unavailable
            ? "measured-gpu-unavailable"
            : run.code === 0
              ? "measured-unmatched-workload"
              : "inconclusive",
      detail: "lh-gpu times a ~61-node CPU raster plus a 4x4 wgpu clear. It does not run the 500/5k/50k lh-bench fixture, so CPU and GPU workloads are not matched.",
      code: run.code,
      signal: run.signal,
      wallMs: round(run.wallMs, 3),
      memory: memorySummary(run.memory, run.peakRssKiBFromTime),
      memorySamples: run.memory,
      stdout: run.stdout.trim(),
      stderr: run.stderr,
      sameHostAsLayoutBench: true,
    };
    if (run.signal === "SIGKILL") {
      gpu.detail += " The process was killed after 90s.";
    }
  }

  process.stderr.write("browser\n");
  const browser = await measureBrowser();
  const table = nativeTable(sizes);
  const gaps = [
    `Cold sample count is ${COLD} fresh processes per size, not 100. Warm sample count is ${WARM}.`,
    "Requested node counts are not the constructed counts. The existing fixture uses 20 frames and integer division: 500→481, 5000→4981, 50000→49981. affected_count is checked against the constructed count.",
    "lh-bench mutates the last node, which is a frame in this builder. If full_hash equals changed_hash, hash_match does not prove a visible edit.",
    "Incremental samples are the existing dirty-seeded full recompute. affected_count covers the whole constructed tree.",
    "RSS is external /proc VmHWM and VmRSS. lh-bench peak_rss_mib() is stubbed to 0.",
    "GPU identity was recorded on the same host, but lh-gpu does not execute the 500/5k/50k fixture. Frame time and draw time for those sizes were not measured.",
    "Browser interaction, when measured, uses a blank project at 1440×900. 500/5k/50k were not loaded in Chromium, Firefox, or WebKit.",
    "Viewports 768 and 390 were not timed in this run. WebKit is attempted and recorded even when it fails.",
    "No native macOS, iOS, or Android UI target was available on this Linux host.",
    "Widths other than 390 were not repeated. K07 frame-budget targets (16.7 ms visible, 12 ms draw) were not measured on the matched fixture.",
  ];

  const report = {
    id: "C5-03",
    title: "Comparable alpha performance gate",
    measuredAt: new Date().toISOString(),
    host,
    binaries,
    method: {
      width: WIDTH,
      sizes: SIZES,
      warmSamples: WARM,
      coldProcessSamples: COLD,
      operation: "lh-bench full run_layout and dirty-seeded incremental run_layout",
      validation: "sample count, width, hash_match, affected_count == constructed nodes",
    },
    native: table,
    k07: k07(table),
    gpu: {
      status: gpu.status,
      detail: gpu.detail,
      code: gpu.code ?? null,
      signal: gpu.signal ?? null,
      wallMs: gpu.wallMs ?? null,
      memory: gpu.memory ?? null,
      stdout: gpu.stdout || "",
      stderr: gpu.stderr || "",
      sameHostAsLayoutBench: true,
    },
    browser: browser.skipped
      ? { skipped: true, reason: browser.reason }
      : {
          skipped: false,
          dist: browser.dist,
          distIndexMtime: browser.distIndexMtime,
          viewportMeasured: browser.viewportMeasured,
          results: (browser.results || []).map((result) => ({
            browser: result.browser,
            status: result.status,
            reason: result.reason || null,
            executablePresent: result.executablePresent,
            viewport: result.viewport,
            fixture: result.fixture,
            events: (result.events || []).filter((event) => event.wallMs != null || event.name === "console-error" || event.name === "pageerror"),
            navigation: result.navigation || null,
            jsHeap: result.jsHeap || null,
            idleRaf: result.idleRaf
              ? { n: result.idleRaf.n, min: result.idleRaf.min, p50: result.idleRaf.p50, p95: result.idleRaf.p95, max: result.idleRaf.max, note: result.idleRaf.note }
              : null,
          })),
        },
    matrix: matrixRows(sizes, gpu, browser),
    gaps,
  };

  const raw = {
    measuredAt: report.measuredAt,
    host,
    binaries,
    method: report.method,
    warm: sizes.map((size) => ({
      requestedNodes: size.requestedNodes,
      command: size.warm.command,
      code: size.warm.code,
      signal: size.warm.signal,
      error: size.warm.error,
      wallMs: size.warm.wallMs,
      stderr: size.warm.stderr,
      memory: size.warm.memory,
      check: size.warm.check,
      samples: size.warm.parsed
        ? {
            node_count: size.warm.parsed.node_count,
            width: size.warm.parsed.width,
            full_warm_ms: size.warm.parsed.full_warm_ms,
            full_warm_p95_ms: size.warm.parsed.full_warm_p95_ms,
            incremental_ms: size.warm.parsed.incremental_ms,
            incremental_p95_ms: size.warm.parsed.incremental_p95_ms,
            affected_count: size.warm.parsed.affected_count,
            hash_match: size.warm.parsed.hash_match,
            full_hash: size.warm.parsed.full_hash,
            changed_hash: size.warm.parsed.changed_hash,
          }
        : null,
    })),
    cold: sizes.map((size) => ({
      requestedNodes: size.requestedNodes,
      ...size.cold,
    })),
    gpu,
    browser,
  };

  const memoryLines = [];
  for (const size of sizes) {
    for (const sample of size.warm.memorySamples) {
      memoryLines.push(JSON.stringify({ phase: "warm", nodes: size.requestedNodes, ...sample }));
    }
    for (const run of size.cold.runs) {
      memoryLines.push(JSON.stringify({
        phase: "cold",
        nodes: size.requestedNodes,
        index: run.index,
        wallMs: run.wallMs,
        peakRssKiB: run.memory.peakRssKiB,
        steadyRssMedianKiB: run.memory.steadyRssMedianKiB,
      }));
    }
  }
  if (gpu.memorySamples) {
    for (const sample of gpu.memorySamples) {
      memoryLines.push(JSON.stringify({ phase: "gpu", ...sample }));
    }
  }

  writeFileSync(path.join(OUT, "raw.json"), `${JSON.stringify(raw, null, 2)}\n`);
  writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(path.join(OUT, "memory-log.jsonl"), `${memoryLines.join("\n")}\n`);
  writeFileSync(path.join(OUT, "interaction-log.json"), `${JSON.stringify(report.browser, null, 2)}\n`);
  writeReadme(report);

  const failed = table.some((row) => !row.validationOk);
  console.log(JSON.stringify({
    measuredAt: report.measuredAt,
    native: table.map((row) => ({
      nodes: row.requestedNodes,
      constructed: row.constructedNodes,
      fullP95Ms: row.fullP95Ms,
      incrementalP95Ms: row.incrementalP95Ms,
      coldFullP95Ms: row.coldFullP95Ms,
      peakRssKiB: row.warmPeakRssKiB,
      ok: row.validationOk,
    })),
    gpu: gpu.status,
    browser: report.browser.skipped
      ? report.browser.reason
      : report.browser.results.map((result) => ({ browser: result.browser, status: result.status, reason: result.reason })),
  }, null, 2));
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
