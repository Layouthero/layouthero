#!/usr/bin/env node
/**
 * PF13 — Editor scale matrix benchmark (500 / 5000 / 50000 nodes across CLI and UI).
 *
 * Measures `open`, `select`, `edit`, `save`, TTFI, and memory (RSS / JS heap).
 * Any step that exceeds `STEP_TIMEOUT_MS` stops the run and records `status: "timeout"`
 * together with `lastCompletedStep` and `failedStep` without folding into completed p95.
 *
 * UI `save` runs the real app commit path: `ProjectStorageSession.save()` ->
 * `IndexedDbCheckpointRepository.commit()` against Chromium's real IndexedDB (document
 * validation, serialization, journal plan, readwrite transaction over all stores). It is NOT a
 * toJson/localStorage write. A seed commit and `session.open()` are done untimed first, so the
 * timed step is an edit-save at revision N -> N+1.
 * Every run records the 1-minute load average (`loadAvg1m`) at its start and end; the host is
 * shared, so treat numbers from a loaded host as non-budget evidence.
 *
 * Env: PF13_WRITE=1 writes the committed evidence report; PF13_SCALES / PF13_HOSTS narrow the
 * matrix; PF13_UI_STEP_TIMEOUT_MS overrides the UI step timeout.
 */
import { execFileSync, spawn } from "node:child_process";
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
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/PF13");
const reportPath = path.join(evidenceDir, "scale-matrix-report.json");

// Committed evidence is written only with PF13_WRITE=1. Otherwise the report goes to stdout only.
const WRITE_EVIDENCE = process.env.PF13_WRITE === "1";
// Optional narrowing for investigation runs: PF13_SCALES=50000 PF13_HOSTS=ui.
const SCALES = (process.env.PF13_SCALES ?? "500,5000,50000").split(",").map(Number);
const HOSTS = (process.env.PF13_HOSTS ?? "cli,ui").split(",");
const CLI_STEP_TIMEOUT_MS = 20_000;
const UI_STEP_TIMEOUT_MS = Number(process.env.PF13_UI_STEP_TIMEOUT_MS ?? 25_000);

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

