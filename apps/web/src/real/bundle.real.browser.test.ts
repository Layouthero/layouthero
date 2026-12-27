/**
 * @vitest-environment node
 *
 * The packages another person receives: downloaded from Deliver in the built app, unpacked outside the repository,
 * built there, served by a plain file server from a subfolder and opened in a browser that never saw the editor.
 */
import { openDeliverPart } from "../test/browserApp.ts";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, sha256Hex, type Component, type Document } from "@layouthero/core";
import { compileTailwind } from "../export/tailwindCompile.test.util.ts";
import { readZip } from "../export/zip.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { close, coloursOf, cutOffByNextPage, downloadOf, importFile, pack, startRealApp, tempDir, withScreen, type RealApp } from "../test/realApp.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Where the pictures and packages of a run go when a person wants to look at them. */
const SHOTS = process.env.LH_SHOTS;
type Rgb = [number, number, number];
const [RED, GREEN, BLUE, YELLOW, PAPER, NIGHT]: Rgb[] = [[210, 20, 30], [10, 160, 60], [20, 40, 200], [230, 200, 20], [250, 250, 250], [30, 30, 60]] as Rgb[] as [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb];
const picture = (rgb: Rgb) => encodePng(8, 8, gridRgba(8, 8, () => [...rgb, 255]));

let app: RealApp;
const dirs: string[] = [];
const servers: http.Server[] = [];
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function unpack(zip: Buffer): string {
  const dir = tempDir("handover");
  dirs.push(dir);
  for (const entry of readZip(new Uint8Array(zip))) {
    fs.mkdirSync(path.dirname(path.join(dir, entry.path)), { recursive: true });
    fs.writeFileSync(path.join(dir, entry.path), entry.bytes);
  }
  return dir;
}

/** A plain file server that knows only this folder and puts it under a subpath; a missing file is a 404. */
async function serve(dir: string): Promise<string> {
  const types: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png" };
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url!, "http://x").pathname).replace(/^\/client\/site\//, "");
    const file = path.join(dir, name);
    if (!req.url!.startsWith("/client/site/") || !fs.existsSync(file) || !fs.statSync(file).isFile()) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/site/`;
}

/** Opens a page of the package in a clean browser; what it shows and every request that failed. */
async function look(url: string, width: number, points: Array<[number, number]>, name: string) {
  const context = await app.browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const bad: string[] = [];
  page.on("response", (response) => void (response.status() >= 400 && !response.url().endsWith("favicon.ico") && bad.push(`${response.status()} ${new URL(response.url()).pathname}`)));
  page.on("requestfailed", (request) => bad.push(`failed ${request.url()}`));
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || bad.push(String(error))));
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    const facts = await page.evaluate(async () => {
      const undecoded: string[] = [];
      for (const element of document.querySelectorAll("*")) {
        for (const [, address] of getComputedStyle(element).backgroundImage.matchAll(/url\("([^"]+)"\)/g)) {
          const image = new Image();
          image.src = address!;
          await image.decode().catch(() => undecoded.push(address!));
        }
      }
      await document.fonts.ready;
      return {
        undecoded,
        fonts: [...document.fonts].filter((face) => face.status === "loaded").map((face) => `${face.family.replaceAll('"', "")} ${face.weight}`),
        lang: document.documentElement.lang,
        title: document.title,
        text: document.body.innerText,
        images: document.querySelectorAll('[style*="url("]').length,
        scrolls: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    const shot = await page.screenshot();
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}-${width}.png`), shot);
    return { ...facts, bad, colours: await coloursOf(page, shot, points) };
  } finally {
    await context.close();
  }
}

