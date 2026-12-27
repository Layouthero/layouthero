/**
 * @vitest-environment node
 *
 * Forma stage 6 stage routes, production build in real headless Chromium:
 *  - Deliver: download buttons stay inside their card, no horizontal overflow at 390 and 1440 px;
 *  - Review: findings show layer names (no UUID text), no horizontal overflow at 390 and 1440 px;
 *  - sub-navigation: Tab reaches it, Enter moves focus to the section heading and marks it current;
 *  - touch: sub-navigation, tiles and download buttons are at least 44px.
 *
 * Skips with a reason when the WASM artifact, the production build or Chromium is unavailable. Loopback only.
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "forma6-dist-"));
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

async function seedMissingAssetFinding(page: Page, id: string): Promise<void> {
  await page.goto(`${base}/p/${id}/plan`);
  const href = await page.locator(`a[href^="/p/${id}/design/"]`).first().getAttribute("href");
  await page.goto(`${base}${href}`);
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
  await fromProjectMenu(page, "Importuj…");
  const wizard = page.getByRole("dialog", { name: /Importuj plik/i });
  await wizard.waitFor();
  await page.getByLabel(/wybierz plik svg/i).setInputFiles({
    name: "znak.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
  });
  await page.getByRole("button", { name: /potwierdź import/i }).click();
  await wizard.waitFor({ state: "detached" });
  await fromProjectMenu(page, "Zasoby…");
  const panel = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
  await panel.getByRole("button", { name: /Umieść/ }).first().click();
  await page.waitForTimeout(300);
  if ((await panel.count()) === 0) await fromProjectMenu(page, "Zasoby…");
  await panel.getByRole("button", { name: /Usuń/ }).first().click();
  await panel.getByRole("button", { name: "Zamknij", exact: true }).click();
  await page.waitForTimeout(800);
  await page.getByText(/Zapisano lokalnie/).first().waitFor();
}

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".lh-main")!;
    return {
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main.scrollWidth - main.clientWidth,
    };
  });

describe("Forma stage 6 stage routes (browser)", () => {
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    it(`Deliver: download buttons stay inside their rows and card at ${width}px`, async (ctx) => {
      await withPage({ viewport: { width, height } }, ctx, async (page) => {
        const id = await projectId(page);
        await page.goto(`${base}/p/${id}/deliver`);
        const list = page.getByTestId("export-files");
        await list.waitFor();
        await list.locator(".lh-export-single > summary").click();
        expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
        const boxes = await page.evaluate(() => {
          const card = document.querySelector<HTMLElement>('[aria-labelledby="deliver-export-heading"]')!.getBoundingClientRect();
          return Array.from(document.querySelectorAll<HTMLElement>('[data-testid="export-files"] li')).map((li) => {
            const row = li.getBoundingClientRect();
            const button = li.querySelector("button")!.getBoundingClientRect();
            return { cardRight: card.right, rowRight: row.right, buttonLeft: button.left, buttonRight: button.right, buttonWidth: button.width };
          });
        });
        // Ten files (the React component has a style sheet with its fonts) and the row that leads to the PNG images and PDF.
        expect(boxes.length).toBe(11);
        for (const box of boxes) {
          expect(box.buttonRight).toBeLessThanOrEqual(box.rowRight + 0.5);
          expect(box.rowRight).toBeLessThanOrEqual(box.cardRight + 0.5);
          expect(box.buttonLeft).toBeGreaterThanOrEqual(0);
        }
      });
    }, 120_000);

    it(`Review: findings show layer names, no UUID text, no overflow at ${width}px`, async (ctx) => {
      await withPage({ viewport: { width, height } }, ctx, async (page) => {
        // D18 no longer flags decorative fills, so a starter kit has no findings. Create a real one the way a user
        // would (same flow as go14): import an SVG, place it, delete its asset, run the audit.
        const id = await projectId(page);
        await seedMissingAssetFinding(page, id);
        await page.goto(`${base}/p/${id}/review`);
        await page.getByTestId("quality-audit-run").click();
        await page.getByTestId("finding").first().waitFor();
        expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
        const rows = await page.getByTestId("finding").evaluateAll((items) =>
          items.map((item) => ({ text: item.textContent ?? "", names: Array.from(item.querySelectorAll(".lh-layer-name")).map((n) => n.textContent ?? "") })),
        );
        expect(rows.length).toBeGreaterThan(0);
        const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
        for (const row of rows) {
          expect(row.text).not.toMatch(uuid);
          expect(row.names.length).toBeGreaterThan(0);
          expect(row.names.every((name) => name.trim().length > 0)).toBe(true);
        }
        const button = page.getByTestId("finding").first().getByRole("button", { name: /^Pokaż w Design: / }).first(); // one button per layer of the finding
        const label = (await button.getAttribute("aria-label")) ?? "";
        expect(label).not.toMatch(uuid);
        expect(rows[0]!.names).toContain(label.replace("Pokaż w Design: ", ""));
      });
    }, 120_000);
  }

  it("sub-navigation: Tab reaches it, Enter focuses the section heading and marks it current", async (ctx) => {
    await withPage({ viewport: { width: 1440, height: 900 } }, ctx, async (page) => {
      const id = await projectId(page);
      await page.goto(`${base}/p/${id}/review`);
      await page.getByTestId("quality-summary").waitFor();
      // Stage 3.3 inserted "Language and RTL test" after the audit section, so it is the second section now.
      const second = page.getByRole("navigation", { name: "Sekcje etapu Review" }).getByRole("button", { name: "Test języka i RTL" });
      let reached = false;
      for (let i = 0; i < 40 && !reached; i += 1) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(() => document.activeElement?.getAttribute("data-target") === "quality-audit-heading");
      }
      expect(reached).toBe(true);
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => second.evaluate((el) => el === document.activeElement)).toBe(true);
      await page.keyboard.press("Enter");
      await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("stress-check-heading");
      expect(await second.getAttribute("aria-current")).toBe("location");
      const focusPainted = await second.evaluate((el) => {
        (el as HTMLElement).focus();
        const style = getComputedStyle(el);
        return parseFloat(style.outlineWidth) > 0 || style.boxShadow !== "none";
      });
      expect(focusPainted).toBe(true);
    });
  }, 120_000);

  it("touch: sub-navigation items, count tiles and download buttons are at least 44px", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, ctx, async (page) => {
      const id = await projectId(page);
      await page.goto(`${base}/p/${id}/review`);
      await page.getByTestId("quality-tiles").waitFor();
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".lh-subnav-item, .lh-count-tile, .lh-finding-layer-list .lh-button, .lh-titlebar-actions button"))
          .filter((el) => el.checkVisibility())
          .map((el) => ({ cls: el.className, h: el.getBoundingClientRect().height }))
          .filter((item) => item.h < 43.5),
      );
      expect(small).toEqual([]);
      await page.goto(`${base}/p/${id}/deliver`);
      await page.getByTestId("export-files").waitFor();
      const smallDeliver = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".lh-subnav-item, [data-testid=export-files] button"))
          .filter((el) => el.checkVisibility())
          .map((el) => ({ cls: el.className, h: el.getBoundingClientRect().height }))
          .filter((item) => item.h < 43.5),
      );
      expect(smallDeliver).toEqual([]);
    });
  }, 120_000);
});
