/**
 * @vitest-environment node
 *
 * V5-W02, 0.5.1 "Precise layout", in the built app: a layer in a row gets an alignment, a
 * margin, a percent size, an order on top and keep-space; the row gets Space evenly, reverse
 * and a negative gap. Each change is undone in turn, the canvas boxes are the exported page's,
 * and what was set again survives a reload. Pictures at 1440 and 390 px, light and dark,
 * English and Polish, when `LH_SHOTS` names a folder.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type LayoutRow, type Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes } from "../export/layoutBoxes.test.util.ts";
import { coloursAt, cutOffByNextPage, importFile, nodesOf, pack, pointAt, saved, select, startRealApp, storedJsonWhen, storedProject, storedWhen, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const row: LayoutRow = { kind: "row", gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" };

/** Imports without waiting for the projects sidebar, which phones keep folded away. */
async function importAny(page: Page, file: Buffer): Promise<string> {
  await page.goto(`${app.base}/projects`);
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').first().waitFor();
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return page.url().split("/p/")[1]!.split("/")[0]!;
}

async function project(id: string): Promise<Buffer> {
  const nodes: Node[] = [
    boxNode("board", null, ["first", "second", "third"], { geometry: { x: 80, y: 120, width: 720, height: 360, rotation: 0 }, layout: row, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } }),
    ...["first", "second", "third"].map((name, index) =>
      boxNode(name, "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, paint: { kind: "solid", r: 60 + index * 30, g: 100, b: 200 - index * 25, a: 255 } }),
    ),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  return pack(document);
}

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

const layoutOf = (document: StoredDocument) => (nodesOf(document).find((node) => node.name === "board") as unknown as { layout: LayoutRow }).layout;
const itemOf = (document: StoredDocument, name: string) =>
  nodesOf(document).find((node) => node.name === name) as unknown as { align_self?: string; margin?: Record<string, number>; size_rel?: Record<string, unknown>; geometry?: { width: number }; stack_order?: number; keeps_space?: boolean };
const TOLERANCE = 0.6;

const innerStroke = { id: "inner", visible: true, thickness: 12, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [] as number[], color: { r: 0, g: 0, b: 0, a: 255 } };

/** A row with a 12 px inside stroke and the switch on: the content really starts 12 px deeper. */
async function strokedProject(id: string): Promise<Buffer> {
  const nodes: Node[] = [
    boxNode("board", null, ["first", "second", "third"], { geometry: { x: 80, y: 120, width: 720, height: 360, rotation: 0 }, layout: { ...row, strokes_take_space: true }, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 }, surface: { strokes: [innerStroke] } as never }),
    ...["first", "second", "third"].map((name, index) =>
      boxNode(name, "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, paint: { kind: "solid", r: 60 + index * 30, g: 100, b: 200 - index * 25, a: 255 } })),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  return pack(document);
}

describe("precise layout", () => {
  it("sets align, margin, percent, order, keep space, reverse, evenly and a negative gap, undoes each, and keeps them after a reload", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("precise"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const inspector = page.locator(".lh-inspector").first();
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      const undo = () => page.getByRole("button", { name: "Undo", exact: true }).click();

      await select(page, "second");
      await inspector.getByTestId("layout-item-align").selectOption("center");
      await is("second centred", (document) => itemOf(document, "second").align_self === "center");
      const margin = inspector.getByTestId("layout-item-margin");
      await margin.fill("12");
      await margin.press("Enter");
      await is("second with margin 12", (document) => JSON.stringify(itemOf(document, "second").margin) === JSON.stringify({ top: 12, right: 12, bottom: 12, left: 12 }));
      await page.getByTestId("canvas-margin-band").waitFor();

      // The canvas boxes are the exported page's boxes.
      const { exported, engine } = await exportAndEngineBoxes(app.browser, (await storedProject(page, id)).document);
      const diffs: string[] = [];
      for (const [nodeId, box] of Object.entries(engine)) {
        for (const key of ["x", "y", "width", "height"] as const) {
          if (Math.abs(exported[nodeId]![key] - box[key]) > TOLERANCE) diffs.push(`${nodeId}.${key}: engine ${box[key]}, page ${exported[nodeId]![key]}`);
        }
      }
      expect(diffs).toEqual([]);

      await undo();
      await is("the margin undone", (document) => itemOf(document, "second").margin === undefined);
      await undo();
      await is("the alignment undone", (document) => itemOf(document, "second").align_self === undefined);

      // A percent starts at the one that keeps the 120 px of the layer in the 672 px of room.
      await inspector.getByLabel("Width mode").selectOption("percent-main");
      await is("second at a percent of the main frame", (document) => JSON.stringify(itemOf(document, "second").size_rel) === JSON.stringify({ width: { percent: 17.857, of: "main_frame" } }));
      expect(await inspector.getByLabel("Width mode").inputValue()).toBe("percent-main");
      await expect.poll(() => inspector.locator('[data-geometry-field="width"]').first().inputValue(), { timeout: 10_000 }).toBe("120");
      await undo();
      await is("the percent of the main frame undone", (document) => itemOf(document, "second").size_rel === undefined);

      await inspector.getByLabel("Width mode").selectOption("percent-parent");
      await is("second at a percent of the parent", (document) => JSON.stringify(itemOf(document, "second").size_rel) === JSON.stringify({ width: { percent: 17.857, of: "parent" } }));
      const percent = inspector.getByTestId("size-rel-width");
      await percent.fill("50");
      await percent.press("Enter");
      await is("second at 50% of the parent", (document) => JSON.stringify(itemOf(document, "second").size_rel) === JSON.stringify({ width: { percent: 50, of: "parent" } }));
      await undo();
      await is("the typed percent undone", (document) => JSON.stringify(itemOf(document, "second").size_rel) === JSON.stringify({ width: { percent: 17.857, of: "parent" } }));
      await undo();
      await is("the percent undone", (document) => itemOf(document, "second").size_rel === undefined);

      const order = inspector.getByTestId("layout-item-order");
      await order.fill("2");
      await order.press("Enter");
      await is("second on top at 2", (document) => itemOf(document, "second").stack_order === 2);
      await undo();
      await is("the order undone", (document) => itemOf(document, "second").stack_order === undefined);

      await inspector.getByTestId("layout-item-keeps-space").click();
      await is("second keeps space", (document) => itemOf(document, "second").keeps_space === true);
      await undo();
      await is("keep space undone", (document) => itemOf(document, "second").keeps_space === undefined);

      await select(page, "board");
      const layoutSection = inspector.locator("details", { has: page.getByRole("heading", { name: "Auto layout", exact: true }) }).last();
      if (!(await layoutSection.evaluate((element: HTMLDetailsElement) => element.open))) await layoutSection.locator("summary").first().click();
      await inspector.getByRole("radio", { name: "Space evenly" }).click();
      await is("Space evenly", (document) => layoutOf(document).distribute === "evenly");
      await undo();
      await is("Space evenly undone", (document) => layoutOf(document).distribute === undefined);

      await inspector.getByTestId("layout-reverse").click();
      await is("reversed", (document) => layoutOf(document).reverse === true);
      await undo();
      await is("reverse undone", (document) => layoutOf(document).reverse === undefined);

      const gap = inspector.getByRole("spinbutton", { name: "Gap" });
      await gap.fill("-8");
      await gap.press("Enter");
      await is("gap -8", (document) => layoutOf(document).gap === -8);
      await undo();
      await is("the gap undone", (document) => layoutOf(document).gap === 16);

      // Set again, save, reload: the values are still there.
      await select(page, "second");
      await inspector.getByTestId("layout-item-align").selectOption("end");
      await saved(page);
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await is("the alignment after reopening", (document) => itemOf(document, "second").align_self === "end");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows the In this layout section at 1440, 1024 and 390 px, light and dark, English and Polish, with a layer that has margins, order, alignment and a percent width", { timeout: 600_000 }, async () => {
    const shots = process.env.LH_SHOTS;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    for (const [width, height, colorScheme, locale] of [[1440, 900, "light", "en"], [1440, 900, "dark", "pl"], [1024, 768, "light", "en"], [390, 844, "light", "en"], [390, 844, "dark", "pl"]] as const) {
      const phone = width < 1000;
      const touch = phone && app.engine !== "firefox";
      const context = await app.context({ viewport: { width, height }, colorScheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      const errors = errorsOf(page);
      try {
        const id = await importAny(page, await project(`view-${width}-${locale}-${colorScheme}`));
        await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
        await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.reload();
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
        await page.locator('[data-node-id="second"]:visible').click();
        if (phone) {
          await page.keyboard.press("Escape");
          await page.locator(".lh-design-panel-controls button").nth(2).click();
        }
        const panel = phone ? page.getByRole("dialog") : page.locator(".lh-inspector").first();
        const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
        const section = panel.getByTestId("layout-item-section");
        await section.waitFor();
        // Set the state the pictures must show: an alignment, four different margins,
        // a stack order and a percent width, so the margin band and the order badge exist.
        await section.getByTestId("layout-item-align").selectOption("center");
        await is("second centred", (document) => itemOf(document, "second").align_self === "center");
        await section.getByTestId("layout-item-margin-expand").click();
        for (const [side, value] of [["top", "8"], ["right", "12"], ["bottom", "4"], ["left", "16"]] as const) {
          const field = section.getByTestId(`layout-item-margin-${side}`);
          await field.fill(value);
          await field.press("Enter");
        }
        await is("second with four different margins", (document) => JSON.stringify(itemOf(document, "second").margin) === JSON.stringify({ top: 8, right: 12, bottom: 4, left: 16 }));
        const order = section.getByTestId("layout-item-order");
        await order.fill("2");
        await order.press("Enter");
        await is("second on top at 2", (document) => itemOf(document, "second").stack_order === 2);
        await panel.locator("select:has(option[value='percent-parent'])").first().selectOption("percent-parent");
        const percent = panel.getByTestId("size-rel-width");
        await percent.fill("50");
        await percent.press("Enter");
        await is("second at 50% of the parent", (document) => JSON.stringify(itemOf(document, "second").size_rel) === JSON.stringify({ width: { percent: 50, of: "parent" } }));
        await page.getByTestId("canvas-margin-band").waitFor({ state: "visible" });
        await page.getByTestId("canvas-margin-band").locator("rect").waitFor({ state: "visible" });
        if (!phone) await page.locator('[data-testid="layer-stack-order-second"]:visible').first().waitFor({ state: "visible" });
        await section.scrollIntoViewIfNeeded();
        if (shots) await page.screenshot({ path: path.join(shots, `precise-${width}-${locale}-${colorScheme}.png`) });
        const rects = await section.locator(":is(input, select, button):visible").evaluateAll((elements) =>
          elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", switch: element.getAttribute("type") === "checkbox", left: rect.left, right: rect.right, height: rect.height, width: rect.width }; 
          }),
        );
        expect(rects.length, `${width} ${locale} ${colorScheme}`).toBeGreaterThanOrEqual(5);
        for (const rect of rects) {
          expect(rect.left, `${width} ${locale}: ${rect.name} is off the left edge`).toBeGreaterThanOrEqual(0);
          expect(rect.right, `${width} ${locale}: ${rect.name} is off the right edge`).toBeLessThanOrEqual(width);
          expect(rect.width, `${width} ${locale}: ${rect.name} is too narrow`).toBeGreaterThanOrEqual(20);
          if (touch && !rect.switch) expect(rect.height, `${width} ${locale}: ${rect.name} is too low`).toBeGreaterThanOrEqual(43.5);
        }
        expect(errors).toEqual([]);
        if (phone) {
          // The layers sheet shows the order badge beside the layer; the band stays
          // on the canvas above the sheet.
          await page.keyboard.press("Escape");
          await page.locator(".lh-design-panel-controls button").nth(0).click();
          await page.locator('[data-testid="layer-stack-order-second"]:visible').first().waitFor({ state: "visible" });
          if (shots) await page.screenshot({ path: path.join(shots, `precise-${width}-${locale}-${colorScheme}-layers.png`) });
        }
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });

  it("shows the container section with space evenly, reverse, first on top and a negative gap", { timeout: 600_000 }, async () => {
    const shots = process.env.LH_SHOTS;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const context = await app.context({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importAny(page, await project("container-view"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const inspector = page.locator(".lh-inspector").first();
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      await select(page, "board");
      const layoutSection = inspector.locator("details", { has: page.getByRole("heading", { name: "Auto layout", exact: true }) }).last();
      if (!(await layoutSection.evaluate((element: HTMLDetailsElement) => element.open))) await layoutSection.locator("summary").first().click();
      await inspector.getByRole("radio", { name: "Space evenly" }).click();
      await inspector.getByTestId("layout-reverse").click();
      await inspector.getByTestId("layout-stacking").click();
      await inspector.getByTestId("layout-strokes").click();
      const gap = inspector.getByRole("spinbutton", { name: "Gap" });
      await gap.fill("-8");
      await gap.press("Enter");
      await is("space evenly, reversed, first on top, gap -8", (document) => {
        const layout = layoutOf(document);
        return layout.distribute === "evenly" && layout.reverse === true && layout.stacking === "first_on_top" && layout.strokes_take_space === true && layout.gap === -8;
      });
      await layoutSection.scrollIntoViewIfNeeded();
      if (shots) await page.screenshot({ path: path.join(shots, "precise-container-1440-en-light.png") });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("drags a padding handle of a frame whose 12 px inside stroke takes space", { timeout: 600_000 }, async () => {
    const shots = process.env.LH_SHOTS;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const context = await app.context({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await strokedProject("stroke-room"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      await select(page, "board");
      // The first child (paint 60,100,200) starts at y 156: board 120 + padding 24 + stroke 12.
      const childPaint = async () => (await coloursAt(page, [[140, 161], [140, 171]])).map(([r, g, b]) => Math.abs(r - 60) + Math.abs(g - 100) + Math.abs(b - 200) < 30);
      expect(await childPaint()).toEqual([true, true]);
      const handle = page.locator('[data-space-handle="top"]');
      await handle.waitFor();
      if (shots) await page.screenshot({ path: path.join(shots, "precise-stroke-room-handles-1440-en-light.png") });
      const box = (await handle.boundingBox())!;
      const scale = ((await pointAt(page, 1000, 0))[0] - (await pointAt(page, 0, 0))[0]) / 1000;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 10 * scale, { steps: 8 });
      // The number beside the pointer is the authored padding (24 + 10), without the stroke.
      await expect.poll(async () => Number(await page.getByTestId("canvas-space-chip").textContent()), { timeout: 10_000 }).toBeCloseTo(34, 0);
      if (shots) await page.screenshot({ path: path.join(shots, "precise-stroke-room-drag-1440-en-light.png") });
      await page.mouse.up();
      await is("top padding 34", (document) => Math.abs(layoutOf(document).padding.top - 34) < TOLERANCE);
      // The child now starts at y 166: the point at 161 is board, the point at 171 is the child.
      await expect.poll(childPaint, { timeout: 10_000 }).toEqual([false, true]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("draws a percent width at 336 px, on the canvas and in the W field, at 1440 and 390 px", { timeout: 600_000 }, async () => {
    for (const width of [1440, 390] as const) {
      const phone = width === 390;
      const touch = phone && app.engine !== "firefox";
      const context = await app.context({ viewport: { width, height: phone ? 844 : 900 }, colorScheme: "light", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      const errors = errorsOf(page);
      try {
        const id = await importAny(page, await project(`percent-drawn-${width}`));
        await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
        await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), "en");
        await page.reload();
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
        await page.locator('[data-node-id="second"]:visible').click();
        if (phone) {
          await page.keyboard.press("Escape");
          await page.locator(".lh-design-panel-controls button").nth(2).click();
        }
        const panel = phone ? page.getByRole("dialog") : page.locator(".lh-inspector").first();
        const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
        await panel.locator("select:has(option[value='percent-parent'])").first().selectOption("percent-parent");
        const percent = panel.getByTestId("size-rel-width");
        await percent.fill("50");
        await percent.press("Enter");
        await is("second at 50% of the parent", (document) => JSON.stringify(itemOf(document, "second").size_rel) === JSON.stringify({ width: { percent: 50, of: "parent" } }));
        // Board 720 px wide, padding 24 each side: 50% of the 672 px of room is 336 px.
        await expect.poll(() => page.getByTestId("selection-chip").first().textContent(), { timeout: 10_000 }).toContain("336");
        await expect.poll(() => panel.locator('[data-geometry-field="width"]').first().inputValue(), { timeout: 10_000 }).toBe("336");
        if (!phone) {
          // A side moved by its handle takes the percent off, from the size on the screen; one undo gives it back.
          const handle = (await page.locator('.lh-canvas-stage [data-handle="e"]').first().boundingBox())!;
          const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 20, y, { steps: 4 });
          await page.mouse.move(x + 40, y, { steps: 4 });
          await page.mouse.up();
          await is("second wider and without a percent", (document) => itemOf(document, "second").size_rel === undefined && itemOf(document, "second").geometry!.width > 340);
          await expect.poll(async () => Number(await panel.locator('[data-geometry-field="width"]').first().inputValue()), { timeout: 10_000 }).toBeGreaterThan(340);
          await page.keyboard.press("ControlOrMeta+z");
          await is("the percent back", (document) => itemOf(document, "second").size_rel !== undefined);
        }
        expect(errors).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });
});
