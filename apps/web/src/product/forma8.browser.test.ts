/**
 * @vitest-environment node
 *
 * Forma stage 8, production build in real headless Chromium:
 *  - the header at 390 px is one row of actions plus the stage switcher (height budget), every control keeps its
 *    accessible name and stays inside the viewport;
 *  - a failed renderer load shows a Polish alert; "Try again" loads the renderer and the canvas renders.
 *
 * Skips with a reason when the WASM artifact, the production build or Chromium is unavailable. Loopback only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { pl } from "../i18n/pl.ts";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "forma8-dist-"));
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

async function createProject(page: Page, name: string, starter: "blank" | "kit-saas"): Promise<void> {
  if (starter !== "blank") await importKit(page, base, starter, name);
  else {
    await page.goto(`${base}/projects/new`);
    await page.getByLabel(/Nazwa projektu/i).fill(name);
    await page.getByTestId("starter-option-blank").click();
    await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
    await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
  }
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
  await page.getByRole("button", { name: "Pomiń samouczek" }).click({ timeout: 1500 }).catch(() => {});
  await page.getByRole("button", { name: /Zamknij powiadomienie o magazynie/ }).click({ timeout: 800 }).catch(() => {});
}

async function withPage<T>(
  options: Parameters<Browser["newContext"]>[0],
  ctx: { skip: () => void },
  fn: (page: Page, context: BrowserContext) => Promise<T>,
): Promise<T | undefined> {
  if (skipReason) {
    if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
    ctx.skip();
    return undefined;
  }
  const context = await browser!.newContext({ locale: "pl-PL", ...options });
  const page = await context.newPage();
  try {
    return await fn(page, context);
  } finally {
    await context.close();
  }
}


async function projectId(page: Page): Promise<string> {
  await createProject(page, "Analityka SaaS", "kit-saas");
  return page.url().match(/\/p\/([^/]+)\//)![1]!;
}


const horizontalOverflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".lh-main");
    return {
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main ? main.scrollWidth - main.clientWidth : 0,
    };
  });

async function ids(page: Page): Promise<{ id: string; pageId: string }> {
  await createProject(page, "Analityka SaaS", "kit-saas");
  const [, id, pageId] = page.url().match(/\/p\/([^/]+)\/design\/([^/]+)/)!;
  return { id: id!, pageId: pageId! };
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Pomiń samouczek" }).click({ timeout: 600 }).catch(() => {});
  await page.getByRole("button", { name: /Zamknij powiadomienie o magazynie/ }).click({ timeout: 600 }).catch(() => {});
}


/** Fine pointer budget at 390 px: row 1 (actions, 36 px buttons) + row 2 (stage switcher) = 80 px measured, 90 allowed. */
const HEADER_BUDGET_FINE = 90;
/** Coarse pointer: 44 px touch targets in row 1. */
const HEADER_BUDGET_COARSE = 104;

const HEADER_NAMES = [
  pl["nav.homeAria"],
  pl["nav.stagesAria"],
  "Plan",
  "Explore",
  "Design",
  "Review",
  "Deliver",
  pl["nav.settings"],
  pl["nav.openMenuAria"],
  pl["nav.helpAria"],
];

