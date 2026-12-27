/**
 * @vitest-environment node
 *
 * D39 browser check (real headless Chromium, production build, loopback only): pick the
 * "Figma-compatible" keymap profile on /settings/preferences, reload (device preference persists),
 * open the editor and press a key that differs between profiles. In Default F selects the Frame
 * tool; in the Figma profile A does and F does not, and dragging with it creates a frame layer.
 * Output goes to an OS temp dir. Skips with a reason when WASM/Chromium/build are missing.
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d39-dist-"));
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

describe("D39 browser: keymap profile selector changes which key runs which command", () => {
  it("Figma profile: A selects Frame (F no longer does), persists across reload, draws a frame", async (ctx) => {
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
      await page.getByLabel(/Nazwa projektu/i).fill("D39 profile skrótów");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const designUrl = page.url();
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();

      // Default profile: F selects Frame.
      await page.getByRole("button", { name: "Wybierz (V)", exact: true }).click();
      await page.keyboard.press("f");
      await expect.poll(() => page.getByRole("button", { name: "Ramka (F)", exact: true }).getAttribute("aria-pressed")).toBe("true");

      // Switch the profile in the preferences route.
      await page.goto(`${base}/settings/preferences`);
      const select = page.getByLabel("Profil skrótów");
      expect(await select.inputValue()).toBe("default");
      expect(await page.getByTestId("keymap-binding-frame").textContent()).toBe("F");
      await select.selectOption("figma");
      await expect.poll(() => page.getByTestId("keymap-binding-frame").textContent()).toBe("A");
      expect(await page.getByTestId("keymap-profile").textContent()).toContain("Zgodny z Figma");
      await page.reload();
      expect(await page.getByLabel("Profil skrótów").inputValue()).toBe("figma");

      // Editor: A selects Frame, F does not.
      await page.goto(designUrl);
      await canvas.waitFor();
      const frameButton = page.getByRole("button", { name: "Ramka (A)", exact: true });
      await frameButton.waitFor();
      await page.getByRole("button", { name: "Wybierz (V)", exact: true }).click();
      await page.keyboard.press("f");
      await page.waitForTimeout(300);
      expect(await frameButton.getAttribute("aria-pressed")).toBe("false");
      await page.keyboard.press("a");
      await expect.poll(() => frameButton.getAttribute("aria-pressed")).toBe("true");

      // The tool really works: drag a frame on the canvas.
      const layers = page.getByRole("treeitem");
      const before = await layers.count();
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 260, box.y + 200, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => layers.count()).toBe(before + 1);

      // Palette shows the profile binding.
      await page.keyboard.press("Control+/");
      const option = page.getByRole("option", { name: "Ramka", exact: true });
      await option.waitFor();
      expect(await option.textContent()).toContain("A");
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
