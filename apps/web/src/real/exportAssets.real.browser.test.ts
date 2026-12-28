/**
 * @vitest-environment node
 *
 * V5-F14, release 0.4.3 "Hand over the assets", in the built app: "Assets" in Deliver lists the rows, icons and
 * pictures, a private one marked, one download and the ZIP are the files the same code makes outside the app, the photo's place is taken off, a thumbnail gives a
 * file for a drag where the browser can, and on a phone every control is 44 px.
 */
import fs from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { fromJson, sha256Hex, type Document } from "@layouthero/core";
import { assetExtensions, crc32, handOver, planHandOver, readZip } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { openDeliverPart } from "../test/browserApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { cutOffByNextPage, downloadOf, pack, projectIdOf, saved, startRealApp, storedJson, withScreen, type RealApp } from "../test/realApp.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

let app: RealApp;
let renderer: RustRenderer;
let photo: Uint8Array;
let secret: Uint8Array;
let photoRef: string;
let secretRef: string;

const chunk = (kind: string, body: Uint8Array): Buffer => {
  const typed = Buffer.concat([Buffer.from(kind, "latin1"), body]);
  const out = Buffer.alloc(typed.length + 8);
  out.writeUInt32BE(body.length, 0);
  typed.copy(out, 4);
  out.writeUInt32BE(crc32(typed), typed.length + 4);
  return out;
};
/** A striped PNG; with `place`, its EXIF says where it was taken. */
function png(width: number, height: number, colour: [number, number, number], place: boolean): Uint8Array {
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const rows = Buffer.concat(
    Array.from({ length: height }, (_, y) => Buffer.from([0, ...Array.from({ length: width }, (_, x) => (((x + y) >> 3) % 2 ? colour : [240, 240, 240])).flat()])),
  );
  const gps = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0]);
  return new Uint8Array(
    Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), ...(place ? [chunk("eXIf", gps)] : []), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]),
  );
}

beforeAll(async () => {
  app = await startRealApp();
  renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
  photo = png(96, 64, [20, 120, 80], true);
  secret = png(40, 40, [200, 20, 30], false);
  photoRef = await sha256Hex(photo);
  secretRef = await sha256Hex(secret);
}, 180_000);
afterAll(async () => {
  renderer?.dispose();
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
const sample = (): Document =>
  documentOf("Assets", [
    [
      layer("rect", "card", [40, 40, 160, 90], { rgb: [200, 20, 30], export_settings: [{}, { format: "svg" }] }),
      layer("frame", "close", [240, 40, 24, 24]),
      layer("rect", "bar", [2, 10, 20, 4], { inside: "close", rgb: [20, 20, 20] }),
      layer("image", "photo", [40, 160, 192, 128], { asset_ref: photoRef }),
      layer("image", "secret", [260, 160, 40, 40], { asset_ref: secretRef, semantic_role: "private" }),
      layer("rect", "gone", [260, 220, 40, 40], { rgb: [20, 90, 20], visible: false, export_settings: [{}] }),
    ],
  ]);
const packed = () => pack(sample(), [photo, secret]);

async function inContext(run: (page: Page) => Promise<void>, options: Parameters<RealApp["context"]>[0] = {}): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** A thumbnail is drawn when its row is looked at: scrolls through the rows until each of the `count` has one. */
async function thumbnails(card: Locator, count = 4): Promise<void> {
  await card.locator("li").nth(count - 1).waitFor({ timeout: 60_000 });
  for (const item of await card.locator("li").all()) {
    await item.scrollIntoViewIfNeeded();
    await item.locator("img").waitFor({ timeout: 60_000 });
  }
}

/** Imports the design and opens "Assets" in Deliver, takes the private layer in, with every thumbnail there. */
async function openAssets(page: Page): Promise<{ id: string; card: Locator }> {
  await page.goto(`${app.base}/projects`);
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await packed() });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  const id = projectIdOf(page);
  await saved(page).catch(() => undefined);
  await page.goto(`${app.base}/p/${id}/deliver`);
  await openDeliverPart(page, "export-areas");
  const card = page.getByTestId("assets");
  await card.scrollIntoViewIfNeeded();
  // The private layer and its name stay out until the switch of the note is on.
  await thumbnails(card, 3);
  expect(await names(card)).toEqual(["card", "close", "photo"]);
  await page.getByTestId("private-layers-include").filter({ visible: true }).check();
  await card.scrollIntoViewIfNeeded();
  await thumbnails(card);
  return { id, card };
}

const names = (card: Locator) => card.locator(".lh-hand-over-name").allTextContents();
const row = (card: Locator, name: string) => card.locator("li", { has: card.page().getByRole("checkbox", { name: `Include ${name}`, exact: true }) });
/** A picture of the card, where `LH_SHOTS` names a folder for them. */
const shot = async (card: Locator, name: string): Promise<void> => {
  if (process.env.LH_SHOTS) await card.screenshot({ path: path.join(process.env.LH_SHOTS, `${app.engine}-${name}.png`) });
};