const imageFill = (asset_ref: string) => ({ surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref, status: "ok" } }] } }) as never;
/** Two pages whose frames lie at the same place: images on the first, a page that follows the window on the second. */
function twoPages(refs: { layer: string; fill: string; component: string }): Document {
  const root = layer("frame", "badge-root", [0, 0, 80, 60], { rgb: PAPER });
  const inside = layer("image", "badge-picture", [0, 0, 80, 60], { inside: "badge-root", asset_ref: refs.component });
  root.children.push(inside.id);
  const badge: Component = { id: parseId("badge"), name: "Badge", root_node_id: root.id, nodes: [root, inside], overrides_whitelist: [] };
  const padding = { top: 0, right: 0, bottom: 0, left: 0 };
  const document = documentOf("Kawiarnia", [
    [
      layer("frame", "Offer", [0, 0, 800, 600], { rgb: PAPER }),
      layer("text", "Offer title", [40, 20, 500, 40], { inside: "Offer", rgb: [0, 0, 0], ...words("Świeżo palona kawa i ciasto dnia", 24) }),
      layer("image", "Photo", [40, 100, 200, 150], { inside: "Offer", asset_ref: refs.layer }),
      layer("rect", "Backdrop", [300, 100, 200, 150], { inside: "Offer", ...imageFill(refs.fill) }),
      layer("instance", "Badge one", [40, 300, 80, 60], { inside: "Offer", component_ref: parseId("badge") }),
      layer("instance", "Badge two", [200, 300, 80, 60], { inside: "Offer", component_ref: parseId("badge") }),
    ],
    [
      layer("frame", "Story", [0, 0, 800, 600], { rgb: NIGHT, size_mode: ["fill", "fixed"], layout: { kind: "row", gap: 0, padding, align: "start" }, width_overrides: [{ range_ids: [parseId("phone")], set: { layout: { kind: "column", gap: 0, padding, align: "start" } } }] } as never),
      layer("text", "Story title", [0, 0, 300, 40], { inside: "Story", rgb: [255, 255, 255], ...words("The story of our roastery and the people", 20) }),
      layer("rect", "Story block", [300, 0, 300, 100], { inside: "Story", rgb: YELLOW }),
    ],
  ], [badge]);
  document.manifest.pages[0]!.name = "Oferta";
  document.manifest.pages[1]!.name = "O nas / Story";
  document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 }] as never;
  return document;
}

async function deliver(document: Document, images: Uint8Array[], use: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(document, images));
    await page.goto(`${app.base}/p/${id}/deliver`);
    await page.getByTestId("export-files").waitFor();
    await use(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}
