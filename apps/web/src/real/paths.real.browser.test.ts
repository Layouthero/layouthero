/**
 * @vitest-environment node
 *
 * V5-F07 "Edit any path" in the built app: the points of a path with a hole are chosen with a box and a lasso, a
 * segment is bent, point types set, the path broken, closed and opened; a turned layer is edited where it shows; two
 * layers are joined into one; and the same bar is worked with a finger on a phone.
 * `V5F07_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { readRuns, turnPoint, type CubicCurve, type Document, type Node, type NodeSurface, type StrokeLayer } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import {
  canvasOf,
  cutOffByNextPage,
  importFile,
  layerNames,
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

type XY = [number, number];
/** Straight curves through the points, the run closed when `closed`. */
function run(id: string, points: XY[], closed: boolean): CubicCurve[] {
  return points.slice(0, closed ? points.length : -1).map((from, i) => {
    const to = points[(i + 1) % points.length]!;
    const [p0, p1] = [{ x: from[0], y: from[1] }, { x: to[0], y: to[1] }];
    return { id: `${id}-${i}`, p0, c1: { ...p0 }, c2: { ...p1 }, p1 };
  });
}
const ink = (thickness: number, r: number): StrokeLayer => ({ id: "stroke-1", visible: true, thickness, align: "center", cap: "butt", join: "miter", dash: [], color: { r, g: 27, b: 42, a: 255 } });

function pathLayer(name: string, at: [number, number, number, number], surface: NodeSurface, rotation = 0): Node {
  const node = layer("rect", name, at, { inside: "Board" });
  node.paint = { kind: "none" };
  node.surface = surface;
  node.geometry.rotation = rotation;
  return node;
}

/** A square with a square hole, a turned zigzag and two lines, on a white board. */
function design(): Document {
  const board = layer("frame", "Board", [0, 0, 600, 420], { rgb: [255, 255, 255] });
  const ring = pathLayer("Ring", [40, 40, 180, 180], {
    curves: [...run("outer", [[10, 10], [170, 10], [170, 170], [10, 170]], true), ...run("hole", [[60, 60], [60, 120], [120, 120], [120, 60]], true)],
    fills: [{ id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 199, g: 214, b: 255, a: 255 } } }],
    strokes: [ink(3, 24)],
  });
  const turned = pathLayer("Turned", [320, 60, 180, 140], { curves: run("zig", [[10, 120], [90, 20], [170, 120]], false), path_open: true, strokes: [ink(3, 24)] }, 30);
  const first = pathLayer("Line 1", [60, 300, 120, 60], { curves: run("one", [[10, 30], [110, 30]], false), path_open: true, strokes: [ink(4, 24)] });
  const second = pathLayer("Line 2", [260, 320, 120, 60], { curves: run("two", [[10, 30], [110, 30]], false), path_open: true, strokes: [ink(12, 191)] });
  return documentOf("Paths", [[board, ring, turned, first, second]]);
}

type Pathed = StoredNode & { surface?: NodeSurface };
async function stored(page: Page, id: string, name: string, ok: (node: Pathed, nodes: StoredNode[]) => boolean, what: string): Promise<Pathed> {
  const document = await storedJsonWhen(page, id, (nodes) => {
    const node = nodes.find((item) => item.name === name) as Pathed | undefined;
    return node !== undefined && ok(node, nodes);
  }, what);
  return nodesOf(document).find((node) => node.name === name) as Pathed;
}
const runsOf = (node: Pathed) => readRuns(node.surface!.curves!);
/** Where a point of a layer shows on the board: the layer's own px, turned about the middle of its box. */
function onBoard(node: Pathed, x: number, y: number): XY {
  const g = node.geometry;
  const at = turnPoint({ x: g.x + x, y: g.y + y }, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, g.rotation ?? 0);
  return [at.x, at.y];
}

const overlay = (page: Page) => page.getByTestId("path-edit-overlay");
const bar = (page: Page) => page.getByRole("toolbar", { name: "Path points" });
const press = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true }).click();
const chosen = (page: Page) => overlay(page).locator('rect[data-selected="true"]').count();
const points = (page: Page) => overlay(page).locator("rect[data-anchor-index]").count();

async function drag(page: Page, from: XY, ...to: XY[]): Promise<void> {
  const start = await pointAt(page, ...from);
  await page.mouse.move(...start);
  await page.mouse.down();
  for (const next of to) await page.mouse.move(...(await pointAt(page, ...next)), { steps: 5 });
  await page.mouse.up();
}
async function enter(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.dblclick(...(await pointAt(page, x, y)));
  await overlay(page).waitFor();
}

/**
 * Wait until the fit asked for by Shift+1 and the layout it settles into have stopped moving: the camera and
 * the canvas's own box are read together, and the wait ends only when three reads in a row agree. A point
 * computed from a box that is still settling lands somewhere else once the box moves.
 */
