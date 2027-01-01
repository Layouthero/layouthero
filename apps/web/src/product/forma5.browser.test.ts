/**
 * @vitest-environment node
 *
 * Forma stage 5 Design workspace, production build in real headless Chromium:
 *  - viewport-fixed workspace: no page scroll at 1440x900 (blank and starter-kit project);
 *  - below 1000px the side panels are drawers (dialogs) holding pages + layers;
 *  - layer rows: fixed 28px height, one line; lock/hide appear on hover and keyboard focus, stay reachable;
 *  - touch: tool buttons and layer actions are at least 44px.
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "forma5-dist-"));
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

const overflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".lh-main");
    const root = document.documentElement;
    return {
      docScroll: root.scrollHeight - root.clientHeight,
      bodyScroll: document.body.scrollHeight - document.body.clientHeight,
      mainScroll: main ? main.scrollHeight - main.clientHeight : 0,
    };
  });

// Transient banners (storage notice, first-run hints) may briefly make .lh-main scroll by design;
// measure the settled layout: poll until nothing overflows or the deadline passes, then assert.
const settledOverflow = async (page: Page) => {
  let measured = await overflow(page);
  for (const deadline = Date.now() + 15_000; Date.now() < deadline; ) {
    if (measured.docScroll <= 0 && measured.bodyScroll <= 0 && measured.mainScroll <= 0) break;
    await page.waitForTimeout(250);
    measured = await overflow(page);
  }
  return measured;
};

describe("Forma stage 5 Design workspace (browser)", () => {
  it("has no page scroll at 1440x900 on a blank and a starter-kit project, with the empty-page card on the blank one", async (ctx) => {
    await withPage({ viewport: { width: 1440, height: 900 } }, ctx, async (page) => {
      await createProject(page, "Pusty S5", "blank");
      await page.getByRole("region", { name: "Pusta strona" }).waitFor();
      expect(await page.getByRole("dialog").count()).toBe(0);
      let measured = await settledOverflow(page);
      expect(measured.docScroll, "blank document").toBeLessThanOrEqual(0);
      expect(measured.bodyScroll, "blank body").toBeLessThanOrEqual(0);
      expect(measured.mainScroll, "blank main").toBeLessThanOrEqual(0);

      await createProject(page, "Kit S5", "kit-saas");
      await page.getByRole("treeitem").first().waitFor();
      measured = await settledOverflow(page);
      expect(measured.docScroll, "kit document").toBeLessThanOrEqual(0);
      expect(measured.mainScroll, "kit main").toBeLessThanOrEqual(0);
      // Three columns side by side: layers panel, canvas, inspector.
      const boxes = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
        const left = rect('aside[data-panel="layers"]')!;
        const canvas = rect(".lh-canvas-stage")!;
        const right = rect('aside[data-panel="inspector"]')!;
        return { left: left.right, canvasLeft: canvas.left, canvasRight: canvas.right, right: right.left };
      });
      expect(boxes.left).toBeLessThanOrEqual(boxes.canvasLeft + 1);
      expect(boxes.canvasRight).toBeLessThanOrEqual(boxes.right + 1);
    });
  });

  it("uses drawers below 1000px and keeps pages and layers reachable in the layers drawer", async (ctx) => {
    for (const width of [390, 768, 999]) {
      await withPage({ viewport: { width, height: 844 } }, ctx, async (page) => {
        await createProject(page, `Szuflady ${width}`, "kit-saas");
        await page.getByRole("treeitem").count();
        expect(await page.locator('aside[data-panel="layers"]').isVisible(), `layers aside @${width}`).toBe(false);
        expect(await page.locator('aside[data-panel="inspector"]').isVisible(), `inspector aside @${width}`).toBe(false);
        const measured = await overflow(page);
        expect(measured.docScroll, `document @${width}`).toBeLessThanOrEqual(0);
        await page.getByRole("button", { name: "Warstwy", exact: true }).first().click();
        const dialog = page.getByRole("dialog").last();
        await dialog.waitFor();
        expect(await dialog.getByRole("button", { name: "Nowa strona" }).count(), `pages @${width}`).toBe(1);
        expect(await dialog.getByRole("tree").count(), `tree @${width}`).toBe(1);
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "detached" });
      });
    }
  });

  it("keeps every tool whole or reachable by a scroll that starts at the first tool", async (ctx) => {
    for (const width of [320, 360, 390]) {
      await withPage({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true }, ctx, async (page) => {
        await createProject(page, `Narzędzia ${width}`, "blank");
        const pill = page.locator(".lh-tool-pill");
        await pill.waitFor();
        const measured = await pill.evaluate((el) => {
          const pillRect = el.getBoundingClientRect();
          const tools = [...el.querySelectorAll<HTMLElement>(".lh-tool")];
          const first = tools[0]!.getBoundingClientRect();
          const last = tools[tools.length - 1]!.getBoundingClientRect();
          return {
            pillLeft: pillRect.left,
            pillRight: pillRect.right,
            scrollLeft: el.scrollLeft,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            firstLeft: first.left,
            firstRight: first.right,
            lastLeft: last.left,
            lastRight: last.right,
          };
        });
        expect(measured.pillLeft, `pill left @${width}`).toBeGreaterThanOrEqual(0);
        expect(measured.pillRight, `pill right @${width}`).toBeLessThanOrEqual(width + 1);
        expect(measured.scrollLeft, `scroll starts at the first tool @${width}`).toBe(0);
        expect(measured.firstLeft, `first tool whole @${width}`).toBeGreaterThanOrEqual(measured.pillLeft - 1);
        expect(measured.firstRight, `first tool whole @${width}`).toBeLessThanOrEqual(measured.pillRight + 1);
        if (measured.scrollWidth > measured.clientWidth) {
          await pill.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
          const end = await pill.evaluate((el) => {
            const last = [...el.querySelectorAll<HTMLElement>(".lh-tool")].at(-1)!.getBoundingClientRect();
            const pillRect = el.getBoundingClientRect();
            return { lastLeft: last.left, lastRight: last.right, pillLeft: pillRect.left, pillRight: pillRect.right };
          });
          expect(end.lastLeft, `last tool reachable @${width}`).toBeGreaterThanOrEqual(end.pillLeft - 1);
          expect(end.lastRight, `last tool reachable @${width}`).toBeLessThanOrEqual(end.pillRight + 1);
        }
      });
    }
  });

  it("shows side panels (no drawer triggers needed) at 1000px", async (ctx) => {
    await withPage({ viewport: { width: 1000, height: 800 } }, ctx, async (page) => {
      await createProject(page, "Granica", "kit-saas");
      expect(await page.locator('aside[data-panel="layers"]').isVisible()).toBe(true);
      expect(await page.locator('aside[data-panel="inspector"]').isVisible()).toBe(true);
    });
  });

  it("layer rows are one fixed-height line; lock and hide show on hover and on keyboard focus", async (ctx) => {
    await withPage({ viewport: { width: 1440, height: 900 } }, ctx, async (page) => {
      await createProject(page, "Warstwy S5", "kit-saas");
      const rows = page.locator('[role="treeitem"] .lh-layer-row, .lh-layer-row');
      await rows.first().waitFor();
      const count = await rows.count();
      expect(count).toBeGreaterThan(3);
      const heights = await rows.evaluateAll((nodes) =>
        nodes.map((node) => ({ h: Math.round(node.getBoundingClientRect().height), ws: getComputedStyle(node.querySelector(".lh-layer-name")!).whiteSpace })),
      );
      for (const entry of heights) {
        expect(entry.h).toBe(28);
        expect(entry.ws).toBe("nowrap");
      }

      const actionOpacity = (row: ReturnType<Page["locator"]>) =>
        row.locator(".lh-layer-action").first().evaluate((el) => Number(getComputedStyle(el).opacity));

      // A row that is neither selected nor hovered nor focused hides its actions visually only.
      const idle = rows.nth(count - 1);
      await page.mouse.move(720, 2);
      expect(await actionOpacity(idle)).toBe(0);
      await idle.hover();
      expect(await actionOpacity(idle)).toBe(1);

      // Keyboard: move focus away, then tab/arrow into the tree and the active row reveals its actions.
      await page.mouse.move(720, 2);
      await idle.locator(".lh-layer-action").first().focus();
      expect(await actionOpacity(idle)).toBe(1);

      // Reachable through the accessibility tree even when idle.
      const treeitem = page.getByRole("treeitem").nth(2);
      expect(await treeitem.getByRole("button", { name: /^(Zablokuj|Odblokuj)/ }).count()).toBe(1);
      expect(await treeitem.getByRole("button", { name: /^(Ukryj|Pokaż)/ }).count()).toBe(1);
    });
  });

  it("gives touch users 44px targets for tools and layer actions", async (ctx) => {
    await withPage({ viewport: { width: 820, height: 1000 }, hasTouch: true, isMobile: true }, ctx, async (page) => {
      await createProject(page, "Dotyk S5", "kit-saas");
      const tools = await page.locator(".lh-tool-pill .lh-tool").evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect();
          return { name: node.getAttribute("aria-label") ?? node.textContent ?? "", w: Math.round(box.width), h: Math.round(box.height) };
        }),
      );
      expect(tools.length).toBeGreaterThan(6);
      for (const tool of tools) {
        expect(tool.w, tool.name).toBeGreaterThanOrEqual(44);
        expect(tool.h, tool.name).toBeGreaterThanOrEqual(44);
      }
      await page.getByRole("button", { name: "Warstwy", exact: true }).first().click();
      const dialog = page.getByRole("dialog").last();
      await dialog.waitFor();
      const actions = await dialog.locator(".lh-layer-action").evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect();
          return { w: Math.round(box.width), h: Math.round(box.height), o: Number(getComputedStyle(node).opacity) };
        }),
      );
      expect(actions.length).toBeGreaterThan(3);
      for (const action of actions) {
        expect(action.w).toBeGreaterThanOrEqual(44);
        expect(action.h).toBeGreaterThanOrEqual(44);
        // No hover on touch: actions are always visible.
        expect(action.o).toBe(1);
      }
    });
  });
});
