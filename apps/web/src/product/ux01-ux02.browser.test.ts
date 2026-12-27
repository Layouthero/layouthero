/**
 * @vitest-environment node
 *
 * UX01/UX02 browser check: production build in real headless Chromium (Playwright), real
 * IndexedDB and real localStorage. Create blank → Design on its page with Select active, make a
 * frame, select it, zoom, reload → same page/camera/selection, generic /p/:id restores, stage
 * switch + browser Back/Forward, and the document revision stays put for navigation-only actions.
 *
 * Skips with a reason when the WASM artifact, the production build or Chromium is unavailable.
 * Only loopback requests are allowed. Data is invented. Writes nothing into the repository.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";
let externalRequests = 0;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = `missing ${path.relative(repoDir, wasmPath)} (cargo build --release -p lh-adapter --target wasm32-unknown-unknown)`;
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html"); // SPA fallback
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

describe("UX01/UX02 browser", () => {
  it("create blank → Design; reload, generic URL, stage switch and Back restore the context", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL" });
    context.setDefaultTimeout(120_000);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
    const camera = async () => (await canvas.getAttribute("data-camera")) ?? "";
    const main = async () => (await page.getByRole("main").textContent()) ?? "";

    // UX01: create blank (no account, network or AI).
    await page.goto(`${base}/projects/new`);
    await page.getByLabel(/Nazwa projektu/i).fill("Probe UX");
    await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
    await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+$/);
    const designUrl = page.url();
    const projectId = designUrl.match(/\/p\/([^/]+)/)![1]!;
    await canvas.waitFor();
    expect(await page.getByRole("button", { name: "Wybierz (V)" }).getAttribute("aria-pressed")).toBe("true");
    expect(await page.getByRole("button", { name: "Zapisz" }).count()).toBeGreaterThan(0);

    // Make a frame, select its tree row, zoom the canvas.
    await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
    await canvas.focus();
    await page.keyboard.press("Enter");
    await expect.poll(main).toMatch(/Wersja 2/);
    const row = page.getByRole("treeitem").filter({ hasText: "Ramka 1" }).first();
    await row.waitFor();
    await row.click();
    await canvas.hover();
    await page.mouse.wheel(0, -300);
    await expect.poll(camera).not.toBe("0.0,0.0,1.000");
    const moved = await camera();
    const record = () => page.evaluate((id) => JSON.parse(window.localStorage.getItem("layouthero:last-context-v1") ?? "{}")[id] ?? null, projectId);
    await expect.poll(async () => (await record())?.selection?.length ?? 0).toBe(1);
    await expect.poll(async () => Boolean((await record())?.camera)).toBe(true);

    // Autosave waits for 500 ms of quiet; a reload before it opens the recovery question instead of the canvas.
    await page.getByText("Zapisana wersja: 2").first().waitFor({ state: "attached" });

    // UX02: reload on the explicit URL → same page, camera and selection.
    await page.reload();
    await canvas.waitFor();
    expect(page.url()).toBe(designUrl);
    expect(await camera()).toBe(moved);
    await expect.poll(async () => page.getByRole("treeitem").filter({ hasText: "Ramka 1" }).first().getAttribute("aria-selected")).toBe("true");

    // Generic URL restores the same context (one replace, no loop).
    await page.goto(`${base}/p/${projectId}`);
    await page.waitForURL(designUrl);
    await canvas.waitFor();
    expect(await camera()).toBe(moved);
    expect(await main()).toMatch(/Wersja 2/);

    // Stage switch is navigation only: Back returns to the same Design context.
    await page.getByRole("link", { name: "Plan", exact: true }).click();
    await page.waitForURL(`${base}/p/${projectId}/plan`);
    await page.goBack();
    await page.waitForURL(designUrl);
    await canvas.waitFor();
    expect(await camera()).toBe(moved);
    await page.goForward();
    await page.waitForURL(`${base}/p/${projectId}/plan`);

    // Generic URL now resolves to the last stage (Plan); an explicit Design deep link still wins.
    await page.goto(`${base}/p/${projectId}`);
    await page.waitForURL(`${base}/p/${projectId}/plan`);
    await page.goto(designUrl);
    await canvas.waitFor();
    expect(await main()).toMatch(/Wersja 2/); // revision unchanged by all navigation

    expect(externalRequests).toBe(0);
    await context.close();
  }, 300_000);
});
