/**
 * @vitest-environment node
 *
 * UX09 browser check (real headless Chromium, production build, loopback only):
 * rebind Duplicate to Ctrl+Alt+D in the preferences route, reload (the binding persists as a
 * device preference), duplicate a rectangle with the new key, then one Ctrl+Z removes it. The old
 * Ctrl+D no longer duplicates. Skips with a reason when WASM/Chromium/build are missing.
 * Output goes to an OS temp dir, or to docs/production-plan/evidence/UX09/browser with
 * UX09_BROWSER_WRITE=1.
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
const OUT = process.env.UX09_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX09/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux09-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux09-dist-"));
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

/** The app names the key of the machine it runs on. */
const MOD_D = process.platform === "darwin" ? "⌘D" : "Ctrl+D";
const MOD_ALT_D = process.platform === "darwin" ? "⌥⌘D" : "Ctrl+Alt+D";

describe("UX09 browser: rebind Duplicate, reload, use it, undo", () => {
  it("rebinds Duplicate, persists across reload, duplicates with the new key and undoes", async (ctx) => {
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
      await page.getByLabel(/Nazwa projektu/i).fill("UX09 skróty");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      // UX01: a new blank project opens Design directly.
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const designUrl = page.url();
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const box = (await canvas.boundingBox())!;
      await page.getByRole("button", { name: "Prostokąt (R)", exact: true }).click();
      await page.mouse.move(box.x + 100, box.y + 100);
      await page.mouse.down();
      await page.mouse.move(box.x + 220, box.y + 180, { steps: 6 });
      await page.mouse.up();
      await page.getByRole("treeitem", { name: /^Prostokąt 1,/ }).waitFor();
      const layers = page.getByRole("treeitem");
      const baseCount = await layers.count();
      // Persist the rectangle before leaving the editor (Mod+S goes through the registry).
      await page.keyboard.press("ControlOrMeta+s");
      await page.getByText("Zapisano lokalnie").first().waitFor();

      // Rebind Duplicate in the preferences route (device preference, not the document).
      await page.goto(`${base}/settings/preferences`);
      expect(await page.getByTestId("keymap-binding-duplicate").textContent()).toBe(MOD_D);
      await page.locator("summary").filter({ hasText: "Edycja" }).click();
      await page.getByRole("button", { name: "Zmień skrót: Duplikuj zaznaczenie" }).click();
      await page.keyboard.press("ControlOrMeta+Alt+d");
      await expect.poll(() => page.getByTestId("keymap-binding-duplicate").textContent()).toBe(MOD_ALT_D);
      expect(await page.getByTestId("keymap-profile").textContent()).toContain("własne zmiany");
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, "ux09-settings-custom.png") });

      // A conflicting rebind is refused visibly.
      await page.locator("summary").filter({ hasText: "Narzędzia" }).click();
      await page.getByRole("button", { name: "Zmień skrót: Prostokąt" }).click();
      await page.keyboard.press("ControlOrMeta+Alt+d");
      await page.getByRole("alert").filter({ hasText: "jest już przypisany" }).waitFor();

      // Reload: the binding persists.
      await page.reload();
      await expect.poll(() => page.getByTestId("keymap-binding-duplicate").textContent()).toBe(MOD_ALT_D);

      // Back in the editor: palette shows the custom binding, the key duplicates, old key does not.
      await page.goto(designUrl);
      await canvas.waitFor();
      await page.getByRole("treeitem", { name: /^Prostokąt 1,/ }).click();
      await page.keyboard.press("ControlOrMeta+d");
      await page.waitForTimeout(300);
      expect(await layers.count()).toBe(baseCount);
      await page.keyboard.press("ControlOrMeta+k");
      const option = page.getByRole("option", { name: /Duplikuj zaznaczenie/ });
      await option.waitFor();
      expect(await option.textContent()).toContain(MOD_ALT_D);
      await page.screenshot({ path: path.join(OUT, "ux09-palette-custom.png") });
      await page.keyboard.press("Escape");
      await page.getByRole("treeitem", { name: /^Prostokąt 1,/ }).click();
      await page.keyboard.press("ControlOrMeta+Alt+d");
      await expect.poll(() => layers.count()).toBe(baseCount + 1);
      await page.screenshot({ path: path.join(OUT, "ux09-after-duplicate.png") });

      // One undo removes the duplicate.
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(() => layers.count()).toBe(baseCount);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
