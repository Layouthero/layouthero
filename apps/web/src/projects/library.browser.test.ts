/**
 * @vitest-environment node
 *
 * UX03 project library, production build in real headless Chromium with real IndexedDB (loopback only):
 * create two projects, star one, create a folder and drag the other into it (real HTML5 drag),
 * reload and find everything persisted, search by name with the query in the URL, check "Ostatnie"
 * follows opening a project, and confirm that a .lhproj export and a recovery export carry no
 * folder, star or last-opened data. Screenshots only with UX03_WRITE=1.
 *
 * Skips with a reason when the WASM artifact, the production build or Chromium is unavailable.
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
import { unpackArchiveBytes } from "@layouthero/core";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const evidenceDir = path.join(repoDir, "docs/production-plan/evidence/UX03-LIBRARY");
const WRITE = process.env.UX03_WRITE === "1";
// Z8 screenshots land in the evidence folder only with Z8_WRITE=1, else in the OS temp dir.
const Z8_WRITE = process.env.Z8_WRITE === "1";
const z8Dir = Z8_WRITE ? path.join(repoDir, "docs/production-plan/evidence/Z8-ROWS") : os.tmpdir();

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";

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
    skipReason = `missing ${path.relative(repoDir, wasmPath)} (cargo build --release -p lh-adapter --target wasm32-unknown-unknown)`;
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux03-dist-"));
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

async function createProject(page: Page, name: string): Promise<void> {
  await page.goto(`${base}/projects/new`);
  await page.getByLabel(/Nazwa projektu/i).fill(name);
  await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
}

const card = (page: Page, title: string) => page.getByTestId("project-card").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Panel boczny projektów" });
/** lastOpenedAt of a project, read straight from the app's IndexedDB. */
const lastOpenedAt = (page: Page, projectId: string): Promise<string | null> =>
  page.evaluate(
    (id) =>
      new Promise<string | null>((resolve, reject) => {
        const open = indexedDB.open("layouthero-checkpoints");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction("projectMeta", "readonly").objectStore("projectMeta").get(id);
          get.onsuccess = () => {
            db.close();
            resolve((get.result as { lastOpenedAt?: string } | undefined)?.lastOpenedAt ?? null);
          };
          get.onerror = () => reject(get.error);
        };
      }),
    projectId,
  );
const visibleTitles = (page: Page) => page.getByTestId("project-title").allInnerTexts();