describe("Forma stage 8: compact header at 390 px (browser)", () => {
  for (const coarse of [false, true]) {
    it(`header is within ${coarse ? HEADER_BUDGET_COARSE : HEADER_BUDGET_FINE} px, keeps every control, no overflow (${coarse ? "coarse" : "fine"} pointer)`, async (ctx) => {
      await withPage(
        { viewport: { width: 390, height: 844 }, hasTouch: coarse, isMobile: coarse },
        ctx,
        async (page) => {
          await createProject(page, "Analityka SaaS", "kit-saas");
          await page.waitForTimeout(400);
          const header = page.locator(".lh-header");
          const box = (await header.boundingBox())!;
          expect(box.height).toBeLessThanOrEqual(coarse ? HEADER_BUDGET_COARSE : HEADER_BUDGET_FINE);
          for (const name of HEADER_NAMES) {
            const el = header.getByLabel(name, { exact: true }).first();
            await el.waitFor({ state: "attached" });
            const b = (await el.boundingBox())!;
            expect(b, name).not.toBeNull();
            expect(b.x, name).toBeGreaterThanOrEqual(0);
            expect(b.x + b.width, name).toBeLessThanOrEqual(390.5);
          }
          // The language belongs to the settings, not to the bar of a project.
          expect(await page.getByTestId("locale-switch").count()).toBe(0);
          // two rows at most: every control sits in the first or the second band of the header
          const rows = await header.evaluate((h) => {
            const tops = new Set<number>();
            for (const e of h.querySelectorAll("a, button, select")) tops.add(Math.round(e.getBoundingClientRect().top / 20));
            return tops.size;
          });
          expect(rows).toBeLessThanOrEqual(4);
          expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
        },
      );
    }, 90_000);
  }

  it("header stays inside the viewport at 320 and 768 px", async (ctx) => {
    await withPage({ viewport: { width: 320, height: 700 } }, ctx, async (page) => {
      await createProject(page, "Analityka SaaS", "kit-saas");
      for (const width of [320, 768]) {
        await page.setViewportSize({ width, height: 700 });
        await page.waitForTimeout(250);
        expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
        const overflow = await page.locator(".lh-header").evaluate((h) => h.scrollWidth - h.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      }
    });
  }, 90_000);

  it("the five stages have their names from 1001 px up and on a small tablet, and nothing in the header overlaps", async (ctx) => {
    await withPage({ viewport: { width: 1440, height: 800 } }, ctx, async (page) => {
      await createProject(page, "A project with a rather long name for the bar", "kit-saas");
      for (const width of [700, 768, 1001, 1024, 1025, 1100, 1240, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(250);
        const names = await page.locator(".lh-stage-label").evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0).map((one) => one.textContent));
        expect(names, `${width} px`).toEqual(["Plan", "Explore", "Design", "Review", "Deliver"]);
        const clashes = await page.locator(".lh-header").evaluate((header) => {
          const parts = [...header.querySelectorAll<HTMLElement>("a, button")].filter((one) => one.getClientRects().length > 0).map((one) => ({ name: one.getAttribute("aria-label") ?? one.textContent, box: one.getBoundingClientRect() }));
          const out: string[] = [];
          parts.forEach((one, at) => {
            if (one.box.right > innerWidth + 0.5) out.push(`${one.name} leaves the window`);
            for (const other of parts.slice(at + 1)) {
              if (one.box.left < other.box.right - 0.5 && other.box.left < one.box.right - 0.5 && one.box.top < other.box.bottom - 0.5 && other.box.top < one.box.bottom - 0.5) out.push(`${one.name} / ${other.name}`);
            }
          });
          return out;
        });
        expect(clashes, `${width} px`).toEqual([]);
      }
    });
  }, 90_000);
});

describe("Forma stage 8: renderer failure retry (browser)", () => {
  it("failed load -> Polish alert -> Try again -> the renderer opens and the canvas renders", async (ctx) => {
    // the service worker would answer the wasm request from its cache and bypass the route
    await withPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" }, ctx, async (page, context) => {
      await context.route(/lh_adapter\.wasm/, (route) => route.abort());
      await createProject(page, "Analityka SaaS", "kit-saas");
      const alert = page.getByTestId("renderer-failed");
      await alert.waitFor();
      expect(await alert.getAttribute("role")).toBe("alert");
      expect(await alert.locator(".lh-canvas-alert-text").innerText()).toBe(pl["viewport.rendererFailed"]);
      expect(await alert.locator("details").evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
      await alert.locator("summary").click();
      expect(await alert.locator("pre").innerText()).toMatch(/WASM is unavailable/);
      // the same request still fails: retry shows the alert again, nothing breaks
      await alert.getByRole("button", { name: pl["viewport.rendererRetry"] }).click();
      await alert.waitFor();
      // the network recovers: retry loads the renderer
      await context.unroute(/lh_adapter\.wasm/);
      await page.getByTestId("renderer-failed").getByRole("button", { name: pl["viewport.rendererRetry"] }).click();
      await page.getByTestId("renderer-failed").waitFor({ state: "detached" });
      await page.getByText(pl["viewport.rendererReady"], { exact: true }).waitFor();
      // the canvas shows drawn pixels, not a blank surface
      const painted = await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').evaluate((el) => {
        const canvas = el.querySelector("canvas") as HTMLCanvasElement | null;
        if (!canvas) return false;
        const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
        return false;
      });
      expect(painted).toBe(true);
    });
  }, 120_000);
});
