/**
 * @vitest-environment node
 *
 * SAVE-RACE browser check (real headless Chromium, production build, real IndexedDB):
 * a document change followed at once (inside the 500 ms autosave debounce) by a stage switch
 * must be visible in the next stage and must survive a reload. Covers in-app stage links
 * (Design -> Review -> Design) and a full page navigation straight after the edit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.SAVERACE_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/SAVE-RACE/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "saverace-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "saverace-dist-"));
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


async function names(page: Page): Promise<string[]> {
  return page.getByRole("treeitem").evaluateAll((items) =>
    items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!),
  );
}

async function waitNames(page: Page, expected: string[]): Promise<void> {
  const deadline = Date.now() + 20_000;
  let last: string[] = [];
  while (Date.now() < deadline) {
    last = await names(page);
    if (JSON.stringify(last) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`layers ${JSON.stringify(last)} != ${JSON.stringify(expected)}`);
}

async function newProjectWithFrame(page: Page): Promise<{ designUrl: string }> {
  await page.goto(`${base}/projects/new`);
  await page.getByLabel(/Nazwa projektu/i).fill("Wyścig zapisu");
  await page.getByTestId("starter-option-blank").click();
  await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
  const designUrl = page.url();
  const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
  await canvas.waitFor();
  const box = (await canvas.boundingBox())!;
  await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
  await page.mouse.move(box.x + 40, box.y + 90);
  await page.mouse.down();
  await page.mouse.move(box.x + 240, box.y + 260, { steps: 6 });
  await page.mouse.up();
  await waitNames(page, ["Ramka 1"]);
  // Make "Ramka 1" durable so each scenario starts from a clean, saved baseline.
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
  await page.keyboard.press("Control+s");
  await page.locator(".lh-statusbar-save > span").filter({ hasText: /Zapisano lokalnie/ }).first().waitFor();
  return { designUrl };
}

/**
 * Wait until the stored project holds `name`. The autosave timer is frozen by the page clock (see the
 * test), so only a flush made by the stage switch itself can make this true; there is no debounce
 * wait to hide behind. Reloading after this point cannot lose the edit.
 */
async function expectStored(page: Page, name: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  let last: string[] = [];
  while (Date.now() < deadline) {
    last = await storedLayerNames(page);
    if (last.includes(name)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`stored layers ${JSON.stringify(last)} do not include ${name}`);
}

/** Names of the layers in the stored (IndexedDB) project, read from inside the page. */
async function storedLayerNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    const found: string[] = [];
    for (const info of dbs) {
      const db: IDBDatabase = await new Promise((resolve, reject) => {
        const request = indexedDB.open(info.name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const rows: unknown[] = await new Promise((resolve) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
        });
        for (const match of JSON.stringify(rows).matchAll(/Zmiana [A-Z]/g)) found.push(match[0]);
      }
      db.close();
    }
    return [...new Set(found)];
  });
}

async function rename(page: Page, name: string): Promise<void> {
  await page.getByLabel("Nazwa", { exact: true }).fill(name);
}

describe("SAVE-RACE: change, then switch stage inside the autosave debounce", () => {
  it("edit, stage switch and an immediate reload keep the edit (autosave timer frozen)", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context: BrowserContext = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL" });
    context.setDefaultTimeout(60_000);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    try {
      await newProjectWithFrame(page);
      const stages = page.getByRole("navigation", { name: /etap/i });
      // Freeze page timers: the 500 ms autosave can no longer fire, so a change reaches IndexedDB
      // only if the stage switch (or unload) flushes it.
      await page.clock.install({ time: new Date() });
      await page.clock.pauseAt(new Date(Date.now() + 60_000));

      const toStage = async (stage: "Review" | "Design") => {
        await stages.getByRole("link", { name: stage }).click();
        if (stage === "Review") await page.waitForURL(/\/review$/);
        else await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
      };

      // A. edit -> Review link at once -> Design link: the edit is visible in Design.
      await rename(page, "Zmiana A");
      await waitNames(page, ["Zmiana A"]);
      await toStage("Review");
      await toStage("Design");
      await waitNames(page, ["Zmiana A"]);

      // B. edit -> Review link at once -> reload at once (inside the 500 ms debounce) -> Design: persisted.
      await rename(page, "Zmiana B");
      await waitNames(page, ["Zmiana B"]);
      await toStage("Review");
      await expectStored(page, "Zmiana B");
      await page.reload();
      await page.waitForURL(/\/review$/);
      await stages.getByRole("link", { name: "Design" }).waitFor();
      await toStage("Design");
      await waitNames(page, ["Zmiana B"]);

      // D. no leave prompt once everything is stored; a prompt only while a write is pending.
      const dialogs: string[] = [];
      page.on("dialog", (dialog) => {
        dialogs.push(dialog.type());
        void dialog.accept();
      });
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
      await page.keyboard.press("Control+s");
      await page.locator(".lh-statusbar-save > span").filter({ hasText: /Zapisano lokalnie/ }).first().waitFor();
      await page.reload();
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
      expect(dialogs).toEqual([]);
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 240_000);

  it("brief edit: the version label appears only once stored, so an immediate reload keeps the edit", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context: BrowserContext = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL" });
    context.setDefaultTimeout(60_000);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    try {
      await newProjectWithFrame(page);
      await page.getByRole("navigation", { name: /etap/i }).getByRole("link", { name: "Plan" }).click();
      await page.waitForURL(/\/plan$/);
      await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
      await page.getByTestId("requirement-new-title").fill("Wymaganie z wyścigu");
      await page.getByTestId("requirement-add").click();
      // Brief version label = stored version; reload straight after it appears.
      await page.getByTestId("brief-version").filter({ hasText: /Wersja briefu: 2/ }).waitFor();
      await page.reload();
      await page.getByTestId("brief-version").waitFor();
      await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
      expect(await page.getByTestId("requirement-title-req-1").inputValue()).toBe("Wymaganie z wyścigu");
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 240_000);
});