function createScaleDocumentJson(nodeCount) {
  const cols = Math.max(10, Math.ceil(Math.sqrt(nodeCount)));
  const childCount = Math.max(1, nodeCount - 1);
  const childIds = new Array(childCount);
  const nodes = new Array(childCount);

  for (let i = 0; i < childCount; i += 1) {
    const id = `node-${i}`;
    childIds[i] = id;
    const col = i % cols;
    const row = Math.floor(i / cols);
    nodes[i] = {
      id,
      kind: "rect",
      name: `Item ${i + 1}`,
      parent_id: "canvas",
      children: [],
      visible: true,
      locked: false,
      geometry: {
        x: 16 + col * 36,
        y: 16 + row * 28,
        width: 28,
        height: 20,
        rotation: 0.0,
      },
      layout: "none",
      size_mode: ["fixed", "fixed"],
      min: [0.0, 0.0],
      max: [100000.0, 100000.0],
      paint: {
        solid: {
          r: 40 + ((i * 19) % 180),
          g: 60 + ((i * 37) % 170),
          b: 100 + ((i * 23) % 140),
          a: 255,
        },
      },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    };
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
      width: 1440.0,
      height: 900.0,
      rotation: 0.0,
    },
    layout: "none",
    size_mode: ["fixed", "fixed"],
    min: [0.0, 0.0],
    max: [100000.0, 100000.0],
    paint: { solid: { r: 245, g: 246, b: 248, a: 255 } },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };

  return JSON.stringify({
    manifest: {
      format_version: 1,
      document_id: `doc-pf13-${nodeCount}`,
      project_id: `proj-pf13-${nodeCount}`,
      title: `PF13 ${nodeCount} nodes`,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: "page-pf13",
          name: "Scale",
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

const loadAvg1m = () => round(os.loadavg()[0], 2);

function round(v, digits = 3) {
  return Number(v.toFixed(digits));
}

function summarize(values) {
  if (values.length === 0) return { n: 0, min: 0, mean: 0, p50: 0, p95: 0, max: 0 };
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

function runCliTimed(args, timeoutMs) {
  return new Promise((resolve) => {
    const start = performance.now();
    // Wrap in python3/resource getrusage or /usr/bin/time if available; spawn directly and sample rusage on close via /usr/bin/time -f "%M"
    const child = spawn("/usr/bin/time", ["-f", "__RSS_KIB__:%M", cliPath, ...args], {
      cwd: repoDir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const elapsedMs = performance.now() - start;
      const rssMatch = stderr.match(/__RSS_KIB__:(\d+)/);
      const rssBytes = rssMatch ? Number(rssMatch[1]) * 1024 : null;
      resolve({
        ok: !timedOut && code === 0,
        timedOut,
        code,
        signal,
        elapsedMs,
        rssBytes,
        stdout,
        stderr: stderr.replace(/__RSS_KIB__:\d+\s*/g, "").trim(),
      });
    });
  });
}

async function measureCliScale(scale, workDir, iterations = 3) {
  const docJson = createScaleDocumentJson(scale);
  const runs = [];
  for (let i = 0; i < iterations; i += 1) {
    const docPath = path.join(workDir, `cli-${scale}-${i}.lhdoc`);
    const batchPath = path.join(workDir, `batch-${scale}-${i}.json`);
    fs.writeFileSync(docPath, docJson);
    fs.writeFileSync(
      batchPath,
      JSON.stringify({
        expected_revision: 1,
        idempotency_key: null,
        operations: [
          {
            UpdateNode: {
              id: "node-0",
              patch: {
                geometry: { x: 24 + i, y: 20, width: 28, height: 20, rotation: 0.0 },
              },
            },
          },
        ],
      }),
    );

    const sample = {
      scale,
      host: "cli",
      runIndex: i,
      status: "completed",
      lastCompletedStep: null,
      failedStep: null,
      error: undefined,
      stepMs: {},
      ttfiMs: null,
      rssBytes: null,
      heapUsedBytes: null,
      loadAvg1mStart: loadAvg1m(),
      loadAvg1mEnd: null,
    };
    let maxRss = 0;

    // 1. open = inspect
    const openRes = await runCliTimed(["--json", "inspect", docPath], CLI_STEP_TIMEOUT_MS);
    if (openRes.rssBytes) maxRss = Math.max(maxRss, openRes.rssBytes);
    if (!openRes.ok) {
      sample.status = openRes.timedOut ? "timeout" : "aborted";
      sample.failedStep = "open";
      sample.error = openRes.timedOut ? `timeout>${CLI_STEP_TIMEOUT_MS}ms` : openRes.stderr || `code=${openRes.code}`;
      sample.rssBytes = maxRss || null;
      runs.push(sample);
      continue;
    }
    sample.stepMs.open = round(openRes.elapsedMs);
    sample.ttfiMs = sample.stepMs.open;
    sample.lastCompletedStep = "open";

    // 2. select = read target node from inspect output + verify existence via dry-run preview
    const selectT0 = performance.now();
    let inspected;
    try {
      inspected = JSON.parse(openRes.stdout);
      if (!inspected?.ok) throw new Error("inspect not ok");
    } catch (err) {
      sample.status = "aborted";
      sample.failedStep = "select";
      sample.error = String(err);
      sample.rssBytes = maxRss || null;
      runs.push(sample);
      continue;
    }
    sample.stepMs.select = round(performance.now() - selectT0);
    sample.lastCompletedStep = "select";

    // 3. edit = apply --dry-run
    const editRes = await runCliTimed(
      ["--json", "apply", docPath, "--batch", batchPath, "--dry-run"],
      CLI_STEP_TIMEOUT_MS,
    );
    if (editRes.rssBytes) maxRss = Math.max(maxRss, editRes.rssBytes);
    if (!editRes.ok) {
      sample.status = editRes.timedOut ? "timeout" : "aborted";
      sample.failedStep = "edit";
      sample.error = editRes.timedOut ? `timeout>${CLI_STEP_TIMEOUT_MS}ms` : editRes.stderr || `code=${editRes.code}`;
      sample.rssBytes = maxRss || null;
      runs.push(sample);
      continue;
    }
    sample.stepMs.edit = round(editRes.elapsedMs);
    sample.lastCompletedStep = "edit";

    // 4. save = apply committing updated doc to disk
    const saveRes = await runCliTimed(
      ["--json", "apply", docPath, "--batch", batchPath],
      CLI_STEP_TIMEOUT_MS,
    );
    if (saveRes.rssBytes) maxRss = Math.max(maxRss, saveRes.rssBytes);
    if (!saveRes.ok) {
      sample.status = saveRes.timedOut ? "timeout" : "aborted";
      sample.failedStep = "save";
      sample.error = saveRes.timedOut ? `timeout>${CLI_STEP_TIMEOUT_MS}ms` : saveRes.stderr || `code=${saveRes.code}`;
      sample.rssBytes = maxRss || null;
      runs.push(sample);
      continue;
    }
    sample.stepMs.save = round(saveRes.elapsedMs);
    sample.lastCompletedStep = "save";
    sample.rssBytes = maxRss || null;
    runs.push(sample);
  }
  return runs;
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
    `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>PF13 Scale Harness</title></head>
  <body><div id="root"></div><script type="module" src="./main.tsx"></script></body>
</html>`,
  );

  fs.writeFileSync(
    path.join(workDir, "main.tsx"),
    `import * as React from "react";
import { createRoot } from "react-dom/client";
import { DocumentStore, fromJson } from "@layouthero/core";
import { createCheckpointRepository, createProjectSession } from ${JSON.stringify(path.join(webDir, "src/storage/index.ts"))};
import ${JSON.stringify(path.join(webDir, "src/index.css"))};
import { applyCanvasCommand, previewCanvasCommand } from ${JSON.stringify(path.join(webDir, "src/canvas/connectCanvas.ts"))};
import { Design } from ${JSON.stringify(path.join(webDir, "src/routes/Design.tsx"))};

declare global {
  interface Window {
    __pf13: {
      save: () => Promise<{ saveMs: number; bytes: number; revision: number | null }>;
      editNudge: () => { editMs: number; revision: number };
    };
  }
}

// K07 stage 3: the app reads the store's immutable snapshot when it has one (shared node identity,
// no copy); a checkout from before that API (the "before" arm) only has the copying getDocument().
const readDocument = (store: DocumentStore) => (typeof (store as any).getSnapshot === "function" ? (store as any).getSnapshot() : store.getDocument());

function Harness({ text, docUrl }: { text: string; docUrl: string }) {
  const [session] = React.useState(() => new DocumentStore({ document: fromJson(text) }));
  const [doc, setDoc] = React.useState(() => readDocument(session));
  const [revisionText, setRevisionText] = React.useState("");
  const pageId = doc.manifest.pages[0]?.id.value ?? "";

  window.__pf13 = {
    editNudge: () => {
      const current = readDocument(session);
      const firstId = current.manifest.pages[0]?.nodes.find((node) => node.id.value === "node-0")?.id.value;
      if (!firstId) throw new Error("node-0 missing");
      const t0 = performance.now();
      const result = applyCanvasCommand(session, {
        expected_revision: current.manifest.revision,
        operations: [
          {
            kind: "UpdateNode",
            id: { value: firstId },
            patch: { geometry: { x: 24, y: 20, width: 28, height: 20, rotation: 0 } },
          },
        ],
      });
      if (!result.ok) throw new Error(result.error?.message ?? "command failed");
      const next = readDocument(session);
      setDoc(next);
      setRevisionText("Revision " + next.manifest.revision);
      return { editMs: performance.now() - t0, revision: next.manifest.revision };
    },
    // Real app commit path: ProjectStorageSession.save() -> IndexedDbCheckpointRepository.commit()
    // on Chromium's IndexedDB. Seed + open are untimed; the timed step is the edit-save N -> N+1.
    save: async () => {
      const edited = readDocument(session);
      const projectId = edited.manifest.project_id.value;
      const repository = createCheckpointRepository({
        dbName: "pf13-" + docUrl + "-" + Date.now(),
        broadcastChannelName: null,
      });
      const seed = await repository.commit({
        projectId,
        expectedRevision: null,
        document: fromJson(text),
      });
      if (!seed.ok) throw new Error("seed commit failed: " + seed.error.message);
      // PF13_SAVE_CHECKPOINTS=<n>: n more untimed commits, so the timed save runs with the project at its
      // checkpoint limit (default 5), as in steady use, instead of on a fresh project with one checkpoint.
      let storageRevision = seed.value.revision;
      for (let extra = 0; extra < ${Number(process.env.PF13_SAVE_CHECKPOINTS ?? 0)}; extra += 1) {
        const more = await repository.commit({ projectId, expectedRevision: storageRevision, document: fromJson(text) });
        if (!more.ok) throw new Error("extra commit failed: " + more.error.message);
        storageRevision = more.value.revision;
      }
      const storageSession = createProjectSession({ repository, projectId, autosaveDebounceMs: null, autosaveMaxWaitMs: null });
      const opened = await storageSession.open();
      if (!opened.ok) throw new Error("session open failed: " + opened.error.message);
      storageSession.markDirty(edited);
      const t0 = performance.now();
      const saved = await storageSession.save();
      const saveMs = performance.now() - t0;
      if (!saved.ok) throw new Error("save failed: " + saved.error.message);
      const stored = await repository.open(projectId);
      if (!stored.ok || stored.value.revision !== saved.value.revision) throw new Error("save not durable");
      storageSession.dispose();
      return { saveMs, bytes: saved.value.byteLength ?? 0, revision: saved.value.revision };
    },
  };

  return (
    <>
      <p>{revisionText}</p>
      <Design
        document={doc}
        pageId={pageId}
        onPreview={(batch) => previewCanvasCommand(session, batch)}
        onCommand={(batch) => {
          const result = applyCanvasCommand(session, batch);
          if (result.ok) setDoc(readDocument(session));
          return result;
        }}
      />
    </>
  );
}

function Boot() {
  const [text, setText] = React.useState<string | null>(null);
  const docParam = new URLSearchParams(window.location.search).get("doc") ?? "500";
  const docUrl = "/doc-" + docParam + ".json";
  React.useEffect(() => {
    fetch(docUrl).then((r) => r.text()).then(setText);
  }, [docUrl]);
  if (!text) return <p>Loading scale fixture…</p>;
  return <Harness text={text} docUrl={docParam} />;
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

async function measureUiScale(browserBox, serverUrl, scale, iterations) {
  const runs = [];
  for (let i = 0; i < iterations; i += 1) {
    if (!browserBox.browser.isConnected()) browserBox.browser = await browserBox.launch();
    const browser = browserBox.browser;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err.message ?? err).slice(0, 300)));
    page.on("response", (res) => {
      if (res.status() >= 400) pageErrors.push(`HTTP ${res.status()} ${res.url()}`.slice(0, 300));
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") pageErrors.push(msg.text().slice(0, 300));
    });
    const sample = {
      scale,
      host: "ui",
      runIndex: i,
      status: "completed",
      lastCompletedStep: null,
      failedStep: null,
      error: undefined,
      stepMs: {},
      ttfiMs: null,
      rssBytes: null,
      heapUsedBytes: null,
      loadAvg1mStart: loadAvg1m(),
      loadAvg1mEnd: null,
    };

    const watchdog = setTimeout(() => {
      try {
        const out = execFileSync("pgrep", ["-f", "ms-playwright/chromium"], { encoding: "utf8" });
        for (const pid of out.trim().split("\n")) {
          if (pid) process.kill(Number(pid), "SIGKILL");
        }
      } catch {
        // already gone
      }
    }, UI_STEP_TIMEOUT_MS + 5000);
    try {
      // 1. open + TTFI
      const openT0 = performance.now();
      await page.goto(`${serverUrl}?doc=${scale}`, {
        waitUntil: "domcontentloaded",
        timeout: UI_STEP_TIMEOUT_MS,
      });
      // The app's base locale is Polish ("Płótno gotowe."); accept both catalogs.
      await page.getByText(/Renderer (ready|gotowy)\./).waitFor({ timeout: UI_STEP_TIMEOUT_MS });
      sample.stepMs.open = round(performance.now() - openT0);
      sample.ttfiMs = sample.stepMs.open;
      sample.lastCompletedStep = "open";

      // 2. select (click layer tree item "Item 1")
      const selT0 = performance.now();
      await page.getByRole("treeitem", { name: /Item 1\b/ }).first().click({ timeout: UI_STEP_TIMEOUT_MS });
      await page.locator(".lh-canvas-selection").waitFor({ timeout: UI_STEP_TIMEOUT_MS });
      sample.stepMs.select = round(performance.now() - selT0);
      sample.lastCompletedStep = "select";

      // 3. edit (run command API mutation & wait for revision update)
      const editT0 = performance.now();
      const { revision } = await Promise.race([
        page.evaluate(() => window.__pf13.editNudge()),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`edit timeout>${UI_STEP_TIMEOUT_MS}ms`)), UI_STEP_TIMEOUT_MS)),
      ]);
      await page
        .getByRole("paragraph")
        .filter({ hasText: `Revision ${revision}` })
        .waitFor({ timeout: UI_STEP_TIMEOUT_MS });
      sample.stepMs.edit = round(performance.now() - editT0);
      sample.lastCompletedStep = "edit";

      // 4. save (serialize canonical JSON + persist)
      const saveRes = await Promise.race([
        page.evaluate(() => window.__pf13.save()),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`save timeout>${UI_STEP_TIMEOUT_MS}ms`)), UI_STEP_TIMEOUT_MS)),
      ]);
      sample.stepMs.save = round(saveRes.saveMs);
      sample.saveBytes = saveRes.bytes;
      sample.lastCompletedStep = "save";

      const heap = await cdp.send("Runtime.getHeapUsage");
      sample.heapUsedBytes = heap.usedSize ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sample.status = /timeout/i.test(msg) ? "timeout" : "aborted";
      sample.failedStep =
        sample.lastCompletedStep === null
          ? "open"
          : sample.lastCompletedStep === "open"
            ? "select"
            : sample.lastCompletedStep === "select"
              ? "edit"
              : "save";
      try {
        const body = await Promise.race([page.locator("body").innerText({ timeout: 1500 }), new Promise((r) => setTimeout(() => r("n/a"), 1600))]);
        pageErrors.push("body: " + String(body).replace(/\s+/g, " ").slice(0, 200));
      } catch {
        // page unavailable
      }
      sample.error = pageErrors.length ? `${msg} | page errors: ${pageErrors.slice(0, 6).join(" ; ")}` : msg;
      try {
        const heap = await cdp.send("Runtime.getHeapUsage");
        sample.heapUsedBytes = heap.usedSize ?? null;
      } catch {
        // ignore if page crashed/closed
      }
    } finally {
      clearTimeout(watchdog);
      sample.loadAvg1mEnd = loadAvg1m();
      await Promise.race([
        context.close(),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      if (sample.status !== "completed") {
        console.error(
          `PF13 ui scale=${scale} run=${i} ${sample.status} at ${sample.failedStep}: ${sample.error}`,
        );
        try {
          const out = execFileSync("pgrep", ["-f", "ms-playwright/chromium"], { encoding: "utf8" });
          for (const pid of out.trim().split("\n")) {
            if (pid) process.kill(Number(pid), "SIGKILL");
          }
        } catch (killError) {
          console.error("PF13 browser kill skipped", killError && killError.message);
        }
      }
    }
    runs.push(sample);
  }
  return runs;
}

function summarizeCell(scale, host, runs) {
  const completed = runs.filter((r) => r.status === "completed");
  const incomplete = runs.filter((r) => r.status !== "completed");
  const steps = {};
  for (const step of ["open", "select", "edit", "save"]) {
    steps[step] = summarize(
      completed.map((r) => r.stepMs[step]).filter((x) => typeof x === "number"),
    );
  }
  const rss = runs.map((r) => r.rssBytes).filter((x) => typeof x === "number");
  const heap = runs.map((r) => r.heapUsedBytes).filter((x) => typeof x === "number");
  return {
    scale,
    host,
    totalRuns: runs.length,
    completedRuns: completed.length,
    incompleteRuns: incomplete.length,
    cellStatus: completed.length === 0 ? "failed" : incomplete.length > 0 ? "partial" : "completed",
    steps,
    ttfi: summarize(completed.map((r) => r.ttfiMs).filter((x) => typeof x === "number")),
    rssBytesMax: rss.length ? Math.max(...rss) : null,
    heapUsedBytesMax: heap.length ? Math.max(...heap) : null,
    loadAvg1mMax: runs.length
      ? Math.max(...runs.flatMap((r) => [r.loadAvg1mStart, r.loadAvg1mEnd].filter((x) => typeof x === "number")))
      : null,
    incompleteDetails: incomplete.map((r) => ({
      runIndex: r.runIndex,
      status: r.status,
      lastCompletedStep: r.lastCompletedStep,
      failedStep: r.failedStep,
      error: r.error,
    })),
    rawRuns: runs,
  };
}

async function run() {
  if (!fs.existsSync(wasmPath)) throw new Error(`missing wasm ${wasmPath}`);
  if (HOSTS.includes("cli") && !fs.existsSync(cliPath)) throw new Error(`missing cli binary ${cliPath}`);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-pf13-"));
  const cliDir = path.join(workDir, "cli");
  const uiDir = path.join(workDir, "dist");
  fs.mkdirSync(cliDir, { recursive: true });

  const cliCells = {};
  const uiCells = {};
  let server;
  let browser;
  try {
    for (const scale of HOSTS.includes("cli") ? SCALES : []) {
      const iterations = scale === 50000 ? 2 : 3;
      cliCells[scale] = summarizeCell(scale, "cli", await measureCliScale(scale, cliDir, iterations));
    }

    await buildUiHarness(uiDir);
    fs.copyFileSync(wasmPath, path.join(uiDir, "lh_adapter.wasm"));
    for (const scale of SCALES) {
      fs.writeFileSync(path.join(uiDir, `doc-${scale}.json`), createScaleDocumentJson(scale));
    }
    server = await startStaticServer(uiDir);
    const playwrightMod = await import(pathToFileURL(findPlaywright()).href);
    const { chromium } = playwrightMod.default ?? playwrightMod;
    const launchBrowser = () =>
      chromium.launch({
        executablePath: findChrome(),
        headless: true,
      });
    const browserBox = { browser: await launchBrowser(), launch: launchBrowser };
    const chromiumVersion = browserBox.browser.version();

    for (const scale of HOSTS.includes("ui") ? SCALES : []) {
      const iterations = scale === 50000 ? 1 : 2;
      uiCells[scale] = summarizeCell(
        scale,
        "ui",
        await measureUiScale(browserBox, server.url, scale, iterations),
      );
    }
    browser = browserBox.browser;

    const report = {
      schemaVersion: "1.0.0",
      card: "PF13",
      measuredAt: new Date().toISOString(),
      loadAvg1mAtEnd: loadAvg1m(),
      timeouts: { cliStepTimeoutMs: CLI_STEP_TIMEOUT_MS, uiStepTimeoutMs: UI_STEP_TIMEOUT_MS },
      environment: {
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model ?? "unknown",
        cores: os.cpus().length,
        totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
        nodeVersion: process.version,
        chromiumVersion,
        wasmBytes: fs.statSync(wasmPath).size,
      },
      cli: cliCells,
      ui: uiCells,
    };
    if (WRITE_EVIDENCE) {
      fs.mkdirSync(evidenceDir, { recursive: true });
      fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser?.isConnected?.()) {
      await Promise.race([
        browser.close(),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    if (server) await server.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
