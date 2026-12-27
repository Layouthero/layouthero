/**
 * @vitest-environment node
 *
 * UX13 browser check (real headless Chromium, production build, real IndexedDB, loopback only):
 * edit A→B, save (Ctrl+S), reload, undo/redo from the durable history, two named versions,
 * compare, restore (new revision, nothing rewritten), stale second tab (no silent overwrite,
 * "Save as copy" / "Load latest") and an injected QuotaExceededError on save
 * (work retained, visible error, "Retry save" succeeds once quota frees).
 * Skips with a reason when WASM/Chromium/build are missing. Output goes to an OS temp dir,
 * or to docs/production-plan/evidence/UX13/browser with UX13_BROWSER_WRITE=1.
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
const OUT = process.env.UX13_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX13/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux13-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux13-dist-"));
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

/** Save status line (role status/alert), rendered in the status bar since Forma stage 1. */
function saveStatus(page: Page) {
  return page.locator(".lh-statusbar-save > span").first();
}

const statusSeen = new WeakMap<Page, number>();

/**
 * Wait until the header save status has shown `text` since the previous waitStatus call on this page
 * (read from the in-page status log, so short-lived states are not missed), then mark the log position.
 */
async function waitStatus(page: Page, text: RegExp): Promise<void> {
  await saveStatus(page).waitFor();
  const deadline = Date.now() + 20_000;
  let last = "";
  while (Date.now() < deadline) {
    const log = await page.evaluate(() => (window as unknown as { __lhStatusLog?: string[] }).__lhStatusLog ?? []);
    // A reload/navigation starts a fresh in-page log; then read it from the start.
    const marked = statusSeen.get(page) ?? 0;
    const from = marked > log.length ? 0 : marked;
    const hit = log.slice(from).findIndex((entry) => text.test(entry));
    if (hit >= 0) {
      statusSeen.set(page, from + hit + 1);
      return;
    }
    last = (await saveStatus(page).textContent()) ?? "";
    // The log keeps transitions only, so a status that did not change since the
    // last wait is matched by the current text.
    if (text.test(last)) {
      statusSeen.set(page, log.length);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`save status "${last}" !~ ${text}`);
}

async function renameSelected(page: Page, name: string): Promise<void> {
  await page.getByLabel("Nazwa", { exact: true }).fill(name);
}

async function saveWithKeyboard(page: Page): Promise<void> {
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
  await page.keyboard.press("Control+s");
}

async function selectLayer(page: Page, name: string): Promise<void> {
  await page.getByRole("treeitem", { name: new RegExp(`^${name},`) }).click();
}

describe("UX13 browser: save, reopen, history, restore, stale tab, quota", () => {
  it("walks the whole UX13 sequence in real Chromium with real IndexedDB", async (ctx) => {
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
    // Test-only quota switch: while window.__lhQuota is true every IndexedDB write fails like a full disk.
    await context.addInitScript(() => {
      const fail = () => {
        throw new DOMException("The current transaction exceeded its quota limitations.", "QuotaExceededError");
      };
      for (const method of ["put", "add"] as const) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function patched(this: IDBObjectStore, ...args: Parameters<typeof original>) {
          if ((window as unknown as { __lhQuota?: boolean }).__lhQuota) fail();
          return original.apply(this, args);
        } as typeof original;
      }
    });
    // Record every header save-status text, so a short-lived state (e.g. "Unsaved changes" lasts
    // only until the 500 ms autosave) is not missed by polling on a loaded machine.
    await context.addInitScript(() => {
      const w = window as unknown as { __lhStatusLog: string[] };
      w.__lhStatusLog = [];
      const record = () => {
        const text = document.querySelector(".lh-statusbar-save > span")?.textContent ?? "";
        if (text && w.__lhStatusLog[w.__lhStatusLog.length - 1] !== text) w.__lhStatusLog.push(text);
      };
      new MutationObserver(record).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const page = await context.newPage();
    const shot = (p: Page, name: string) => p.screenshot({ path: path.join(OUT, `${name}.png`) });
    try {
      // ---- 1. A → B, save, reopen -------------------------------------------------------
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("UX13 historia");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const projectUrl = page.url();
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const box = (await canvas.boundingBox())!;
      await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
      await page.mouse.move(box.x + 40, box.y + 90);
      await page.mouse.down();
      await page.mouse.move(box.x + 240, box.y + 310, { steps: 6 });
      await page.mouse.up();
      await waitNames(page, ["Ramka 1"]);
      await renameSelected(page, "Wersja A");
      await waitNames(page, ["Wersja A"]);
      await waitStatus(page, /Niezapisane zmiany/);
      await saveWithKeyboard(page); // Mod+S
      await waitStatus(page, /Zapisano lokalnie/);
      await renameSelected(page, "Wersja B");
      await waitNames(page, ["Wersja B"]);
      await waitStatus(page, /Niezapisane zmiany/);
      await shot(page, "01-unsaved");
      await saveWithKeyboard(page);
      await waitStatus(page, /Zapisano lokalnie/);
      // Local persistence only: never a cloud / sync status.
      expect(await page.locator(".lh-header").textContent()).not.toMatch(/chmur|synchroniz|cloud|sync/i);
      await shot(page, "02-saved-locally");

      await page.reload();
      await canvas.waitFor();
      await waitNames(page, ["Wersja B"]);
      await waitStatus(page, /Zapisano lokalnie/);
      await shot(page, "03-reopened");

      // ---- 2. durable undo/redo after reopen --------------------------------------------
      await canvas.focus();
      await page.keyboard.press("Control+z");
      await waitNames(page, ["Wersja A"]);
      await page.keyboard.press("Control+Shift+z");
      await waitNames(page, ["Wersja B"]);
      // Undo again and save so the redo cursor is durable too; reopen and redo survives.
      await page.keyboard.press("Control+z");
      await waitNames(page, ["Wersja A"]);
      await saveWithKeyboard(page);
      await waitStatus(page, /Zapisano lokalnie/);
      await page.reload();
      await canvas.waitFor();
      await waitNames(page, ["Wersja A"]);
      await canvas.focus();
      await page.keyboard.press("Control+Shift+z");
      await waitNames(page, ["Wersja B"]);
      await saveWithKeyboard(page);
      await waitStatus(page, /Zapisano lokalnie/);
      await shot(page, "04-redo-after-reopen");

      // ---- 3. two named versions, compare, restore --------------------------------------
      const openHistory = async () => {
        await page.getByRole("button", { name: "Historia", exact: true }).click();
        return page.getByRole("dialog");
      };
      const nameVersion = async (label: string) => {
        const dialog = await openHistory();
        await dialog.getByLabel("Nazwa punktu").fill(label);
        await dialog.getByRole("button", { name: "Nazwij bieżący punkt" }).click();
        await page.getByRole("button", { name: "Zamknij historię" }).click();
      };
      await nameVersion("Wersja-B-punkt");
      await selectLayer(page, "Wersja B");
      await renameSelected(page, "Wersja C");
      await waitNames(page, ["Wersja C"]);
      await saveWithKeyboard(page);
      await waitStatus(page, /Zapisano lokalnie/);
      await nameVersion("Wersja-C-punkt");
      const dialog = await openHistory();
      const entries = dialog.getByRole("list", { name: "Wersje" }).getByRole("button");
      const entryTexts = await entries.allTextContents();
      expect(entryTexts.some((text) => text.includes("Wersja-B-punkt"))).toBe(true);
      expect(entryTexts.some((text) => text.includes("Wersja-C-punkt"))).toBe(true);
      const revisionOf = (text: string) => Number(/Wersja (\d+)/.exec(text)![1]);
      const bEntry = entries.filter({ hasText: "Wersja-B-punkt" });
      const bRevision = revisionOf((await bEntry.first().textContent())!);
      const maxBefore = Math.max(...entryTexts.map(revisionOf));
      await bEntry.first().click();
      const comparison = dialog.getByRole("status", { name: "Porównanie wersji" });
      const diffText = (await comparison.textContent()) ?? "";
      expect(diffText.length).toBeGreaterThan(10);
      expect(diffText).toMatch(/Po przywróceniu.*Zmienią się: Wersja C → Wersja B/);
      await shot(page, "05-compare");
      await dialog.getByRole("button", { name: "Przywróć zaznaczony punkt" }).click();
      await page.getByRole("button", { name: "Zamknij historię" }).click();
      await waitNames(page, ["Wersja B"]);
      await waitStatus(page, /Niezapisane zmiany/);
      await saveWithKeyboard(page);
      await waitStatus(page, /Zapisano lokalnie/);
      const afterDialog = await openHistory();
      const afterTexts = await afterDialog.getByRole("list", { name: "Wersje" }).getByRole("button").allTextContents();
      const maxAfter = Math.max(...afterTexts.map(revisionOf));
      expect(maxAfter).toBeGreaterThan(maxBefore); // restore = NEW revision, history not rewritten
      expect(afterTexts.some((text) => text.includes("Wersja-C-punkt"))).toBe(true); // newer version still listed
      expect(afterTexts.some((text) => text.includes("Wersja-B-punkt"))).toBe(true);
      expect(revisionOf(afterTexts.find((text) => text.includes("Wersja-B-punkt"))!)).toBe(bRevision);
      await afterDialog.getByRole("button", { name: "Nazwane: 2" }).click();
      expect(await afterDialog.getByRole("list", { name: "Wersje" }).getByRole("button").count()).toBe(2);
      await shot(page, "06-restored-new-revision");
      await page.getByRole("button", { name: "Zamknij historię" }).click();

      // ---- 4. stale tab must not overwrite ----------------------------------------------
      // Tab 2 loads the same project while the durable revision is still "Wersja B"
      // (opened before tab 1 edits, so autosave in tab 1 cannot race the setup).
      const page2 = await context.newPage();
      await page2.goto(projectUrl);
      await page2.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
      await waitNames(page2, ["Wersja B"]);
      await selectLayer(page, "Wersja B");
      await renameSelected(page, "Z karty 1");
      await waitNames(page, ["Z karty 1"]);
      await saveWithKeyboard(page);
      await waitStatus(page, /Zapisano lokalnie/);
      await page2.getByRole("treeitem", { name: /^Wersja B,/ }).click();
      await renameSelected(page2, "Z karty 2");
      await waitNames(page2, ["Z karty 2"]);
      await saveWithKeyboard(page2);
      await waitStatus(page2, /Konflikt/);
      await page2.getByRole("button", { name: "Zapisz jako kopię" }).waitFor();
      await waitNames(page2, ["Z karty 2"]); // local work retained
      await shot(page2, "07-stale-tab-conflict");
      // Newer revision is intact for anyone who reloads.
      const page3 = await context.newPage();
      await page3.goto(projectUrl);
      await waitNames(page3, ["Z karty 1"]);
      await page3.close();
      // Recovery 1: keep mine as a copy.
      await page2.getByRole("button", { name: "Zapisz jako kopię" }).click();
      await page2.getByText(/Zapisano lokalne zmiany jako osobną kopię projektu/).waitFor();
      await shot(page2, "08-saved-as-copy");
      await page2.getByRole("button", { name: "Otwórz kopię" }).click();
      await page2.waitForURL((url) => !projectUrl.includes(url.pathname));
      await waitNames(page2, ["Z karty 2"]);
      // Recovery 2: load newest in the original project (second stale tab).
      await page2.goto(projectUrl);
      await waitNames(page2, ["Z karty 1"]);
      await page2.close();

      // ---- 5. quota failure + retry ------------------------------------------------------
      await selectLayer(page, "Z karty 1");
      await renameSelected(page, "Po limicie");
      await waitNames(page, ["Po limicie"]);
      await page.evaluate(() => {
        (window as unknown as { __lhQuota?: boolean }).__lhQuota = true;
      });
      await saveWithKeyboard(page);
      await waitStatus(page, /Brak miejsca/);
      await page.getByRole("button", { name: "Ponów zapis" }).waitFor();
      await waitNames(page, ["Po limicie"]); // work retained
      await shot(page, "09-quota-error");
      await page.evaluate(() => {
        (window as unknown as { __lhQuota?: boolean }).__lhQuota = false;
      });
      await page.getByRole("button", { name: "Ponów zapis" }).click();
      await waitStatus(page, /Zapisano lokalnie/);
      await page.reload();
      await canvas.waitFor();
      await waitNames(page, ["Po limicie"]);
      await shot(page, "10-after-quota-retry-reload");
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 600_000);
});
