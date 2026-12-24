/**
 * @vitest-environment node
 *
 * D35 browser check (real headless Chromium, `fault-injection` build, loopback only): a canvas
 * context loss shows a Polish alert with a retry, locks editing, recovers on retry, falls back to
 * a software canvas, or opens safe mode with a rescue export that downloads the project.
 * Chromium cannot be told to lose a 2D context on demand, so the real `contextlost` /
 * `contextrestored` events are dispatched on the canvas, and "the context never comes back" is a
 * test-only sessionStorage switch that is stripped from production builds (canvasFaultBuild.test.ts).
 * Skips with a reason when WASM/Chromium/build are missing. Writes nothing tracked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";
import { pl } from "../i18n/pl.ts";
import { importKit } from "../test/kitProject.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";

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
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d35-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      mode: "fault-injection",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html");
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

const KEY = "layouthero:canvas-fault";

async function openDesign(page: Page): Promise<void> {
  await importKit(page, base, "kit-saas", "Utrata kontekstu");
  await page.getByRole("application", { name: "Płótno projektu" }).waitFor();
  await page.getByRole("button", { name: "Pomiń samouczek" }).click({ timeout: 1500 }).catch(() => {});
  await page.getByRole("button", { name: /Zamknij powiadomienie o magazynie/ }).click({ timeout: 800 }).catch(() => {});
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>(".lh-canvas-bitmap");
    return !!c && c.width > 0;
  });
}

const loseContext = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector(".lh-canvas-bitmap")!;
    return canvas.dispatchEvent(new Event("contextlost", { cancelable: true }));
  });

async function withPage(ctx: { skip: () => void }, fn: (page: Page) => Promise<void>): Promise<void> {
  if (skipReason) {
    if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
    ctx.skip();
    return;
  }
  const context = await browser!.newContext({ locale: "pl-PL", acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await fn(page);
  } finally {
    await context.close();
  }
}

describe("D35 browser: canvas context loss", () => {
  it("shows a Polish alert, locks editing, and the real contextrestored event returns to normal", async (ctx) => {
    await withPage(ctx, async (page) => {
      await openDesign(page);
      const view = page.getByRole("application", { name: "Płótno projektu" });
      expect(await loseContext(page)).toBe(false); // the handler cancelled the event so the browser may restore
      const banner = page.getByTestId("canvas-context-banner");
      await banner.waitFor();
      await expect(banner.textContent()).resolves.toContain(pl["viewport.report.contextLost"]);
      expect(await banner.getAttribute("role")).toBe("alert");
      expect(await view.getAttribute("data-context-lost")).toBe("yes");
      expect(await view.getAttribute("aria-readonly")).toBe("true");
      await page.evaluate(() => document.querySelector(".lh-canvas-bitmap")!.dispatchEvent(new Event("contextrestored")));
      await banner.waitFor({ state: "detached" });
      expect(await view.getAttribute("data-context-lost")).toBe("no");
      expect(await view.getAttribute("data-device-mode")).toBe("gpu");
    });
  }, 120_000);

  it("a retry with a healthy context returns to normal", async (ctx) => {
    await withPage(ctx, async (page) => {
      await openDesign(page);
      await loseContext(page);
      await page.getByTestId("canvas-context-retry").click();
      await page.getByTestId("canvas-context-banner").waitFor({ state: "detached" });
      expect(await page.getByRole("application", { name: "Płótno projektu" }).getAttribute("data-device-mode")).toBe("gpu");
    });
  }, 120_000);

  it("falls back to a software canvas when the context never comes back", async (ctx) => {
    await withPage(ctx, async (page) => {
      await openDesign(page);
      await loseContext(page);
      await page.evaluate((key) => sessionStorage.setItem(key, "stuck"), KEY);
      await page.getByTestId("canvas-context-retry").click();
      const banner = page.getByTestId("canvas-context-banner");
      await page.waitForFunction(() => document.querySelector("[data-testid=canvas-context-banner]")?.getAttribute("data-state") === "cpu");
      await expect(banner.textContent()).resolves.toContain(pl["viewport.report.cpuFallback"]);
      const view = page.getByRole("application", { name: "Płótno projektu" });
      expect(await view.getAttribute("data-device-mode")).toBe("cpu");
      expect(await view.getAttribute("data-context-lost")).toBe("no");
      // The new canvas is painted by the CPU path.
      await page.waitForFunction(() => {
        const c = document.querySelector<HTMLCanvasElement>(".lh-canvas-bitmap")!;
        const data = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
        return false;
      });
    });
  }, 120_000);

  it("opens safe mode with a rescue export that downloads the project, then recovers", async (ctx) => {
    await withPage(ctx, async (page) => {
      await openDesign(page);
      await loseContext(page);
      await page.evaluate((key) => sessionStorage.setItem(key, "stuck-no-cpu"), KEY);
      await page.getByTestId("canvas-context-retry").click();
      const banner = page.getByTestId("canvas-context-banner");
      await page.waitForFunction(() => document.querySelector("[data-testid=canvas-context-banner]")?.getAttribute("data-state") === "safe");
      await expect(banner.textContent()).resolves.toContain(pl["viewport.report.safeMode"]);
      const view = page.getByRole("application", { name: "Płótno projektu" });
      expect(await view.getAttribute("data-device-mode")).toBe("safe");
      expect(await view.getAttribute("data-rescue-ready")).toBe("yes");

      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("canvas-context-rescue").click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/^layouthero-recovery-.*\.json$/);
      const text = fs.readFileSync((await download.path())!, "utf8");
      expect(text).toContain("Utrata kontekstu");
      await page.getByTestId("canvas-context-rescue-status").waitFor();
      await expect(page.getByTestId("canvas-context-rescue-status").textContent()).resolves.toContain(pl["viewError.recoveryDone"]);

      await page.evaluate((key) => sessionStorage.removeItem(key), KEY);
      await page.getByTestId("canvas-context-retry").click();
      await banner.waitFor({ state: "detached" });
      expect(await view.getAttribute("data-device-mode")).toBe("gpu");
    });
  }, 120_000);
});