describe("UX03 project library (browser)", () => {
  it("stars, folders with a real drag, persistence, search, recents and app-local exports", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", acceptDownloads: true });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    try {
      await createProject(page, "Alfa");
      await createProject(page, "Beta");
      await page.goto(`${base}/projects`);
      await card(page, "Alfa").waitFor();
      await card(page, "Beta").waitFor();
      const alfaId = (await card(page, "Alfa").getAttribute("data-project-id"))!;
      const betaId = (await card(page, "Beta").getAttribute("data-project-id"))!;

      // Star Alfa.
      const star = card(page, "Alfa").getByTestId("project-star");
      await star.click();
      await expect.poll(() => star.getAttribute("aria-pressed")).toBe("true");
      await expect.poll(() => sidebar(page).getByTestId("library-starred").innerText()).toContain("1");

      // Create a folder inline, then drag Beta onto it.
      await sidebar(page).getByTestId("folder-new").click();
      await sidebar(page).getByTestId("folder-name-input").fill("Klienci");
      await sidebar(page).getByTestId("folder-name-input").press("Enter");
      const folderItem = sidebar(page).getByTestId("folder-item").filter({ hasText: "Klienci" });
      await folderItem.waitFor();
      await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("folder-link");
      const folderId = (await folderItem.getAttribute("data-folder-id"))!;
      await card(page, "Beta").dragTo(folderItem);
      await expect.poll(() => card(page, "Beta").getByTestId("project-folder").innerText()).toContain("Klienci");
      await expect.poll(() => folderItem.getByTestId("folder-link").innerText()).toContain("1");
      if (WRITE) {
        fs.mkdirSync(evidenceDir, { recursive: true });
        await page.screenshot({ path: path.join(evidenceDir, "projects-1440.png") });
      }

      // Reload: everything is still there.
      await page.reload();
      await card(page, "Alfa").waitFor();
      expect(await card(page, "Alfa").getByTestId("project-star").getAttribute("aria-pressed")).toBe("true");
      expect(await card(page, "Beta").getByTestId("project-star").getAttribute("aria-pressed")).toBe("false");
      expect(await card(page, "Beta").getByTestId("project-folder").innerText()).toContain("Klienci");
      expect(await sidebar(page).getByTestId("folder-link").innerText()).toContain("1");

      // A folder view is linkable.
      await page.goto(`${base}/projects?view=${encodeURIComponent(`folder:${folderId}`)}`);
      await card(page, "Beta").waitFor();
      expect(await visibleTitles(page)).toEqual(["Beta"]);
      await page.goto(`${base}/projects?view=starred`);
      await card(page, "Alfa").waitFor();
      expect(await visibleTitles(page)).toEqual(["Alfa"]);

      // Search: one box, filters all projects by name, the query lives in the URL, "/" focuses it.
      await page.goto(`${base}/projects`);
      await card(page, "Alfa").waitFor();
      await page.locator("body").click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("/");
      await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("projects-search");
      await page.keyboard.type("alf");
      await expect.poll(() => visibleTitles(page)).toEqual(["Alfa"]);
      expect(new URL(page.url()).searchParams.get("q")).toBe("alf");
      await page.reload();
      await card(page, "Alfa").waitFor();
      expect(await page.getByTestId("projects-search").inputValue()).toBe("alf");
      expect(await visibleTitles(page)).toEqual(["Alfa"]);

      // "Ostatnie" follows opening: Alfa was opened last, so it leads.
      // Opening is recorded once the project is loaded, so wait for the stage to render before leaving.
      const betaBefore = await lastOpenedAt(page, betaId);
      await page.goto(`${base}/p/${encodeURIComponent(betaId)}/plan`);
      await page.locator(".lh-plan").waitFor();
      await expect.poll(() => lastOpenedAt(page, betaId)).not.toBe(betaBefore);
      const alfaBefore = await lastOpenedAt(page, alfaId);
      await page.goto(`${base}/p/${encodeURIComponent(alfaId)}/plan`);
      await page.locator(".lh-plan").waitFor();
      await expect.poll(() => lastOpenedAt(page, alfaId)).not.toBe(alfaBefore);
      await expect
        .poll(async () => {
          await page.goto(`${base}/projects?view=recent`);
          await page.getByTestId("project-card").first().waitFor();
          return visibleTitles(page);
        }, { timeout: 20_000 })
        .toEqual(["Alfa", "Beta"]);

      // Exports are app-local: neither a .lhproj nor a recovery copy carries folder, star or opened time.
      await page.goto(`${base}/p/${encodeURIComponent(betaId)}/deliver`);
      const row = page.getByTestId("export-file-lhproj");
      await row.waitFor();
      const [archiveDownload] = await Promise.all([page.waitForEvent("download"), row.getByRole("button").click()]);
      const unpacked = await unpackArchiveBytes(new Uint8Array(fs.readFileSync((await archiveDownload.path())!)));
      expect(unpacked.errors).toEqual([]);
      const archiveText = JSON.stringify(unpacked.archive);
      for (const word of ["starred", "folderId", "lastOpenedAt", "Klienci", folderId]) expect(archiveText, word).not.toContain(word);

      await page.goto(`${base}/projects`);
      await card(page, "Beta").waitFor();
      await card(page, "Beta").getByTestId("project-menu-button").click();
      const [recoveryDownload] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-recovery-button").click()]);
      const recoveryText = fs.readFileSync((await recoveryDownload.path())!, "utf8");
      for (const word of ["starred", "folderId", "lastOpenedAt", "Klienci", folderId]) expect(recoveryText, word).not.toContain(word);

      // Narrow screen: the same sections sit in the drawer.
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await sidebar(page).isVisible()).toBe(false);
      await page.getByRole("button", { name: "Otwórz menu" }).click();
      const drawer = page.getByRole("dialog");
      await drawer.getByRole("link", { name: /^Klienci/ }).waitFor();
      await drawer.getByRole("link", { name: /^Ulubione/ }).waitFor();
      if (WRITE) await page.screenshot({ path: path.join(evidenceDir, "projects-390-drawer.png") });
      await drawer.getByRole("link", { name: /^Klienci/ }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await expect.poll(() => visibleTitles(page)).toEqual(["Beta"]);
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
  }, 300_000);
  it("Z8: /projects/new has header and library sidebar; the row layout drags onto a folder and survives a reload", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL" });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    const row = (title: string) => page.getByTestId("project-row").filter({ has: page.getByTestId("project-title").filter({ hasText: new RegExp(`^${title}$`) }) });
    try {
      await createProject(page, "Alfa");
      await createProject(page, "Beta");

      // /projects/new sits in the regular shell (owner decision 2026-12-21).
      await page.goto(`${base}/projects/new`);
      await page.getByRole("heading", { level: 1, name: "Nowy projekt" }).waitFor();
      expect(await page.getByRole("banner").count()).toBe(1);
      expect(await page.getByRole("heading", { level: 1 }).count()).toBe(1);
      await sidebar(page).getByTestId("library-recent").waitFor();
      await sidebar(page).getByTestId("library-starred").waitFor();
      await page.screenshot({ path: path.join(z8Dir, "z8-projects-new-1440.png") });
      await sidebar(page).getByTestId("library-starred").click();
      await page.waitForURL(/\/projects\?view=starred$/);

      // Rows: toggle, URL, drag to a folder, reload.
      await page.goto(`${base}/projects`);
      await card(page, "Beta").waitFor();
      await sidebar(page).getByTestId("folder-new").click();
      await sidebar(page).getByTestId("folder-name-input").fill("Klienci");
      await sidebar(page).getByTestId("folder-name-input").press("Enter");
      const folderItem = sidebar(page).getByTestId("folder-item").filter({ hasText: "Klienci" });
      await folderItem.waitFor();
      await page.getByTestId("projects-layout-rows").click();
      await page.waitForURL(/\/projects\?layout=rows$/);
      await row("Beta").waitFor();
      expect(await page.getByRole("table", { name: "Lista projektów" }).count()).toBe(1);
      await row("Beta").dragTo(folderItem);
      await expect.poll(() => row("Beta").getByTestId("project-folder").innerText()).toContain("Klienci");
      await page.screenshot({ path: path.join(z8Dir, "z8-projects-rows-1440.png") });

      await page.reload();
      await row("Beta").waitFor();
      expect(new URL(page.url()).searchParams.get("layout")).toBe("rows");
      expect(await page.getByTestId("project-card").count()).toBe(0);
      expect(await row("Beta").getByTestId("project-folder").innerText()).toContain("Klienci");
      expect(await folderItem.getByTestId("folder-link").innerText()).toContain("1");

      await page.getByTestId("projects-layout-tiles").click();
      await card(page, "Beta").waitFor();
      expect(new URL(page.url()).searchParams.has("layout")).toBe(false);
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
  }, 300_000);
  it("upgrades a real version 7 database in Chromium: every project gets its row, ordered by old last-visit data", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL" });
    const page = await context.newPage();
    try {
      // Same-origin blank page first, so the fixture is written into the app's own IndexedDB and localStorage.
      await page.goto(`${base}/product`);
      const visited = Date.UTC(2026, 10, 20, 9, 0, 0);
      await page.evaluate(
        async ({ visitedAt }) => {
          await new Promise<void>((resolve, reject) => {
            const open = indexedDB.open("layouthero-checkpoints", 7);
            open.onupgradeneeded = () => {
              const db = open.result;
              const projects = db.createObjectStore("projects", { keyPath: "projectId" });
              projects.createIndex("updatedAt", "updatedAt", { unique: false });
              const checkpoints = db.createObjectStore("checkpoints", { keyPath: "checkpointKey" });
              checkpoints.createIndex("projectId", "projectId", { unique: false });
              const assets = db.createObjectStore("assets", { keyPath: "assetKey" });
              assets.createIndex("projectId", "projectId", { unique: false });
              for (const [name, keyPath] of [["history", "historyKey"], ["journal", "journalKey"], ["trash", "projectId"], ["assetBlobs", "sha256"], ["assetRefs", "sha256"], ["briefs", "projectId"]] as const) {
                db.createObjectStore(name, { keyPath });
              }
            };
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const tx = db.transaction("projects", "readwrite");
              const rows: Array<[string, string, string]> = [
                ["11111111-1111-4111-8111-111111111111", "Stary jeden", "2026-11-01T10:00:00.000Z"],
                ["22222222-2222-4222-8222-222222222222", "Stary dwa", "2026-11-02T10:00:00.000Z"],
              ];
              for (const [projectId, title, updatedAt] of rows) {
                tx.objectStore("projects").put({
                  schemaVersion: 1, projectId, documentId: `doc-${projectId}`, title,
                  formatVersion: 1, storageRevision: 1, documentRevision: 1,
                  documentJson: "{}", writerTabId: "tab-v7", createdAt: updatedAt, updatedAt,
                });
              }
              tx.oncomplete = () => { db.close(); resolve(); };
              tx.onerror = () => reject(tx.error);
            };
          });
          localStorage.setItem(
            "layouthero:last-context-v1",
            JSON.stringify({ "11111111-1111-4111-8111-111111111111": { stage: "design", updatedAt: visitedAt } }),
          );
        },
        { visitedAt: visited },
      );
      await page.goto(`${base}/projects?view=recent`);
      await page.getByTestId("project-card").first().waitFor();
      // "Stary jeden" was visited (Nov 20) after "Stary dwa" was last updated (Nov 2): it leads.
      expect(await visibleTitles(page)).toEqual(["Stary jeden", "Stary dwa"]);
      const rows = await page.evaluate(
        () =>
          new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
            const open = indexedDB.open("layouthero-checkpoints");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const get = db.transaction("projectMeta", "readonly").objectStore("projectMeta").getAll();
              get.onsuccess = () => { db.close(); resolve(get.result as Array<Record<string, unknown>>); };
              get.onerror = () => reject(get.error);
            };
          }),
      );
      expect(rows.map((row) => row.projectId).sort()).toEqual(["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]);
      for (const row of rows) {
        expect(row).toMatchObject({ starred: false, folderId: null });
      }
      expect(rows.find((row) => row.projectId === "11111111-1111-4111-8111-111111111111")?.lastOpenedAt).toBe(new Date(visited).toISOString());
      expect(rows.find((row) => row.projectId === "22222222-2222-4222-8222-222222222222")?.lastOpenedAt).toBe("2026-11-02T10:00:00.000Z");
    } finally {
      await context.close();
    }
  }, 120_000);
});
