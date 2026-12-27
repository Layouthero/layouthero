/**
 * @vitest-environment node
 *
 * UX08 browser check (real headless Chromium, production build, loopback only):
 * draw a rectangle, scrub its W label with the real mouse, press Esc mid-scrub (nothing
 * changes), hold ArrowUp (3 key-repeats = one transaction), then one Ctrl+Z restores W. Skips with a reason when WASM/Chromium/build are missing.
 * Output goes to an OS temp dir, or to docs/production-plan/evidence/UX08/browser with
 * UX08_BROWSER_WRITE=1. It never touches the GO14 or UX05 evidence.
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

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.UX08_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX08/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux08-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux08-dist-"));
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

const widthOf = (page: Page) => page.locator('[data-geometry-field="width"]').inputValue();

describe("UX08 browser: scrub W, Esc cancels, held arrow, one undo", () => {
  it("scrubs W, cancels with Esc, steps with a held ArrowUp and undoes in one step", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1200 }, locale: "pl-PL" });
    context.setDefaultTimeout(120_000);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("UX08 pola liczbowe");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      // UX01: a new blank project opens Design directly.
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const box = (await canvas.boundingBox())!;
      await page.getByRole("button", { name: "Prostokąt (R)", exact: true }).click();
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 220, box.y + 180, { steps: 6 });
      await page.mouse.up();
      await page.getByRole("treeitem", { name: /^Prostokąt 1,/ }).waitFor();
      const field = page.locator('[data-geometry-field="width"]');
      await field.waitFor();
      const original = Number((await widthOf(page)).replace(",", "."));
      expect(original).toBeGreaterThan(0);

      // Scrub the label +40 px (2 px per step = +20), Esc mid-scrub, release.
      const label = page.getByText("Szerokość", { exact: true }).first();
      const lb = (await label.boundingBox())!;
      await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
      await page.mouse.down();
      await page.mouse.move(lb.x + lb.width / 2 + 40, lb.y + lb.height / 2, { steps: 8 });
      expect(Number((await widthOf(page)).replace(",", "."))).toBeCloseTo(original + 20, 4);
      await page.keyboard.press("Escape");
      await page.mouse.up();
      // The field follows the picture, which is taken back with the next frame.
      await expect.poll(async () => Number((await widthOf(page)).replace(",", "."))).toBeCloseTo(original, 4);
      fs.mkdirSync(OUT, { recursive: true });

      // Held ArrowUp: three key-repeats, one commit on keyup.
      await field.focus();
      await page.keyboard.down("ArrowUp");
      await page.keyboard.down("ArrowUp");
      await page.keyboard.down("ArrowUp");
      await page.keyboard.up("ArrowUp");
      await expect.poll(async () => Number((await widthOf(page)).replace(",", "."))).toBeCloseTo(original + 3, 4);
      await page.screenshot({ path: path.join(OUT, "ux08-after-arrows.png") });

      // One undo restores the whole held step (and the cancelled scrub left nothing behind).
      await canvas.focus();
      await page.keyboard.press("Control+z");
      await expect.poll(async () => Number((await widthOf(page)).replace(",", "."))).toBeCloseTo(original, 4);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
