/**
 * @vitest-environment node
 *
 * A path whose only fill has a blend mode and nothing below it: what the canvas draws there (the newer modes their own
 * color, multiply and screen nothing) is what Play and the exported page show.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { type Document, type FillLayer, type Node, type VectorNetwork } from "@layouthero/core";
import { differences, exportedPicture, meanApart, playPicture } from "../test/comparePictures.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, pointAt, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

const SIZE = { width: 480, height: 120 };
const PARTS = { overlay: [0, 0, 120, 120], difference: [120, 0, 120, 120], dodge: [240, 0, 120, 120], multiply: [360, 0, 120, 120] };

const square: VectorNetwork = {
  vertices: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 100, y: 0 }, { id: "c", x: 100, y: 100 }],
  edges: [{ id: "ab", a: "a", b: "b" }, { id: "bc", a: "b", b: "c" }, { id: "ca", a: "c", b: "a" }],
  regions: [{ id: "r", edge_ids: ["ab", "bc", "ca"], open: false }],
};
const solid: FillLayer["paint"] = { kind: "solid", color: { r: 200, g: 40, b: 90, a: 255 } };
const gradient: FillLayer["paint"] = {
  kind: "gradient",
  gradient: {
    kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0,
    stops: [{ id: "1", offset: 0, color: { r: 0, g: 120, b: 0, a: 255 } }, { id: "2", offset: 1, color: { r: 0, g: 60, b: 180, a: 255 } }],
  },
};

const path = (name: string, x: number, blend: string, paint = solid): Node =>
  layer("rect", name, [x, 10, 100, 100], { inside: "Board", surface: { network: square, fills: [{ id: "f", visible: true, opacity: 1, blend, paint }] } });

const design = (): Document =>
  documentOf("Path blend", [[
    layer("frame", "Board", [0, 0, SIZE.width, SIZE.height], { rgb: [255, 255, 255] }),
    path("overlay", 10, "overlay"),
    path("difference", 130, "difference"),
    path("dodge", 250, "color-dodge", gradient),
    path("multiply", 370, "multiply"),
  ]]);

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function canvasPicture(page: Page): Promise<Buffer> {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+0");
  await page.getByText("Zoom 100%").waitFor();
  const [x, y] = await pointAt(page, 0, 0);
  await page.mouse.move(0, 0);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), ...SIZE }, animations: "disabled" });
}

describe("a path with one blended fill and nothing below", () => {
  it("looks the same on the canvas, in Play and in the exported page", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    const note = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
    page.on("pageerror", (error) => note(String(error)));
    page.on("console", (message) => void (message.type() === "error" && note(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      const canvas = await canvasPicture(page);
      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);

      const drawn = await meanApart(page, canvas, played, PARTS, SIZE);
      const far = await meanApart(page, played, exported, PARTS, SIZE);
      console.log(app.engine, "canvas", JSON.stringify(drawn), "export", JSON.stringify(far));
      for (const [name, value] of Object.entries(drawn)) expect(value, `${name} on the canvas`).toBeLessThan(2);
      for (const [name, value] of Object.entries(far)) expect(value, `${name} in the export`).toBeLessThan(2);

      // The newer modes are there to be seen (`differences` wants drawn pixels).
      const { multiply: _, ...seen } = PARTS;
      for (const [name, value] of Object.entries(await differences(page, played, exported, seen, SIZE))) expect(value, name).toBeLessThan(0.06);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
