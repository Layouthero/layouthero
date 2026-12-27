/**
 * UX04 browser check (real headless Chromium, production build, loopback only): at 1440 resize the
 * left panel by dragging its separator, collapse the right panel, enter and exit Focus, reload and
 * verify the layout is restored. Screenshots at 1440/1280/1024/768/390 in both themes go to
 * docs/production-plan/evidence/UX04/browser with UX04_BROWSER_WRITE=1, otherwise to an OS temp dir.
 * Skips with a reason when WASM/Chromium/build are missing.
 */
import { toggleView } from "../test/designBarPage.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.UX04_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX04/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux04-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux04-dist-"));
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
        file = path.join(distDir, "index.html");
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

const LAYOUT_KEY = "layouthero:preferences-v1";

describe("UX04 browser: resize, collapse, Focus, reload, themes", () => {
  it("restores the panel layout after reload and renders at five widths in both themes", async (ctx) => {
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
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("UX04 uklad");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      fs.mkdirSync(OUT, { recursive: true });

      const left = page.getByRole("separator", { name: "Szerokość panelu warstw" });
      const widthOf = async () => Number(await left.getAttribute("aria-valuenow"));
      expect(await widthOf()).toBe(228);
      const canvasBefore = (await canvas.boundingBox())!;
      const handle = (await left.boundingBox())!;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + 80);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 + 80, handle.y + 80, { steps: 8 });
      await page.mouse.up();
      expect(await widthOf()).toBe(308);
      const canvasAfter = (await canvas.boundingBox())!;
      expect(canvasAfter.width).toBeLessThan(canvasBefore.width - 60);

      await toggleView(page, "Ukryj panel inspektora");
      await page.locator('aside[data-panel="inspector"]').waitFor({ state: "hidden" });
      await page.screenshot({ path: path.join(OUT, "ux04-1440-light-resized-right-collapsed.png"), fullPage: true });

      await toggleView(page, "Tryb skupienia");
      await page.locator('aside[data-panel="layers"]').waitFor({ state: "hidden" });
      expect(await page.locator(".lh-sidebar").isVisible()).toBe(false);
      await page.screenshot({ path: path.join(OUT, "ux04-1440-light-focus.png"), fullPage: true });
      await page.keyboard.press("Escape");
      await page.locator('aside[data-panel="layers"]').waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Widok", exact: true }).waitFor();

      await page.reload();
      await canvas.waitFor();
      expect(await widthOf()).toBe(308);
      expect(await page.locator('aside[data-panel="inspector"]').isHidden()).toBe(true);
      expect(await page.locator('aside[data-panel="layers"]').isVisible()).toBe(true);
      const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), LAYOUT_KEY);
      expect(stored.layout).toMatchObject({ leftWidth: 308, rightCollapsed: true, focus: false });

      // Panels below 1000px stay drawers; layout controls are not shown there.
      for (const theme of ["light", "dark"] as const) {
        await page.evaluate(
          ([key, value]) => {
            const raw = JSON.parse(localStorage.getItem(key) ?? "{}");
            localStorage.setItem(key, JSON.stringify({ ...raw, theme: value }));
          },
          [LAYOUT_KEY, theme] as const,
        );
        await page.reload();
        await canvas.waitFor();
        for (const width of [1440, 1280, 1024, 768, 390]) {
          await page.setViewportSize({ width, height: width >= 1024 ? 900 : 800 });
          await canvas.waitFor();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          expect(overflow).toBeLessThanOrEqual(1);
          if (width < 1000) {
            expect(await page.locator('aside[data-panel="layers"]').isVisible()).toBe(false);
            await page.getByRole("button", { name: "Warstwy", exact: true }).first().waitFor();
          }
          await page.screenshot({ path: path.join(OUT, `ux04-${width}-${theme}.png`), fullPage: true });
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
