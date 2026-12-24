/**
 * @vitest-environment node
 *
 * B1-MOCKS browser check (real headless Chromium, production build, loopback only): a new
 * project has an empty brief on Plan (add a requirement works), Explore states that no AI
 * provider is configured (no fake direction cards) and the Deliver community cards say the
 * online service is unavailable. Screenshots (1440 wide, light + dark) go to an OS temp dir,
 * or to docs/production-plan/evidence/B1-MOCKS with B1_BROWSER_WRITE=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.B1_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/B1-MOCKS")
  : fs.mkdtempSync(path.join(os.tmpdir(), "b1-browser-"));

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
  if (process.env.B1_DEV_URL) {
    base = process.env.B1_DEV_URL;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "b1-dist-"));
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


describe("B1-MOCKS browser: honest Plan, Explore and community cards", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`empty Plan, no-provider Explore and unavailable community cards (${theme})`, async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
      }
      const context = await browser!.newContext({
        viewport: { width: 1440, height: 900 },
        locale: "pl-PL",
        colorScheme: theme,
      });
      context.setDefaultTimeout(30_000);
      await context.route("**/*", (route) => {
        const host = new URL(route.request().url()).hostname;
        if (host === "127.0.0.1" || host === "localhost") return route.continue();
        externalRequests += 1;
        return route.abort();
      });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(String(e)));
      try {
        await page.goto(`${base}/projects/new`);
        await page.getByLabel(/Nazwa projektu/i).fill("B1 pusty brief");
        await page.getByTestId("starter-option-blank").click();
        await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
        await page.waitForURL(/\/p\/([^/]+)\/design\/[^/]+/);
        const projectId = /\/p\/([^/]+)\//.exec(page.url())![1]!;

        await page.goto(`${base}/p/${projectId}/plan`);
        await page.getByTestId("plan-mode-edit").click(); // Plan opens on Podgląd
        await page.getByTestId("brief-empty").waitFor();
        expect(await page.getByTestId("brief-starter-notice").count()).toBe(0);
        expect(await page.locator("body").innerText()).not.toContain("apps/web/src/routes");
        await page.screenshot({ path: path.join(OUT, `plan-empty-${theme}.png`) });
        await page.getByTestId("requirement-new-title").fill("Eksport PDF");
        await page.getByTestId("requirement-add").click();
        await page.getByTestId("requirement-title-req-1").waitFor();
        expect(await page.getByTestId("brief-empty").count()).toBe(0);

        await page.goto(`${base}/p/${projectId}/explore`);
        await page.getByTestId("explore-no-provider").waitFor();
        expect(await page.locator(".lh-direction-card").count()).toBe(0);
        await page.screenshot({ path: path.join(OUT, `explore-${theme}.png`) });

        await page.goto(`${base}/p/${projectId}/deliver`);
        await page.getByTestId("community").locator("summary").first().click();
        await page.getByTestId("community-unavailable").waitFor();
        expect(await page.getByTestId("moderation-takedown").count()).toBe(0);
        await page.getByTestId("community-unavailable").scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(OUT, `community-${theme}.png`) });
        expect(problems).toEqual([]);
        expect(externalRequests).toBe(0);
      } finally {
        await context.close();
      }
    }, 120_000);
  }
});
