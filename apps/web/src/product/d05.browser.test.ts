/**
 * @vitest-environment node
 *
 * D05 browser check (real headless Chromium, production build, loopback only): a frame moved to
 * x=20000 (and then to x=-3000) through the inspector is brought into view with "Dopasuj
 * zaznaczenie" and is drawn on the canvas, with no scene error. Canvas pixels are read back from
 * a canvas screenshot. Output goes to an OS temp dir, or to
 * docs/production-plan/evidence/D05-LARGE-PAGES with D05_BROWSER_WRITE=1.
 * Set D05_DEV_URL to drive an already running dev server instead of building (iteration only).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.D05_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/D05-LARGE-PAGES/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "d05-browser-"));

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
  if (process.env.D05_DEV_URL) {
    base = process.env.D05_DEV_URL;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d05-dist-"));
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


interface Probe {
  docRevision: number;
  docWire: string;
  renderWindow: { x: number; y: number; width: number; height: number; scale: number } | null;
  nodes: Array<{ id: string; x: number; y: number; width: number; height: number }> | null;
}
type Rgb = [number, number, number];

const near = (a: Rgb, b: Rgb) => a.every((v, i) => Math.abs(v - b[i]!) <= 6);
const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

describe("D05 browser: frames far from the origin are drawn", () => {
  it("a frame at x=20000 and at x=-3000 is drawn after Dopasuj zaznaczenie, with no scene error", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pl-PL" });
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
      await page.getByLabel(/Nazwa projektu/i).fill("D05 duza strona");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.getByRole("application", { name: "Płótno projektu" });
      await canvas.waitFor();
      fs.mkdirSync(OUT, { recursive: true });
      const shot = (name: string) => page.screenshot({ path: path.join(OUT, `d05-${name}.png`) });
      const probe = (): Promise<Probe> => canvas.evaluate((el) => (el as unknown as { __lhProbe: () => Probe }).__lhProbe());
      const settle = (ms = 400) => page.waitForTimeout(ms);
      const alerts = () => page.locator(".lh-canvas-alert").allInnerTexts();
      const setNum = async (label: string, value: number) => {
        const field = page.getByLabel(label, { exact: true });
        await field.fill(String(value));
        await field.press("Enter");
      };
      /** Rendered colour at a world point, read from the canvas screenshot. */
      const pixel = async (wx: number, wy: number): Promise<Rgb> => {
        const [cx, cy, z] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        const png = await canvas.screenshot();
        return page.evaluate(
          async ({ b64, x, y }) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
            const cv = new OffscreenCanvas(bmp.width, bmp.height);
            const g = cv.getContext("2d")!;
            g.drawImage(bmp, 0, 0);
            const d = g.getImageData(x, y, 1, 1).data;
            return [d[0]!, d[1]!, d[2]!] as Rgb;
          },
          { b64: png.toString("base64"), x: Math.round((wx - cx) * z), y: Math.round((wy - cy) * z) },
        );
      };
      const waitPixel = async (wx: number, wy: number, want: Rgb, label: string) => {
        const deadline = Date.now() + 15_000;
        let got: Rgb = [0, 0, 0];
        while (Date.now() < deadline) {
          got = await pixel(wx, wy).catch(() => [0, 0, 0] as Rgb);
          if (near(got, want)) return;
          await page.waitForTimeout(150);
        }
        throw new Error(`${label}: pixel ${hex(got)} != ${hex(want)}`);
      };

      // 1. A frame, drawn on the canvas.
      await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + 200, box.y + 150);
      await page.mouse.down();
      await page.mouse.move(box.x + 520, box.y + 330, { steps: 6 });
      await page.mouse.up();
      await settle();
      await setNum("Szerokość", 400);
      await setNum("Wysokość", 240);
      await setNum("Y", 100);

      // 2. Move it far away through the inspector, then fit the selection.
      const fitAndCheck = async (x: number, label: string) => {
        await setNum("X", x);
        await settle();
        await page.getByRole("button", { name: "Dopasuj zaznaczenie" }).click();
        await settle(600);
        await shot(label);
        // No scene error (D05 used to replace the whole world with one).
        expect(await alerts(), `${label}: scene error shown`).toEqual([]);
        const state = await probe();
        const frameNode = state.nodes!.find((n) => n.width === 400 && n.height === 240)!;
        expect(frameNode.x).toBe(x);
        const w = state.renderWindow!;
        expect(frameNode.x).toBeGreaterThanOrEqual(w.x);
        expect(frameNode.x + frameNode.width).toBeLessThanOrEqual(w.x + w.width);
        // The frame is drawn: its default fill is white; the canvas behind it is not.
        await waitPixel(frameNode.x + 200, frameNode.y + 120, [255, 255, 255], `${label}: frame centre`);
        const outside = await pixel(frameNode.x - 60, frameNode.y + 120);
        expect(near(outside, [255, 255, 255]), `${label}: background beside the frame is ${hex(outside)}`).toBe(false);
      };
      await fitAndCheck(20000, "1-frame-at-x-20000");
      await fitAndCheck(-3000, "2-frame-at-x-minus-3000");

      // 3. Back near the origin the same frame is drawn as well.
      await fitAndCheck(300, "3-frame-back-at-x-300");

      // 4. PF13, P1-B-01: far out the whole view is drawn, however large the page. A note that a part
      // is not drawn used to take its height from the canvas, and the canvas then changed its size
      // over and over: up to 18 s of drawing on a large page, then a crash.
      await setNum("Szerokość", 8000);
      await setNum("Wysokość", 5000);
      await settle();
      // The tutorial and the storage notice, which goes by itself, take height from the canvas as well.
      await page.getByRole("button", { name: "Pomiń samouczek" }).click();
      const notice = page.locator(".lh-storage-notice-close");
      if (await notice.isVisible()) await notice.click();
      await notice.waitFor({ state: "hidden" });
      await settle();
      const size = await canvas.getAttribute("data-view-size");
      const area = (await canvas.boundingBox())!;
      await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
      for (let zoom = Infinity; zoom > 0.1; ) {
        await page.keyboard.down("Control");
        await page.mouse.wheel(0, 12);
        await page.keyboard.up("Control");
        await settle(120);
        expect(await canvas.getAttribute("data-view-size", { timeout: 2000 }), `zoom ${zoom}`).toBe(size);
        const next = Number((await canvas.getAttribute("data-camera"))!.split(",")[2]);
        expect(next).toBeLessThan(zoom);
        zoom = next;
      }
      // Fitted, at about 10%: the four corners of the frame are on the screen, and drawn.
      await page.getByRole("button", { name: "Dopasuj zaznaczenie" }).click();
      await settle();
      const far = (await probe()).nodes!.find((n) => n.width === 8000)!;
      expect(far, JSON.stringify((await probe()).nodes)).toMatchObject({ x: 300, y: 100, height: 5000 });
      for (const [dx, dy] of [[200, 200], [7800, 200], [200, 4800], [7800, 4800], [4000, 2500]] as const) {
        await waitPixel(far.x + dx, far.y + dy, [255, 255, 255], `far out, ${dx},${dy}`);
      }
      await shot("4-zoomed-far-out");
      expect(problems).toEqual([]);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 180_000);
});
