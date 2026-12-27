/**
 * @vitest-environment node
 *
 * Forma stage 7 states and responsive, production build in real headless Chromium:
 *  - 390 px: no horizontal overflow on any route (gallery, new project, settings, every stage, missing project);
 *  - Design at 390: the project action row and the canvas top bar are one line each, every action keeps its name,
 *    the canvas keeps room, layers and inspector open as drawers that fit the screen, trap focus and give it back;
 *  - touch (pointer: coarse): no control on any route is smaller than 44 x 44;
 *  - states with their real trigger: unknown project id, blocked IndexedDB, view crash (with a working retry),
 *    failed renderer load, offline.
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "forma7-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      mode: "fault-injection", // D73: production mode strips the view-fault hook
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


const MISSING = "00000000-0000-4000-8000-000000000000";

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

describe("Forma stage 7: 390 px layouts (browser)", () => {
  it("no horizontal overflow on any route at 390 and 320 px", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page) => {
      const { id, pageId } = await ids(page);
      const routes = [
        "/projects",
        "/projects/new",
        "/settings/preferences",
        "/settings/connections",
        `/p/${id}/design/${pageId}`,
        `/p/${id}/plan`,
        `/p/${id}/explore`,
        `/p/${id}/review`,
        `/p/${id}/deliver`,
        `/p/${MISSING}/design/x`,
      ];
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        for (const route of routes) {
          await page.goto(`${base}${route}`);
          await settle(page);
          expect(await horizontalOverflow(page), `${route} at ${width}px`).toEqual({ doc: 0, main: 0 });
        }
      }
    });
  }, 240_000);

  it("/projects is inside the app shell: header, sidebar with the current item, skip link first; at 390 the sidebar is the drawer like on other routes", async (ctx) => {
    await withPage({ viewport: { width: 1440, height: 900 } }, ctx, async (page) => {
      await page.goto(`${base}/projects`);
      await settle(page);
      await page.getByRole("banner").waitFor();
      const sidebar = page.getByRole("complementary", { name: pl["nav.sidebarAria"] });
      await sidebar.waitFor({ state: "visible" });
      expect(await sidebar.getByRole("link", { name: pl["nav.allProjects"] }).getAttribute("aria-current")).toBe("page");
      expect(await sidebar.getByRole("link", { name: pl["nav.settings"] }).getAttribute("aria-current")).toBeNull();
      // Landmarks: header, sidebar and exactly one main; the skip link is the first tab stop and lands in main.
      expect(await page.getByRole("main").count()).toBe(1);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      // The skip link comes before the header, sidebar and main: reachable within the first stops
      // (only a storage notice, when one is shown, may precede it, exactly as on the other routes).
      const skip = page.getByRole("link", { name: pl["nav.skipToMain"] });
      let reached = false;
      for (let stop = 0; stop < 3 && !reached; stop += 1) {
        await page.keyboard.press("Tab");
        reached = await skip.evaluate((el) => el === document.activeElement);
      }
      expect(reached).toBe(true);
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
      // Owner decision 2026-12-21: the create wizard sits inside the same shell (header, sidebar).
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).waitFor();
      expect(await page.getByRole("banner").count()).toBe(1);
      expect(await page.getByRole("complementary").count()).toBe(1);
      expect(await page.getByRole("heading", { level: 1 }).count()).toBe(1);
    });
    await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page) => {
      await page.goto(`${base}/projects`);
      await settle(page);
      await page.getByRole("banner").waitFor();
      expect(await page.locator(".lh-sidebar").isVisible()).toBe(false);
      const menu = page.getByRole("button", { name: pl["nav.openMenuAria"] });
      await menu.click();
      const drawer = page.getByRole("dialog");
      await drawer.waitFor();
      expect(await drawer.getByRole("link", { name: pl["nav.allProjects"] }).getAttribute("aria-current")).toBe("page");
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "detached" });
      expect(await menu.evaluate((el) => el === document.activeElement)).toBe(true); // focus returns to the trigger
      expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
    });
  }, 90_000);

  it("Design at 390: the action row fits, the canvas top bar is a single line, names are kept, the canvas keeps room", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page) => {
      const { id, pageId } = await ids(page);
      await page.goto(`${base}/p/${id}/design/${pageId}`);
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
      await settle(page);
      const bar = page.getByRole("group", { name: pl["design.projectBar.aria"] });
      for (const name of [
        pl["design.controls.layers"],
        pl["design.controls.library"],
        pl["design.controls.inspector"],
        pl["play.openAction"],
        pl["design.exportText"],
        pl["design.menu.more"],
      ]) {
        await expect.poll(() => bar.getByRole("button", { name, exact: true }).count(), name).toBe(1);
      }
      // Everything else is one step away, in one menu.
      const more = bar.getByRole("button", { name: pl["design.menu.more"], exact: true });
      await more.click();
      for (const name of [
        pl["projectDesign.save"],
        pl["design.menu.view"],
        pl["ai.dock.open"],
        pl["design.menu.history"],
        pl["design.import"],
        pl["design.assets"],
        pl["design.findText"],
        pl["design.menu.allProjects"],
      ]) {
        await expect.poll(() => page.getByRole("menuitem").getByText(name, { exact: true }).isVisible(), name).toBe(true);
      }
      // The View menu opens from there and gives the focus back to the same button.
      await page.getByRole("menuitem", { name: pl["design.menu.view"], exact: true }).click();
      await page.getByRole("group", { name: pl["design.menu.view"], exact: true }).waitFor();
      await page.keyboard.press("Escape");
      expect(await more.evaluate((element) => element === document.activeElement)).toBe(true);
      const rows = await page.evaluate(() => {
        // vertical centre of every button: one line = all centres within a few px, whatever the button height
        const tops = (selector: string) =>
          Array.from(document.querySelector(selector)!.querySelectorAll<HTMLElement>("button"))
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0) // controls hidden at this width take no space
            .map((r) => Math.round(r.top + r.height / 2));
        const scroller = (selector: string) => {
          const el = document.querySelector<HTMLElement>(selector)!;
          return { overflowX: getComputedStyle(el).overflowX, scrolls: el.scrollWidth > el.clientWidth, wrap: getComputedStyle(el).flexWrap };
        };
        const canvas = document.querySelector<HTMLElement>(".lh-canvas-view, [role=application]")!.getBoundingClientRect();
        return {
          barTops: tops(".lh-design-bar"),
          topbarTops: tops(".lh-canvas-topbar"),
          bar: scroller(".lh-design-bar"),
          topbar: scroller(".lh-canvas-topbar"),
          canvasHeight: Math.round(canvas.height),
        };
      });
      const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
      expect(spread(rows.barTops), "project bar is one line").toBeLessThanOrEqual(4);
      expect(spread(rows.topbarTops), "canvas top bar is one line").toBeLessThanOrEqual(4);
      expect(rows.bar, "nothing of the project bar is out of view").toMatchObject({ wrap: "nowrap", scrolls: false });
      expect(rows.topbar).toMatchObject({ overflowX: "auto", wrap: "nowrap" });
      expect(rows.canvasHeight).toBeGreaterThanOrEqual(260);
      const last = (await more.boundingBox())!;
      expect(last.x + last.width, "the last button ends inside the screen").toBeLessThanOrEqual(390);
      expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
    });
  }, 120_000);

  for (const [label, name] of [["Warstwy", "layers"], ["Inspektor", "inspector"]] as const) {
    it(`Design at 390: ${label} drawer fits the screen, traps focus, Escape closes it and returns focus`, async (ctx) => {
      await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page) => {
        const { id, pageId } = await ids(page);
        await page.goto(`${base}/p/${id}/design/${pageId}`);
        await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
        await settle(page);
        const trigger = page.getByRole("button", { name: label, exact: true });
        await trigger.click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        const box = await dialog.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 1);
        expect(box!.y + box!.height).toBeLessThanOrEqual(844 + 1);
        // The drawer takes the focus in the frame after it is drawn.
        await page.waitForFunction(() => Boolean(document.activeElement?.closest("[role=dialog]")), undefined, { timeout: 5_000 });
        for (let i = 0; i < 12; i += 1) {
          await page.keyboard.press("Tab");
          expect(await page.evaluate(() => document.activeElement?.closest("[role=dialog]") !== null), `Tab ${i} stays in the drawer (${name})`).toBe(true);
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
      });
    }, 120_000);
  }
});

describe("Forma stage 7: touch targets (browser, pointer: coarse)", () => {
  it("no control is smaller than 44 x 44 on any route", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, ctx, async (page) => {
      const { id, pageId } = await ids(page);
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      const routes = [
        "/projects",
        "/projects/new",
        "/settings/preferences",
        "/settings/connections",
        `/p/${id}/design/${pageId}`,
        `/p/${id}/plan`,
        `/p/${id}/explore`,
        `/p/${id}/review`,
        `/p/${id}/deliver`,
        `/p/${MISSING}/design/x`,
      ];
      for (const route of routes) {
        await page.goto(`${base}${route}`);
        await settle(page);
        const small = await page.evaluate(() => {
          const selector =
            'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=radio], [role=checkbox], [role=switch], [role=menuitem], summary';
          const out: string[] = [];
          for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || style.display === "none") continue;
            if (el.closest("[hidden], [inert], .lh-sr-only") || el.classList.contains("lh-skip-link")) continue;
            // WCAG 2.5.8 exceptions: a link inside running text, and a checkbox or radio whose label is the 44px target
            if (el.tagName === "A" && el.closest("p, li") && style.display === "inline") continue;
            if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
              const label = el.closest("label");
              if (label && label.getBoundingClientRect().height >= 43.5) continue;
            }
            if (r.height < 43.5 || r.width < 43.5) {
              out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
            }
          }
          return out;
        });
        expect(small, route).toEqual([]);
      }
    });
  }, 240_000);
});

describe("Forma stage 7: states with real triggers (browser)", () => {
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    it(`unknown project id at ${width}px: error state, way back works, recovery loads are offered`, async (ctx) => {
      await withPage({ viewport: { width, height } }, ctx, async (page) => {
        await page.goto(`${base}/p/${MISSING}/design/x`);
        const panel = page.getByTestId("project-not-found");
        await panel.waitFor();
        await panel.getByRole("heading", { level: 1, name: pl["app.notFound.title"] }).waitFor({ state: "visible" });
        expect(await panel.textContent()).toContain(MISSING);
        expect(await panel.getByRole("button", { name: pl["app.notFound.restoreCopy"] }).isEnabled()).toBe(true);
        expect(await panel.getByRole("button", { name: pl["app.notFound.importArchive"] }).isEnabled()).toBe(true);
        expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
        await panel.getByRole("link", { name: pl["app.backToProjects"] }).click();
        await page.waitForURL(`${base}/projects`);
        await page.getByRole("heading", { level: 1 }).waitFor();
      });
    }, 60_000);
  }

  it("blocked IndexedDB: one alert (the banner), the panel explains, temporary mode is offered once", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page) => {
      await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true }));
      await page.goto(`${base}/p/${MISSING}/design/x`);
      const panel = page.getByTestId("storage-edit-blocked");
      await panel.waitFor();
      await page.getByTestId("storage-unavailable").waitFor();
      expect(await page.locator('[role="alert"]:visible').count()).toBe(1);
      expect(await page.getByRole("button", { name: pl["storage.enableTemporary"] }).count()).toBe(1);
      await panel.getByRole("link", { name: pl["app.backToProjects"] }).waitFor({ state: "visible" });
      expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
    });
  }, 60_000);

  it("view crash: the error state is shown and retry brings the app back once the cause is gone", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page) => {
      await page.addInitScript(() => sessionStorage.setItem("layouthero:view-fault", "shell"));
      await page.goto(`${base}/projects`);
      const panel = page.getByTestId("view-error-shell");
      await panel.waitFor();
      await panel.getByRole("heading", { level: 2 }).waitFor({ state: "visible" });
      await panel.getByRole("link", { name: /Przejdź do projektów/ }).waitFor({ state: "visible" });
      await panel.getByRole("button", { name: pl["viewError.reload"] }).waitFor({ state: "visible" });
      expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
      await page.evaluate(() => sessionStorage.removeItem("layouthero:view-fault"));
      await panel.getByRole("button", { name: pl["viewError.retry"] }).click();
      await page.getByRole("heading", { level: 1, name: pl["projects.title"] }).waitFor();
    });
  }, 60_000);

  it("failed renderer load: the canvas shows an alert and the rest of the editor stays usable", async (ctx) => {
    // the service worker would answer the wasm request from its cache and bypass the route
    await withPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }, ctx, async (page, context) => {
      const { id, pageId } = await ids(page);
      // the module is requested as /lh_adapter.wasm?v=<build>, so match by name, not by a "*.wasm" glob
      await context.route(/lh_adapter\.wasm/, (route) => route.abort());
      await page.goto(`${base}/p/${id}/design/${pageId}`);
      const alert = page.locator(".lh-canvas-alert").first();
      await alert.waitFor();
      expect(await alert.getAttribute("role")).toBe("alert");
      await page.getByRole("button", { name: pl["design.controls.layers"], exact: true }).waitFor({ state: "visible" });
      expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
    });
  }, 90_000);

  it("offline: the status bar says so in words and the indicator goes away when the connection returns", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 } }, ctx, async (page, context) => {
      await page.goto(`${base}/projects`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      expect(await page.getByTestId("offline-indicator").count()).toBe(0);
      await context.setOffline(true);
      const indicator = page.getByTestId("offline-indicator");
      await indicator.waitFor();
      expect((await indicator.textContent())?.trim()).toBe(pl["statusbar.offline"]);
      expect(await horizontalOverflow(page)).toEqual({ doc: 0, main: 0 });
      await context.setOffline(false);
      await indicator.waitFor({ state: "detached" });
    });
  }, 60_000);
});
