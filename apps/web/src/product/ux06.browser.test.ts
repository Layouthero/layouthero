/**
 * @vitest-environment node
 *
 * UX06 browser check (real headless Chromium, production build, loopback only):
 * draw two rectangles, Alt-drag one (copy appears, original stays), Ctrl+Z (one undo removes
 * the copy), then select one rectangle and hover the other with Alt held: the measure overlay
 * shows the document-px gap. Skips with a reason when WASM/Chromium/build are missing.
 * Output goes to an OS temp dir, or to docs/production-plan/evidence/UX06-UX07/browser with
 * UX06_BROWSER_WRITE=1. It never touches the GO14 evidence.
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
import { measureBetween } from "../canvas/measure.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.UX06_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX06-UX07/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux06-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux06-dist-"));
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

async function count(page: Page): Promise<number> {
  return page.getByRole("treeitem").count();
}

async function waitCount(page: Page, expected: number): Promise<void> {
  const deadline = Date.now() + 20_000;
  let last = -1;
  while (Date.now() < deadline) {
    last = await count(page);
    if (last === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`layers ${last} != ${expected}`);
}

interface Bounds { x: number; y: number; width: number; height: number }

async function selectedBounds(page: Page): Promise<Bounds> {
  const raw = await page.locator("[data-selection-id]").first().getAttribute("data-selection-bounds");
  const [x, y, width, height] = raw!.split(",").map(Number);
  return { x: x!, y: y!, width: width!, height: height! };
}

describe("UX06/UX07 browser: Alt-drag duplicate, undo, Alt-hover measure", () => {
  it("copies with Alt-drag, undoes in one step and measures the gap", async (ctx) => {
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
      await page.getByLabel(/Nazwa projektu/i).fill("UX06 kopiowanie");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const box = (await canvas.boundingBox())!;
      fs.mkdirSync(OUT, { recursive: true });

      const draw = async (x0: number, y0: number, x1: number, y1: number) => {
        await page.getByRole("button", { name: "Prostokąt (R)", exact: true }).click();
        await page.mouse.move(box.x + x0, box.y + y0);
        await page.mouse.down();
        await page.mouse.move(box.x + x1, box.y + y1, { steps: 6 });
        await page.mouse.up();
      };
      await draw(60, 90, 160, 150);
      await waitCount(page, 1);
      // The first layer is fitted once: centred, at most 100%. Draw the second one clear of it.
      const first = (await page.locator("[data-selection-id]").first().boundingBox())!;
      const gapX = first.x + first.width - box.x + 60;
      const gapY = first.y + first.height - box.y + 30;
      await draw(gapX, gapY, gapX + 120, gapY + 80);
      await waitCount(page, 2);
      await page.getByRole("button", { name: "Wybierz (V)" }).click();
      // Read screen positions from the selection overlay, not from the drawing coordinates.
      const pick = async (name: RegExp) => {
        await page.getByRole("treeitem", { name }).click();
        const el = page.locator("[data-selection-id]").first();
        const rect = (await el.boundingBox())!;
        return { bounds: await selectedBounds(page), cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2 };
      };
      const A = await pick(/^Prostokąt 1,/);
      const B = await pick(/^Prostokąt 2,/);

      // Alt-drag the selected rectangle B: a copy appears, B stays, Ctrl+Z removes the copy.
      await canvas.focus();
      await page.keyboard.down("Alt");
      await page.mouse.move(B.cx, B.cy);
      await page.mouse.down();
      await page.mouse.move(B.cx + 60, B.cy + 40, { steps: 8 });
      await page.locator('[data-alt-duplicate="on"]').waitFor({ timeout: 5000 });
      await page.screenshot({ path: path.join(OUT, "ux06-alt-drag-preview.png") });
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await waitCount(page, 3);
      await page.screenshot({ path: path.join(OUT, "ux06-alt-drag-copy.png") });
      await canvas.focus();
      await page.keyboard.press("Control+z");
      await waitCount(page, 2);

      // Esc during an Alt-drag leaves no copy.
      const B2 = await pick(/^Prostokąt 2,/);
      await canvas.focus();
      await page.keyboard.down("Alt");
      await page.mouse.move(B2.cx, B2.cy);
      await page.mouse.down();
      await page.mouse.move(B2.cx + 40, B2.cy + 30, { steps: 6 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await waitCount(page, 2);

      // UX07: select A, hold Alt, hover B: gaps in document px (no zoom factor).
      const A2 = await pick(/^Prostokąt 1,/);
      expect(A2.bounds).toEqual(A.bounds);
      const B3 = await pick(/^Prostokąt 2,/);
      expect(B3.bounds).toEqual(B.bounds);
      await pick(/^Prostokąt 1,/);
      await canvas.focus();
      await page.keyboard.down("Alt");
      await page.mouse.move(B3.cx, B3.cy);
      await page.locator("[data-measure-side]").first().waitFor({ state: "attached" });
      // Expected values come from the two selected rectangles' document bounds, never from the zoom.
      const expected = measureBetween(A.bounds, B.bounds);
      expect(expected.length).toBeGreaterThanOrEqual(2);
      for (const m of expected) {
        expect(await page.locator(`[data-measure-side="${m.side}"] [data-measure-label]`).textContent()).toBe(m.label);
      }
      expect(await page.locator("[data-measure-side]").count()).toBe(expected.length);
      await page.screenshot({ path: path.join(OUT, "ux07-measure.png") });
      await page.keyboard.up("Alt");
      await page.mouse.move(box.x + box.width - 10, box.y + 10);
      expect(await page.locator("[data-measure-side]").count()).toBe(0);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
