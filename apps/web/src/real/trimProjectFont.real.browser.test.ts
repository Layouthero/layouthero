/**
 * @vitest-environment node
 *
 * A trimmed text in a font of the project: the letters stand at the same place on the canvas and in the
 * editor that opens on them, at 100% and 200% zoom. The file's metrics are read once from the asset, so
 * the field opens trimmed instead of jumping when it opens and back when it closes.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { FORMAT_VERSION, packArchive, parseId, sha256Hex, type AssetManifest, type Document, type Node } from "@layouthero/core";
import { canvasOf, importFile, pointAt, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

const FONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/core/src/__fixtures__/fonts/box-regular.ttf");
const TEXT = "Hello";
const BOX: [number, number, number, number] = [24, 24, 432, 48];

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context: BrowserContext = await app.context();
  const page = await context.newPage();
  try {
    await run(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const node = (id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node>): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

async function packWithFont(sha: string): Promise<Buffer> {
  const fontBytes = new Uint8Array(fs.readFileSync(FONT));
  const text = node("Title", "text", "Card", BOX, { text: { characters: TEXT, font_size: 32, line_height: 44, font_id: `font:${sha}@400`, trim: "cap" } });
  const card = node("Card", "frame", null, [0, 0, 480, 180], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  card.children = [text.id];
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-trim"), project_id: parseId("proj-trim"), title: "Trim",
      created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [card, text], ordered_root_ids: [card.id] }],
    },
    tokens: [],
    components: [],
    fonts: [{ sha256: sha, family: "Box Sans", name: "box-regular.ttf", weight: 400, license: "test", source: { kind: "file" } }],
  };
  const manifest: AssetManifest = { assets: { [sha]: { sha256: sha, mime_type: "font/ttf", byte_size: fontBytes.byteLength, dimensions: { width: 1, height: 1 } } } };
  const packed = await packArchive({ document, assets: { [sha]: fontBytes }, manifest });
  if (!packed.ok) throw new Error(packed.errors.join("; "));
  return Buffer.from(packed.bytes!);
}

/** The topmost ink row of a picture of the canvas clip, in the picture's own px. */
async function topInkRow(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    for (let y = 0; y < bitmap.height; y += 1) {
      for (let x = 0; x < bitmap.width; x += 1) {
        const at = (y * bitmap.width + x) * 4;
        if (bytes[at]! + bytes[at + 1]! + bytes[at + 2]! < 300) return y;
      }
    }
    return -1;
  }, png.toString("base64"));
}

/** A screenshot of the canvas area around the text, in document px. */
async function topInk(page: Page, rect: [number, number, number, number]): Promise<{ row: number; zoom: number }> {
  const [a, b] = [await pointAt(page, rect[0], rect[1]), await pointAt(page, rect[0] + rect[2], rect[1] + rect[3])];
  const png = await page.screenshot({ clip: { x: a[0], y: a[1], width: b[0] - a[0], height: b[1] - a[1] } });
  const zoom = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
  return { row: await topInkRow(page, png), zoom };
}

const zoomTo = async (page: Page, percent: number) => {
  await canvasOf(page).focus();
  if (percent === 100) {
    await page.keyboard.press("Shift+0");
    return;
  }
  for (let step = 0; step < 40; step += 1) {
    const zoom = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
    if (Math.abs(zoom * 100 - percent) / percent < 0.15) return;
    await page.getByRole("button", { name: zoom * 100 < percent ? "Zoom in" : "Zoom out", exact: true }).first().click();
  }
  throw new Error(`zoom ${percent}% not reached`);
};

describe("a trimmed text in a font of the project", () => {
  it.each([100, 200])("stands at the same place on the canvas and in the open editor at %i%% zoom", { timeout: 120_000 }, async (percent) => {
    await inContext(async (page) => {
      const sha = await sha256Hex(new Uint8Array(fs.readFileSync(FONT)));
      const id = await importFile(page, app.base, await packWithFont(sha));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await zoomTo(page, percent);
      const before = await topInk(page, [BOX[0] - 4, BOX[1] - 4, BOX[2] + 8, BOX[3] + 8]);
      expect(before.row).toBeGreaterThanOrEqual(0);

      await page.mouse.dblclick(...(await pointAt(page, BOX[0] + 30, BOX[1] + 20)));
      const field = page.locator(".lh-canvas-inline-textarea");
      await field.waitFor();
      await expect.poll(() => page.evaluate((prefix) => [...document.fonts].some((face) => face.family.includes(prefix) && face.status === "loaded"), sha.slice(0, 16))).toBe(true);
      const after = await topInk(page, [BOX[0] - 4, BOX[1] - 4, BOX[2] + 8, BOX[3] + 8]);
      expect(Math.abs(after.row - before.row) / after.zoom).toBeLessThanOrEqual(1);
      await page.keyboard.press("Escape");
      await expect.poll(() => field.count()).toBe(0);
    });
  });
});
