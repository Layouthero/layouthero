#!/usr/bin/env node
/**
 * PF15 — K12 versioned resource & latency limits evaluation (cold vs warm start, memory, export).
 *
 * Compares an identical scene started cold vs warm in CLI and Chromium against
 * versioned limits in docs/production-plan/evidence/PF15/k12-budgets.v1.json.
 */
import { spawnSync } from "node:child_process";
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
const cliPath = path.join(repoDir, "target/release/lh-cli");
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/PF15");
const budgetPath = path.join(evidenceDir, "k12-budgets.v1.json");
const reportPath = path.join(evidenceDir, "k12-report.json");
fs.mkdirSync(evidenceDir, { recursive: true });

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

function createSceneJson(nodeCount = 500) {
  const cols = 25;
  const childCount = Math.max(1, nodeCount - 1);
  const childIds = [];
  const nodes = [];
  for (let i = 0; i < childCount; i += 1) {
    const id = `rect-${i}`;
    childIds.push(id);
    nodes.push({
      id,
      kind: "rect",
      name: `Card ${i + 1}`,
      parent_id: "canvas",
      children: [],
      visible: true,
      locked: false,
      geometry: {
        x: 16 + (i % cols) * 56,
        y: 16 + Math.floor(i / cols) * 40,
        width: 48,
        height: 32,
        rotation: 0.0,
      },
      layout: "none",
      size_mode: ["fixed", "fixed"],
      min: [0.0, 0.0],
      max: [10000.0, 10000.0],
      paint: { solid: { r: 60 + ((i * 19) % 160), g: 90, b: 200, a: 255 } },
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
    geometry: { x: 0.0, y: 0.0, width: 1440.0, height: 900.0, rotation: 0.0 },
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
      document_id: `doc-pf15-${nodeCount}`,
      project_id: `proj-pf15-${nodeCount}`,
      title: `PF15 identical scene (${nodeCount} nodes)`,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: "page-pf15",
          name: "Scene",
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
    `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>PF15 K12</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>`,
  );

  fs.writeFileSync(
    path.join(workDir, "main.tsx"),
    `import * as React from "react";
import { createRoot } from "react-dom/client";
import { DocumentStore, fromJson } from "@layouthero/core";
import ${JSON.stringify(path.join(webDir, "src/index.css"))};
import { applyCanvasCommand, previewCanvasCommand } from ${JSON.stringify(path.join(webDir, "src/canvas/connectCanvas.ts"))};
import { Design } from ${JSON.stringify(path.join(webDir, "src/routes/Design.tsx"))};

function Harness({ text }: { text: string }) {
  const [session] = React.useState(() => new DocumentStore({ document: fromJson(text) }));
  const [doc, setDoc] = React.useState(() => session.getDocument());
  const pageId = doc.manifest.pages[0]?.id.value ?? "";
  return (
    <Design
      document={doc}
      pageId={pageId}
      onPreview={(batch) => previewCanvasCommand(session, batch)}
      onCommand={(batch) => {
        const result = applyCanvasCommand(session, batch);
        if (result.ok) setDoc(session.getDocument());
        return result;
      }}
    />
  );
}

function Boot() {
  const [text, setText] = React.useState<string | null>(null);
  React.useEffect(() => {
    fetch("/pf15-scene.json").then((r) => r.text()).then(setText);
  }, []);
  if (!text) return <p>Loading…</p>;
  return <Harness text={text} />;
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
    build: { outDir, emptyOutDir: true, minify: false, target: "es2023" },
  });
}

function round(v, d = 3) {
  return Number(v.toFixed(d));
}

function evaluateBudget(budget, hardwareClass, measurements) {
  const profile = budget.profiles[hardwareClass];
  if (!profile) {
    return { overall: "unassessed", rated: false, reason: "missing_hardware_class", metrics: {} };
  }
  const metrics = {};
  let hasFail = false;
  let hasMissing = false;
  for (const name of ["coldStartMs", "warmStartMs", "steadyRssBytes", "peakRssBytes", "steadyHeapBytes", "exportPngMs"]) {
    const limit = profile.limits[name] ?? null;
    const measured = measurements[name] ?? null;
    if (typeof limit !== "number" || limit <= 0) {
      hasMissing = true;
      metrics[name] = { limit: null, measured, rating: "unassessed", reason: "missing_limit" };
    } else if (typeof measured !== "number") {
      hasMissing = true;
      metrics[name] = { limit, measured: null, rating: "unassessed", reason: "missing_measurement" };
    } else if (measured <= limit) {
      metrics[name] = { limit, measured, rating: "pass" };
    } else {
      hasFail = true;
      metrics[name] = { limit, measured, rating: "fail" };
    }
  }
  const overall = hasFail ? "fail" : hasMissing ? "unassessed" : "pass";
  return { overall, rated: overall !== "unassessed", metrics };
}

async function run() {
  if (!fs.existsSync(wasmPath)) throw new Error(`missing wasm ${wasmPath}`);
  if (!fs.existsSync(cliPath)) throw new Error(`missing cli ${cliPath}`);
  const pilotOnly = process.env.PF15_PILOT === "1";
  if (!pilotOnly && !fs.existsSync(budgetPath)) throw new Error(`missing budget profile ${budgetPath}`);
  const budget = pilotOnly
    ? { budgetVersion: "pilot", profiles: {} }
    : JSON.parse(fs.readFileSync(budgetPath, "utf8"));

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-pf15-"));
  const outDir = path.join(workDir, "dist");
  const sceneFile = path.join(workDir, "scene-500.lhdoc");
  const pngFile = path.join(workDir, "scene-500.png");
  const sceneJson = createSceneJson(500);
  fs.writeFileSync(sceneFile, sceneJson);

  // CLI cold inspect vs warm CLI export render
  const tCli0 = performance.now();
  const inspectRes = spawnSync("/usr/bin/time", ["-f", "__RSS__:%M", cliPath, "--json", "inspect", sceneFile], {
    cwd: repoDir,
    encoding: "utf8",
  });
  const cliColdMs = round(performance.now() - tCli0);
  const cliInspectRss = Number((inspectRes.stderr ?? "").match(/__RSS__:(\d+)/)?.[1] ?? 0) * 1024;

  const tExp0 = performance.now();
  const renderRes = spawnSync(
    "/usr/bin/time",
    ["-f", "__RSS__:%M", cliPath, "--json", "render", sceneFile, "--width", "1440", "--height", "900", "--png", pngFile],
    { cwd: repoDir, encoding: "utf8" },
  );
  const exportPngMs = round(performance.now() - tExp0);
  const cliRenderRss = Number((renderRes.stderr ?? "").match(/__RSS__:(\d+)/)?.[1] ?? 0) * 1024;
  const exportPngBytes = fs.existsSync(pngFile) ? fs.statSync(pngFile).size : 0;

  let server;
  let browser;
  try {
    await buildUiHarness(outDir);
    fs.copyFileSync(wasmPath, path.join(outDir, "lh_adapter.wasm"));
    fs.writeFileSync(path.join(outDir, "pf15-scene.json"), sceneJson);
    server = await startStaticServer(outDir);
    const playwrightMod = await import(pathToFileURL(findPlaywright()).href);
    const { chromium } = playwrightMod.default ?? playwrightMod;
    browser = await chromium.launch({
      executablePath: findChrome(),
      headless: true,
    });

    // Cold UI start: fresh context with uncached WASM & HTTP assets
    const coldCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const coldPage = await coldCtx.newPage();
    const coldCdp = await coldCtx.newCDPSession(coldPage);
    const tUiCold = performance.now();
    await coldPage.goto(server.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await coldPage.getByText("The canvas is ready.").waitFor({ timeout: 30_000 });
    const uiColdMs = round(performance.now() - tUiCold);
    const coldHeap = (await coldCdp.send("Runtime.getHeapUsage")).usedSize;
    await coldCtx.close();

    // Warm UI start: second navigation within an already initialized browser context (WASM + bundle cached)
    const warmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const warmPage = await warmCtx.newPage();
    const warmCdp = await warmCtx.newCDPSession(warmPage);
    await warmPage.goto(server.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await warmPage.getByText("The canvas is ready.").waitFor({ timeout: 30_000 });

    const tUiWarm = performance.now();
    await warmPage.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
    await warmPage.getByText("The canvas is ready.").waitFor({ timeout: 30_000 });
    const uiWarmMs = round(performance.now() - tUiWarm);
    const warmHeap = (await warmCdp.send("Runtime.getHeapUsage")).usedSize;
    await warmCtx.close();

    const hardwareClass = "desktop-i5-7400-4c-24g-linux-x64";
    const measurements = {
      coldStartMs: uiColdMs,
      warmStartMs: uiWarmMs,
      steadyRssBytes: cliInspectRss,
      peakRssBytes: Math.max(cliInspectRss, cliRenderRss),
      steadyHeapBytes: Math.max(coldHeap, warmHeap),
      exportPngMs,
    };

    const evaluation = evaluateBudget(budget, hardwareClass, measurements);
    const negativeMissingClass = evaluateBudget(budget, "unregistered-laptop-x", measurements);

    const report = {
      schemaVersion: "1.0.0",
      card: "PF15",
      measuredAt: new Date().toISOString(),
      budgetVersion: budget.budgetVersion,
      hardwareClass,
      environment: {
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model ?? "unknown",
        cores: os.cpus().length,
        totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
        nodeVersion: process.version,
        chromiumVersion: browser.version(),
        wasmBytes: fs.statSync(wasmPath).size,
      },
      scene: { nodes: 500, exportPngBytes },
      measurements: {
        ...measurements,
        cliColdInspectMs: cliColdMs,
        cliInspectRssBytes: cliInspectRss,
        cliRenderRssBytes: cliRenderRss,
        uiColdHeapBytes: coldHeap,
        uiWarmHeapBytes: warmHeap,
      },
      evaluation,
      negativeMissingClass,
    };

    const outPath = pilotOnly ? path.join(evidenceDir, "pilot-measurements.json") : reportPath;
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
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
