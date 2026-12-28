/**
 * @vitest-environment node
 *
 * V5-F14: pictures exported by the built app, under its content policy. Each file is compared by its pixels with the
 * engine's picture, and with what the command line writes from the same design: by its bytes, a PNG by its pixels.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { parseId, readPictureRequest, type Document, type Node, type PictureFormat } from "@layouthero/core";
import { drawPicture, pictureFile } from "@layouthero/export";
import { pictureEncoder, type EncoderName } from "@layouthero/export/src/encoders";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { importDocument, openDeliverPart, serveApp } from "../test/browserApp.ts";
import { decodePng } from "../export/png.test.util.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { askedServerThatIsOff, canvasOf, cutOffByNextPage, downloadOf, importFile, pack, select, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const built = (file: string) => new Uint8Array(fs.readFileSync(path.join(repo, "target/wasm32-unknown-unknown", file)));
const fromDisk = async (name: EncoderName): Promise<BufferSource> =>
  name === "webp" ? new Uint8Array(fs.readFileSync(path.join(repo, "packages/export/node_modules/@jsquash/webp/codec/enc/webp_enc.wasm"))) : built(`encoders/lh_encode_${name}.wasm`);

let app: RealApp;
let renderer: RustRenderer;
beforeAll(async () => {
  app = await startRealApp();
  renderer = await openCanvasRenderer(built("release/lh_adapter.wasm"));
}, 180_000);
afterAll(async () => {
  renderer?.dispose();
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
/** A frame with a rounded card that casts a soft shadow: opaque, half transparent and empty pixels. */
const sample = (): Document =>
  documentOf("Pictures", [[
    layer("frame", "Board", [0, 0, 400, 300], { rgb: [250, 220, 0] }),
    layer("rect", "Card", [40, 40, 100, 60], {
      inside: "Board",
      rgb: [200, 20, 30],
      surface: {
        corners: { radii: [18, 18, 18, 18], smooth: 0, proportion_lock: false },
        shadows: [{ id: "s", visible: true, kind: "outer", blur: 12, spread: 0, offset_x: 6, offset_y: 8, color: { r: 0, g: 0, b: 0, a: 160 } }],
      },
    } as unknown as Partial<Node>),
  ]]);

function requestFor(document: Document, format: PictureFormat, more: Record<string, unknown> = {}) {
  const card = document.manifest.pages[0]!.nodes.find((node) => node.name === "Card")!;
  const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: [card.id.value] }, format, ...more });
  if (!read.ok) throw new Error(read.message);
  return read.request;
}

/** The file the command line writes for the same request, and the engine's own pixels. */
async function expected(document: Document, format: PictureFormat) {
  const wanted = { document, request: requestFor(document, format), renderer, imageProblem: () => null };
  const file = await pictureFile({ ...wanted, encode: pictureEncoder(fromDisk) });
  const picture = await drawPicture(wanted);
  if (!file.ok || !picture.ok) throw new Error("the picture could not be drawn");
  return { bytes: Buffer.from(file.bytes), picture };
}

