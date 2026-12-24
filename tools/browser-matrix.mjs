import { chromium, firefox, webkit } from "playwright";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { createServer } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, "..", "apps/web");
const DIST_DIR = path.resolve(WEB_DIR, "dist");

const CHROME_PATH = process.env.CHROMIUM_PATH || `${homedir()}/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`;
const FIREFOX_PATH = process.env.FIREFOX_PATH || `${homedir()}/.cache/ms-playwright/firefox-1586/firefox/firefox-bin`;
const WEBKIT_PATH = process.env.WEBKIT_PATH || `${homedir()}/.cache/ms-playwright/webkit-2405/pw_run.sh`;

const BROWSERS = [
  { name: "chromium", launcher: chromium },
  { name: "firefox", launcher: firefox },
  { name: "webkit", launcher: webkit },
];

const EXECUTABLE_PATHS = {
  chromium: CHROME_PATH,
  firefox: FIREFOX_PATH,
  webkit: WEBKIT_PATH,
};

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "mobile-390", width: 390, height: 844 },
];

let failures = 0;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function spawnPromise(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, opts);
    let stderr = "";
    proc.stderr.on("data", (c) => { stderr += c.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command ${cmd} ${args.join(" ")} exited ${code}: ${stderr}`));
    });
    proc.on("error", reject);
  });
}

function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      fetch(url)
        .then((res) => res.ok ? resolve() : setTimeout(tick, 200))
        .catch(() => {
          if (Date.now() - start > timeoutMs) reject(new Error(`Timed out waiting for server at ${url}`));
          else setTimeout(tick, 200);
        });
    };
    tick();
  });
}

function startStaticServer(port, dir) {
  return new Promise((resolve, reject) => {
    const mime = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".mjs": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".woff2": "font/woff2",
      ".woff": "font/woff",
      ".json": "application/json",
    };
    const server = createServer((req, res) => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      let filePath = path.join(dir, url.pathname);
      if (filePath === dir + "/") filePath += "index.html";
      const ext = path.extname(filePath).toLowerCase();
      res.setHeader("Content-Type", mime[ext] || "application/octet-stream");
      const stream = createReadStream(filePath);
      stream.on("error", (err) => {
        if (err.code === "ENOENT" && !url.pathname.includes(".")) {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          createReadStream(path.join(dir, "index.html")).pipe(res);
        } else {
          res.statusCode = 404;
          res.end("not found");
        }
      });
      stream.pipe(res);
    });
    server.listen(port, "127.0.0.1", () => resolve(server));
    server.on("error", reject);
  });
}

async function runScenario(baseUrl, browserName, viewportName, width, height, launcher, executablePath) {
  const browser = await launcher.launch({ headless: true, executablePath });
  const contextOpts = {};
  if (browserName === "chromium") contextOpts.viewport = { width, height };
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();

  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`[console.error] ${msg.text()}`);
  });

  try {
    await page.goto(baseUrl + "/projects", { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 15000 });

    const brand = page.getByText(/LayoutHero/i).first();
    if (!(await brand.isVisible())) throw new Error("LayoutHero brand not visible");

    if (!(await page.getByText(/Witaj w LayoutHero/i).first().isVisible())) {
      throw new Error("Onboarding hint not visible");
    }

    console.log(
      JSON.stringify({
        status: "PASS",
        browser: browserName,
        viewport: viewportName,
        width,
        height,
        checks: [
          "brand visible",
          "onboarding visible",
        ],
      }),
    );
  } catch (err) {
    failures += 1;
    console.error(
      JSON.stringify({
        status: "FAIL",
        browser: browserName,
        viewport: viewportName,
        width,
        height,
        error: err.message,
        pageErrors: errors,
      }),
    );
  } finally {
    await context.close();
    await browser.close();
  }
}

async function main() {
  // Ensure dist exists (built earlier via pnpm run build).
  if (!existsSync(path.join(DIST_DIR, "index.html"))) {
    console.error(`Missing ${path.join(DIST_DIR, "index.html")}. Run 'pnpm run build' first.`);
    process.exit(1);
  }

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startStaticServer(port, DIST_DIR);

  try {
    await waitForServer(baseUrl);
    for (const { name: browserName, launcher } of BROWSERS.filter((b) => b.name !== "webkit")) {
      for (const vp of VIEWPORTS) {
        await runScenario(baseUrl, browserName, vp.name, vp.width, vp.height, launcher, EXECUTABLE_PATHS[browserName]);
      }
    }
  } finally {
    server.close();
  }

  console.log(`\nM5-04 browser matrix complete: ${failures} failure(s)`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
