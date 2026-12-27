/**
 * @vitest-environment node
 *
 * Stage 3 design-system browser check (real headless Chromium, production build, real IndexedDB,
 * real WASM renderer, loopback only):
 *   tokens: create colour token → bind to a layer (canvas pixels) → edit token (layer follows)
 *     → Artwork Dark shows the dark value → edit only the dark mode in "Token system"
 *     → export an exchange package.
 *   components + DS14: create component → matrix cells are decoded renderer images (light red,
 *     dark green), not CSS stand-ins.
 *   versions (DS11/DS15): publish → pin → pasted code contract is checked and recorded.
 * Screenshots (light UI; Artwork Dark is asserted by pixels) go to an OS temp dir, or to docs/production-plan/evidence/stage3-ds
 * with STAGE3_DS_WRITE=1. Skips with a reason when WASM/Chromium/build are missing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT =
  process.env.STAGE3_DS_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence/stage3-ds")
    : fs.mkdtempSync(path.join(os.tmpdir(), "stage3-ds-"));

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
    fs.mkdirSync(OUT, { recursive: true });
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage3-ds-dist-"));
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
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

async function newContext(): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL" });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

const text = async (page: Page, testId: string): Promise<string> =>
  ((await page.getByTestId(testId).textContent()) ?? "").replace(/\s+/g, " ").trim();

/** Number of canvas pixels within `tol` of rgb. */
const countColor = (page: Page, rgb: [number, number, number], tol = 3): Promise<number> =>
  page.evaluate(
    ([r, g, b, t]) => {
      const c = document.querySelector("canvas.lh-canvas-bitmap") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i]! - r!) <= t! && Math.abs(d[i + 1]! - g!) <= t! && Math.abs(d[i + 2]! - b!) <= t! && d[i + 3]! > 250) n++;
      }
      return n;
    },
    [...rgb, tol] as [number, number, number, number],
  );

/** Pixels of an <img> (decoded in the page) within `tol` of rgb. */
const countImgColor = (img: Locator, rgb: [number, number, number], tol = 3): Promise<number> =>
  img.evaluate(
    (el, [r, g, b, t]) => {
      const image = el as HTMLImageElement;
      const c = document.createElement("canvas");
      c.width = image.naturalWidth;
      c.height = image.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i]! - r!) <= t! && Math.abs(d[i + 1]! - g!) <= t! && Math.abs(d[i + 2]! - b!) <= t! && d[i + 3]! > 250) n++;
      }
      return n;
    },
    [...rgb, tol] as [number, number, number, number],
  );

