/**
 * @vitest-environment node
 *
 * Forma stage 4 gallery, production build in real headless Chromium with real IndexedDB:
 *  - thumbnail cards show a real first-page render for real projects (PNG decoded by the browser), and the
 *    neutral initial placeholder for a project with nothing to draw;
 *  - one link that opens the project (its name) plus the card menu (project settings, duplicate, rename, export, delete);
 *  - with 50 projects the gallery does not render 50 thumbnails on mount: only cards near the viewport render,
 *    the rest render once scrolled to. The measured time-to-interactive is printed (and written to
 *    docs/production-plan/evidence/FORMA-S4/timing.json only when FORMA_S4_WRITE=1).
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
import { chromium, type Browser, type Page } from "playwright";
import { importKit } from "../test/kitProject.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const timingPath = path.join(repoDir, "docs/production-plan/evidence/FORMA-S4/timing.json");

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-dist-"));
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
}

const statusCount = (page: Page, status: string) =>
  page.locator(`[data-testid="project-thumbnail"][data-thumbnail-status="${status}"]`).count();

describe("Forma stage 4 gallery (browser)", () => {
  it("renders real thumbnails, a placeholder for an empty project, one primary action and the card menu", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL" });
    const page = await context.newPage();
    try {
      await createProject(page, "Galeria SaaS", "kit-saas");
      await createProject(page, "Galeria pusta", "blank");
      await page.goto(`${base}/projects`);
      const saas = page.getByTestId("project-card").filter({ hasText: "Galeria SaaS" });
      const empty = page.getByTestId("project-card").filter({ hasText: "Galeria pusta" });
      await saas.waitFor();

      // Real render: ready status and a decoded image with pixels.
      await saas.locator('[data-thumbnail-status="ready"]').waitFor({ timeout: 30_000 });
      const image = saas.getByTestId("project-thumbnail-image");
      const natural = await image.evaluate((el) => ({ w: (el as HTMLImageElement).naturalWidth, h: (el as HTMLImageElement).naturalHeight }));
      expect(natural.w).toBeGreaterThan(0);
      expect(natural.h).toBeGreaterThan(0);
      const src = (await image.getAttribute("src")) ?? "";
      expect(src.startsWith("data:image/png;base64,")).toBe(true);

      // Nothing to draw: neutral placeholder with the initial, never an image.
      await empty.locator('[data-thumbnail-status="unavailable"]').waitFor();
      expect(await empty.getByTestId("project-thumbnail-initial").textContent()).toBe("G");
      expect(await empty.getByTestId("project-thumbnail-image").count()).toBe(0);

      // One link on the card, the name of the project; everything else is behind the menu. The one primary action of the page is a new project (P2-B-03).
      expect(await saas.locator("a").count()).toBe(1);
      expect(await saas.locator(".lh-button--primary").count()).toBe(0);
      expect(await saas.getByTestId("project-settings-button").count()).toBe(0);
      await saas.getByTestId("project-menu-button").click();
      for (const id of ["project-settings-button", "duplicate-project-button", "rename-project-button", "export-recovery-button", "delete-project-button"]) {
        expect(await saas.getByTestId(id).isVisible(), id).toBe(true);
      }
      await saas.getByTestId("project-settings-button").click();
      await page.getByRole("dialog", { name: "Ustawienia projektu" }).waitFor();
      await page.keyboard.press("Escape");

      // Open: navigates to the project.
      await saas.getByTestId("open-project-link").click();
      await page.waitForURL(/\/p\/[^/]+/);
    } finally {
      await context.close();
    }
  }, 180_000);

  // Since the eleventh assessment the first frame fills the picture from its top (before: the whole frame with room round it).
  it("the first frame fills the picture, counts in one column, a menu as heavy as the star (OCENA1 no. 23, 25)", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL" });
    const page = await context.newPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByTestId("starter-option-example-landing").click(); // two frames side by side
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/design\//);
      await page.goto(`${base}/projects`);
      const card = page.getByTestId("project-card");
      const image = card.getByTestId("project-thumbnail-image");
      await image.waitFor({ timeout: 30_000 });
      expect(await image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([1280, 1080]);
      expect(await image.evaluate((el) => [getComputedStyle(el).objectFit, getComputedStyle(el).objectPosition])).toEqual(["cover", "50% 0%"]);
      const [picture, ground] = [(await image.boundingBox())!, (await card.getByTestId("project-thumbnail").boundingBox())!];
      for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(picture[side] - ground[side]), side).toBeLessThanOrEqual(1.5);

      await card.getByTestId("project-star").click();
      await card.locator('[data-testid="project-star"][aria-pressed="true"]').waitFor();
      await page.mouse.move(0, 0);
      await card.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((change) => change.finished)));
      const looks = (id: string) => card.getByTestId(id).evaluate((el) => ({ box: getComputedStyle(el).backgroundColor, line: getComputedStyle(el).borderTopColor, width: el.getBoundingClientRect().width, icon: el.querySelector("svg")!.getBoundingClientRect().width }));
      const [star, dots] = [await looks("project-star"), await looks("project-menu-button")];
      expect(star.box).toBe(dots.box);
      expect(star.line).toBe(dots.line);
      expect(star.width).toBe(dots.width);
      expect(Math.abs(star.icon - dots.icon)).toBeLessThanOrEqual(2);

      const bar = page.getByRole("complementary", { name: "Panel boczny projektów" });
      const heading = bar.getByRole("heading", { name: "Foldery" });
      await bar.getByTestId("folder-new").click();
      await bar.getByTestId("folder-name-input").fill("Klienci");
      await page.keyboard.press("Enter");
      await bar.getByTestId("folder-link").waitFor();
      const ends = await bar.locator(".lh-library-count").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().right)));
      expect(ends).toHaveLength(5); // all projects, recent, starred, the bin and the folder
      expect(new Set(ends).size).toBe(1);
      const place = (await heading.boundingBox())!.y;
      // The way to the settings stands at the foot of the bar, away from the folders.
      const [settings, whole] = [(await bar.getByRole("link", { name: "Ustawienia" }).boundingBox())!, (await bar.boundingBox())!];
      expect(whole.y + whole.height - settings.y - settings.height).toBeLessThanOrEqual(16);

      await page.goto(`${base}/projects/new`);
      await bar.getByTestId("folder-link").waitFor();
      expect((await heading.boundingBox())!.y).toBe(place);
      expect(new Set(await bar.locator(".lh-library-count").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().right)))).size).toBe(1);
    } finally {
      await context.close();
    }
  }, 180_000);

  it("with 50 projects renders only the visible thumbnails on mount and the rest on scroll; reports time-to-interactive", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL" });
    const page = await context.newPage();
    try {
      for (let index = 1; index <= 50; index += 1) {
        await createProject(page, `Projekt ${String(index).padStart(2, "0")}`, "kit-saas");
      }
      await page.goto(`${base}/projects`, { waitUntil: "commit" });
      const started = Date.now();
      await page.getByTestId("project-card").nth(49).waitFor();
      const cardsMs = Date.now() - started;
      // Interactive: typing in search filters the list.
      await page.getByTestId("projects-search").fill("Projekt 07");
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-card"]').length === 1);
      const interactiveMs = Date.now() - started;
      const readyAtInteractive = await statusCount(page, "ready");
      await page.getByTestId("projects-search").fill("");
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="project-card"]').length === 50);
      const total = await page.getByTestId("project-card").count();

      // Not 50 at once: cards below the fold are still waiting.
      await page.waitForTimeout(1500);
      const readyAfterSettle = await statusCount(page, "ready");
      const loadingAfterSettle = await statusCount(page, "loading");
      expect(total).toBe(50);
      expect(readyAfterSettle).toBeLessThan(50);
      expect(loadingAfterSettle).toBeGreaterThan(0);

      // Scrolled to: the last card renders a real thumbnail.
      const last = page.getByTestId("project-card").nth(49);
      await last.scrollIntoViewIfNeeded();
      await last.locator('[data-thumbnail-status="ready"]').waitFor({ timeout: 60_000 });

      const report = { projects: 50, cardsInDomMs: cardsMs, interactiveMs, readyAtInteractive, readyAfterSettle, loadingAfterSettle, viewport: "1440x900" };
      console.log(`GALLERY_TIMING ${JSON.stringify(report)}`);
      if (process.env.FORMA_S4_WRITE === "1") fs.writeFileSync(timingPath, `${JSON.stringify(report, null, 2)}\n`);
    } finally {
      await context.close();
    }
  }, 480_000);
});
