/**
 * @vitest-environment node
 *
 * D06 browser check (real headless Chromium, production build, loopback only): an image added
 * to the project is drawn with its real pixels
 *   - as an image fill of a frame (cover, centred) on the canvas,
 *   - as an image layer on the canvas,
 *   - in the Deliver area PNG export (fills and layers),
 * the ImageAdjust preview shows the real mean colour, and removing the asset gives a visible,
 * Polish "missing" state on the canvas and a refused export (never a flat stand-in colour).
 * The fixture PNG is generated here; no user files are read. Screenshots go to an OS temp dir,
 * or to docs/production-plan/evidence/D06-IMAGE-FILLS with D06_BROWSER_WRITE=1 (the screenshot
 * names get the D06_BROWSER_LABEL prefix, default "after").
 * Set D06_DEV_URL to drive an already running server instead of building (iteration only).
 */
import { openDeliverPart } from "../test/browserApp.ts";
import { fromProjectMenu } from "../test/designBarPage.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";
import { encodePng, gridRgba, type Rgba4 } from "../test/pngFixture.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const LABEL = process.env.D06_BROWSER_LABEL ?? "after";
const OUT =
  process.env.D06_BROWSER_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence/D06-IMAGE-FILLS")
    : fs.mkdtempSync(path.join(os.tmpdir(), "d06-browser-"));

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
  if (process.env.D06_DEV_URL) {
    base = process.env.D06_DEV_URL;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d06-dist-"));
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

type Rgb = [number, number, number];
const near = (a: Rgb, b: Rgb, tol = 8) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** 40x40 fixture: four flat quadrants, so every position check is unambiguous. */
const TL: Rgb = [220, 30, 30];
const TR: Rgb = [30, 170, 60];
const BL: Rgb = [30, 60, 220];
const BR: Rgb = [240, 200, 20];
function quadrantPng(): Uint8Array {
  const texel = (x: number, y: number): Rgba4 => {
    const c = y < 20 ? (x < 20 ? TL : TR) : x < 20 ? BL : BR;
    return [c[0], c[1], c[2], 255];
  };
  return encodePng(40, 40, gridRgba(40, 40, texel));
}
const MEAN: Rgb = [
  Math.round((TL[0] + TR[0] + BL[0] + BR[0]) / 4),
  Math.round((TL[1] + TR[1] + BL[1] + BR[1]) / 4),
  Math.round((TL[2] + TR[2] + BL[2] + BR[2]) / 4),
];

/** Pixels of a PNG (as bytes) at the given points, decoded by the browser. */
async function samplePng(page: Page, png: Buffer, points: Array<[number, number]>): Promise<{ size: [number, number]; px: Rgb[] }> {
  return page.evaluate(
    async ({ b64, pts }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const cv = new OffscreenCanvas(bmp.width, bmp.height);
      const g = cv.getContext("2d")!;
      g.drawImage(bmp, 0, 0);
      return {
        size: [bmp.width, bmp.height] as [number, number],
        px: pts.map(([x, y]) => {
          const d = g.getImageData(x, y, 1, 1).data;
          return [d[0]!, d[1]!, d[2]!] as Rgb;
        }),
      };
    },
    { b64: png.toString("base64"), pts: points },
  );
}

describe("D06 browser: image fills and image layers carry real pixels", () => {
  it("canvas, ImageAdjust preview, area PNG export and the missing state", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: "pl-PL",
      acceptDownloads: true,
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
      fs.mkdirSync(OUT, { recursive: true });
      const shotPath = (name: string) => path.join(OUT, `d06-${LABEL}-${name}.png`);
      const shot = (name: string) => page.screenshot({ path: shotPath(name) });
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("D06 obrazy");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const designUrl = page.url();
      const projectId = designUrl.match(/\/p\/([^/]+)\//)![1]!;
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      const settle = (ms = 500) => page.waitForTimeout(ms);
      const setNum = async (label: string, value: number) => {
        const field = page.getByLabel(label, { exact: true });
        await field.fill(String(value));
        await field.press("Enter");
      };
      const savedLocally = async () => {
        await page.waitForTimeout(900);
        await page.getByText(/Zapisano lokalnie/).first().waitFor();
      };
      /** Rendered colour at a world point, read from a screenshot of the canvas. */
      const pixel = async (wx: number, wy: number): Promise<Rgb> => {
        const [cx, cy, z] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        const png = await canvas.screenshot();
        const sampled = await samplePng(page, png, [[Math.round((wx - cx) * z), Math.round((wy - cy) * z)]]);
        return sampled.px[0]!;
      };
      const waitPixel = async (wx: number, wy: number, want: Rgb, label: string) => {
        const deadline = Date.now() + 15_000;
        let got: Rgb = [0, 0, 0];
        while (Date.now() < deadline) {
          got = await pixel(wx, wy).catch(() => [0, 0, 0] as Rgb);
          if (near(got, want)) return;
          await page.waitForTimeout(200);
        }
        throw new Error(`${label}: canvas pixel ${hex(got)} != ${hex(want)}`);
      };

      // 1. Add the image to the project (import wizard, generated PNG), place it as an image layer.
      await fromProjectMenu(page, "Importuj…");
      await page.getByRole("dialog", { name: /Importuj plik/i }).waitFor();
      await page.getByLabel(/wybierz plik svg/i).setInputFiles({
        name: "d06-quadrants.png",
        mimeType: "image/png",
        buffer: Buffer.from(quadrantPng()),
      });
      const confirm = page.getByRole("button", { name: /potwierdź import/i });
      await confirm.waitFor();
      await page.waitForFunction(() => {
        const b = [...document.querySelectorAll("button")].find((x) => /potwierdź import/i.test(x.textContent ?? ""));
        return b && !(b as HTMLButtonElement).disabled;
      });
      await confirm.click();
      await page.getByRole("dialog", { name: /Importuj plik/i }).waitFor({ state: "detached" });
      await fromProjectMenu(page, "Zasoby…");
      const assetPanel = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
      await assetPanel.waitFor();
      await assetPanel.getByRole("button", { name: /^Umieść ./ }).click();
      if (await assetPanel.isVisible()) await assetPanel.getByRole("button", { name: "Zamknij", exact: true }).click();
      await assetPanel.waitFor({ state: "detached" });
      await settle(800);
      // It is placed in the middle of the view and selected (P1-B-05); the pixels below are read at 20,20.
      await setNum("X", 20);
      await setNum("Y", 20);

      // 2. A frame with an 80x40 box and an image fill.
      await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + 500, box.y + 200);
      await page.mouse.down();
      await page.mouse.move(box.x + 640, box.y + 280, { steps: 6 });
      await page.mouse.up();
      await settle();
      await setNum("Szerokość", 80);
      await setNum("Wysokość", 40);
      await setNum("X", 200);
      await setNum("Y", 40);
      await page.getByRole("button", { name: "Dodaj wypełnienie" }).click();
      await settle();
      await page.getByLabel("Wypełnienie 1: rodzaj").selectOption("image");
      await settle(800);

      // 3. Canvas pixels: the fill shows the quadrants of the real image at their positions
      //    (cover, centred: 80x40 box, 40x40 source -> top and bottom thirds are cropped).
      const cameraBefore = await canvas.getAttribute("data-camera");
      await page.mouse.click(box.x + 900, box.y + 600); // deselect
      await settle();
      // Owner decision 2026-12-21: panels that open or close with the selection resize the canvas,
      // but the camera stays where the user works.
      expect(await canvas.getAttribute("data-camera")).toBe(cameraBefore);
      await canvas.screenshot({ path: shotPath("1-canvas") });
      await waitPixel(200 + 20, 40 + 10, TL, "fill top-left quadrant");
      await waitPixel(200 + 60, 40 + 10, TR, "fill top-right quadrant");
      await waitPixel(200 + 20, 40 + 30, BL, "fill bottom-left quadrant");
      await waitPixel(200 + 60, 40 + 30, BR, "fill bottom-right quadrant");
      // The image layer placed at (20,20), 40x40, draws the same image.
      await waitPixel(20 + 10, 20 + 10, TL, "layer top-left quadrant");
      await waitPixel(20 + 30, 20 + 30, BR, "layer bottom-right quadrant");
      expect(await page.locator("[data-fill-issue]").count()).toBe(0);

      // 4. ImageAdjust preview of the image layer uses the real pixels.
      await page.getByRole("treeitem", { name: /, obraz$/ }).first().click();
      await settle(600);
      const sample = page.getByTestId("image-adjust-sample");
      await sample.waitFor();
      const preview = page.getByTestId("image-adjust-preview");
      expect(await preview.getAttribute("data-preview-size")).toBe("40x40");
      expect(await sample.textContent()).toContain(hex(MEAN));
      await page.getByRole("region", { name: "Obraz", exact: true }).screenshot({ path: shotPath("2-image-adjust") });
      await page.getByRole("spinbutton", { name: "Ekspozycja" }).fill("1");
      await page.getByRole("spinbutton", { name: "Ekspozycja" }).press("Enter");
      await settle(600);
      // +1 EV doubles each channel of every pixel (clamped at 255) before the mean is taken.
      const exposed = [0, 1, 2].map((i) =>
        Math.round([TL, TR, BL, BR].reduce((sum, c) => sum + Math.min(255, c[i]! * 2), 0) / 4),
      ) as Rgb;
      const adjustedMean = (await sample.textContent())!.match(/#[0-9a-f]{6}/i)![0];
      expect(adjustedMean).not.toBe(hex(MEAN));
      const adjustedRgb = adjustedMean.slice(1).match(/../g)!.map((h) => parseInt(h, 16)) as Rgb;
      expect(near(adjustedRgb, exposed, 2), `${adjustedMean} vs ${hex(exposed)}`).toBe(true);
      await page.getByRole("button", { name: "Resetuj korekty" }).click();
      await settle(400);

      // The slider: the picture on the canvas follows the thumb that is still held; letting go is one undo step.
      const slider = page.getByRole("slider", { name: "Ekspozycja" });
      const track = (await slider.boundingBox())!;
      await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
      await page.mouse.down();
      await page.mouse.move(track.x + track.width - 1, track.y + track.height / 2, { steps: 8 });
      const bright = TL.map((channel) => Math.min(255, channel * 8)) as Rgb;
      await waitPixel(20 + 10, 20 + 10, bright, "layer top-left quadrant while the slider is held");
      expect(await page.getByRole("spinbutton", { name: "Ekspozycja" }).inputValue()).toBe("3");
      expect((await sample.textContent())!).not.toContain(hex(MEAN));
      await page.getByRole("region", { name: "Obraz", exact: true }).screenshot({ path: shotPath("2-image-slider") });
      await page.mouse.up();
      await settle(400);
      expect(await page.getByRole("spinbutton", { name: "Ekspozycja" }).inputValue()).toBe("3");
      await page.keyboard.press("ControlOrMeta+z");
      await waitPixel(20 + 10, 20 + 10, TL, "layer top-left quadrant after one undo");
      expect(await page.getByRole("spinbutton", { name: "Ekspozycja" }).inputValue()).toBe("0");
      await savedLocally();

      // 5. Deliver: area PNG export contains the fill and the layer with real pixels.
      await page.goto(`${base}/p/${projectId}/deliver`);
      await openDeliverPart(page, "export-areas");
      await page.getByTestId("export-areas-card").waitFor();
      const card = page.getByTestId("export-areas-card");
      await card.locator("summary", { hasText: "Własny wycinek strony" }).click();
      await card.getByLabel("Nazwa obszaru").fill("Obrazy");
      await card.locator("#export-area-x").fill("0");
      await card.locator("#export-area-y").fill("0");
      await card.locator("#export-area-width").fill("300");
      await card.locator("#export-area-height").fill("120");
      await card.getByRole("button", { name: "Dodaj obszar" }).click();
      await card.locator("#export-area-scale").selectOption("1");
      await card.getByTestId("export-area-take").click();
      await card.getByTestId("export-area-result").waitFor();
      expect(await card.getByTestId("export-area-status").textContent()).toMatch(/^Pobrano 1 plik PNG/);
      const download = page.waitForEvent("download");
      await card.getByRole("button", { name: /^Pobierz .*\.png$/ }).click();
      const file = await download;
      const exportPath = path.join(OUT, `d06-${LABEL}-3-area-export.png`);
      await file.saveAs(exportPath);
      const exported = fs.readFileSync(exportPath);
      const sampled = await samplePng(page, exported, [
        [20 + 10, 20 + 10],
        [20 + 30, 20 + 30],
        [200 + 20, 40 + 10],
        [200 + 60, 40 + 10],
        [200 + 20, 40 + 30],
        [200 + 60, 40 + 30],
      ]);
      expect(sampled.size).toEqual([300, 120]);
      const [l1, l4, f1, f2, f3, f4] = sampled.px;
      expect(near(l1!, TL), `export layer TL ${hex(l1!)}`).toBe(true);
      expect(near(l4!, BR), `export layer BR ${hex(l4!)}`).toBe(true);
      expect(near(f1!, TL), `export fill TL ${hex(f1!)}`).toBe(true);
      expect(near(f2!, TR), `export fill TR ${hex(f2!)}`).toBe(true);
      expect(near(f3!, BL), `export fill BL ${hex(f3!)}`).toBe(true);
      expect(near(f4!, BR), `export fill BR ${hex(f4!)}`).toBe(true);

      await savedLocally(); // the export area was added on Deliver; keep it across the reloads below
      // 6. Remove the asset: the canvas says so (Polish) and draws the striped placeholder;
      //    the export refuses instead of writing a PNG without the image.
      await page.goto(designUrl);
      await canvas.waitFor();
      await settle(800);
      await fromProjectMenu(page, "Zasoby…");
      await assetPanel.waitFor();
      await assetPanel.getByRole("button", { name: /^Usuń ./ }).click();
      await assetPanel.getByRole("button", { name: "Zamknij", exact: true }).click();
      await settle(800);
      const issue = page.locator('[data-fill-issue="missing"]');
      await issue.waitFor();
      expect(await issue.textContent()).toBe("Brak obrazu wypełnienia");
      await canvas.screenshot({ path: shotPath("4-missing") });
      await shot("4-missing-page");
      // Grey stripes (226 / 190, a little blended by canvas scaling), below the label badge.
      // The camera and overlays settle after the asset panel closes, so sample until the row is
      // stable grey or the deadline passes; the assertion below still decides.
      const isGrey = (c: Rgb) => Math.abs(c[0] - c[1]) <= 3 && Math.abs(c[1] - c[2]) <= 3;
      let row: Rgb[] = [];
      for (const deadline = Date.now() + 15_000; ; ) {
        row = [];
        for (let wx = 205; wx <= 275; wx += 5) row.push(await pixel(wx, 40 + 33));
        if (row.every(isGrey) || Date.now() > deadline) break;
        await page.waitForTimeout(200);
      }
      const reds = row.map((c) => c[0]);
      expect(row.every((c) => Math.abs(c[0] - c[1]) <= 3 && Math.abs(c[1] - c[2]) <= 3), `not grey: ${row.map(hex)}`).toBe(true);
      expect(Math.min(...reds)).toBeGreaterThanOrEqual(186);
      expect(Math.max(...reds)).toBeLessThanOrEqual(230);
      expect(Math.max(...reds) - Math.min(...reds), "stripes, not a flat colour").toBeGreaterThanOrEqual(20);
      await savedLocally();
      await page.goto(`${base}/p/${projectId}/deliver`);
      await openDeliverPart(page, "export-areas");
      const card2 = page.getByTestId("export-areas-card");
      await card2.getByTestId("export-area-list").waitFor();
      await card2.locator("#export-area-scale").selectOption("1");
      await card2.getByTestId("export-area-take").click();
      const alert = card2.getByTestId("export-area-status");
      await alert.waitFor();
      expect(await alert.textContent()).toContain("używa obrazów, których nie ma w projekcie");
      expect(await card2.getByTestId("export-area-result").count()).toBe(0);

      expect(problems).toEqual([]);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);
});
