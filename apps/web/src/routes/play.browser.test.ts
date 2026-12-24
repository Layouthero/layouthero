/**
 * @vitest-environment node
 *
 * Prototype preview in real headless Chromium (production build, loopback only, no network).
 * A project with two frames (solid red and solid blue) is imported through the real `.lhproj` import,
 * the brief links them through its legacy-key move into the project (as Plan does), and the preview
 * is opened from Design. The pixels of the rendered frames are read back from the page.
 * Nothing is written to the repository: failure screenshots go to an OS temp dir unless PLAY_WRITE=1.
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
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { makeNode, packFixture } from "../product/go14.browserFixtures";
import { playBrief } from "../play/playFixture.test.util";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WRITE = process.env.PLAY_WRITE === "1";
const EVIDENCE_DIR = WRITE ? path.join(repoDir, "docs/production-plan/evidence/M6-05-play") : fs.mkdtempSync(path.join(os.tmpdir(), "play-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "play-dist-"));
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

const RED = { r: 220, g: 38, b: 38 };
const BLUE = { r: 37, g: 99, b: 235 };

/** Invented document: two root frames, A solid red and B solid blue, 300 x 200 CSS px each. */
function twoFrameDocument(title: string): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const frame = (id: string, name: string, x: number, color: { r: number; g: number; b: number }) =>
    makeNode({
      id: parseId(id),
      kind: "frame",
      name,
      geometry: { x, y: 0, width: 300, height: 200, rotation: 0 },
      paint: { kind: "solid", ...color, a: 255 },
    });
  const nodes = [frame("frame-a", "Ekran A", 0, RED), frame("frame-b", "Ekran B", 400, BLUE)];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-play"),
      project_id: parseId("proj-play"),
      title,
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Strona 1", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

async function openContext(width: number, colorScheme: "light" | "dark" = "light"): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width, height: 900 }, locale: "pl-PL", colorScheme });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

async function importProject(page: Page, title: string): Promise<string> {
  const bytes = await packFixture(twoFrameDocument(title));
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "play.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

/** The brief reaches the project through its legacy-key move, the same path Plan uses on first open. */
async function seedBrief(page: Page, projectId: string, title: string): Promise<void> {
  const brief = playBrief({ home: "frame-a", detail: "frame-b", ghost: "frame-gone" });
  await page.evaluate(
    ([key, json]) => window.localStorage.setItem(key, json),
    [`layouthero.brief.${projectId}`, JSON.stringify({ ...brief, title })] as const,
  );
}

interface Sampled {
  naturalWidth: number;
  naturalHeight: number;
  frameId: string | null;
  scale: number;
  center: number[];
  corners: number[][];
}

/** Reads the pixels of the shown frame image back through a canvas. */
async function samplePixels(page: Page): Promise<Sampled> {
  return page.getByTestId("play-frame-img").evaluate(async (node) => {
    const img = node as HTMLImageElement;
    // The picture for this screen can take the place of the first one while that is read.
    await img.decode().catch(() => img.decode());
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    return {
      naturalWidth: w,
      naturalHeight: h,
      frameId: img.getAttribute("data-frame-id"),
      scale: Number(img.getAttribute("data-raster-scale")),
      center: at(Math.floor(w / 2), Math.floor(h / 2)),
      corners: [at(2, 2), at(w - 3, 2), at(2, h - 3), at(w - 3, h - 3)],
    };
  });
}

function expectSolid(sample: Sampled, color: { r: number; g: number; b: number }) {
  const near = (px: number[]) =>
    Math.abs(px[0]! - color.r) <= 2 && Math.abs(px[1]! - color.g) <= 2 && Math.abs(px[2]! - color.b) <= 2 && px[3] === 255;
  expect(near(sample.center), `center ${sample.center} vs ${JSON.stringify(color)}`).toBe(true);
  for (const corner of sample.corners) expect(near(corner), `corner ${corner} vs ${JSON.stringify(color)}`).toBe(true);
}

async function waitForFrame(page: Page, frameId: string): Promise<void> {
  await page.locator(`[data-testid="play-frame-img"][data-frame-id="${frameId}"]`).waitFor();
}

async function failShot(page: Page, name: string) {
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) }).catch(() => undefined);
}

