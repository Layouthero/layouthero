/**
 * @vitest-environment node
 *
 * Prototype overlays in real headless Chromium (production build, loopback only): the M6-05.02 run
 * A → B → modal, back, reset, exit, at 390 and 1440 px, light and dark. Real rendered pixels, real
 * focus and layout. PROTOTYPE_OVERLAYS_DIR=/some/dir keeps the screenshots.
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
import { FORMAT_VERSION, parseId, type Document, type PrototypeLink } from "@layouthero/core";
import { makeNode, packFixture } from "../product/go14.browserFixtures";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
/** PROTOTYPE_OVERLAYS_DIR keeps the screenshots; otherwise they go to a temp directory. */
const SHOTS = process.env.PROTOTYPE_OVERLAYS_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "prototype-overlays-"));
fs.mkdirSync(SHOTS, { recursive: true });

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "overlay-dist-"));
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
const GREY = { r: 100, g: 116, b: 139 };

const link = (id: string, source: string, target: string, extra: Partial<PrototypeLink> = {}): PrototypeLink => ({
  id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target), ...extra,
});

/** A (red) → B (blue); B opens a green modal in the middle and a grey non-modal sheet at the bottom. */
function overlayDocument(title: string, withOpenLink: boolean): Document {
  const iso = "2026-12-21T09:00:00.000Z";
  const frame = (id: string, name: string, x: number, size: [number, number], color: typeof RED, children: string[]) =>
    makeNode({
      id: parseId(id), kind: "frame", name, children: children.map(parseId),
      geometry: { x, y: 0, width: size[0], height: size[1], rotation: 0 }, paint: { kind: "solid", ...color, a: 255 },
    });
  const button = (id: string, name: string, parent: string, x: number, y: number) =>
    makeNode({
      id: parseId(id), kind: "rect", name, parent_id: parseId(parent),
      geometry: { x, y, width: 80, height: 30, rotation: 0 }, paint: { kind: "solid", r: 250, g: 204, b: 21, a: 255 },
    });
  const nodes = [
    frame("frame-a", "Ekran A", 0, [300, 400], RED, ["go"]), button("go", "Dalej", "frame-a", 20, 20),
    frame("frame-b", "Ekran B", 400, [300, 400], BLUE, ["more", "sheet-btn"]),
    button("more", "Więcej", "frame-b", 40, 20), button("sheet-btn", "Arkusz", "frame-b", 180, 20),
    frame("frame-m", "Okno", 800, [200, 120], GREEN, ["x"]), button("x", "Zamknij", "frame-m", 60, 70),
    frame("frame-s", "Arkusz dolny", 1100, [300, 100], GREY, []),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-overlay"), project_id: parseId("proj-overlay"),
      title, created_at: iso, updated_at: iso,
      pages: [{
        id: parseId("page-1"), name: "Strona 1", nodes,
        ordered_root_ids: ["frame-a", "frame-b", "frame-m", "frame-s"].map(parseId),
        prototype: {
          start_frame_id: parseId("frame-a"),
          links: [
            link("ab", "go", "frame-b"),
            ...(withOpenLink ? [link("open", "more", "frame-m", { action: "open_overlay", overlay: { modal: true, position: "center" } })] : []),
            link("sheet", "sheet-btn", "frame-s", { action: "open_overlay", overlay: { modal: false, position: "bottom", close_on_outside_click: true } }),
            link("close", "x", "frame-m", { action: "close_overlay" }),
          ],
        },
      }],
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

async function importProject(page: Page, title: string, withOpenLink: boolean): Promise<string> {
  const bytes = await packFixture(overlayDocument(title, withOpenLink));
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "proto.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

async function waitForFrame(page: Page, frameId: string): Promise<void> {
  await page.locator(`[data-testid="play-frame-img"][data-frame-id="${frameId}"]`).waitFor();
}

/** Colour near the bottom-right corner of a rendered image (away from every button). */
async function cornerPixel(page: Page, testId: string): Promise<number[]> {
  return page.getByTestId(testId).evaluate(async (node) => {
    const img = node as HTMLImageElement;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(img.naturalWidth - 6, img.naturalHeight - 6, 1, 1).data];
  });
}

const near = (px: number[], color: typeof RED) =>
  Math.abs(px[0]! - color.r) <= 2 && Math.abs(px[1]! - color.g) <= 2 && Math.abs(px[2]! - color.b) <= 2;

const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName);

async function spaNavigate(page: Page, url: string): Promise<void> {
  await page.evaluate((target) => {
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, url);
}

/** The opener by its accessible name: the inspector gives its link a random id. */
const opener = (page: Page) => page.getByTestId("play-hotspots").getByRole("button", { name: "Otwórz nakładkę: Okno (Więcej)" });

async function openModal(page: Page): Promise<void> {
  await opener(page).click();
  await page.getByTestId("play-overlay-img").waitFor();
}

describe("prototype overlays in Chromium", () => {
  it.for([
    [1440, "light"],
    [1440, "dark"],
    [390, "light"],
    [390, "dark"],
  ] as const)("A → B → modal, back, reset, exit at %i px, %s", async ([width, scheme], ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await openContext(1440, scheme);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `${name}-${width}-${scheme}.png`) });
    // At 1440 light the modal link is made in the inspector; elsewhere it is part of the file.
    const viaInspector = width === 1440 && scheme === "light";
    try {
      const projectId = await importProject(page, `Nakładki ${width} ${scheme}`, !viaInspector);
      if (viaInspector) {
        await page.getByRole("treeitem", { name: /Więcej/ }).first().click();
        await page.getByRole("tab", { name: /^Prototyp(e)?$/ }).click();
        await page.getByTestId("prototype-open-form").click();
        await page.getByTestId("prototype-action").selectOption("open_overlay");
        await page.getByTestId("prototype-target").selectOption({ label: "Okno" });
        await page.getByTestId("prototype-add").click();
        await expect.poll(() => page.getByTestId("prototype-links").innerText()).toContain("nakładka: Okno");
        await shot("inspector");
      }
      // Leaving must give the editor back as it was: same place and selection.
      await page.getByRole("treeitem", { name: /Ekran A/ }).first().click();
      const selected = () => page.locator('[role="treeitem"][aria-selected="true"]').allInnerTexts();
      const camera = () => page.locator("[data-camera]").getAttribute("data-camera");
      const revision = () => page.getByText(/^Wersja \d+$/).innerText();
      const before = {
        selected: await selected(),
        path: new URL(page.url()).pathname,
        camera: width === 1440 ? await camera() : null,
        revision: width === 1440 ? await revision() : null,
      };
      if (width === 1440) {
        await page.getByTestId("open-prototype-preview").click();
      } else {
        await page.setViewportSize({ width, height: 800 });
        await spaNavigate(page, `/p/${projectId}/play`);
      }

      await waitForFrame(page, "frame-a");
      await page.getByTestId("play-hotspot-ab").click();
      await waitForFrame(page, "frame-b");
      expect(near(await cornerPixel(page, "play-frame-img"), BLUE)).toBe(true);

      // Modal: real pixels, centred on the screen, focus inside, screen inert, Tab trapped.
      await openModal(page);
      expect(near(await cornerPixel(page, "play-overlay-img"), GREEN)).toBe(true);
      const dialog = page.getByRole("dialog", { name: "Nakładka: Okno" });
      await dialog.waitFor();
      expect(await focused(page)).toBe("play-overlay");
      const screenBox = (await page.getByTestId("play-frame-img").boundingBox())!;
      const box = (await dialog.boundingBox())!;
      expect(Math.abs(box.x + box.width / 2 - (screenBox.x + screenBox.width / 2))).toBeLessThan(2);
      expect(Math.abs(box.y + box.height / 2 - (screenBox.y + screenBox.height / 2))).toBeLessThan(2);
      expect(Math.abs(box.width / screenBox.width - 200 / 300)).toBeLessThan(0.02);
      expect(await page.locator(".lh-play-screen > .lh-play-frame-wrap").getAttribute("inert")).not.toBeNull();
      const seen: Array<string | undefined> = [];
      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press("Tab");
        seen.push(await focused(page));
      }
      expect(seen).toEqual(["play-hotspot-close", "play-overlay-close", "play-hotspot-close", "play-overlay-close"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await shot("modal");

      // Esc closes the modal only and returns focus to the hotspot that opened it.
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await expect.poll(() => opener(page).evaluate((element) => element === document.activeElement)).toBe(true);
      expect(new URL(page.url()).pathname).toMatch(/\/play$/);

      // Back undoes the last step: the close, then the open, then A → B.
      await openModal(page);
      await page.getByTestId("play-back").click();
      await dialog.waitFor({ state: "detached" });
      await page.getByTestId("play-back").click();
      await dialog.waitFor();
      await page.getByTestId("play-back").click();
      await dialog.waitFor({ state: "detached" });

      // The close link, then the non-modal sheet at the bottom and a click outside it.
      await openModal(page);
      await page.getByTestId("play-hotspot-close").click();
      await dialog.waitFor({ state: "detached" });
      await page.getByTestId("play-hotspot-sheet").click();
      const sheet = page.getByRole("dialog", { name: "Nakładka: Arkusz dolny" });
      await page.getByTestId("play-overlay-img").waitFor();
      const sheetBox = (await sheet.boundingBox())!;
      const base2 = (await page.getByTestId("play-frame-img").boundingBox())!;
      expect(Math.abs(sheetBox.y + sheetBox.height - (base2.y + base2.height))).toBeLessThan(2);
      expect(await page.locator(".lh-play-screen > .lh-play-frame-wrap").getAttribute("inert")).toBeNull();
      await shot("sheet");
      await page.mouse.click(base2.x + base2.width / 2, base2.y + base2.height / 2);
      await sheet.waitFor({ state: "detached" });

      // Reset with a modal open clears the stack and returns to the start.
      await openModal(page);
      await page.getByTestId("play-restart").click();
      await waitForFrame(page, "frame-a");
      expect(await page.getByRole("dialog").count()).toBe(0);
      expect(await page.getByTestId("play-back").isDisabled()).toBe(true);

      // Exit.
      if (width === 1440) {
        await page.getByTestId("play-end").click();
        await page.waitForURL((url) => url.pathname === before.path);
        await expect.poll(selected, { timeout: 30_000 }).toEqual(before.selected);
        await expect.poll(camera, { timeout: 30_000 }).toBe(before.camera);
        expect(await revision()).toBe(before.revision);
      } else {
        await page.keyboard.press("Escape");
        await page.waitForURL((url) => !url.pathname.endsWith("/play"));
      }
      expect(problems).toEqual([]);
    } catch (error) {
      await shot("failure").catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 600_000);
});
