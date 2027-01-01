/**
 * @vitest-environment node
 *
 * V5-F07 in the built app: a polygon, a star and an arrow are drawn, their handles dragged, an arc made from an
 * ellipse, a line end chosen and a shape turned into a path; the same on a phone with a finger. Then a board of
 * shapes is compared on the canvas, in Play (the engine) and in the exported page (SVG).
 * `V5F07_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { lineLayer, parseId, shapeLayer, STROKE_HEADS, type Document, type LayerShape, type Node, type Paint, type StrokeLayer } from "@layouthero/core";
import { differences, exportedPicture, meanApart, playPicture } from "../test/comparePictures.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import {
  canvasOf,
  createBlank,
  cutOffByNextPage,
  draw,
  importFile,
  nodesOf,
  pack,
  pointAt,
  select,
  startRealApp,
  storedJsonWhen,
  unknownSettings,
  withScreen,
  type RealApp,
  type StoredNode,
} from "../test/realApp.ts";

const OUT = process.env.V5F07_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F07") : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function watch(page: Page): string[] {
  const errors: string[] = [];
  const note = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => note(String(error)));
  page.on("console", (message) => void (message.type() === "error" && note(message.text())));
  return errors;
}

/** The centre of a handle on the screen. */
async function handle(page: Page, id: string): Promise<{ x: number; y: number; width: number }> {
  const box = (await page.locator(`[data-shape-handle="${id}"]`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width };
}
async function pull(page: Page, id: string, to: (at: { x: number; y: number }) => { x: number; y: number }): Promise<void> {
  const from = await handle(page, id);
  const end = to(from);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}
async function chooseShape(page: Page, name: "Arrow" | "Polygon" | "Star"): Promise<void> {
  const trigger = page.getByRole("button", { name: /^Shapes/ });
  await trigger.click();
  // The tools are at the lower edge: the list opens upwards, clear of the notices under them.
  const list = (await page.getByRole("menu").boundingBox())!;
  expect(list.y + list.height).toBeLessThanOrEqual((await trigger.boundingBox())!.y);
  await page.getByRole("menuitem", { name, exact: true }).click();
}
async function dragOn(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const box = (await canvasOf(page).boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 5 });
  await page.mouse.up();
}
type Shaped = StoredNode & { shape?: LayerShape; surface?: { curves?: unknown[]; strokes?: StrokeLayer[] } };
const stored = async (page: Page, id: string, name: string, ok: (node: Shaped | undefined) => boolean, what: string): Promise<Shaped> => {
  const document = await storedJsonWhen(page, id, (nodes) => ok(nodes.find((node) => node.name === name) as Shaped | undefined), what);
  return nodesOf(document).find((node) => node.name === name) as Shaped;
};