describe("prototype preview in Chromium", () => {
  it("opens from Design, renders real pixels, follows a transition, goes Back and ends with Escape", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await openContext(1440);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    try {
      const projectId = await importProject(page, "Podgląd testowy");
      await seedBrief(page, projectId, "Podgląd testowy");
      await page.reload();

      // Design: select frame A, then "Podgląd prototypu" starts on exactly that frame.
      const designUrl = new URL(page.url()).pathname + new URL(page.url()).search;
      await page.getByRole("treeitem", { name: /Ekran A/ }).first().click();
      await page.getByTestId("open-prototype-preview").click();
      await page.waitForURL(new RegExp(`/p/${projectId}/play\\?frame=frame-a$`));
      await page.getByTestId("play-frame-name").waitFor();
      expect(await page.getByTestId("play-frame-name").innerText()).toBe("Ramka: Ekran A");

      // Frame A: real renderer pixels of a 300 x 200 frame. The first picture has twice as many, the one for this screen follows it.
      await waitForFrame(page, "frame-a");
      const a = await samplePixels(page);
      expect([a.naturalWidth, a.naturalHeight]).toEqual([300 * a.scale, 200 * a.scale]);
      expectSolid(a, RED);
      expect(await page.getByTestId("play-live").innerText()).toBe("Ramka: Ekran A. Przejścia: 1.");

      // The transition is a real brief action; the blocked ones are listed disabled with their reason.
      const open = page.getByRole("button", { name: "Otwórz szczegóły → Szczegóły" });
      expect(await open.isEnabled()).toBe(true);
      expect(await page.getByTestId("play-transition-act-ghost").isDisabled()).toBe(true);
      expect(await page.getByTestId("play-reason-act-ghost").getAttribute("data-code")).toBe("MISSING_FRAME");
      expect(await page.getByTestId("play-transition-act-dangling").isDisabled()).toBe(true);

      await open.focus();
      await page.keyboard.press("Enter");
      await waitForFrame(page, "frame-b");
      const b = await samplePixels(page);
      expect([b.naturalWidth, b.naturalHeight]).toEqual([300 * b.scale, 200 * b.scale]);
      expectSolid(b, BLUE);
      expect(await page.getByTestId("play-frame-name").innerText()).toBe("Ramka: Ekran B");
      expect(await page.getByTestId("play-live").innerText()).toBe("Ramka: Ekran B. Przejścia: 1.");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("play-frame-name");

      // Back returns to A, with A's pixels again.
      await page.getByTestId("play-back").click();
      await waitForFrame(page, "frame-a");
      expectSolid(await samplePixels(page), RED);
      expect(await page.getByTestId("play-back").isDisabled()).toBe(true);

      // "Od początku" after a walk returns to the start frame of this session.
      await page.getByRole("button", { name: "Otwórz szczegóły → Szczegóły" }).click();
      await waitForFrame(page, "frame-b");
      await page.getByTestId("play-restart").click();
      await waitForFrame(page, "frame-a");

      // Escape leaves the preview for the Design page it was opened from.
      await page.keyboard.press("Escape");
      await page.waitForURL(new RegExp(`${designUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
      expect(page.url()).not.toContain("/play");
      expect(problems).toEqual([]);
    } catch (error) {
      await failShot(page, "flow-failure");
      throw error;
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 300_000);

  it("leaving Play restores page, camera and selection: Escape, the button and the browser's Back", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await openContext(1440);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    try {
      const projectId = await importProject(page, "Powrót z podglądu");
      await seedBrief(page, projectId, "Powrót z podglądu");
      await page.reload();
      const canvas = page.locator("[data-camera]");
      const camera = () => canvas.getAttribute("data-camera");
      const selected = () => page.locator('[role="treeitem"][aria-selected="true"]').allInnerTexts();
      await page.getByRole("treeitem", { name: /Ekran B/ }).first().click();

      // Untouched camera (automatic fit) first, then one the user zoomed and panned.
      for (const [step, leave] of [
        ["fit", () => page.keyboard.press("Escape")],
        ["moved", () => page.getByTestId("play-end").click()],
        ["back", () => page.goBack()],
        // Opened through a `?node=` link: what was selected later wins over the link.
        ["node-link", () => page.keyboard.press("Escape")],
      ] as const) {
        if (step === "node-link") {
          await page.goto(`${base}/p/${projectId}/design/overview?node=frame-a`);
          await expect.poll(selected, { timeout: 30_000 }).toEqual([expect.stringMatching(/Ekran A/)]);
          await page.getByRole("treeitem", { name: /Ekran B/ }).first().click();
        }
        if (step === "moved") {
          const fitted = await camera();
          const box = (await canvas.boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.keyboard.down("Control");
          await page.mouse.wheel(0, -240);
          await page.keyboard.up("Control");
          await page.mouse.wheel(130, 70);
          await expect.poll(camera).not.toBe(fitted);
        }
        const before = { camera: await camera(), selected: await selected(), path: new URL(page.url()).pathname };
        expect(before.selected.join(), step).toMatch(/Ekran B/);
        await page.getByTestId("open-prototype-preview").click();
        await waitForFrame(page, "frame-b");
        await leave();
        await page.waitForURL((url) => url.pathname === before.path);
        await canvas.waitFor();
        await expect.poll(camera, { message: step, timeout: 30_000 }).toBe(before.camera);
        await expect.poll(selected, { message: step, timeout: 30_000 }).toEqual(before.selected);
      }
      expect(problems).toEqual([]);
    } catch (error) {
      await failShot(page, "restore-failure");
      throw error;
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 300_000);

  it("Plan opens a chooser of linked frames; 'Zakończ podgląd' returns to Plan; the frame fits at 390 and 1440 px, light and dark", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    for (const [width, scheme] of [[390, "dark"], [1440, "light"]] as const) {
      const context = await openContext(width, scheme);
      const page = await context.newPage();
      try {
        const projectId = await importProject(page, `Podgląd ${width}`);
        await seedBrief(page, projectId, `Podgląd ${width}`);
        await page.goto(`${base}/p/${projectId}/plan`);
        // On a wide window the preview stands in the header, as on every stage.
        await page.getByTestId(width >= 1000 ? "open-prototype-preview" : "plan-open-prototype").click();
        await page.waitForURL(new RegExp(`/p/${projectId}/play$`));
        // A phone keeps both answers about the start frame behind one control.
        if (width === 390) await page.getByTestId("play-start-menu").click();
        await page.getByTestId("play-start-choose").click();
        const chooser = page.getByTestId("play-chooser");
        await chooser.waitFor();
        // Frames the brief links to and that exist: A and B. The deleted frame and the unlinked screen are not offered.
        expect((await chooser.getByRole("link").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim())).toEqual([
          "Lista Ramka: Ekran A",
          "Szczegóły Ramka: Ekran B",
        ]);
        // Each card shows the real picture of its frame.
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="play-chooser"] [data-picture="ready"] img').length === 2);
        await chooser.getByRole("link", { name: /Szczegóły/ }).click();
        await waitForFrame(page, "frame-b");
        expectSolid(await samplePixels(page), BLUE);

        // Fit: the image never overflows the viewport and keeps the frame's 3:2 shape.
        const box = (await page.getByTestId("play-frame-img").boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
        expect(Math.abs(box.width / box.height - 1.5)).toBeLessThan(0.02);
        if (width === 390) expect(box.width).toBeLessThan(390);
        else expect(box.width).toBeCloseTo(300, 0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await page.getByTestId(width === 390 ? "play-more" : "play-help").click();
        expect(await page.getByTestId("play-limits").innerText()).toMatch(/Z animacji pokazuje tylko przenikanie/);

        await page.getByTestId("play-end").click();
        await page.waitForURL(new RegExp(`/p/${projectId}/plan$`));
      } catch (error) {
        await failShot(page, `fit-${width}-failure`);
        throw error;
      } finally {
        await context.close();
      }
    }
    expect(externalRequests).toBe(0);
  }, 300_000);

  it("a project whose brief links no frames still offers its frames", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await openContext(1440);
    const page = await context.newPage();
    try {
      const projectId = await importProject(page, "Pusty podgląd");
      await page.goto(`${base}/p/${projectId}/play`);
      await page.getByTestId("play-start-choose").click();
      const chooser = page.getByTestId("play-chooser");
      await chooser.waitFor();
      expect((await chooser.getByRole("link").allInnerTexts()).map((text) => text.trim())).toEqual(["Ekran A", "Ekran B"]);
      await chooser.getByRole("link", { name: "Ekran B" }).click();
      await waitForFrame(page, "frame-b");
    } finally {
      await context.close();
    }
  }, 300_000);
});
