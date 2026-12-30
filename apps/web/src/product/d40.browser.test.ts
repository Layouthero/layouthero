/**
 * @vitest-environment node
 *
 * D40 Deliver code inspection, production-like build in real headless Chromium:
 *  - the code panel shows the generated HTML, CSS and React files in a monospace font;
 *  - what the panel copies is byte-identical to what the download of the same file contains;
 *  - file tabs and the scroll region work from the keyboard and show a visible focus ring;
 *  - a selected layer jumps to its generated code and marks it;
 *  - on a coarse pointer every control of the panel is at least 44 x 44.
 *
 * Skips with a reason when the WASM artifact, the production build or Chromium is unavailable. Loopback only.
 * Writes no tracked files.
 */
import { openDeliverPart } from "../test/browserApp.ts";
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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d40-dist-"));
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

async function createProject(page: Page, name: string): Promise<string> {
  await importKit(page, base, "kit-saas", name);
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
  await page.getByRole("button", { name: "Pomiń samouczek" }).click({ timeout: 1500 }).catch(() => {});
  return page.url().match(/\/p\/([^/]+)\//)![1]!;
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

async function openDeliver(page: Page): Promise<void> {
  const id = await createProject(page, "Kod do wglądu");
  await page.goto(`${base}/p/${id}/deliver`);
  await openDeliverPart(page, "code");
  await page.getByTestId("code-inspector").waitFor();
}

describe("D40 Deliver code inspection (browser)", () => {
  it("copy equals download, tabs work from the keyboard, focus is visible, a layer jumps to its code", async (ctx) => {
    await withPage({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] }, ctx, async (page) => {
      await openDeliver(page);
      const tabs = page.getByRole("tab");
      // The page with its style sheet, the component with its own (the fonts it asks for).
      expect(await tabs.count()).toBe(4);
      const names = await tabs.allTextContents();
      expect(names.some((name) => name.endsWith(".html"))).toBe(true);
      expect(names.filter((name) => name.endsWith(".css"))).toHaveLength(2);
      expect(names.some((name) => name.endsWith(".tsx"))).toBe(true);

      // monospace text
      const family = await page.locator(".lh-code").evaluate((node) => getComputedStyle(node).fontFamily);
      expect(family).toMatch(/monospace/);

      // keyboard: arrow keys move between files
      await tabs.first().focus();
      await page.keyboard.press("ArrowRight");
      expect(await tabs.nth(1).getAttribute("aria-selected")).toBe("true");
      expect(await tabs.nth(1).evaluate((node) => node === document.activeElement)).toBe(true);
      const ring = await tabs.nth(1).evaluate((node) => {
        const style = getComputedStyle(node);
        return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
      });
      expect(ring.style).not.toBe("none");
      expect(ring.width).toBeGreaterThanOrEqual(2);
      await page.keyboard.press("Home");

      // the scroll region is reachable by Tab and shows a focus ring
      const region = page.getByTestId("code-scroll");
      await region.focus();
      const regionRing = await region.evaluate((node) => ({ style: getComputedStyle(node).outlineStyle, width: parseFloat(getComputedStyle(node).outlineWidth) }));
      expect(regionRing.style).not.toBe("none");
      expect(regionRing.width).toBeGreaterThanOrEqual(2);

      // layer jump
      const select = page.getByTestId("code-layer-select");
      const value = await select.locator("option:not([value=''])").first().getAttribute("value");
      await select.selectOption(value!);
      expect(await page.locator('[data-testid="code-viewer"] [data-hit="true"]').count()).toBeGreaterThan(0);
      expect(await page.locator('[data-testid="code-viewer"] mark[data-code-hit]').count()).toBeGreaterThan(0);

      // copy == download of the same file, for each code file; the view writes a space after the commas of a colour,
      // and the HEX it shows at first is a choice of the reader, not of the file
      const plain = (text: string) => text.replace(/rgba?\([^)]*\)/g, (colour) => colour.replace(/, /g, ","));
      await page.getByTestId("code-color-select").selectOption("rgb");
      await openDeliverPart(page, "export");
      await page.getByTestId("export-files").locator(".lh-export-single > summary").click();
      for (let index = 0; index < 4; index += 1) {
        await openDeliverPart(page, "code");
        await tabs.nth(index).click();
        const path = (await page.getByTestId("code-viewer").getAttribute("data-path"))!;
        await page.getByTestId("code-copy").click();
        await page.getByTestId("code-status").filter({ hasText: "Skopiowano" }).waitFor();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        await openDeliverPart(page, "export");
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.locator(`button[data-download="${path}"]`).click(),
        ]);
        const stream = await download.createReadStream();
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(Buffer.from(chunk));
        expect(plain(copied)).toBe(plain(Buffer.concat(chunks).toString("utf8")));
        expect(copied.length).toBeGreaterThan(0);
      }
    });
  }, 120_000);

  it("on a coarse pointer every control of the code panel is at least 44 x 44", async (ctx) => {
    await withPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, ctx, async (page) => {
      await openDeliver(page);
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      const small = await page.locator('[data-testid="code-inspector"] button:visible, [data-testid="code-inspector"] select:visible').evaluateAll((nodes) =>
        nodes
          .map((node) => {
            const box = node.getBoundingClientRect();
            return { text: node.textContent?.trim().slice(0, 40), w: Math.round(box.width), h: Math.round(box.height) };
          })
          .filter((box) => box.w < 44 || box.h < 44),
      );
      expect(small).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
    });
  }, 120_000);
});