async function waitForCameraSettled(page: Page): Promise<void> {
  let last: string | null = null;
  let same = 0;
  await expect.poll(async () => {
    const sample = `${await canvasOf(page).getAttribute("data-camera")}|${JSON.stringify(await canvasOf(page).boundingBox())}`;
    same = sample === last ? same + 1 : 0;
    last = sample;
    return same >= 2;
  }, { interval: 50, timeout: 10_000 }).toBe(true);
}

describe("editing the points of any path", () => {
  it("chooses, bends, sets types, breaks, closes, edits a turned layer and joins two", { timeout: 900_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await importFile(page, app.base, await pack(design()));
      expect(await unknownSettings(page)).toBe("");

      // Two runs of one layer: every point is there.
      await enter(page, 130, 75);
      expect(await points(page)).toBe(8);
      const top = (await page.locator(".lh-canvas-topbar").boundingBox())!;
      const where = (await bar(page).boundingBox())!;
      expect(where.y).toBeGreaterThanOrEqual(top.y + top.height);
      expect(where.y).toBeLessThan(top.y + top.height + 60);

      // Every point, and one after another with the keys.
      await page.keyboard.press("ControlOrMeta+a");
      expect(await chosen(page)).toBe(8);
      await page.keyboard.press("]");
      await page.keyboard.press("Shift+]");
      expect(await chosen(page)).toBe(2);

      // A box over the left half takes two points of each run; arrows move them together.
      await drag(page, [24, 24], [115, 232]);
      expect(await chosen(page)).toBe(4);
      await page.keyboard.press("Shift+ArrowLeft");
      await stored(page, id, "Ring", (node) => Math.min(...runsOf(node)[1]!.points.map((p) => onBoard(node, p.x, p.y)[0])) === 90, "the left side moved by ten");
      await page.keyboard.press("ControlOrMeta+z");
      await stored(page, id, "Ring", (node) => Math.min(...runsOf(node)[1]!.points.map((p) => onBoard(node, p.x, p.y)[0])) === 100, "and back");

      // A lasso round the top right corner of the hole.
      await press(page, "Lasso");
      await drag(page, [145, 80], [178, 80], [178, 118], [145, 118], [145, 82]);
      expect(await chosen(page)).toBe(1);
      await press(page, "Box");

      // A drag on the top edge bends it; a click would have added a point.
      await drag(page, [130, 50], [130, 24]);
      const bent = await stored(page, id, "Ring", (node) => node.surface!.curves![0]!.c1.y < 0 || onBoard(node, 0, node.surface!.curves![0]!.c1.y)[1] < 40, "a bent edge");
      expect(runsOf(bent)).toHaveLength(2);
      expect(await points(page)).toBe(8);
      await page.keyboard.press("ControlOrMeta+z");
      await stored(page, id, "Ring", (node) => onBoard(node, 0, node.surface!.curves![0]!.c1.y)[1] === 50, "straight again");

      // The point at the bottom right: smooth, then free, then broken open and closed again.
      await page.mouse.click(...(await pointAt(page, 210, 210)));
      expect(await chosen(page)).toBe(1);
      await press(page, "Smooth");
      await stored(page, id, "Ring", (node) => runsOf(node)[0]!.points[2]!.hin !== null, "handles");
      await expect.poll(() => overlay(page).locator("circle[data-handle]").count()).toBe(2);
      await press(page, "Aligned");
      expect(await bar(page).getByRole("button", { name: "Aligned" }).getAttribute("aria-pressed")).toBe("true");
      await press(page, "Corner");
      await stored(page, id, "Ring", (node) => runsOf(node)[0]!.points[2]!.hin === null, "a corner again");
      await press(page, "Break");
      await stored(page, id, "Ring", (node) => !runsOf(node)[0]!.closed, "an open outer run");
      expect(await points(page)).toBe(9);
      expect(await chosen(page)).toBe(2);
      await press(page, "Join");
      await stored(page, id, "Ring", (node) => runsOf(node)[0]!.closed, "closed by joining the two ends");
      expect(await points(page)).toBe(8);

      // Two neighbours and the segment between them.
      await page.mouse.click(...(await pointAt(page, 210, 50)));
      await page.keyboard.down("Shift");
      await page.mouse.click(...(await pointAt(page, 210, 210)));
      await page.keyboard.up("Shift");
      await press(page, "Delete segment");
      await stored(page, id, "Ring", (node) => !runsOf(node)[0]!.closed && node.surface!.curves!.length === 7, "one segment less");
      await press(page, "Close");
      await stored(page, id, "Ring", (node) => node.surface!.curves!.length === 8, "closed again");
      if (OUT && app.engine === "chromium") {
        await drag(page, [24, 24], [115, 232]);
        await page.screenshot({ path: path.join(OUT, "points-1440.png") });
      }
      await page.keyboard.press("Escape");
      await overlay(page).waitFor({ state: "detached" });

      // A turned layer is edited where it shows.
      const turned = await stored(page, id, "Turned", () => true, "the zigzag");
      const tip = onBoard(turned, 90, 20);
      await enter(page, ...onBoard(turned, 50, 70));
      const anchor = (await overlay(page).locator('rect[data-anchor-index="1"]').boundingBox())!;
      const shown = await pointAt(page, ...tip);
      expect(Math.abs(anchor.x + anchor.width / 2 - shown[0])).toBeLessThan(1.5);
      expect(Math.abs(anchor.y + anchor.height / 2 - shown[1])).toBeLessThan(1.5);
      await drag(page, tip, [tip[0] + 30, tip[1] - 20]);
      await stored(page, id, "Turned", (node) => {
        const p = runsOf(node)[0]!.points[1]!;
        const [x, y] = onBoard(node, p.x, p.y);
        return Math.abs(x - tip[0] - 30) < 1.5 && Math.abs(y - tip[1] + 20) < 1.5;
      }, "the tip where it was dragged");
      // Its other points stay where they were, although the box grew.
      await stored(page, id, "Turned", (node) => {
        const p = runsOf(node)[0]!.points[0]!;
        const before = onBoard(turned, 10, 120);
        const after = onBoard(node, p.x, p.y);
        return Math.hypot(after[0] - before[0], after[1] - before[1]) < 0.1;
      }, "the first point unmoved");
      await page.keyboard.press("Escape");

      // Two layers into one, after saying what the second loses.
      await select(page, "Line 1", "Line 2");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("searchbox", { name: /command/i }).fill("Join paths");
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Join the two paths?" });
      await dialog.getByText("The stroke and fill of Line 2 are dropped.").waitFor();
      if (OUT && app.engine === "chromium") await page.screenshot({ path: path.join(OUT, "join-1440.png") });
      await dialog.getByRole("button", { name: "Join", exact: true }).click();
      const joined = await stored(page, id, "Line 1", (_, nodes) => !nodes.some((node) => node.name === "Line 2"), "one layer");
      expect(runsOf(joined)).toHaveLength(1);
      expect(runsOf(joined)[0]!.points).toHaveLength(4);
      expect(joined.surface!.strokes![0]!.thickness).toBe(4);
      expect(await layerNames(page)).not.toContain("Line 2");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await stored(page, id, "Line 2", () => true, "both layers back");

      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  // A browser takes the focus off a button that disables, and Delete on the page takes the whole layer.
  it("keeps the keys on the points after a button of the bar is used with the keyboard", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await importFile(page, app.base, await pack(design()));
      await enter(page, 130, 75);
      await canvasOf(page).focus();
      await page.keyboard.press("]");
      await page.keyboard.press("]");
      await bar(page).getByRole("button", { name: "Break", exact: true }).focus();
      await page.keyboard.press("Enter");
      await stored(page, id, "Ring", (node) => runsOf(node as Pathed).some((part) => !part.closed), "broken");
      await page.keyboard.press("Delete");
      await stored(page, id, "Ring", (node) => readRuns((node as Pathed).surface!.curves!).flatMap((part) => part.points).length < 9, "points gone, the layer not");
      expect(await layerNames(page)).toContain("Ring");

      await bar(page).getByRole("button", { name: "Done", exact: true }).focus();
      await page.keyboard.press("Enter");
      await overlay(page).waitFor({ state: "detached" });
      expect(await canvasOf(page).evaluate((view) => view === document.activeElement)).toBe(true);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`has the bar above the tools on a phone, with targets of 44 px (${scheme})`, { timeout: 600_000 }, async () => {
      // With touch switched on, the test's Firefox gives the page no pointer events: there the narrow window is worked
      // with a mouse, and the size for a finger is measured in the other two engines.
      const touch = app.engine !== "firefox";
      const context = await app.context({ viewport: { width: 1440, height: 900 }, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      const errors = watch(page);
      try {
        const id = await importFile(page, app.base, await pack(design()));
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        await canvasOf(page).focus();
        await page.keyboard.press("Shift+1");
        await waitForCameraSettled(page);
        await enter(page, 130, 75);
        const tools = (await page.locator(".lh-tool-pill").boundingBox())!;
        const where = (await bar(page).boundingBox())!;
        expect(where.y + where.height).toBeLessThanOrEqual(tools.y);
        expect(where.x).toBeGreaterThanOrEqual(0);
        expect(where.x + where.width).toBeLessThanOrEqual(390);
        if (touch) {
          for (const button of await bar(page).getByRole("button").all()) {
            const size = (await button.boundingBox())!;
            expect(Math.min(size.width, size.height), (await button.textContent()) ?? "").toBeGreaterThanOrEqual(43.5);
          }
        }
        // "Add to selection" stands in for Shift.
        await press(page, "Add to selection");
        await page.mouse.click(...(await pointAt(page, 50, 50)));
        await page.mouse.click(...(await pointAt(page, 210, 50)));
        expect(await chosen(page)).toBe(2);
        if (OUT && app.engine === "chromium") await page.screenshot({ path: path.join(OUT, `points-390-${scheme}.png`) });
        await press(page, "Delete segment");
        await stored(page, id, "Ring", (node) => node.surface!.curves!.length === 7, "a segment less");
        await press(page, "Done");
        await overlay(page).waitFor({ state: "detached" });
        expect(errors).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    });
  }
});