describe("drawing and changing shapes", () => {
  it("goes through every tool, handle and the way to a path", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await createBlank(page, app.base, "Shapes");
      await draw(page, "f", [60, 80], [700, 620]);

      await chooseShape(page, "Polygon");
      await dragOn(page, [100, 130], [260, 290]);
      await stored(page, id, "Polygon 1", (node) => node?.shape?.kind === "polygon", "a polygon");
      await chooseShape(page, "Star");
      await dragOn(page, [320, 130], [480, 290]);
      await stored(page, id, "Star 1", (node) => node?.shape?.kind === "star", "a star");
      await chooseShape(page, "Arrow");
      await dragOn(page, [110, 360], [320, 440]);
      const arrow = await stored(page, id, "Arrow 1", (node) => node?.surface?.strokes?.[0]?.end_head === "arrow", "an arrow");
      expect(arrow.shape).toBeUndefined();

      // Sides by the handle, eight px for one; one undo step.
      await select(page, "Polygon 1");
      await pull(page, "sides", ({ x, y }) => ({ x, y: y - 24 }));
      await stored(page, id, "Polygon 1", (node) => (node?.shape as { sides?: number })?.sides === 8, "eight sides");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await stored(page, id, "Polygon 1", (node) => (node?.shape as { sides?: number })?.sides === 5, "five sides again");
      await pull(page, "radius", ({ x, y }) => ({ x, y: y + 16 }));
      await stored(page, id, "Polygon 1", (node) => (node?.shape as { radius?: number })?.radius === 16, "a radius");
      // The handle takes the keys too.
      await page.locator('[data-shape-handle="sides"]').focus();
      await page.keyboard.press("ArrowUp");
      await stored(page, id, "Polygon 1", (node) => (node?.shape as { sides?: number })?.sides === 6, "six sides by a key");
      if (OUT && app.engine === "chromium") await page.screenshot({ path: path.join(OUT, "polygon-1440.png") });

      await select(page, "Star 1");
      await pull(page, "ratio", ({ x, y }) => ({ x: x + 14, y: y - 20 }));
      const star = await stored(page, id, "Star 1", (node) => ((node?.shape as { ratio?: number })?.ratio ?? 0) > 0.55, "fatter inner corners");
      expect((star.shape as { points: number }).points).toBe(5);

      await draw(page, "o", [520, 130], [660, 270]);
      await stored(page, id, "Ellipse 1", (node) => node !== undefined, "an ellipse");
      await select(page, "Ellipse 1");
      const around = (await page.locator('[data-shape-handle="sweep"]').boundingBox())!;
      // To the bottom of the ellipse: a quarter turn from 3 o'clock.
      await pull(page, "sweep", () => ({ x: around.x + around.width / 2 - 56, y: around.y + around.height / 2 + 66 }));
      await stored(page, id, "Ellipse 1", (node) => node?.shape?.kind === "arc" && Math.abs(node.shape.sweep - 90) <= 8, "a quarter pie");
      await pull(page, "inner", ({ x, y }) => ({ x: x + 35, y }));
      await stored(page, id, "Ellipse 1", (node) => node?.shape?.kind === "arc" && node.shape.inner > 0.4, "a hole");

      await select(page, "Arrow 1");
      await page.locator(".lh-inspector").getByLabel("Line end at the start of stroke 1").selectOption("circle");
      await stored(page, id, "Arrow 1", (node) => node?.surface?.strokes?.[0]?.start_head === "circle", "a circle at the start");

      // The palette inserts one where it can be seen, without the pointer.
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("searchbox", { name: /command/i }).fill("Insert a star");
      await page.keyboard.press("Enter");
      await stored(page, id, "Star 2", (node) => node?.shape?.kind === "star", "an inserted star");

      // The points of a shape are asked for: it offers to become a path first.
      await select(page, "Polygon 1");
      const [x, y] = await (async () => {
        const node = await stored(page, id, "Polygon 1", () => true, "the polygon");
        const frame = await stored(page, id, "Frame 1", () => true, "the frame");
        return pointAt(page, frame.geometry.x + node.geometry.x + node.geometry.width / 2, frame.geometry.y + node.geometry.y + node.geometry.height / 2);
      })();
      await page.mouse.dblclick(x, y);
      const dialog = page.getByRole("dialog", { name: "Convert to path?" });
      await dialog.getByText("can no longer be changed").waitFor();
      await dialog.getByRole("button", { name: "Convert" }).click();
      const path_ = await stored(page, id, "Polygon 1", (node) => node !== undefined && node.shape === undefined, "a path");
      expect(path_.surface?.curves?.length).toBeGreaterThan(6);
      await page.getByTestId("path-edit-overlay").waitFor();

      expect(await unknownSettings(page)).toBe("");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("works with a finger on a phone, with handles of 44 px", { timeout: 600_000 }, async () => {
    // With touch switched on, the test's Firefox gives the page mouse events only, no pointer events: there the narrow
    // window is worked with a mouse, and the size for a finger is measured in the other two engines.
    const touch = app.engine !== "firefox";
    const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const board = layer("frame", "Board", [0, 0, 320, 320], { rgb: [255, 255, 255] });
      // The project list of a phone has no place for the archive field, so the window is narrowed afterwards.
      const id = await importFile(page, app.base, await pack(documentOf("Phone", [[board]])));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await chooseShape(page, "Star");
      const box = (await canvasOf(page).boundingBox())!;
      await dragOn(page, [box.width / 2 - 90, box.height / 2 - 90], [box.width / 2 + 90, box.height / 2 + 90]);
      await stored(page, id, "Star 1", (node) => node?.shape?.kind === "star", "a star");
      for (const name of ["points", "ratio", "radius"]) {
        const size = (await page.locator(`[data-shape-handle="${name}"]`).boundingBox())!;
        if (touch) expect([size.width, size.height], name).toEqual([44, 44]);
      }
      await pull(page, "points", ({ x, y }) => ({ x, y: y - 16 }));
      await stored(page, id, "Star 1", (node) => (node?.shape as { points?: number })?.points === 7, "seven points");
      if (OUT && app.engine === "chromium") await page.screenshot({ path: path.join(OUT, "star-390.png") });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("has every tool of the list within reach on a narrow window and a short phone", { timeout: 600_000 }, async () => {
    for (const [width, height, finger] of [[390, 600, false], [375, 667, true], [320, 700, true]] as const) {
      const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(finger && app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      const errors = watch(page);
      try {
        await createBlank(page, app.base, "Tool list");
        await page.setViewportSize({ width, height });
        // A list over the window closes when the window or its row moves, as it should. The new size of the window
        // and the scroll of the row to the button come a moment after the call, so they are awaited first.
        const shapes = page.getByRole("button", { name: /^Shapes/ });
        await shapes.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        await shapes.click();
        const items = page.getByRole("menuitem");
        await items.first().waitFor();
        // Each name is what lies at its own middle: not clipped by the row, not under a bar, not off the window.
        const unreachable = await items.evaluateAll((list) =>
          list
            .filter((item) => {
              const box = item.getBoundingClientRect();
              const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
              return !(box.left >= 0 && box.right <= window.innerWidth && top && item.contains(top));
            })
            .map((item) => item.textContent),
        );
        expect(await items.count(), `${width} × ${height}`).toBeGreaterThan(5);
        expect(unreachable, `${width} × ${height}`).toEqual([]);
        expect(errors).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });
});

// ------------------------------------------------------------ the same picture three times

const SIZE = { width: 560, height: 300 };
const INK = { r: 24, g: 27, b: 42, a: 255 };
const BLUE: Paint = { kind: "solid", r: 36, g: 82, b: 209, a: 255 };
const RED: Paint = { kind: "solid", r: 191, g: 38, b: 38, a: 255 };
const SHAPES: ReadonlyArray<readonly [string, LayerShape, number, number]> = [
  ["triangle", { kind: "polygon", sides: 3 }, 16, 16],
  ["round", { kind: "polygon", sides: 6, radius: 10 }, 104, 16],
  ["star", { kind: "star", points: 5, ratio: 0.382 }, 192, 16],
  ["soft", { kind: "star", points: 8, ratio: 0.6, radius: 4 }, 280, 16],
  ["pie", { kind: "arc", start: -90, sweep: 250, inner: 0 }, 368, 16],
  ["ring", { kind: "arc", start: 0, sweep: 360, inner: 0.6 }, 456, 16],
  ["gauge", { kind: "arc", start: 150, sweep: 240, inner: 0.7 }, 16, 104],
];

function design(): Document {
  const board = layer("frame", "Board", [0, 0, SIZE.width, SIZE.height], { rgb: [255, 255, 255] });
  const inside = { inside: "Board" } as const;
  const stroke = (thickness: number, alpha: number): StrokeLayer => ({ id: "stroke-1", visible: true, thickness, align: "center", cap: "butt", join: "miter", dash: [], color: { ...INK, a: alpha } });
  const make = (name: string, shape: LayerShape, x: number, y: number, extra: Partial<Node> = {}): Node => ({
    ...shapeLayer({ shape, id: parseId(name), name, parent_id: parseId(inside.inside), geometry: { x, y, width: 72, height: 72, rotation: 0 }, paint: name === "star" || name === "ring" ? RED : BLUE }),
    ...extra,
  });
  const line = (name: string, from: { x: number; y: number }, to: { x: number; y: number }, extra: { start_head?: (typeof STROKE_HEADS)[number]; end_head?: (typeof STROKE_HEADS)[number]; alpha?: number; thickness?: number } = {}): Node => {
    const { alpha, thickness, ...heads } = extra;
    return lineLayer({ id: parseId(name), name, parent_id: parseId(inside.inside), from, to, color: { ...INK, a: alpha ?? 255 }, thickness: thickness ?? 4, ...heads });
  };
  const shapes = SHAPES.map(([name, shape, x, y]) => make(name, shape, x, y));
  const turned = make("turned", { kind: "polygon", sides: 5 }, 112, 104, { surface: { strokes: [stroke(8, 128)] } });
  turned.geometry = { ...turned.geometry, rotation: 20 };
  // Wider than it was: the outline is computed for the box, so it stretches with it.
  const wide = make("wide", { kind: "star", points: 6, ratio: 0.5 }, 216, 104);
  wide.geometry = { ...wide.geometry, width: 150 };
  const lines = STROKE_HEADS.map((head, i) => line(`end-${head}`, { x: 20, y: 200 + i * 20 }, { x: 140, y: 200 + i * 20 }, { end_head: head }));
  const both = line("both", { x: 180, y: 280 }, { x: 320, y: 200 }, { start_head: "circle", end_head: "arrow", thickness: 8, alpha: 128 });
  // Its frame cuts the head at the side.
  const window = layer("frame", "Window", [392, 110, 70, 70], { ...inside, rgb: [236, 238, 245] });
  const cut = { ...line("cut", { x: 10, y: 35 }, { x: 68, y: 35 }, { end_head: "triangle", thickness: 10 }), parent_id: parseId("Window") };
  return documentOf("Shape pictures", [[board, ...shapes, turned, wide, ...lines, both, window, cut]]);
}

const PARTS: Record<string, number[]> = {
  ...Object.fromEntries(SHAPES.map(([name, , x, y]) => [name, [x - 6, y - 6, 84, 84]])),
  turned: [100, 92, 98, 98],
  wide: [210, 98, 162, 84],
  lines: [12, 188, 150, 110],
  both: [164, 184, 176, 112],
  cut: [388, 106, 80, 80],
};

/** The board as the canvas shows it at 100%, without a selection. */
async function canvasPicture(page: Page): Promise<Buffer> {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+0");
  await page.getByText("Zoom 100%").waitFor();
  const [x, y] = await pointAt(page, 0, 0);
  await page.mouse.move(0, 0);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), ...SIZE }, animations: "disabled" });
}

describe("a board of shapes and line ends", () => {
  it("looks the same on the canvas, in Play and in the exported page", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await importFile(page, app.base, await pack(design()));
      expect(await unknownSettings(page)).toBe("");
      const canvas = await canvasPicture(page);
      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      if (OUT) {
        if (app.engine === "chromium") fs.writeFileSync(path.join(OUT, "shapes-play.png"), played);
        fs.writeFileSync(path.join(OUT, `shapes-export-${app.engine}.png`), exported);
      }
      const drawn = await meanApart(page, canvas, played, PARTS, SIZE);
      console.log(app.engine, "canvas", JSON.stringify(drawn));
      for (const [name, value] of Object.entries(drawn)) expect(value, `${name} on the canvas`).toBeLessThan(2);
      const share = await differences(page, played, exported, PARTS, SIZE);
      const far = await meanApart(page, played, exported, PARTS, SIZE);
      console.log(app.engine, "export", JSON.stringify(share), JSON.stringify(far));
      for (const [name, value] of Object.entries(share)) expect(value, name).toBeLessThan(0.04);
      for (const [name, value] of Object.entries(far)) expect(value, `${name} apart`).toBeLessThan(3);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});

describe("the bar of the points on a phone", () => {
  it("lies off the shape where there is room, and marks a row that scrolls", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const board = layer("frame", "Board", [0, 0, 320, 320], { rgb: [255, 255, 255] });
      const star = layer("rect", "Star", [70, 140, 180, 180], { rgb: [120, 120, 160] });
      star.shape = { kind: "star", points: 5, ratio: 0.45 };
      await importFile(page, app.base, await pack(documentOf("Bar", [[board, star]])));
      await page.locator("[data-scene-revision]:not([data-scene-revision=\"none\"])").first().waitFor();
      await select(page, "Star");
      await page.setViewportSize({ width: 390, height: 844 });
      await canvasOf(page).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Convert", exact: true }).click();
      const bar = page.getByTestId("point-bar");
      await bar.waitFor();
      await expect
        .poll(async () => {
          const box = (await bar.boundingBox())!;
          const anchors = await page.locator(".lh-pen-anchor").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON()));
          return anchors.filter((a) => a.x + a.width > box.x && a.x < box.x + box.width && a.y + a.height > box.y && a.y < box.y + box.height).length;
        })
        .toBe(0);
      const row = bar.locator(".lh-point-bar-scroll");
      expect(await row.getAttribute("data-more-end")).toBe("true");
      await row.evaluate((element) => void (element.scrollLeft = element.scrollWidth));
      await expect.poll(() => row.getAttribute("data-more-end")).toBeNull();
      const last = (await bar.getByRole("button", { name: "Delete", exact: true }).boundingBox())!;
      expect(last.x + last.width).toBeLessThanOrEqual(390);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