/** How far the file, decoded by the browser, is from the engine's pixels. Color counts as much as it is seen. */
async function distance(page: Page, file: Buffer, type: string, rgba: Uint8Array): Promise<{ width: number; height: number; mean: number; alpha: number; corner: number[] }> {
  return page.evaluate(
    async ([data, mime, wanted]) => {
      const blob = await (await fetch(`data:${mime};base64,${data}`)).blob();
      const bitmap = await createImageBitmap(blob, { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const got = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const reference = Uint8Array.from(atob(wanted), (letter) => letter.charCodeAt(0));
      let sum = 0;
      let alpha = 0;
      for (let at = 0; at < got.length; at += 4) {
        for (let channel = 0; channel < 3; channel += 1) sum += Math.abs((got[at + channel]! * got[at + 3]!) / 255 - (reference[at + channel]! * reference[at + 3]!) / 255);
        alpha = Math.max(alpha, Math.abs(got[at + 3]! - reference[at + 3]!));
      }
      return { width: bitmap.width, height: bitmap.height, mean: sum / ((got.length / 4) * 3), alpha, corner: [...got.slice(0, 4)] };
    },
    [file.toString("base64"), type, Buffer.from(rgba).toString("base64")] as const,
  );
}

async function inContext(run: (page: Page) => Promise<void>, on: RealApp = app, expected: (error: string) => boolean = () => false): Promise<void> {
  const context = await on.context();
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (expected(String(error)) || cutOffByNextPage(on.engine, on.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { violations: string[] }).violations)).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const openWindow = async (page: Page, name: string): Promise<Locator> => {
  await select(page, name);
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Export picture…" }).click();
  return page.getByRole("dialog", { name: `Export ${name}` });
};
const save = async (page: Page, dialog: Locator, format: string): Promise<Buffer> => {
  await dialog.getByRole("group", { name: "Format" }).getByRole("button", { name: format, exact: true }).click();
  const file = await downloadOf(page, () => dialog.getByRole("button", { name: `Save ${format}` }).click());
  expect(file.name).toBe(`Card.${format.toLowerCase()}`);
  return file.bytes;
};

// How far a decoded file may be from the engine's picture: the mean color, and the worst transparency of one pixel.
// AVIF at quality 90 was measured at 18 levels on the edge of the soft shadow (1 level at quality 100).
const FORMATS = [
  { label: "PNG", format: "png", type: "image/png", mean: 0.6, alpha: 0 },
  { label: "JPG", format: "jpg", type: "image/jpeg", mean: 4, alpha: 255 },
  { label: "WebP", format: "webp", type: "image/webp", mean: 4, alpha: 6 },
  { label: "AVIF", format: "avif", type: "image/avif", mean: 4, alpha: 24 },
] as const;

describe("exported pictures of a layer in the built app", () => {
  it("each format has the engine's picture and the command line's bytes", T, () =>
    inContext(async (page) => {
      const document = sample();
      await importFile(page, app.base, await pack(document));
      const dialog = await openWindow(page, "Card");
      for (const { label, format, type, mean, alpha } of FORMATS) {
        const file = await save(page, dialog, label);
        const wanted = await expected(document, format);
        // A PNG is packed by the compressor of the platform. A browser and Node each bring their own, which may pack
        // the same pixels otherwise (seen with Chromium on another Mac), so the two files are compared pixel for
        // pixel, with no room at all. The other formats come from encoders of our own and are the same file everywhere.
        if (format === "png") {
          const [got, made] = [decodePng(file), decodePng(wanted.bytes)];
          expect([got.width, got.height]).toEqual([made.width, made.height]);
          expect(Buffer.compare(got.rgba, made.rgba), "PNG: the app and the command line made different pictures").toBe(0);
        } else expect(file.equals(wanted.bytes), `${label}: the app and the command line wrote different files`).toBe(true);
        await expect.poll(() => dialog.getByTestId("picture-facts").textContent(), { timeout: 30_000 }).toContain(`${wanted.picture.width} × ${wanted.picture.height} pixels`);
        const far = await distance(page, file, type, wanted.picture.rgba);
        expect([far.width, far.height]).toEqual([wanted.picture.width, wanted.picture.height]);
        expect(far.mean, `${label}: color`).toBeLessThanOrEqual(mean);
        // JPG has no transparency: its empty corner is the white behind it.
        if (format === "jpg") expect(far.corner).toEqual([255, 255, 255, 255]);
        else {
          expect(far.alpha, `${label}: transparency`).toBeLessThanOrEqual(alpha);
          // The empty corner stays empty; lossy AVIF may leave a trace there that cannot be seen.
          expect(far.corner[3]).toBeLessThanOrEqual(format === "avif" ? 4 : 0);
        }
      }
    }),
  );

  it("works without its server for a format it has written, and says so for one it has not", T, async () => {
    // A server of its own for the same build, to take away: a browser's "offline" does not reach the offline worker.
    const before = process.env.LH_DIST;
    process.env.LH_DIST = app.dist;
    const served = await serveApp().finally(() => {
      if (before === undefined) delete process.env.LH_DIST;
      else process.env.LH_DIST = before;
    });
    const own = await startRealApp(app.engine, served);
    let gone = false;
    // With the server off, the editor may still ask for a file it did not need before, as the worker of its audit.
    // WebKit does not take a worker's file from the offline worker and reports that as an error of the page. Only a
    // file of the stopped server that could not be loaded is expected, and only after it stopped.
    const notLoaded = (error: string) =>
      gone && error.includes(`/${new URL(own.base).host}/`) && /due to access control checks|failed to (fetch|load)|error loading|load failed|NetworkError|could not connect/i.test(error);
    await inContext(async (page) => {
      const document = sample();
      await importFile(page, own.base, await pack(document));
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      // The offline worker takes over a page from its next load.
      await page.reload();
      await canvasOf(page).waitFor();
      await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null), Boolean, "no offline worker");
      const dialog = await openWindow(page, "Card");
      const first = await save(page, dialog, "WebP");
      await served.close();
      gone = true;
      await save(page, dialog, "PNG");
      const again = await save(page, dialog, "WebP");
      expect(again.equals(first)).toBe(true);
      await dialog.getByRole("button", { name: "AVIF", exact: true }).click();
      await expect.poll(() => dialog.getByRole("alert").textContent(), { timeout: 30_000 }).toBe("The AVIF encoder is not on this device yet. Connect to the network and export again.");
      expect(await dialog.getByRole("button", { name: "Save AVIF" }).isDisabled()).toBe(true);
    }, own, (error) => askedServerThatIsOff(own.engine, error) || notLoaded(error)).finally(async () => {
      await own.close();
      if (!gone) await served.close();
    });
  });

  it("a design with an SVG image leaves the page free, down to Cancel, and has the image in every format", T, () =>
    inContext(async (page) => {
      const circles = Array.from({ length: 400 }, (_, i) => `<circle cx="${(i * 37) % 600}" cy="${(i * 91) % 600}" r="${8 + (i % 30)}" fill="hsl(${(i * 47) % 360} 70% 50%)" fill-opacity=".7"/>`).join("");
      const drawing = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#0a7"/>${circles}<rect width="60" height="60" fill="#0a7"/></svg>`);
      const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", drawing))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const paint = { kind: "image", asset_ref: sha, status: "ok" };
      const document = documentOf("Pictures", [[
        layer("frame", "Poster", [0, 0, 1400, 1400], { rgb: [250, 220, 0] }),
        layer("image", "Drawing", [100, 100, 1200, 1200], { inside: "Poster", asset_ref: sha } as unknown as Partial<Node>),
        layer("rect", "Card", [0, 0, 100, 60], { inside: "Poster", surface: { fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint }] } } as unknown as Partial<Node>),
      ]]);
      await importDocument(page, app.base, document, [{ mimeType: "image/svg+xml", bytes: drawing, width: 600, height: 600 }]);
      await canvasOf(page).waitFor();
      const small = await openWindow(page, "Card");
      for (const label of ["JPG", "WebP", "AVIF"]) {
        const file = await save(page, small, label);
        const far = await distance(page, file, `image/${label === "JPG" ? "jpeg" : label.toLowerCase()}`, new Uint8Array(100 * 60 * 4));
        expect([far.width, far.height]).toEqual([100, 60]);
        const [red, green, blue] = far.corner;
        expect([red! < 40, green! > 140, blue! > 90], `${label} ${far.corner}`).toEqual([true, true, true]);
      }
      await small.getByRole("button", { name: "Close", exact: true }).last().click();

      const dialog = await openWindow(page, "Poster");
      await expect.poll(() => dialog.getByTestId("picture-facts").textContent(), { timeout: 60_000 }).toContain("1400 × 1400");
      await page.evaluate(() => {
        const seen = { most: 0, last: performance.now() };
        (window as unknown as { gaps: typeof seen }).gaps = seen;
        setInterval(() => {
          const now = performance.now();
          seen.most = Math.max(seen.most, now - seen.last);
          seen.last = now;
        }, 5);
      });
      await dialog.getByRole("button", { name: "AVIF", exact: true }).click();
      await dialog.getByRole("button", { name: "2×", exact: true }).click();
      // Cancel is there while the file is written, and it ends the work.
      await dialog.getByText("Writing the AVIF").waitFor({ timeout: 60_000 });
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      // The Firefox that Playwright builds has no optimising compiler for WebAssembly ("no WebAssembly compiler
      // available" with the baseline one off), so an AVIF takes it twenty times as long as the Firefox people use.
      // The size is a quarter there.
      const slow = app.engine === "firefox";
      await dialog.getByRole("button", { name: slow ? "1×" : "Draw again", exact: true }).click();
      await expect.poll(() => dialog.getByTestId("picture-facts").textContent(), { timeout: 120_000 }).toContain(slow ? "1400 × 1400" : "2800 × 2800");
      const most = await page.evaluate(() => Math.round((window as unknown as { gaps: { most: number } }).gaps.most));
      console.log(`${app.engine}: the longest stop of the page is ${most} ms`);
      expect(most, "the longest stop of the page, in ms").toBeLessThan(400);
    }),
  );

  it("exports an export area from Deliver in another format and size", T, () =>
    inContext(async (page) => {
      const document = sample();
      document.manifest.pages[0]!.export_areas = [{ id: parseId("hero"), name: "Hero", rect: { x: 20, y: 20, width: 160, height: 120 } }];
      const id = await importFile(page, app.base, await pack(document));
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      // The two things to do with an area stand side by side.
      const row = page.getByTestId("export-area-list").getByRole("listitem");
      const [picture, remove] = await Promise.all([row.getByRole("button", { name: "Export Hero as a picture" }).boundingBox(), row.getByRole("button", { name: "Remove area: Hero" }).boundingBox()]);
      expect(Math.abs(picture!.y - remove!.y), "Export and Delete on one line").toBeLessThan(2);
      await page.getByTestId("export-areas-card").getByRole("button", { name: "Export Hero as a picture" }).click();
      const dialog = page.getByRole("dialog", { name: "Export Hero" });
      await dialog.getByRole("group", { name: "Format" }).getByRole("button", { name: "JPG", exact: true }).click();
      await dialog.getByLabel("Size", { exact: true }).selectOption("width");
      await dialog.getByLabel("Width in pixels").fill("333");
      // The first picture of a page starts a worker and the engine: more than the second a poll waits by itself.
      await expect.poll(() => dialog.getByTestId("picture-facts").textContent(), { timeout: 30_000 }).toContain("333 × 250 pixels");
      const file = await downloadOf(page, () => dialog.getByRole("button", { name: "Save JPG" }).click());
      expect(file.name).toBe("Hero.jpg");
      const read = readPictureRequest({ page_id: "page-1", source: { kind: "area", area_id: "hero" }, format: "jpg", size: { by: "width", value: 333 } });
      if (!read.ok) throw new Error(read.message);
      const wanted = await pictureFile({ document, request: read.request, renderer, imageProblem: () => null, encode: pictureEncoder(fromDisk) });
      if (!wanted.ok) throw new Error(wanted.message);
      expect(file.bytes.equals(Buffer.from(wanted.bytes))).toBe(true);
    }),
  );

  it("exports a frame from Deliver with the same window as its layer", T, () =>
    inContext(async (page) => {
      const document = sample();
      const id = await importFile(page, app.base, await pack(document));
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      const card = page.getByTestId("export-areas-card");
      await card.getByRole("heading", { name: "Images and PDF", exact: true }).waitFor();
      await page.getByRole("navigation", { name: "Sections of the Deliver stage" }).getByRole("button", { name: "Images and PDF", exact: true }).waitFor();
      await card.getByRole("button", { name: "Export frame Board as a picture" }).click();
      const dialog = page.getByRole("dialog", { name: "Export Board" });
      await dialog.getByRole("group", { name: "Format" }).getByRole("button", { name: "JPG", exact: true }).click();
      await expect.poll(() => dialog.getByTestId("picture-facts").textContent(), { timeout: 30_000 }).toContain("400 × 300 pixels");
      const file = await downloadOf(page, () => dialog.getByRole("button", { name: "Save JPG" }).click());
      expect(file.name).toBe("Board.jpg");
      const board = document.manifest.pages[0]!.nodes.find((node) => node.name === "Board")!;
      const read = readPictureRequest({ page_id: "page-1", source: { kind: "layers", layer_ids: [board.id.value] }, format: "jpg" });
      if (!read.ok) throw new Error(read.message);
      const wanted = await pictureFile({ document, request: read.request, renderer, imageProblem: () => null, encode: pictureEncoder(fromDisk) });
      if (!wanted.ok) throw new Error(wanted.message);
      expect(file.bytes.equals(Buffer.from(wanted.bytes))).toBe(true);
      // Taking the picture of one frame puts nothing on the list of images.
      expect(await page.getByTestId("export-area-list").count()).toBe(0);
    }),
  );

  it("shows, saves and copies the SVG the command line writes", T, () =>
    inContext(async (page) => {
      const document = sample();
      await importFile(page, app.base, await pack(document));
      if (app.engine === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      const dialog = await openWindow(page, "Card");
      const wanted = await expected(document, "svg");
      const saved = await save(page, dialog, "SVG");
      expect(saved.toString("utf8")).toBe(wanted.bytes.toString("utf8"));
      const shown = dialog.getByTestId("picture-preview");
      await expect.poll(() => shown.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([wanted.picture.width, wanted.picture.height]);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();

      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Copy as SVG" }).click();
      await page.getByText("Copied Card as SVG code.").waitFor();
      // Only Chromium lets a test read the clipboard back.
      if (app.engine !== "chromium") return;
      const code = await page.evaluate(() => navigator.clipboard.readText());
      expect(code).toBe(wanted.bytes.toString("utf8"));
      // Put into a page as it is, it is a drawing of that size, with nothing that runs or calls out.
      const inPage = await page.evaluate((text) => {
        const host = window.document.createElement("div");
        host.innerHTML = text;
        const drawing = host.querySelector("svg")!;
        return {
          size: [drawing.getAttribute("width"), drawing.getAttribute("height")],
          paths: drawing.querySelectorAll("path").length > 0,
          active: host.querySelectorAll("script, style, foreignObject, a").length,
          outside: [...host.querySelectorAll("*")].flatMap((node) => [...node.attributes]).filter((attribute) => attribute.name.startsWith("on") || (!attribute.name.startsWith("xmlns") && /https?:|javascript:/i.test(attribute.value))).length,
        };
      }, code);
      expect(inPage).toEqual({ size: [String(wanted.picture.width), String(wanted.picture.height)], paths: true, active: 0, outside: 0 });
    }),
  );

  it("shows the picture of a PDF, and saves the PDF the command line writes", T, () =>
    inContext(async (page) => {
      const document = sample();
      (document.manifest.pages[0]!.nodes.find((node) => node.name === "Card") as Node).geometry.width = 100.5;
      await importFile(page, app.base, await pack(document));
      const dialog = await openWindow(page, "Card");
      const saved = await save(page, dialog, "PDF");
      const wanted = await pictureFile({ document, request: requestFor(document, "pdf"), renderer, imageProblem: () => null });
      if (!wanted.ok) throw new Error(wanted.message);
      expect(saved.equals(Buffer.from(wanted.bytes)), "the app and the command line wrote different files").toBe(true);
      await expect.poll(() => dialog.getByTestId("picture-facts").textContent(), { timeout: 30_000 }).toContain(`${wanted.width} × ${wanted.height} pixels`);
      // No browser draws a PDF in an image: the window shows the editor's picture of the same layers.
      const shown = dialog.getByTestId("picture-preview");
      await expect.poll(() => shown.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth >= 100, image.naturalHeight >= 60])).toEqual([true, true, true]);
      await dialog.getByRole("checkbox", { name: "Keep what a PDF cannot draw as pictures inside" }).uncheck();
      await dialog.getByTestId("picture-losses").getByText("Card: soft shadow, left out").waitFor();
      await dialog.getByText("This preview is drawn by the editor. What the list names as left out is not in the PDF.").waitFor();
    }),
  );

  it("copies the chosen layer as PNG with the keyboard", T, () =>
    inContext(async (page) => {
      const document = sample();
      await importFile(page, app.base, await pack(document));
      if (app.engine === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await select(page, "Card");
      await page.keyboard.press("ControlOrMeta+Shift+C");
      const wanted = await expected(document, "png");
      await page.getByText(`Copied Card as PNG, ${wanted.picture.width} × ${wanted.picture.height} pixels.`).waitFor();
      // Only Chromium lets a test read the clipboard back.
      if (app.engine !== "chromium") return;
      const copied = await page.evaluate(async () => {
        const [item] = await navigator.clipboard.read();
        const bytes = new Uint8Array(await (await item!.getType("image/png")).arrayBuffer());
        return btoa(String.fromCharCode(...bytes));
      });
      // The system may write the PNG again, so the pixels are compared.
      const far = await distance(page, Buffer.from(copied, "base64"), "image/png", wanted.picture.rgba);
      expect([far.width, far.height, far.alpha <= 1, far.mean <= 0.6]).toEqual([wanted.picture.width, wanted.picture.height, true, true]);
    }),
  );
});
