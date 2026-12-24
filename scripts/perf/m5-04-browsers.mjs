#!/usr/bin/env node
// M5-04.01: the same scenes on the same engine in every installed browser: pixels and layer boxes
// compared with a Node reference, latency distributions, JS heap where the browser reports it, errors.
//
//   node scripts/perf/m5-04-browsers.mjs [--samples=30] [--browsers=a,b] [--out=report.json]
//
// Needs the built engine (pnpm run test:artifacts). Uses only browsers already on the machine;
// a missing one is listed as not installed. Exit 1 on a difference, an error or a silent browser.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BENCH = path.join(ROOT, "apps/web/perf/m5-04");
const WASM = path.join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

/** Differences of one browser's scenes from the reference; empty when they agree. */
export function disagreements(reference, scenes) {
  const out = [];
  for (const expected of reference) {
    const label = `${expected.scene}@${expected.width}`;
    const got = scenes.find((s) => s.scene === expected.scene && s.width === expected.width);
    if (!got) out.push(`${label}: not measured`);
    else {
      if (got.pixels !== expected.pixels) out.push(`${label}: pixels differ`);
      if (got.boxes !== expected.boxes) out.push(`${label}: layer boxes differ`);
    }
  }
  return out;
}

const INSTALLED = {
  chrome: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"],
  brave: ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/usr/bin/brave-browser"],
  firefox: ["/Applications/Firefox.app/Contents/MacOS/firefox", "/usr/bin/firefox"],
};

function commandFor(name, url, profile) {
  const file = INSTALLED[name]?.find((candidate) => existsSync(candidate));
  if (!file) return null;
  const args = name === "firefox"
    ? ["-headless", "-no-remote", "-profile", profile, url]
    : ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", url];
  return [file, args];
}

async function main() {
  const option = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
  const samples = Number(option("samples", "30"));
  const wanted = option("browsers", "playwright-chromium,chrome,brave,firefox,safari").split(",");
  if (!existsSync(WASM)) throw new Error("missing lh_adapter.wasm: pnpm run test:artifacts");

  const require = createRequire(path.join(ROOT, "apps/web/package.json"));
  const vite = await import(pathToFileURL(require.resolve("vite")).href);
  const scratch = mkdtempSync(path.join(os.tmpdir(), "lh-m504-"));
  const dist = path.join(scratch, "dist");
  await vite.build({ root: BENCH, configFile: false, logLevel: "error", base: "/", build: { outDir: dist, emptyOutDir: true, target: "es2022" } });
  const loader = await vite.createServer({ root: path.join(ROOT, "apps/web"), configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false } });
  let reference;
  try {
    const scenes = await loader.ssrLoadModule("/perf/m5-04/scenes.ts");
    reference = await scenes.runScenes(new Uint8Array(readFileSync(WASM)), 1);
  } finally {
    await loader.close();
  }

  const waiting = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    // Cross-origin isolation gives finer timers where the browser coarsens them.
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        res.end();
        waiting.get(url.searchParams.get("browser"))?.(JSON.parse(body));
      });
      return;
    }
    const file = url.pathname === "/lh_adapter.wasm" ? WASM : path.join(dist, url.pathname === "/" ? "index.html" : url.pathname);
    if (!(file === WASM || file.startsWith(dist)) || !existsSync(file)) return void res.writeHead(404).end();
    const type = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" }[path.extname(file)];
    res.setHeader("content-type", type ?? "application/octet-stream");
    res.end(readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;

  const browsers = [];
  for (const name of wanted) {
    const url = `${base}?browser=${name}&samples=${samples}`;
    const profile = mkdtempSync(path.join(scratch, "profile-"));
    let stop = () => {};
    const answer = new Promise((resolve) => waiting.set(name, resolve));
    try {
      if (name === "playwright-chromium") {
        const { chromium } = await import(pathToFileURL(path.join(ROOT, "node_modules/playwright/index.mjs")).href);
        const browser = await chromium.launch();
        stop = () => browser.close();
        await (await browser.newPage()).goto(url);
      } else if (name === "safari") {
        browsers.push({ name, status: "not run: driving Safari needs its remote-automation setting and opens a window" });
        continue;
      } else {
        const command = commandFor(name, url, profile);
        if (!command) {
          browsers.push({ name, status: "not installed" });
          continue;
        }
        const child = spawn(command[0], command[1], { stdio: "ignore" });
        stop = () =>
          new Promise((resolve) => {
            if (child.exitCode !== null) return resolve();
            child.once("exit", resolve);
            child.kill("SIGTERM");
            setTimeout(() => child.kill("SIGKILL"), 5000).unref();
          });
      }
      let timer;
      const result = await Promise.race([answer, new Promise((resolve) => (timer = setTimeout(resolve, 180_000, null)))]);
      clearTimeout(timer);
      if (!result) browsers.push({ name, status: "failed: no result within 180 s" });
      else {
        const differences = disagreements(reference, result.scenes);
        const ok = differences.length === 0 && result.errors.length === 0;
        browsers.push({ name, status: ok ? "agrees" : "failed", differences, ...result });
      }
    } catch (error) {
      browsers.push({ name, status: `failed: ${String(error).split("\n")[0]}` });
    } finally {
      await stop();
    }
  }
  server.closeAllConnections();
  server.close();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  const report = {
    task: "M5-04.01",
    commit: git("rev-parse", "HEAD"),
    uncommittedChanges: git("status", "--porcelain", "--untracked-files=no") !== "",
    machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 2 ** 30)} GiB, ${os.platform()} ${os.release()}`,
    node: process.version,
    command: `node scripts/perf/m5-04-browsers.mjs ${process.argv.slice(2).join(" ")}`.trim(),
    performedAt: new Date().toISOString(),
    scope: "Engine projection (layout and CPU raster) through the WASM host; not application start, input latency or frame rate.",
    reference,
    browsers,
  };
  const out = option("out", path.join(mkdtempSync(path.join(os.tmpdir(), "lh-m504-report-")), "report.json"));
  writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
  for (const browser of browsers) {
    console.log(`${browser.name}: ${browser.status}`);
    for (const line of [...(browser.differences ?? []), ...(browser.errors ?? [])]) console.log(`  ${line}`);
  }
  console.log(`report: ${out}`);
  const measured = browsers.filter((b) => b.scenes);
  process.exitCode = measured.length === 0 || browsers.some((b) => b.status.startsWith("failed")) ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
