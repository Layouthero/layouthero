/**
 * @vitest-environment node
 *
 * Forma stage 3 browser check (real headless Chromium, production build, real IndexedDB, loopback only):
 * the storage notice's "Export .lhproj" is clicked for real, the download is caught and unpacked with
 * unpackArchiveBytes. The document is present; brief.json is present once the project has a brief.
 * Also: on Design at 1440 px the notice does not overlap the inspector, and it collapses to the
 * status bar indicator after 8 s, which re-opens it. Skips with a reason when WASM/Chromium/build are missing.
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
import { unpackArchiveBytes } from "@layouthero/core";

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "forma3-dist-"));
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

async function newContext(): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", acceptDownloads: true });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

/** Make the notice visible (expanded on first open, otherwise through the status bar indicator). */
async function ensureNoticeOpen(page: Page) {
  const notice = page.getByTestId("storage-warning");
  if (!(await notice.isVisible())) await page.getByTestId("storage-indicator").click();
  await notice.waitFor();
  return notice;
}

async function clickNoticeExport(page: Page): Promise<Uint8Array> {
  const notice = await ensureNoticeOpen(page);
  const [download] = await Promise.all([page.waitForEvent("download"), notice.getByTestId("storage-export-lhproj").click()]);
  return new Uint8Array(fs.readFileSync(await download.path()));
}

async function readArchive(bytes: Uint8Array) {
  const unpacked = await unpackArchiveBytes(bytes);
  if (!unpacked.ok || !unpacked.archive) throw new Error(unpacked.errors.join("; "));
  return unpacked;
}

describe("Forma stage 3 browser: storage notice", () => {
  it("exports a real .lhproj from the notice, with the brief when the project has one, and never covers the inspector", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("Forma 3 eksport z powiadomienia");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();

      // Expanded on first open, inline above the status bar: no overlap with the inspector.
      const notice = page.getByTestId("storage-warning");
      await notice.waitFor();
      const inspector = page.locator('aside[data-panel="inspector"]');
      await inspector.waitFor();
      const main = (await page.locator("#main").boundingBox())!;
      const noticeBox = (await notice.boundingBox())!;
      const inspectorBox = (await inspector.boundingBox())!;
      // The inspector is clipped by the scrolling main area: compare with its visible part.
      const visible = {
        top: Math.max(inspectorBox.y, main.y),
        bottom: Math.min(inspectorBox.y + inspectorBox.height, main.y + main.height),
        left: inspectorBox.x,
        right: inspectorBox.x + inspectorBox.width,
      };
      const overlaps = noticeBox.x < visible.right && noticeBox.x + noticeBox.width > visible.left &&
        noticeBox.y < visible.bottom && noticeBox.y + noticeBox.height > visible.top;
      expect(noticeBox.y).toBeGreaterThanOrEqual(main.y + main.height - 1);
      expect(overlaps).toBe(false);

      // Project without a brief: document present, no brief.json.
      const first = await readArchive(await clickNoticeExport(page));
      expect(first.archive!.document).toBeTruthy();
      expect(first.archive!.manifest.document).toBeTruthy();
      expect(first.archive!.brief).toBeUndefined();

      // The notice stays open while hovered or focused; leave it, then it collapses after 8 s.
      await page.mouse.move(700, 300);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      // After 8 s the notice collapses into the status bar indicator, which re-opens it.
      await notice.waitFor({ state: "hidden", timeout: 15_000 });
      await page.getByTestId("storage-indicator").waitFor();
      await page.getByTestId("storage-indicator").click();
      await notice.waitFor();

      // Add a brief in Plan, then export from the notice again.
      await page.getByRole("navigation", { name: "Etapy pracy" }).getByRole("link", { name: /Plan/ }).click();
      await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
      await page.getByTestId("brief-empty").waitFor();
      await page.getByTestId("audience-new-name").fill("Freelancerzy");
      await page.getByTestId("audience-add").click();
      await page.getByTestId("audience-name-aud-1").waitFor();
      const second = await readArchive(await clickNoticeExport(page));
      expect(second.archive!.document).toBeTruthy();
      expect(second.archive!.manifest.brief).toMatchObject({ entry: "brief.json", schema: "layouthero-brief-v1" });
      const brief = second.archive!.brief as { audience: Array<{ name: string }> };
      expect(brief.audience[0]!.name).toBe("Freelancerzy");
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 180_000);
});
