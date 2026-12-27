/**
 * @vitest-environment node
 *
 * UX05 browser check (real headless Chromium, production build, loopback only):
 * create a frame and two rectangles by drawing, marquee-select all three, group with Ctrl+G,
 * drag one rectangle onto the frame row in the layer tree with the real mouse, reload from
 * IndexedDB and verify the tree. Skips with a reason when WASM/Chromium/build are missing.
 * Output goes to an OS temp dir, or to docs/production-plan/evidence/UX05/browser with
 * UX05_BROWSER_WRITE=1. It never touches the GO14 evidence.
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
const OUT = process.env.UX05_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX05/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux05-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux05-dist-"));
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

interface Item {
  name: string;
  level: number;
}

async function tree(page: Page): Promise<Item[]> {
  return page.getByRole("treeitem").evaluateAll((items) =>
    items.map((item) => ({
      name: (item.getAttribute("aria-label") ?? "").split(",")[0]!,
      level: Number(item.getAttribute("aria-level")),
    })),
  );
}

async function waitTree(page: Page, expected: Item[]): Promise<void> {
  const deadline = Date.now() + 20_000;
  let last: Item[] = [];
  while (Date.now() < deadline) {
    last = await tree(page);
    if (JSON.stringify(last) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`tree ${JSON.stringify(last)} != ${JSON.stringify(expected)}`);
}

describe("UX05 browser: group, drag reparent, reload", () => {
  it("groups with Ctrl+G, reparents by dragging in the tree and survives reload", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1200 }, locale: "pl-PL" });
    context.setDefaultTimeout(120_000);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("UX05 grupa");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      // UX01: a new blank project opens Design directly.
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const whole = (await canvas.boundingBox())!;
      // Below the row of tools that lies on the canvas.
      const box = { ...whole, y: whole.y + 60, height: whole.height - 60 };

      const draw = async (tool: string, x0: number, y0: number, x1: number, y1: number) => {
        await page.getByRole("button", { name: tool, exact: true }).click();
        await page.mouse.move(box.x + x0, box.y + y0);
        await page.mouse.down();
        await page.mouse.move(box.x + x1, box.y + y1, { steps: 6 });
        await page.mouse.up();
      };
      await draw("Ramka (F)", 20, 20, 200, 240);
      await waitTree(page, [{ name: "Ramka 1", level: 1 }]);
      await draw("Prostokąt (R)", 260, 30, 320, 80);
      await waitTree(page, [
        { name: "Prostokąt 1", level: 1 },
        { name: "Ramka 1", level: 1 },
      ]);
      await draw("Prostokąt (R)", 380, 140, 440, 190);
      await waitTree(page, [
        { name: "Prostokąt 2", level: 1 },
        { name: "Prostokąt 1", level: 1 },
        { name: "Ramka 1", level: 1 },
      ]);

      // Marquee over the whole canvas selects the frame and both rectangles; Ctrl+G groups them.
      await page.getByRole("button", { name: "Wybierz (V)" }).click().catch(async () => {
        await canvas.focus();
        await page.keyboard.press("v");
      });
      // The outermost pixels are the handle that makes the panel wider.
      await page.mouse.move(box.x + 12, box.y + 4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 12, box.y + box.height - 4, { steps: 8 });
      await page.mouse.up();
      await canvas.focus();
      await page.keyboard.press("Control+g");
      fs.mkdirSync(OUT, { recursive: true });
      await waitTree(page, [
        { name: "Grupa 1", level: 1 },
        { name: "Prostokąt 2", level: 2 },
        { name: "Prostokąt 1", level: 2 },
        { name: "Ramka 1", level: 2 },
      ]);
      await page.screenshot({ path: path.join(OUT, "ux05-grouped.png") });

      // Real mouse drag in the layer tree: child "Prostokąt 1" onto the frame row.
      const source = (await page.getByRole("treeitem", { name: /^Prostokąt 1,/ }).boundingBox())!;
      const target = (await page.getByRole("treeitem", { name: /^Ramka 1,/ }).boundingBox())!;
      await page.mouse.move(source.x + 60, source.y + source.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + 60, target.y + target.height / 2, { steps: 8 });
      expect(await page.getByRole("treeitem", { name: /^Ramka 1,/ }).getAttribute("data-drop")).toBe("inside");
      await page.mouse.up();
      const expected: Item[] = [
        { name: "Grupa 1", level: 1 },
        { name: "Prostokąt 2", level: 2 },
        { name: "Ramka 1", level: 2 },
        { name: "Prostokąt 1", level: 3 },
      ];
      await waitTree(page, expected);
      await page.screenshot({ path: path.join(OUT, "ux05-reparented.png") });

      await new Promise((resolve) => setTimeout(resolve, 800));
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && !/Zapisano lokalnie/.test((await page.locator("body").textContent()) ?? "")) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await page.reload();
      await canvas.waitFor();
      await waitTree(page, expected);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
