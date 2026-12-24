// PF04 — browser profile of the JS↔WASM interaction path.
// Builds a Vite harness that runs profileRendererOperation on a 500-visible-node
// scene inside Chromium, with real canvas presentation (putImageData), and
// records median/p95 per stage plus byte counts and failed samples.
// Local-host measurement only; not a target met on other hardware.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const require = createRequire(path.join(webDir, "package.json"));
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/PF04");
const reportPath = path.join(evidenceDir, "browser-profile.json");
fs.mkdirSync(evidenceDir, { recursive: true });

function findPlaywright() {
  if (process.env.PLAYWRIGHT_PATH && fs.existsSync(process.env.PLAYWRIGHT_PATH)) {
    return process.env.PLAYWRIGHT_PATH;
  }
  try {
    return require.resolve("playwright");
  } catch {
    const root = path.join(os.homedir(), ".npm/_npx");
    if (fs.existsSync(root)) {
      for (const entry of fs.readdirSync(root)) {
        const candidate = path.join(root, entry, "node_modules/playwright/index.js");
        if (fs.existsSync(candidate)) return candidate;
      }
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
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
  };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url ?? "/").split("?")[0]).replace(/^\/+/, "");
    const resolved = path.resolve(rootDir, rel === "" ? "index.html" : rel);
    if (!resolved.startsWith(rootDir) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", mime[path.extname(resolved)] ?? "application/octet-stream");
    fs.createReadStream(resolved).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

const HARNESS_MAIN = `
import { profileRendererOperation } from "@layouthero/renderer";

function rectNode(idValue, x, y, w, h) {
  return {
    id: { value: idValue }, kind: "rect", name: idValue, parent_id: null, children: [],
    visible: true, locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
}
function scene500() {
  const nodes = [];
  const cols = Math.ceil(Math.sqrt(500));
  for (let i = 0; i < 500; i += 1) {
    nodes.push(rectNode("n-" + i, (i % cols) * 28 + 4, Math.floor(i / cols) * 28 + 4, 24, 24));
  }
  return {
    manifest: {
      format_version: 1, document_id: { value: "pf04-doc" }, project_id: { value: "pf04-proj" },
      title: "PF04", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      pages: [{ id: { value: "page-1" }, name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}
async function run() {
  const resp = await fetch("/lh_adapter.wasm");
  const bytes = new Uint8Array(await resp.arrayBuffer());
  const canvas = document.createElement("canvas");
  canvas.width = 1440; canvas.height = 900;
  const ctx = canvas.getContext("2d");
  const summary = await profileRendererOperation(
    bytes,
    { document: scene500(), width: 1440, height: 900, profile: "rectangles" },
    {
      frames: 60, warmup: 5,
      failFrames: new Map([[10, { width: 0, height: 0 }]]),
      present: (rgba, w, h) => {
        const t0 = performance.now();
        const image = ctx.createImageData(w, h);
        image.data.set(rgba);
        ctx.putImageData(image, 0, 0);
        return performance.now() - t0;
      },
    },
  );
  window.__pf04 = summary;
}
run().catch((error) => { window.__pf04 = { error: String(error && error.stack || error) }; });
`;

async function buildHarness(outDir) {
  const viteEntry = require.resolve("vite");
  const { build } = await import(pathToFileURL(viteEntry).href);
  const workDir = path.dirname(outDir);
  fs.writeFileSync(
    path.join(workDir, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>PF04</title></head><body><script type="module" src="./main.ts"></script></body></html>`,
  );
  fs.writeFileSync(path.join(workDir, "main.ts"), HARNESS_MAIN);
  await build({
    root: workDir,
    mode: "production",
    logLevel: "silent",
    resolve: {
      alias: {
        "@layouthero/core": path.join(repoDir, "packages/core/src/index.ts"),
        "@layouthero/renderer": path.join(repoDir, "packages/renderer/src/index.ts"),
      },
    },
    build: { outDir, emptyOutDir: true, minify: false, target: "es2023" },
  });
}

const report = { ok: false, chromium: null, host: null, summary: null, error: null };
async function run() {
  if (!fs.existsSync(wasmPath)) throw new Error(`missing wasm ${wasmPath}`);
  const executablePath = findChrome();
  const playwrightPath = findPlaywright();
  const playwrightMod = await import(pathToFileURL(playwrightPath).href);
  const { chromium } = playwrightMod.default ?? playwrightMod;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-pf04-"));
  const outDir = path.join(workDir, "dist");
  let server;
  let browser;
  try {
    await buildHarness(outDir);
    fs.copyFileSync(wasmPath, path.join(outDir, "lh_adapter.wasm"));
    server = await startStaticServer(outDir);
    browser = await chromium.launch({ executablePath, headless: true });
    report.chromium = browser.version();
    report.host = {
      cpu: os.cpus()[0]?.model ?? "unknown",
      cores: os.cpus().length,
      platform: `${os.type()} ${os.release()} ${os.arch()}`,
      node: process.version,
      totalMemoryMiB: Math.round(os.totalmem() / 1048576),
    };
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(server.url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__pf04 !== undefined, { timeout: 120000 });
    const summary = await page.evaluate(() => window.__pf04);
    if (summary && summary.error) throw new Error(summary.error);
    if (errors.length > 0) throw new Error(`page errors: ${errors.join(" | ")}`);
    report.summary = summary;
    report.ok = true;
  } finally {
    await browser?.close();
    await server?.close();
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
}

run().catch((error) => {
  report.ok = false;
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.error(report.error);
  process.exit(1);
});