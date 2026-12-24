/**
 * @vitest-environment node
 *
 * Batch H item 2 browser check (real headless Chromium, production build, loopback only): the quota
 * and conflict ACTIONS are offered by the global status bar on Plan, Explore, Review and Deliver, not
 * only on Design. A real IndexedDB write is made to fail with QuotaExceededError (init script), a real
 * second tab commits first for the conflict. Nothing is written to the repository.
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "h2-actions-dist-"));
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


const STAGES = ["plan", "explore", "review", "deliver"] as const;
const QUOTA_TEXT = /Brak miejsca w magazynie lokalnym/;

async function openContext(theme: "light" | "dark" = "light") {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pl-PL", colorScheme: theme, acceptDownloads: true });
  context.setDefaultTimeout(60_000);
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
      if ((window as unknown as { __lhQuota?: boolean }).__lhQuota) throw new DOMException("quota", "QuotaExceededError");
      return original.apply(this, args);
    };
  });
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

async function newProject(page: import("playwright").Page, name: string): Promise<string> {
  await importKit(page, base, "kit-saas", name);
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

async function editLayer(page: import("playwright").Page) {
  const hide = page.getByRole("tree").getByRole("button", { name: /^Ukryj/ }).first();
  await hide.waitFor();
  await hide.click();
  // Autosave fires 500 ms after an edit. On a loaded machine it can persist (or reject) the edit before
  // this explicit save is clicked; the button is then disabled because the session is saving, clean or in
  // conflict, and the caller's own wait (saved text / conflict alert) observes the outcome. Any other
  // reason it stays unclickable is a real failure.
  const save = page.getByRole("button", { name: "Zapisz", exact: true });
  try {
    await save.click({ timeout: 3_000 });
  } catch (error) {
    const reason = (await save.isDisabled()) ? ((await save.getAttribute("title")) ?? "") : "";
    if (!/Trwa zapisywanie zmian|Brak niezapisanych zmian|Inna karta zapisała ten projekt/.test(reason)) throw error;
  }
}

describe("H2 browser: quota and conflict actions on every project route", () => {
  it("quota: retry and recovery copy work from Plan, Explore, Review and Deliver", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await openContext();
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    try {
      const projectId = await newProject(page, "H2 limit");
      await page.evaluate(() => ((window as unknown as { __lhQuota?: boolean }).__lhQuota = true));
      await editLayer(page);
      const bar = page.getByTestId("status-bar");
      await bar.getByRole("alert").waitFor();
      expect(await bar.getByRole("alert").innerText()).toMatch(QUOTA_TEXT);
      for (const stage of STAGES) {
        await page.locator(`a[href="/p/${projectId}/${stage}"]`).first().click();
        await page.waitForURL(new RegExp(`/p/${projectId}/${stage}$`));
        const recovery = page.getByTestId("storage-recovery");
        await recovery.waitFor();
        expect(await bar.getByRole("alert").innerText()).toMatch(QUOTA_TEXT);
        // Recovery copy: a real download with the unsaved document.
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          recovery.getByRole("button", { name: "Pobierz kopię odzyskiwania" }).click(),
        ]);
        expect(download.suggestedFilename()).toBe(`layouthero-recovery-${projectId}.json`);
        const saved = fs.readFileSync((await download.path())!, "utf8");
        expect(saved).toContain("H2 limit");
        // A retry while the quota is still exhausted fails again and keeps the actions.
        await recovery.getByRole("button", { name: "Ponów zapis" }).click();
        await bar.getByRole("alert").waitFor();
        await page.getByTestId("storage-recovery").waitFor();
      }
      // Space freed: retry from the last route (Deliver) saves for real.
      await page.evaluate(() => ((window as unknown as { __lhQuota?: boolean }).__lhQuota = false));
      await page.getByTestId("storage-recovery").getByRole("button", { name: "Ponów zapis" }).click();
      await page.getByTestId("storage-recovery").waitFor({ state: "detached" });
      await bar.getByText(/Zapisano lokalnie/).waitFor();
      await page.reload();
      await page.goto(`${base}/p/${projectId}/design/overview`);
      const hidden = page.getByRole("tree").getByRole("button", { name: /^Pokaż/ });
      await hidden.first().waitFor();
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 300_000);

  it("conflict: save as copy and load latest are offered on Plan, Explore, Review and Deliver", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    for (const stage of STAGES) {
      const context = await openContext();
      const page = await context.newPage();
      try {
        const projectId = await newProject(page, `H2 konflikt ${stage}`);
        // A second tab commits first.
        const other = await context.newPage();
        await other.goto(`${base}/p/${projectId}/design/overview`);
        await editLayer(other);
        await other.getByTestId("status-bar").getByText(/Zapisano lokalnie/).waitFor();
        // This tab still has the old base: its save conflicts.
        await editLayer(page);
        const bar = page.getByTestId("status-bar");
        await bar.getByRole("alert").waitFor();
        await page.locator(`a[href="/p/${projectId}/${stage}"]`).first().click();
        await page.waitForURL(new RegExp(`/p/${projectId}/${stage}$`));
        const recovery = page.getByTestId("storage-recovery");
        await recovery.waitFor();
        await recovery.getByRole("button", { name: "Wczytaj najnowszą" }).waitFor();
        await recovery.getByRole("button", { name: "Zapisz jako kopię" }).click();
        await recovery.getByText(/Zapisano lokalne zmiany jako osobną kopię/).waitFor();
        await page.goto(`${base}/projects`);
        await page.getByText(/H2 konflikt/).first().waitFor();
        expect(await page.getByText(/H2 konflikt/).count()).toBeGreaterThanOrEqual(2);
      } finally {
        await context.close();
      }
    }
    expect(externalRequests).toBe(0);
  }, 600_000);
});