describe("Assets in the built app", () => {
  it("lists each asset once, saves one file and the ZIP as the command line makes them, and drags a thumbnail out", T, () =>
    inContext(async (page) => {
      const { id, card } = await openAssets(page);
      expect(await names(card)).toEqual(["card", "close", "photo", "secret"]);
      expect(await row(card, "secret").textContent()).toContain("Shows a private layer");
      expect(await row(card, "photo").textContent()).toContain("Has a location");
      expect(await row(card, "close").textContent()).toContain("Icon, found by size");
      await shot(card, "1440-light");
      // The list of formats looks like the fields of the app, not like the browser's own.
      expect(await card.getByRole("combobox", { name: "Format of close" }).evaluate((element) => getComputedStyle(element).borderTopLeftRadius)).toBe("7px");

      const one = await downloadOf(page, () => card.getByRole("button", { name: "Download close" }).click());
      expect(one.name).toBe("close.svg");
      expect(one.bytes.toString()).toContain("<svg");

      const zip = await downloadOf(page, () => card.getByRole("button", { name: "Download all (ZIP)" }).click());
      expect(zip.name).toBe("assets.zip");
      await card.getByText("Saved assets.zip with 5 files.").waitFor();
      const files = new Map(readZip(new Uint8Array(zip.bytes)).map((file) => [file.path, Buffer.from(file.bytes)]));
      expect([...files.keys()].sort()).toEqual(["card.png", "card.svg", "icons/close.svg", "manifest.json", "pictures/photo.png", "pictures/secret.png"]);
      // The photo without its place: the same file as one that never had it.
      expect(files.get("pictures/photo.png")!.equals(Buffer.from(png(96, 64, [20, 120, 80], false)))).toBe(true);
      expect(files.get("icons/close.svg")!.equals(one.bytes)).toBe(true);

      // The same files as the command line makes of the same design. PNG is packed by the platform's compressor, so
      // only Chromium is held to the bytes.
      const parsed = fromJson(JSON.stringify((await storedJson(page, id)).document));
      const assets = { [photoRef]: photo, [secretRef]: secret };
      for (const [ref, bytes] of Object.entries(assets)) renderer.registerAsset?.(ref, bytes);
      const planned = planHandOver(parsed, { audience: "person", extensionOf: assetExtensions(assets) });
      const wanted = new Map<string, Buffer>();
      const run = await handOver({ ...planned, assets, renderer, imageProblem: () => null }, { write: (file, bytes) => void wanted.set(file, Buffer.from(bytes)) });
      expect(run.ok).toBe(true);
      expect([...wanted.keys(), "manifest.json"].sort()).toEqual([...files.keys()].sort());
      if (app.engine === "chromium") for (const [file, bytes] of wanted) expect(files.get(file)!.equals(bytes), file).toBe(true);

      // A format and a size of one's own.
      await card.getByRole("combobox", { name: "Format of close" }).selectOption("png");
      await card.getByRole("combobox", { name: "Size of close" }).selectOption("2");
      const twice = await downloadOf(page, () => card.getByRole("button", { name: "Download close" }).click());
      expect([twice.name, twice.bytes.readUInt32BE(16)]).toEqual(["close.png", 48]);

      // Ticked ones only.
      await card.getByRole("checkbox", { name: "Include card" }).uncheck();
      const part = await downloadOf(page, () => card.getByRole("button", { name: "Download 3 ticked (ZIP)" }).click());
      expect(readZip(new Uint8Array(part.bytes)).map((file) => file.path).sort()).toEqual(["icons/close.png", "manifest.json", "pictures/photo.png", "pictures/secret.png"]);

      // Drag to the desktop: only Chromium gives a file for an element dragged out of a page. No test can drop onto a
      // desktop, so what the drag carries is read.
      const image = row(card, "photo").locator("img");
      const carried = await image.evaluate((element) => {
        const data = new DataTransfer();
        element.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: data }));
        return { url: data.getData("DownloadURL"), src: element.getAttribute("src"), draggable: element.getAttribute("draggable") };
      });
      if (app.engine === "chromium") {
        expect(carried.draggable).toBe("true");
        expect(carried.url).toBe(`image/png:photo.png:${carried.src}`);
        await card.getByText("Drag a thumbnail to your desktop to save its file.").waitFor();
        const dragged = await page.evaluate(async (url) => [...new Uint8Array(await (await fetch(url)).arrayBuffer())], carried.src!);
        expect(Buffer.from(dragged).equals(files.get("pictures/photo.png")!)).toBe(true);
      } else {
        expect(carried.draggable).toBe("false");
        await card.getByText("This browser cannot drag files out. Use Download.").waitFor();
      }
    }),
  );

  it("at 1100 px and in the dark it stays inside the page", T, async () => {
    for (const [width, colorScheme] of [[1440, "dark"], [1100, "light"], [1100, "dark"]] as const) {
      await inContext(
        async (page) => {
          const { card } = await openAssets(page);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
          expect(await card.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
          await shot(card, `${width}-${colorScheme}`);
        },
        { viewport: { width, height: 900 }, colorScheme },
      );
    }
  });

  it("on a phone every control is at least 44 px and the ZIP is saved", T, async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      await inContext(
        async (page) => {
          const { card } = await openAssets(page);
          await card.getByRole("combobox", { name: "Format of close" }).selectOption("png");
          await thumbnails(card);
          const small = await card.locator("button, select, label").evaluateAll((elements) =>
            elements
              .filter((element) => element.getClientRects().length > 0)
              .map((element) => ({ name: element.getAttribute("aria-label") ?? element.textContent ?? "", height: element.getBoundingClientRect().height }))
              .filter((item) => item.height < 43.5),
          );
          expect(small).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
          // A finger cannot drag a file out, and the card does not speak of it.
          expect(await card.getByText(/drag/i).count()).toBe(0);
          await shot(card, `390-${colorScheme}`);
          const zip = await downloadOf(page, () => card.getByRole("button", { name: "Download all (ZIP)" }).click());
          expect(readZip(new Uint8Array(zip.bytes))).toHaveLength(6);
        },
        { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: app.engine !== "firefox", colorScheme },
      );
    }
  });
});
