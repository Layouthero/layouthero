/**
 * @vitest-environment node
 *
 * Prototype links in real headless Chromium (production build, loopback only, no network).
 * A link is created through the inspector, a start frame is set, the preview opens at that start
 * frame and a click on the hotspot (real rendered pixels) opens frame B; Back returns, and a hotspot
 * is also activated from the keyboard. Nothing is written to the repository unless
 * PROTOTYPE_LINKS_WRITE=1 (screenshots go to docs/testing/evidence/prototype-links).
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

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WRITE = process.env.PROTOTYPE_LINKS_WRITE === "1";
const EVIDENCE_DIR = WRITE ? path.join(repoDir, "docs/testing/evidence/prototype-links") : fs.mkdtempSync(path.join(os.tmpdir(), "prototype-links-"));
if (WRITE) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "proto-dist-"));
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
const GREEN = { r: 22, g: 163, b: 74 };

/** Invented document: frame A (red) holds a green button; frame B is solid blue. 300 x 200 CSS px each. */
function prototypeDocument(title: string): Document {
  const iso = "2026-12-21T09:00:00.000Z";
  const frameA = makeNode({
    id: parseId("frame-a"), kind: "frame", name: "Ekran A", children: [parseId("btn-go")],
    geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
    paint: { kind: "solid", ...RED, a: 255 },
  });
  const button = makeNode({
    id: parseId("btn-go"), kind: "rect", name: "Przycisk dalej", parent_id: parseId("frame-a"),
    geometry: { x: 50, y: 60, width: 100, height: 50, rotation: 0 },
    paint: { kind: "solid", ...GREEN, a: 255 },
  });
  const frameB = makeNode({
    id: parseId("frame-b"), kind: "frame", name: "Ekran B",
    geometry: { x: 400, y: 0, width: 300, height: 200, rotation: 0 },
    paint: { kind: "solid", ...BLUE, a: 255 },
  });
  const nodes = [frameA, button, frameB];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-proto"), project_id: parseId("proj-proto"),
      title, created_at: iso, updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Strona 1", nodes, ordered_root_ids: [frameA.id, frameB.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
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
  const bytes = await packFixture(prototypeDocument(title));
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "proto.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

interface Sampled {
  naturalWidth: number;
  naturalHeight: number;
  frameId: string | null;
  center: number[];
  atButton: number[];
}

/** Reads the pixels of the shown frame image back through a canvas; `atButton` is the button's centre (frame A). */
async function samplePixels(page: Page): Promise<Sampled> {
  return page.getByTestId("play-frame-img").evaluate(async (node) => {
    const img = node as HTMLImageElement;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const at = (x: number, y: number) => [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data];
    const k = img.naturalWidth / 300;
    return {
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      frameId: img.getAttribute("data-frame-id"),
      center: at(img.naturalWidth - 6, img.naturalHeight - 6),
      atButton: at(100 * k, 85 * k),
    };
  });
}

function near(px: number[], color: { r: number; g: number; b: number }): boolean {
  return Math.abs(px[0]! - color.r) <= 2 && Math.abs(px[1]! - color.g) <= 2 && Math.abs(px[2]! - color.b) <= 2 && px[3] === 255;
}

async function waitForFrame(page: Page, frameId: string): Promise<void> {
  await page.locator(`[data-testid="play-frame-img"][data-frame-id="${frameId}"]`).waitFor();
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) }).catch(() => undefined);
}

/** The section keeps its open state across selections: open it only when it is closed. */
async function openPrototypeSection(page: Page): Promise<void> {
  await page.getByRole("tab", { name: /^Prototyp(e)?$/ }).click();
  await page.getByTestId("prototype-section").waitFor();
}

/** In-app navigation (keeps the open project in memory, like following a link). */
async function spaNavigate(page: Page, url: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, url);
}

