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
const fixturePath = path.join(
  repoDir,
  "benchmarks/native/adapter/fixtures/m1-04-rects.json",
);
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/M1-08");
const reportPath = path.join(evidenceDir, "chromium-report.json");
const screenshotPath = path.join(evidenceDir, "chromium-canvas.png");
fs.mkdirSync(evidenceDir, { recursive: true });

function findPlaywright() {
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
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
  };
  const misses = [];
  const server = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const resolved = path.resolve(rootDir, rel);
    if (resolved !== rootDir && !resolved.startsWith(`${rootDir}${path.sep}`)) {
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
        reject(new Error("failed to bind canvas server"));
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
  const harness = path.join(webDir, "src/canvas/harness.tsx");
  fs.writeFileSync(
    path.join(workDir, "index.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
    <title>M1-08 canvas harness</title>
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
    `import { mountCanvasHarness } from ${JSON.stringify(harness)};
const root = document.getElementById("root");
if (!root) throw new Error("missing root");
mountCanvasHarness(root);
`,
  );
  await build({
    root: workDir,
    mode: "production",
    logLevel: "silent",
    plugins: [reactMod.default()],
    resolve: {
      alias: {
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

const report = {
  ok: false,
  chromium: null,
  wasmBytes: 0,
  steps: [],
  error: null,
};

function step(name, detail) {
  report.steps.push({ name, ...detail });
}

async function run() {
  if (!fs.existsSync(wasmPath)) {
    throw new Error(`missing wasm ${wasmPath}`);
  }
  report.wasmBytes = fs.statSync(wasmPath).size;
  const executablePath = findChrome();
  const playwrightPath = findPlaywright();
  const playwrightMod = await import(pathToFileURL(playwrightPath).href);
  const playwright = playwrightMod.default ?? playwrightMod;
  const { chromium } = playwright;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-m1-08-"));
  const outDir = path.join(workDir, "dist");
  let server;
  let browser;
  try {
    await buildHarness(outDir);
    fs.copyFileSync(wasmPath, path.join(outDir, "lh_adapter.wasm"));
    fs.copyFileSync(fixturePath, path.join(outDir, "m1-04-rects.json"));
    server = await startStaticServer(outDir);
    browser = await chromium.launch({ executablePath, headless: true });
    report.chromium = browser.version();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const consoleErrors = [];
    const failedUrls = [];
    page.on("pageerror", (error) => consoleErrors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) failedUrls.push(`${response.status()} ${response.url()}`);
    });
    await page.goto(server.url, { waitUntil: "networkidle" });
    await page.getByText("The canvas is ready.").waitFor({ timeout: 30000 });
    await page.getByText("Revision 7", { exact: true }).waitFor();
    step("renderer", { ok: true, revision: 7 });

    const pointFor = async (worldX, worldY) =>
      page.evaluate(
        ({ worldX, worldY }) => {
          const view = document.querySelector('[aria-label="Design canvas"]');
          if (!(view instanceof HTMLElement)) throw new Error("missing design canvas");
          const rect = view.getBoundingClientRect();
          const [x, y, zoom] = (view.dataset.camera ?? "").split(",").map(Number);
          return {
            x: rect.left + (worldX - x) * zoom,
            y: rect.top + (worldY - y) * zoom,
          };
        },
        { worldX, worldY },
      );

    const card = await pointFor(50, 30);
    await page.mouse.click(card.x, card.y);
    await page.getByText("Selected Card (rect).").waitFor();
    step("hit-card", { ok: true, ...card });

    const badge = await pointFor(22, 66);
    await page.mouse.click(badge.x, badge.y);
    await page.getByText(/Badge is locked/).waitFor();
    await page.getByText("Selected Canvas (frame).").waitFor();
    step("hit-locked-badge", { ok: true, ...badge });

    const tree = page.getByRole("tree", { name: "Layers" }).first();
    await tree.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.getByText("Selected Card (rect).").waitFor();
    step("keyboard-tree", { ok: true });

    const zoomBefore = await page.getByText(/Zoom \d+%/).textContent();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.waitForFunction(
      (previous) => {
        const node = [...document.querySelectorAll("*")].find((item) =>
          /^Zoom \d+%$/.test(item.textContent ?? ""),
        );
        return node && node.textContent !== previous;
      },
      zoomBefore,
    );
    await page.getByRole("button", { name: "Fit page" }).click();
    step("zoom-fit", { ok: true, zoomBefore });

    await page.getByRole("button", { name: "Frame (F)" }).click();
    await page.getByRole("application", { name: "Design canvas" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Revision 8", { exact: true }).waitFor();
    await page.getByText(/Created frame at version 8/).waitFor();
    await page.getByRole("treeitem", { name: /Frame 2/ }).waitFor();
    step("create-frame", { ok: true, revision: 8 });

    await page.screenshot({ path: screenshotPath, fullPage: true });
    const misses = server.misses.filter((item) => item !== "/favicon.ico");
    report.misses = misses;
    const faviconOnly =
      consoleErrors.every((line) => /Failed to load resource/.test(line)) &&
      failedUrls.every((line) => /favicon/i.test(line)) &&
      misses.length === 0;
    const unexpected = faviconOnly ? [] : consoleErrors.filter((line) => !/favicon/i.test(line));
    const unexpectedUrls = failedUrls.filter((line) => !/favicon/i.test(line));
    if (unexpected.length > 0 || unexpectedUrls.length > 0 || misses.length > 0) {
      throw new Error(
        `console errors: ${unexpected.join(" | ")} urls: ${unexpectedUrls.join(" | ")} misses: ${misses.join(" | ")}`,
      );
    }
    report.ok = true;
    step("screenshot", { ok: true, path: path.relative(repoDir, screenshotPath) });
  } finally {
    await browser?.close();
    await server?.close();
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
}

run().catch((error) => {
  report.ok = false;
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.error(report.error);
  process.exit(1);
});