async function zipOf(page: Page, end: string) {
  const file = await downloadOf(page, () => page.getByRole("button", { name: new RegExp(`^Download .*${end}\\.zip$`) }).click());
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${end}.zip`), file.bytes);
  return file;
}

const BUILT: Record<string, (dir: string) => string> = {
  "web-bundle": (dir) => dir,
  "react-project": (dir) => {
    fs.symlinkSync(path.join(webDir, "node_modules"), path.join(dir, "node_modules"), "dir");
    for (const [script, args] of [["typescript/bin/tsc", ["--noEmit"]], ["vite/bin/vite.js", ["build"]]] as const) {
      const run = spawnSync(process.execPath, [path.join(webDir, "node_modules", script), ...args], { cwd: dir, encoding: "utf8", timeout: 120_000 });
      expect(run.status, `${script}\n${run.stdout}${run.stderr}`).toBe(0);
    }
    return path.join(dir, "dist");
  },
  tailwind: (dir) => {
    // Tailwind reads only the files the style sheet names.
    const css = fs.readFileSync(path.join(dir, "tailwind.css"), "utf8");
    const pages = [...css.matchAll(/^@source "(.+)";$/gm)].map((match) => fs.readFileSync(path.join(dir, match[1]!), "utf8"));
    fs.writeFileSync(path.join(dir, "styles.css"), compileTailwind(css, pages.join("\n")));
    return dir;
  },
};

describe("a package handed to another person", () => {
  it("every zip and the preview show an image layer, an image fill and an image in a component", { timeout: 240_000 }, async () => {
    const images = [picture(RED), picture(GREEN), picture(BLUE)];
    const [layerRef, fill, component] = (await Promise.all(images.map((bytes) => sha256Hex(bytes)))) as [string, string, string];
    const document = twoPages({ layer: layerRef, fill, component });
    document.manifest.pages.pop();
    await deliver(document, images, async (page) => {
      expect(await page.locator('[data-testid="deliver-diagnostic"][data-rule="ASSET_NOT_EMBEDDED"]').count()).toBe(0);
      for (const [kind, build] of Object.entries(BUILT)) {
        const site = build(unpack((await zipOf(page, kind)).bytes));
        const entry = fs.readdirSync(site).filter((name) => name.endsWith(".html"));
        expect(entry, kind).toHaveLength(1);
        const seen = await look(`${await serve(site)}${entry[0]}`, 1440, [[140, 175], [400, 175], [80, 330], [240, 330], [700, 500]], `${kind}-pictures`);
        // The letters come with the package: this computer does not need to have the font.
        expect(seen, kind).toMatchObject({ bad: [], undecoded: [], fonts: ["Inter 400"] });
        for (const [index, colour] of [RED, GREEN, BLUE, BLUE, PAPER].entries()) expect(close(seen.colours[index]!, colour, 3), `${kind} point ${index}: ${seen.colours[index]}`).toBe(true);
      }
      await openDeliverPart(page, "preview");
      const frame = page.getByTestId("export-preview");
      await expect.poll(() => page.getByTestId("export-preview-status").getAttribute("data-ready")).toBe("true");
      expect(await (await (await frame.elementHandle())!.contentFrame())!.evaluate(async () => (await document.fonts.ready, [...document.fonts].map((face) => face.status)))).toEqual(["loaded"]);
      await frame.scrollIntoViewIfNeeded();
      expect((await coloursOf(page, await frame.screenshot(), [[140, 175]]))[0]!.map((value, index) => Math.abs(value - RED[index]!) <= 3)).toEqual([true, true, true]);
    });
  });

  it("every zip shows its pictures and keeps its pages apart, from any folder and without the editor", { timeout: 240_000 }, async () => {
    const images = [picture(RED), picture(GREEN), picture(BLUE)];
    const [layerRef, fill, component] = (await Promise.all(images.map((bytes) => sha256Hex(bytes)))) as [string, string, string];
    await deliver(twoPages({ layer: layerRef, fill, component }), images, async (page) => {
      await expect.poll(() => page.locator('[data-testid="deliver-diagnostic"][data-rule="ASSET_NOT_EMBEDDED"]').count()).toBe(0);
      for (const [kind, build] of Object.entries(BUILT)) {
        const site = build(unpack((await zipOf(page, kind)).bytes));
        const base = await serve(site);
        expect(fs.readdirSync(site).filter((name) => name.endsWith(".html")).sort(), kind).toEqual(["index.html", "o-nas-story.html"]);

        const offer = await look(`${base}index.html`, 1440, [[140, 175], [400, 175], [80, 330], [240, 330], [700, 500]], `${kind}-offer`);
        expect(offer, kind).toMatchObject({ bad: [], undecoded: [], lang: "pl", title: "Oferta – Kawiarnia" });
        expect(offer.text).toContain("Świeżo palona kawa");
        expect(offer.text).not.toContain("roastery");
        for (const [index, colour] of [RED, GREEN, BLUE, BLUE, PAPER].entries()) expect(close(offer.colours[index]!, colour, 3), `${kind} point ${index}: ${offer.colours[index]}`).toBe(true);

        const wide = await look(`${base}o-nas-story.html`, 1440, [[450, 50], [1300, 300]], `${kind}-story`);
        expect(wide, kind).toMatchObject({ bad: [], lang: "en", title: "O nas / Story – Kawiarnia", scrolls: false });
        expect(wide.text).toContain("roastery");
        expect(wide.text).not.toContain("kawa");
        expect([close(wide.colours[0]!, YELLOW, 3), close(wide.colours[1]!, NIGHT, 3)], kind).toEqual([true, true]);
        // The range for phones puts the block under the title, and nothing reaches past the window.
        const phone = await look(`${base}o-nas-story.html`, 390, [[150, 90], [350, 90]], `${kind}-story`);
        expect(phone.scrolls, kind).toBe(false);
        expect([close(phone.colours[0]!, YELLOW, 3), close(phone.colours[1]!, NIGHT, 3)], kind).toEqual([true, true]);
      }
      // The preview shows the page that is chosen.
      await openDeliverPart(page, "preview");
      const inside = page.frameLocator('[data-testid="export-preview"]').locator("body");
      await expect.poll(() => inside.innerText()).toContain("Świeżo palona kawa");
      await page.getByRole("combobox", { name: "Page", exact: true }).selectOption("O nas / Story");
      await expect.poll(() => inside.innerText()).toContain("roastery");
    });
  });

  it("a picture the project does not have is named by its layer, once, with a way to repair it", { timeout: 180_000 }, async () => {
    const images = [picture(RED), picture(GREEN)];
    const [layerRef, component] = (await Promise.all(images.map((bytes) => sha256Hex(bytes)))) as [string, string];
    await deliver(twoPages({ layer: layerRef, fill: "e".repeat(64), component }), images, async (page) => {
      const missing = page.locator('[data-testid="deliver-diagnostic"][data-rule="ASSET_NOT_EMBEDDED"]');
      await missing.first().waitFor();
      expect(await missing.count()).toBe(1);
      expect(await missing.innerText()).toMatch(/Backdrop[\s\S]*(add|choose|replace)/i);
      expect(await missing.getAttribute("data-severity")).toBe("error");
    });
  });
});