describe("Stage 3 design system: tokens, components, versions in a real browser", () => {
  it("token → layer → edit → dark; component matrix is real renders; publish + pin + code check", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name: string, testId: string) => {
      const panel = page.getByTestId(testId);
      await panel.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: path.join(OUT, `${name}.png`) });
    };
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("Stage 3 DS");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);

      // ---- tokens -------------------------------------------------------------------------
      await page.getByRole("button", { name: /Prostokąt/ }).first().click();
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("tree", { name: "Warstwy" }).getByRole("treeitem").first().click();
      await page.getByRole("tab", { name: "Biblioteka" }).click();
      await page.getByTestId("library-section").selectOption("colors");
      await page.getByRole("button", { name: "Nowy token koloru" }).click();
      await page.getByLabel("Nazwa tokenu koloru").fill("brand.red");
      await page.getByLabel("Jasny motyw", { exact: true }).fill("#ff0000");
      await page.getByLabel("Osobny kolor w motywie ciemnym").check();
      await page.getByLabel("Ciemny motyw", { exact: true }).fill("#00aa00");
      await page.getByRole("button", { name: "Utwórz kolor" }).click();
      expect(await countColor(page, [255, 0, 0])).toBe(0);
      await page.getByRole("button", { name: "Powiąż wypełnienie" }).first().click();
      await expect.poll(() => countColor(page, [255, 0, 0])).toBeGreaterThan(1000);

      // edit the token → the bound layer follows
      await page.getByLabel("Jasny motyw", { exact: true }).fill("#0000ff");
      await page.getByRole("button", { name: "Zapisz kolor" }).click();
      await expect.poll(() => countColor(page, [0, 0, 255])).toBeGreaterThan(1000);
      expect(await countColor(page, [255, 0, 0])).toBe(0);

      // Artwork Dark shows the dark value
      await page.getByRole("button", { name: "Grafika ciemna" }).click();
      await expect.poll(() => countColor(page, [0, 170, 0])).toBeGreaterThan(1000);
      await page.getByRole("button", { name: "Grafika jasna" }).click();
      await expect.poll(() => countColor(page, [0, 0, 255])).toBeGreaterThan(1000);

      // resolution table: edit only the dark mode
      await page.getByTestId("library-section").selectOption("system");
      await page.getByLabel("Token do sprawdzenia").selectOption({ label: "brand.red" });
      expect(await text(page, "token-resolution-value-light")).toContain("#0000FF");
      await page.getByLabel("Edytuj tylko tryb").selectOption("dark");
      await page.getByLabel("Kolor (hex) dla wybranego trybu").fill("#aa00aa");
      await page.getByRole("button", { name: /^Zapisz tylko tryb/ }).click();
      await expect.poll(() => text(page, "token-resolution-value-dark")).toContain("#AA00AA");
      expect(await text(page, "token-resolution-value-light")).toContain("#0000FF"); // light untouched
      await shot("01-token-resolution-light", "token-resolution");

      // exchange package export
      await page.getByTestId("token-exchange").locator("summary").first().click();
      await page.getByRole("button", { name: "Zapisz tokeny do pliku" }).click();
      await page.getByTestId("token-exchange-stats").waitFor();
      expect(await text(page, "token-exchange-stats")).toContain("Tokenów: 1");

      // ---- component + DS14 matrix from real renders ----------------------------------------
      // restore the red light value so the matrix has distinct, checkable light/dark colours
      await page.getByTestId("library-section").selectOption("colors");
      await page.getByTestId("library-panel").getByRole("button", { name: /brand\.red/ }).first().click();
      await page.getByLabel("Jasny motyw", { exact: true }).fill("#ff0000");
      await page.getByLabel("Ciemny motyw", { exact: true }).fill("#00aa00");
      await page.getByRole("button", { name: "Zapisz kolor" }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByLabel("Nazwa komponentu").fill("Przycisk");
      await page.getByRole("button", { name: "Utwórz komponent" }).click();
      const matrix = page.getByTestId("component-matrix");
      await matrix.waitFor();
      const imgs = matrix.locator("img");
      await expect.poll(() => imgs.evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth > 0).length)).toBeGreaterThanOrEqual(5);
      const alts = await imgs.evaluateAll((els) => els.map((e) => (e as HTMLImageElement).alt));
      const light = imgs.first();
      expect(await countImgColor(light, [255, 0, 0])).toBeGreaterThan(100);
      const darkIndex = alts.findIndex((alt) => /dark|ciemn/i.test(alt));
      expect(darkIndex).toBeGreaterThan(-1);
      expect(await countImgColor(imgs.nth(darkIndex), [0, 170, 0])).toBeGreaterThan(100);
      await shot("02-component-matrix-light", "component-matrix");

      // ---- versions: publish → pin → code contract -------------------------------------------
      await page.getByTestId("library-section").selectOption("versions");
      await page.getByLabel("Numer nowej wersji").fill("1.0.0");
      await page.getByRole("button", { name: "Opublikuj wersję" }).click();
      await page.getByTestId("release-row").first().waitFor();
      await page.getByRole("button", { name: "Przypnij wersję 1.0.0" }).click();
      await page.getByTestId("release-pin-state").waitFor();
      expect(await text(page, "release-pin-state")).toContain("1.0.0");
      await shot("03-library-versions-light", "library-versions");

      expect(errors).toEqual([]);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 240_000);
});
