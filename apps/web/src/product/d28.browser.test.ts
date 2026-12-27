/**
 * @vitest-environment node
 *
 * D28 browser check (real headless Chromium, production build, loopback only): two pages of ONE
 * browser context (shared origin storage and OS clipboard). Page A imports a fake SVG, places it
 * and copies the image layer; page B, a different project and a fresh tab with no session memory,
 * pastes it. The layer appears and the asset is listed. Then the shared bytes are tampered with
 * (same sha256 key, other bytes) and a second paste is refused with a Polish message.
 * Skips with a reason when WASM/Chromium/build are missing.
 */
import { fromProjectMenu } from "../test/designBarPage.ts";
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d28-dist-"));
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

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#336699"/></svg>';

async function newProject(page: Page, name: string): Promise<string> {
  await page.goto(`${base}/projects/new`);
  await page.getByLabel(/Nazwa projektu/i).fill(name);
  await page.getByTestId("starter-option-blank").click();
  await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
  return page.url();
}

describe("D28 browser: image layer copied in one tab pastes in another", () => {
  it("pastes across tabs, then refuses tampered bytes", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1200 }, locale: "pl-PL" });
    context.setDefaultTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    try {
      const pageA = await context.newPage();
      await newProject(pageA, "D28 źródło");
      await fromProjectMenu(pageA, "Importuj…");
      await pageA.getByLabel(/wybierz plik svg/i).setInputFiles({ name: "fake.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) });
      const confirm = pageA.getByRole("button", { name: /potwierdź import/i });
      await expect.poll(() => confirm.isEnabled()).toBe(true);
      await confirm.click();
      await fromProjectMenu(pageA, "Zasoby…");
      const assets = pageA.getByRole("dialog", { name: /Przeglądarka zasobów/i });
      await assets.getByRole("button", { name: "Umieść" }).click();
      await assets.getByRole("button", { name: "Zamknij", exact: true }).click();
      const layerA = pageA.getByRole("treeitem").first();
      await layerA.waitFor();
      await layerA.click();
      await pageA.keyboard.press("ControlOrMeta+c");
      await pageA.getByText(/Skopiowano do schowka/).first().waitFor();

      // Fresh tab, other project, no session clipboard.
      const pageB = await context.newPage();
      await newProject(pageB, "D28 cel");
      expect(await pageB.getByRole("treeitem").count()).toBe(0);
      await pageB.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').click({ position: { x: 300, y: 300 } });
      await pageB.keyboard.press("ControlOrMeta+v");
      await pageB.getByRole("treeitem").first().waitFor();
      expect(await pageB.getByRole("treeitem").evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")))).toEqual(["Obraz, obraz"]);
      await fromProjectMenu(pageB, "Zasoby…");
      const assetsB = pageB.getByRole("dialog", { name: /Przeglądarka zasobów/i });
      await assetsB.getByText(/^SVG · /).first().waitFor();
      await assetsB.getByRole("button", { name: "Zamknij", exact: true }).click();

      // Tamper with the shared bytes (same key): a new tab must refuse them.
      await pageA.bringToFront();
      await pageA.evaluate(async () => {
        const db: IDBDatabase = await new Promise((resolve, reject) => {
          const req = indexedDB.open("layouthero-clipboard-share", 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction("assets", "readwrite");
        const store = tx.objectStore("assets");
        const rows: Array<{ bytes: Uint8Array }> = await new Promise((resolve) => {
          const r = store.getAll();
          r.onsuccess = () => resolve(r.result as Array<{ bytes: Uint8Array }>);
        });
        for (const row of rows) {
          row.bytes = new Uint8Array(row.bytes.byteLength).fill(9);
          store.put(row);
        }
        await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()));
        db.close();
      });
      const pageC = await context.newPage();
      await newProject(pageC, "D28 cel 2");
      await pageC.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').click({ position: { x: 300, y: 300 } });
      await pageC.keyboard.press("ControlOrMeta+v");
      await pageC.getByText(/Plik obrazu jest uszkodzony/).first().waitFor();
      expect(await pageC.getByRole("treeitem").count()).toBe(0);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
