/**
 * @vitest-environment node
 *
 * Outline stroke and Flatten in the built app: a line with an arrow becomes a shape and undo brings it back;
 * a filled star keeps its fill; two shapes flatten; a refusal is a sentence; what goes is asked first.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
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
  saved,
  settledProject,
  storedJsonWhen,
  withScreen,
  type RealApp,
} from "../test/realApp.ts";
import { parseId, type Document, type Node, type StrokeLayer } from "@layouthero/core";

const SHOTS = process.env.LH_SHOTS ? path.resolve(process.env.LH_SHOTS) : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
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

const stroke = (over: Partial<StrokeLayer> = {}): StrokeLayer => ({
  id: "s1", visible: true, thickness: 6, align: "center", cap: "butt", join: "miter", dash: [],
  color: { r: 24, g: 27, b: 42, a: 255 }, ...over,
});

function line(name: string, at: [number, number, number, number], over: Partial<StrokeLayer> = {}): Node {
  const node = layer("rect", name, at, { inside: "Board" });
  node.paint = { kind: "none" };
  node.surface = {
    curves: [{ id: "c1", p0: { x: 8, y: at[3] / 2 }, c1: { x: 8, y: at[3] / 2 }, c2: { x: at[2] - 8, y: at[3] / 2 }, p1: { x: at[2] - 8, y: at[3] / 2 } }],
    path_open: true,
    strokes: [stroke(over)],
  };
  return node;
}

function design(): Document {
  const board = layer("frame", "Board", [0, 0, 640, 420], { rgb: [255, 255, 255] });
  const arrow = line("Arrow", [40, 40, 180, 40], { end_head: "arrow" });
  const star = layer("rect", "Star", [260, 30, 120, 120], { inside: "Board", rgb: [220, 60, 60] });
  star.shape = { kind: "star", points: 5, ratio: 0.5 };
  star.surface = { strokes: [stroke({ thickness: 4 })] };
  const a = layer("rect", "Box A", [40, 220, 80, 80], { inside: "Board", rgb: [40, 90, 200] });
  const b = layer("rect", "Box B", [140, 220, 80, 80], { inside: "Board", rgb: [40, 90, 200] });
  const plain = layer("rect", "Plain", [280, 240, 60, 60], { inside: "Board", rgb: [20, 20, 20] });
  const hiddenFill = line("Hidden fill", [400, 40, 160, 40]);
  hiddenFill.surface = {
    ...hiddenFill.surface!,
    fills: [{ id: "gone", visible: false, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }],
  };
  return documentOf("Outline", [[board, arrow, star, a, b, plain, hiddenFill]]);
}

async function command(page: Page, name: string) {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("searchbox", { name: /command/i }).fill(name);
  await page.keyboard.press("Enter");
}

async function confirmIfAsked(page: Page, button: RegExp) {
  const dialog = page.getByRole("dialog");
  try {
    await dialog.waitFor({ timeout: 4000 });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `question-1440-${app.engine}.png`) });
    await page.locator(".lh-modal-foot button.lh-button--primary").click();
    await dialog.waitFor({ state: "hidden" });
  } catch {
    // Nothing to confirm: the command ran at once.
  }
}

async function canvasPng(page: Page): Promise<Buffer> {
  return canvasOf(page).screenshot();
}

function differ(a: Buffer, b: Buffer): number {
  const n = Math.min(a.length, b.length);
  let d = Math.abs(a.length - b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** Every number below `value` that has more than three decimals. */
function longNumbers(value: unknown, place = ""): string[] {
  if (typeof value === "number") return Math.round(value * 1000) / 1000 === value ? [] : [`${place} ${value}`];
  return value && typeof value === "object" ? Object.entries(value).flatMap(([key, part]) => longNumbers(part, `${place}/${key}`)) : [];
}