describe("prototype links in Chromium", () => {
  it("creates a link in the inspector, sets the start frame, clicks the hotspot on real pixels, goes Back and activates it by keyboard", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    for (const scheme of ["light", "dark"] as const) {
      const context = await openContext(1440, scheme);
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(String(error)));
      try {
        const projectId = await importProject(page, `Łącza ${scheme}`);

        // Inspector: the button layer gets a click link to frame B.
        await page.getByRole("treeitem", { name: /Przycisk dalej/ }).first().click();
        await openPrototypeSection(page);
        await page.getByTestId("prototype-open-form").click();
        await page.getByTestId("prototype-target").selectOption({ label: "Ekran B" });
        await page.getByTestId("prototype-trigger").selectOption("click");
        await page.getByTestId("prototype-add").click();
        await page.getByTestId("prototype-links").waitFor();
        expect(await page.getByTestId("prototype-links").innerText()).toContain("Kliknięcie → Ekran B");
        // The overlay draws the hotspot outline and the arrow while the section is open.
        await page.getByTestId("prototype-overlay").waitFor();
        expect(await page.locator("[data-link-hotspot]").count()).toBe(1);
        expect(await page.locator("[data-link-arrow]").count()).toBe(1);
        await shot(page, `inspector-${scheme}`);

        // Frame A becomes the start frame.
        await page.getByRole("treeitem", { name: /Ekran A/ }).first().click();
        await openPrototypeSection(page);
        await page.getByTestId("prototype-start-toggle").click();
        await page.getByTestId("prototype-is-start").waitFor();

        // Play opens at the stored start frame (no ?frame=), real pixels, button under the hotspot.
        await spaNavigate(page, `/p/${projectId}/play`);
        await waitForFrame(page, "frame-a");
        expect(await page.getByTestId("play-frame-name").innerText()).toBe("Ramka: Ekran A");
        const a = await samplePixels(page);
        expect(near(a.center, RED), `A corner ${a.center}`).toBe(true);
        expect(near(a.atButton, GREEN), `A button ${a.atButton}`).toBe(true);
        await shot(page, `play-a-${scheme}`);

        // Mouse click on the rendered pixels of the button.
        const box = (await page.getByTestId("play-frame-img").boundingBox())!;
        await page.mouse.click(box.x + (100 / 300) * box.width, box.y + (85 / 200) * box.height);
        await waitForFrame(page, "frame-b");
        const b = await samplePixels(page);
        expect(near(b.center, BLUE), `B pixel ${b.center}`).toBe(true);
        expect(await page.getByTestId("play-frame-name").innerText()).toBe("Ramka: Ekran B");
        await shot(page, `play-b-${scheme}`);

        // Back returns to A (the same pixels again).
        await page.getByTestId("play-back").click();
        await waitForFrame(page, "frame-a");
        expect(near((await samplePixels(page)).atButton, GREEN)).toBe(true);

        // Keyboard: Tab reaches the hotspot, it shows a focus ring, Enter opens B.
        for (let i = 0; i < 8; i += 1) {
          await page.keyboard.press("Tab");
          if (await page.evaluate(() => document.activeElement?.classList.contains("lh-play-hotspot"))) break;
        }
        expect(await page.evaluate(() => document.activeElement?.classList.contains("lh-play-hotspot"))).toBe(true);
        const ring = await page.evaluate(() => {
          const style = getComputedStyle(document.activeElement!);
          return { style: style.outlineStyle, width: style.outlineWidth };
        });
        expect(ring).toEqual({ style: "solid", width: "3px" });
        await shot(page, `focus-${scheme}`);
        await page.keyboard.press("Enter");
        await waitForFrame(page, "frame-b");
        expect(near((await samplePixels(page)).center, BLUE)).toBe(true);
        expect(problems).toEqual([]);
      } catch (error) {
        await shot(page, `failure-${scheme}`);
        throw error;
      } finally {
        await context.close();
      }
    }
    expect(externalRequests).toBe(0);
  }, 600_000);
});
