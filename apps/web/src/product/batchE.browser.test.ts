/**
 * @vitest-environment node
 *
 * Batch E browser check (D38 layer tree, D42 additive marquee, D36 import landing).
 * Same harness as ux05.browser.test.ts; UX05 browser check (real headless Chromium, production build, loopback only):
 * create a frame and two rectangles by drawing, marquee-select all three, group with Ctrl+G,
 * drag one rectangle onto the frame row in the layer tree with the real mouse, reload from
 * IndexedDB and verify the tree. Skips with a reason when WASM/Chromium/build are missing.
 * Output goes to an OS temp dir, or to docs/production-plan/evidence/batch-e/browser with
 * BATCH_E_BROWSER_WRITE=1. It never touches the GO14 evidence.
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
const OUT = process.env.BATCH_E_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/batch-e/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "batche-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "batche-dist-"));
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


async function treeNames(page: Page): Promise<string[]> {
  return page.getByRole("treeitem").evaluateAll((items) =>
    items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!),
  );
}

async function waitNames(page: Page, expected: string[]): Promise<void> {
  const deadline = Date.now() + 20_000;
  let last: string[] = [];
  while (Date.now() < deadline) {
    last = await treeNames(page);
    if (JSON.stringify(last) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`tree ${JSON.stringify(last)} != ${JSON.stringify(expected)}`);
}

const selectedNames = (page: Page) =>
  page.locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) =>
    items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!),
  );

async function newContextPage(): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 1200 }, locale: "pl-PL" });
  context.setDefaultTimeout(120_000);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return { page: await context.newPage(), close: () => context.close() };
}

describe("Batch E browser: layer tree actions, additive marquee, import landing", () => {
  it("D38/D42: Ctrl/Shift select in the tree, context menu, F2 rename, Ctrl+D, Delete, Shift+drag marquee, reload", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const { page, close } = await newContextPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("Batch E drzewo");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const box = (await canvas.boundingBox())!;
      const draw = async (tool: string, x0: number, y0: number, x1: number, y1: number) => {
        await page.getByRole("button", { name: tool, exact: true }).click();
        await page.mouse.move(box.x + x0, box.y + y0);
        await page.mouse.down();
        await page.mouse.move(box.x + x1, box.y + y1, { steps: 6 });
        await page.mouse.up();
      };
      // Below the bars that float over the canvas; the list begins with the layer on top.
      await draw("Prostokąt (R)", 40, 140, 120, 200);
      await draw("Prostokąt (R)", 240, 140, 320, 200);
      await draw("Prostokąt (R)", 440, 140, 520, 200);
      await waitNames(page, ["Prostokąt 3", "Prostokąt 2", "Prostokąt 1"]);

      // Tree: click, Ctrl+click toggle, Shift+click range.
      const item = (name: string) => page.getByRole("treeitem", { name: new RegExp(`^${name},`) });
      await item("Prostokąt 1").click();
      await item("Prostokąt 3").click({ modifiers: ["ControlOrMeta"] });
      expect(await selectedNames(page)).toEqual(["Prostokąt 3", "Prostokąt 1"]);
      await item("Prostokąt 1").click();
      await item("Prostokąt 3").click({ modifiers: ["Shift"] });
      expect(await selectedNames(page)).toEqual(["Prostokąt 3", "Prostokąt 2", "Prostokąt 1"]);
      expect(await page.getByRole("tree").getAttribute("aria-multiselectable")).toBe("true");

      // Context menu: right click, keyboard operable, Esc returns focus to the tree.
      // Right click inside the 3-row selection targets all three (no single-row Rename); on a lone row it does.
      await item("Prostokąt 2").click({ button: "right" });
      await page.getByRole("menu").waitFor();
      expect(await page.getByRole("menuitem", { name: /^Zmień nazwę/ }).count()).toBe(0);
      await page.keyboard.press("Escape");
      await item("Prostokąt 2").click();
      await item("Prostokąt 2").click({ button: "right" });
      const menu = page.getByRole("menu");
      await menu.waitFor();
      expect(await menu.getByRole("menuitem").allInnerTexts().then((all) => all.map((t) => t.split("\n")[0]))).toEqual(
        expect.arrayContaining(["Zmień nazwę", "Duplikuj", "Ukryj", "Zablokuj", "Usuń"]),
      );
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("tree");

      // F2 renames inline; Enter commits.
      await item("Prostokąt 2").click();
      await page.keyboard.press("F2");
      const input = page.locator(".lh-layer-rename-input");
      await input.waitFor();
      await input.fill("Przycisk");
      await page.keyboard.press("Enter");
      await waitNames(page, ["Prostokąt 3", "Przycisk", "Prostokąt 1"]);

      // Ctrl+D duplicates, right above the original (P1-B-08); Delete removes the copy and keeps focus in the tree.
      await page.getByRole("tree").focus();
      await item("Przycisk").click();
      await page.getByRole("tree").focus();
      await page.keyboard.press("ControlOrMeta+d");
      await waitNames(page, ["Prostokąt 3", "Przycisk", "Przycisk", "Prostokąt 1"]);
      await page.keyboard.press("Delete");
      await waitNames(page, ["Prostokąt 3", "Przycisk", "Prostokąt 1"]);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("tree");

      // D42: Shift+drag on empty canvas adds the boxed layer to the current selection.
      await page.getByRole("button", { name: "Wybierz (V)" }).click();
      // The camera auto-fits to the page content after every edit until the user moves it, and the canvas
      // height changes while the status strip settles. Screen positions measured while drawing are
      // therefore stale: wait for camera and canvas box to stop changing, then derive where "Prostokąt 3"
      // really is from its world rectangle (the canvas selection summary) and the live camera.
      // The storage notice under the canvas closes by itself after 8 s and the page is fitted again to the taller canvas,
      // so it has to be gone first: on a slow machine it went away between the measurement and the drag.
      await page.getByTestId("storage-warning").waitFor({ state: "hidden" });
      await item("Prostokąt 3").click();
      const readSummary = () => canvas.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")!.split(" ")[0]!)?.textContent ?? "");
      await expect.poll(readSummary, { timeout: 30_000 }).toContain("Prostokąt 3 (prostokąt)");
      const summary = await readSummary();
      const world = /x (-?[\d.]+), y (-?[\d.]+), ([\d.]+) na ([\d.]+)/.exec(summary);
      expect(world, `selection summary: ${summary}`).not.toBeNull();
      const [wx, wy, ww, wh] = world!.slice(1).map(Number) as [number, number, number, number];
      const viewState = async () => {
        const [cx, cy, zoom] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        return { cx, cy, zoom, box: (await canvas.boundingBox())! };
      };
      let live = await viewState();
      for (let stableReads = 0; stableReads < 4; ) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        const next = await viewState();
        stableReads = JSON.stringify(next) === JSON.stringify(live) ? stableReads + 1 : 0;
        live = next;
      }
      const toScreen = (x: number, y: number) => ({ x: live.box.x + (x - live.cx) * live.zoom, y: live.box.y + (y - live.cy) * live.zoom });
      const topLeft = toScreen(wx, wy);
      const bottomRight = toScreen(wx + ww, wy + wh);
      await item("Prostokąt 1").click();
      // Start on empty canvas just outside the bottom-right corner of Prostokąt 3 and end at its centre.
      // (Its drawn size depends on how far the camera had moved when it was drawn, so do not assume a minimum height.)
      await page.keyboard.down("Shift");
      await page.mouse.move(bottomRight.x + 20, bottomRight.y + 20);
      await page.mouse.down();
      await page.mouse.move((topLeft.x + bottomRight.x) / 2, (topLeft.y + bottomRight.y) / 2, { steps: 8 });
      await page.mouse.up();
      await page.keyboard.up("Shift");
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && (await selectedNames(page)).length !== 2) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(await selectedNames(page)).toEqual(["Prostokąt 3", "Prostokąt 1"]);
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, "d38-d42-tree-and-marquee.png") });

      // Persist + reload keeps rename and structure.
      await new Promise((resolve) => setTimeout(resolve, 800));
      const saved = Date.now() + 20_000;
      while (Date.now() < saved && !/Zapisano lokalnie/.test((await page.locator("body").textContent()) ?? "")) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await page.reload();
      await canvas.waitFor();
      await waitNames(page, ["Prostokąt 3", "Przycisk", "Prostokąt 1"]);
      expect(externalRequests).toBe(0);
    } finally {
      await close();
    }
  }, 300_000);
  it("D36: Home .lhproj import opens Design; an older archive shows the Polish report first", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const fixtures = path.join(repoDir, "packages/core/src/__fixtures__");
    const file = (name: string) => ({
      name,
      mimeType: "application/octet-stream",
      buffer: fs.readFileSync(path.join(fixtures, name)),
    });
    const { page, close } = await newContextPage();
    try {
      await page.goto(`${base}/projects`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.getByLabel("Plik archiwum .lhproj").setInputFiles(file("archive-v1-doc-v1.lhproj"));
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();

      await page.goto(`${base}/projects`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.getByLabel("Plik archiwum .lhproj").setInputFiles(file("archive-v0-doc-v0.lhproj"));
      const report = page.getByTestId("import-report");
      await report.waitFor();
      expect(page.url()).toMatch(/\/projects$/);
      expect(await report.innerText()).toContain("starszym formacie");
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, "d36-import-report.png") });
      await report.getByRole("button", { name: "Otwórz w Design" }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
      expect(externalRequests).toBe(0);
    } finally {
      await close();
    }
  }, 300_000);
});