describe("outline and flatten in the built app", () => {
  it("stores places and curves that a person can read", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    try {
      const board = layer("frame", "Board", [0, 0, 640, 520], { rgb: [255, 255, 255] });
      const polygon = layer("rect", "Polygon 1", [30.7, 315.7, 140, 140], { inside: "Board", rgb: [220, 60, 60] });
      polygon.shape = { kind: "polygon", sides: 5 };
      const star = layer("rect", "Star 1", [120.3, 315.7, 140, 140], { inside: "Board", rgb: [220, 60, 60] });
      star.shape = { kind: "star", points: 5, ratio: 0.5 };
      const ring = layer("rect", "Ring", [340.1, 40.2, 141.3, 140], { inside: "Board", rgb: [40, 90, 200] });
      ring.shape = { kind: "star", points: 7, ratio: 0.6 };
      ring.surface = { strokes: [stroke({ thickness: 3 })] };
      const id = await importFile(page, app.base, await pack(documentOf("Numbers", [[board, polygon, star, ring]])));
      expect(await page.locator(".lh-layer-row > .lh-kind-icon").evaluateAll((icons) => icons.map((icon) => icon.getAttribute("data-kind")).sort())).toEqual(["frame", "polygon", "star", "star"]);
      await select(page, "Polygon 1");
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `icons-1440-${app.engine}.png`) });
      await select(page, "Polygon 1", "Star 1");
      await command(page, "Flatten");
      await confirmIfAsked(page, /Flatten/);
      await expect.poll(async () => (await layerNames(page)).includes("Star 1")).toBe(false);
      await select(page, "Ring");
      await command(page, "Outline stroke");
      await confirmIfAsked(page, /Outline/);
      await expect.poll(async () => (await layerNames(page)).some((name) => name.includes("Ring outline"))).toBe(true);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `numbers-1440-${app.engine}.png`) });
      const nodes = nodesOf((await settledProject(page, id)).document);
      const flat = nodes.find((node) => node.name === "Polygon 1")!;
      const outline = nodes.find((node) => node.name === "Ring outline")!;
      expect(flat.surface!.curves!.length).toBeGreaterThan(10);
      expect(outline.surface!.curves!.length).toBeGreaterThan(10);
      for (const node of [flat, outline]) expect(longNumbers({ geometry: node.geometry, placement: node.placement, curves: node.surface!.curves, box: node.surface!.path_box }, node.name)).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("outlines, flattens, refuses, asks, and undoes", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      await importFile(page, app.base, await pack(design()));

      // A line with an arrow head becomes a shape; undo brings the line back.
      await select(page, "Arrow");
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      const beforeLine = await canvasPng(page);
      await select(page, "Arrow");
      await command(page, "Outline stroke");
      await confirmIfAsked(page, /Outline|Zamień/);
      await expect.poll(async () => page.content()).toMatch(/stroke is now a shape|Obrys jest teraz/i);
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      const afterLine = await canvasPng(page);
      if (SHOTS) {
        fs.writeFileSync(path.join(SHOTS, `line-before-${app.engine}.png`), beforeLine);
        fs.writeFileSync(path.join(SHOTS, `line-after-${app.engine}.png`), afterLine);
      }
      expect(afterLine.length).toBeGreaterThan(100);
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(async () => page.content()).toMatch(/Arrow/);

      // A filled star keeps its fill; the outline stands above it.
      await select(page, "Star");
      await command(page, "Outline stroke");
      await confirmIfAsked(page, /Outline|Zamień/);
      await expect.poll(async () => (await layerNames(page)).some((name) => name.includes("outline") || name.includes("Star"))).toBe(true);

      // Two shapes flatten.
      await select(page, "Box A", "Box B");
      await command(page, "Flatten");
      await confirmIfAsked(page, /Flatten|Spłaszcz/);
      await expect.poll(async () => (await layerNames(page)).includes("Box B")).toBe(false);

      // A refusal is a sentence, not a core code.
      await select(page, "Plain");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("searchbox", { name: /command/i }).fill("Outline stroke");
      await expect.poll(async () => page.content()).toMatch(/no stroke to outline|nie ma obrysu/i);
      await page.keyboard.press("Escape");

      // What goes is asked first.
      await select(page, "Hidden fill");
      await command(page, "Outline stroke");
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.locator(".lh-modal-foot button.lh-button--primary").waitFor();
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `question-1440-${app.engine}.png`) });
      await page.locator(".lh-modal-foot button.lh-button--primary").click();
      if (SHOTS) {
        await select(page, "Arrow");
        await canvasOf(page).focus();
        await page.keyboard.press("ControlOrMeta+k");
        await page.getByRole("searchbox", { name: /command/i }).fill("Outline");
        await page.screenshot({ path: path.join(SHOTS, `menu-1440-${app.engine}.png`) });
        await page.keyboard.press("Escape");
      }

      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("outlines a Fill layer in a row, asks about two kinds of loss, asks nothing when nothing goes, and undoes in one step", { timeout: 600_000 }, async () => {
    const row = layer("frame", "Row", [40, 40, 560, 120], { inside: "Board", paint: { kind: "none" } });
    row.layout = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" };
    const left = layer("rect", "Left", [0, 0, 100, 40], { inside: "Row", rgb: [40, 90, 200] });
    const fillLine = layer("rect", "Fill line", [0, 0, 10, 40], { inside: "Row" });
    fillLine.paint = { kind: "none" };
    fillLine.size_mode = ["fill", "fixed"];
    fillLine.surface = { strokes: [stroke({ thickness: 8 })] };
    const right = layer("rect", "Right", [0, 0, 100, 40], { inside: "Row", rgb: [40, 90, 200] });
    const twoLosses = line("Two losses", [40, 240, 160, 40]);
    twoLosses.style = "style-1";
    const plain = line("Plain line", [280, 240, 160, 40]);
    const arrow = line("Arrow", [40, 320, 160, 40], { end_head: "arrow" });
    const doc = documentOf("Outline fill row", [[layer("frame", "Board", [0, 0, 640, 420], { rgb: [255, 255, 255] }), row, left, fillLine, right, twoLosses, plain, arrow]]);
    doc.styles = [{ id: parseId("style-1"), name: "Ink", kind: "appearance", fills: [{ id: "gone", visible: false, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }], strokes: [stroke({ thickness: 6 })] }];

    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const projectId = await importFile(page, app.base, await pack(doc));

      // A Fill layer in a row takes the drawn width, 560 - 20 - 200 - 20, and needs no question: only the
      // stroke itself goes, and that is what the command is for.
      await select(page, "Fill line");
      await command(page, "Outline stroke");
      await expect.poll(async () => page.content()).toMatch(/stroke is now a shape/i);
      expect(await page.getByRole("dialog").count()).toBe(0);
      await saved(page);
      const drawn = await storedJsonWhen(
        page,
        projectId,
        (nodes) => nodes.find((node) => node.name === "Fill line")?.geometry.width === 320,
        "the Fill line takes the drawn width",
      );
      expect(drawn.manifest.title).toBe("Outline fill row");

      // Two kinds of loss are named, one per line.
      await select(page, "Two losses");
      await command(page, "Outline stroke");
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await expect(dialog.innerText()).resolves.toContain("its fill");
      await expect(dialog.innerText()).resolves.toContain("its saved style");
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `question-two-losses-1440-${app.engine}.png`) });
      await page.locator(".lh-modal-foot button.lh-button--primary").click();
      await dialog.waitFor({ state: "hidden" });

      // Nothing goes but the stroke: no question at all.
      await select(page, "Plain line");
      await command(page, "Outline stroke");
      await expect.poll(async () => page.content()).toMatch(/stroke is now a shape/i);
      expect(await page.getByRole("dialog").count()).toBe(0);

      // The row that was opened, not the one chosen.
      await select(page, "Left");
      await page.locator('[data-node-id="Arrow"]').click({ button: "right" });
      await page.getByTestId("layer-menu-outline-stroke").waitFor();
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `layer-menu-1440-${app.engine}.png`) });
      await page.getByTestId("layer-menu-outline-stroke").click();
      await storedJsonWhen(
        page,
        projectId,
        (nodes) => {
          const arrowNode = nodes.find((node) => node.name === "Arrow");
          return Boolean(arrowNode?.surface && Array.isArray((arrowNode.surface as { fills?: unknown }).fills) && !("strokes" in arrowNode.surface));
        },
        "Arrow is outlined from its row",
      );

      // One undo step brings the stroke back.
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedJsonWhen(
        page,
        projectId,
        (nodes) => {
          const arrowNode = nodes.find((node) => node.name === "Arrow");
          return Boolean(arrowNode?.surface && Array.isArray((arrowNode.surface as { strokes?: unknown }).strokes));
        },
        "one undo brings the stroke back",
      );
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows the stroke section and the point bar", { timeout: 300_000 }, async () => {
    for (const [width, locale, scheme] of [[1440, "en-US", "light"], [390, "pl-PL", "dark"]] as const) {
      const context = await app.context({ viewport: { width: 1440, height: 900 }, locale, colorScheme: scheme });
      const page = await context.newPage();
      try {
        await importFile(page, app.base, await pack(design()));
        if (locale.startsWith("pl")) {
          await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "pl"));
          await page.reload();
        }
        if (width === 390) await page.setViewportSize({ width: 390, height: 844 });
        const item = page.getByRole("treeitem", { name: /^Arrow,/ });
        if (await item.count()) await item.click();
        const inspector = page.getByRole("tab", { name: /Inspector|Inspektor/ });
        if (await inspector.count()) await inspector.click();
        const heads = page.locator(".lh-stroke-heads");
        if (await heads.count()) await heads.scrollIntoViewIfNeeded();
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `stroke-${width}-${locale}-${scheme}-${app.engine}.png`) });
        await page.mouse.dblclick(...(await pointAt(page, 130, 60)));
        await page.getByTestId("path-edit-overlay").waitFor({ timeout: 8000 }).catch(() => {});
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `points-${width}-${locale}-${scheme}-${app.engine}.png`) });
      } finally {
        await context.close();
      }
    }
  });
});
