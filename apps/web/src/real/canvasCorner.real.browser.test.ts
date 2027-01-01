/**
 * @vitest-environment node
 *
 * A frame drawn at the top left of an empty canvas stands at negative canvas coordinates. All of it, and of a shape
 * beside it that stands further left still, is on the exported page and in Play: built app, real mouse, real engine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { readZip } from "../export/zip.ts";
import { canvasOf, coloursOf, createBlank, cutOffByNextPage, downloadOf, draw, nodesOf, pointAt, startRealApp, storedProject, storedWhen, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { exportedPage, playPicture } from "../test/textWalk.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

type Box = { x: number; y: number; width: number; height: number };
const boxOf = (node: StoredNode) => (node as unknown as { geometry: Box }).geometry;
/** Frames and shapes of the page that stand on it, not in another layer. */
const rootsOf = (nodes: StoredNode[]) => nodes.filter((node) => !(node as unknown as { parent_id: unknown }).parent_id);

/** Draws with the tool on the key from one canvas point to another, wherever the view has put them. */
async function drawBetween(page: Page, key: "r" | "o", from: [number, number], to: [number, number]): Promise<void> {
  await canvasOf(page).focus();
  await page.keyboard.press(key);
  await page.mouse.move(...(await pointAt(page, ...from)));
  await page.mouse.down();
  await page.mouse.move(...(await pointAt(page, ...to)), { steps: 5 });
  await page.mouse.up();
}

/** The elements of the page's layers, where they stand on it, by the kind of the layer. */
const layersOf = (site: Page) =>
  site.evaluate(() =>
    [...document.querySelectorAll(".lh-node")].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + window.scrollX, y: y + window.scrollY, width, height };
    }),
  );

describe("a frame drawn at the top left of an empty canvas", () => {
  it("is all on the exported page, with what stands left of it, and all in Play", { timeout: 300_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const id = await createBlank(page, app.base, "Corner");
      // Under the bar of widths that lies along the top of the canvas.
      await draw(page, "f", [60, 70], [660, 550]);
      const drawn = await storedWhen(page, id, (nodes) => nodes.length === 1, "the frame");
      const { x, y } = boxOf(nodesOf(drawn)[0]!);
      // A shape at the frame's top left corner and one beside the frame, further left.
      await drawBetween(page, "r", [x + 10, y + 10], [x + 130, y + 90]);
      await drawBetween(page, "o", [x - 50, y + 230], [x - 10, y + 270]);
      await storedWhen(page, id, (nodes) => nodes.length === 3, "the shapes");
      const nodes = nodesOf((await storedProject(page, id)).document);
      const roots = rootsOf(nodes);
      expect(roots.length).toBe(2);
      const frame = boxOf(roots.find((node) => node.kind === "frame")!);
      const beside = boxOf(roots.find((node) => node.kind !== "frame")!);
      const inside = boxOf(nodes.find((node) => !roots.includes(node))!);
      // This is the case: both stand before the corner of the canvas.
      expect(Math.max(frame.x, frame.y, beside.x)).toBeLessThan(0);
      expect(beside.x).toBeLessThan(frame.x);
      const origin = { x: beside.x, y: Math.min(frame.y, beside.y) };
      const size = { width: Math.ceil(frame.x + frame.width - origin.x), height: Math.ceil(frame.y + frame.height - origin.y) };
      const placed = (box: Box) => ({ x: box.x - origin.x, y: box.y - origin.y, width: box.width, height: box.height });

      const picture = await playPicture(app, page, id);
      // Play shows the frame, whole: its own proportions, and the shape at its corner where the frame has it.
      const [wide, high] = [picture.readUInt32BE(16), picture.readUInt32BE(20)];
      expect(wide / high).toBeCloseTo(frame.width / frame.height, 2);
      const inPlay = (x: number, y: number): [number, number] => [Math.round((x * wide) / frame.width), Math.round((y * wide) / frame.width)];
      const [shapeInPlay, plainInPlay] = await coloursOf(page, picture, [inPlay(inside.x + 5, inside.y + 5), inPlay(frame.width - 5, frame.height - 5)]);
      expect(shapeInPlay).not.toEqual(plainInPlay);

      await exportedPage(app, page, id, { width: 1000, height: 800 }, async (site) => {
        const box = (await site.locator(".lh-document").boundingBox())!;
        expect([box.width, box.height]).toEqual([size.width, size.height]);
        const drawn = await layersOf(site);
        const wanted = [placed(frame), placed({ ...inside, x: frame.x + inside.x, y: frame.y + inside.y }), placed(beside)];
        // In the order of the markup: the frame, the shape in it, the shape beside it.
        expect(drawn.length).toBe(wanted.length);
        for (const [index, layer] of wanted.entries()) {
          for (const key of ["x", "y", "width", "height"] as const) expect(drawn[index]![key], `layer ${index}: ${key}`).toBeCloseTo(layer[key], 0);
        }
        const shot = await site.screenshot();
        const at = (layer: Box, x: number, y: number): [number, number] => [Math.round(layer.x + x), Math.round(layer.y + y)];
        const [shape, plain, ellipse, empty] = await coloursOf(site, shot, [
          at(wanted[1]!, 5, 5),
          at(wanted[0]!, frame.width - 5, frame.height - 5),
          at(wanted[2]!, beside.width / 2, beside.height / 2),
          [5, 5],
        ]);
        expect(shape).toEqual(shapeInPlay);
        expect(plain).toEqual(plainInPlay);
        expect(ellipse).not.toEqual(empty);
      });
      // The React file is no part of the website and begins at the same corner.
      const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
      await page.getByText(/^Single files/).click();
      const react = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*\.tsx$/ }).first().click());
      const written = [...readZip(new Uint8Array(zip.bytes)).filter((entry) => /\.(css|html)$/.test(entry.path)), { path: react.name, bytes: react.bytes }];
      expect(written.map((entry) => entry.path.split(".").at(-1))).toEqual(expect.arrayContaining(["css", "html", "tsx"]));
      for (const entry of written) expect(new TextDecoder().decode(entry.bytes), entry.path).not.toMatch(/\b(left|top): ?"?-\d/);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
