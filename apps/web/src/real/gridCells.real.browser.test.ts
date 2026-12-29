/**
 * @vitest-environment node
 *
 * V5-W02, 0.5.0 "Items in cells", in the built app: a grid of three columns with four layers gets a
 * layer put in column 3, row 2, another given two rows and a third an alignment in its cell. The
 * canvas boxes are the boxes of the exported page. Then a column is taken away, everything is undone,
 * and the controls are shown at 390 and 1440 px, light and dark.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type LayoutGrid, type Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes } from "../export/layoutBoxes.test.util.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, saved, select, startRealApp, storedJsonWhen, storedProject, storedWhen, unknownSettings, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const equal: LayoutGrid = { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" };

async function project(id: string, cells: Record<string, Node["grid_cell"]> = {}): Promise<Buffer> {
  const names = ["card-1", "card-2", "card-3", "card-4"];
  const nodes: Node[] = [
    boxNode("board", null, names, { geometry: { x: 80, y: 120, width: 720, height: 480, rotation: 0 }, layout: equal, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } }),
    ...names.map((name, index) =>
      boxNode(name, "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 80 + index * 8, rotation: 0 }, paint: { kind: "solid", r: 60 + index * 30, g: 100, b: 200 - index * 25, a: 255 }, ...(cells[name] ? { grid_cell: cells[name] } : {}) }),
    ),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  return pack(document);
}

export async function turnedProject(id: string): Promise<Buffer> {
  // The board is turned 90 degrees about its centre; the first column runs down the page.
  const nodes: Node[] = [
    boxNode("board", null, ["card-1"], { geometry: { x: 100, y: 100, width: 400, height: 300, rotation: 90 }, layout: equal, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } }),
    boxNode("card-1", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, paint: { kind: "solid", r: 60, g: 100, b: 200, a: 255 } }),
    boxNode("loose", null, [], { kind: "rect", geometry: { x: 600, y: 100, width: 40, height: 40, rotation: 0 }, paint: { kind: "solid", r: 200, g: 60, b: 60, a: 255 } }),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id, nodes[2]!.id];
  return pack(document);
}

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

const layoutOf = (document: StoredDocument) => (nodesOf(document).find((node) => node.name === "board") as unknown as { layout: LayoutGrid }).layout;
const cellOf = (document: StoredDocument, name: string) => (nodesOf(document).find((node) => node.name === name) as unknown as { grid_cell?: Record<string, unknown> }).grid_cell;
const TOLERANCE = 0.6;

describe("the cards: items in cells", () => {
  it("places, spans and aligns layers, matches the exported page, removes a column and undoes it all", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("cells"));
      const initial = await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const inspector = page.locator(".lh-inspector").first();
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      const undo = () => page.getByRole("button", { name: "Undo", exact: true }).click();

      // By the keyboard only: column 3 for card-2. The row it stands in goes with it.
      await select(page, "card-2");
      const column = inspector.getByTestId("grid-cell-column");
      await column.click();
      await page.keyboard.type("3");
      await page.keyboard.press("Enter");
      await is("card-2 in column 3, row 1", (document) => JSON.stringify(cellOf(document, "card-2")) === JSON.stringify({ column: 3, row: 1 }));

      // Two rows for card-3.
      await select(page, "card-3");
      const rows = inspector.getByTestId("grid-cell-rows");
      await rows.fill("2");
      await rows.press("Enter");
      await is("card-3 takes two rows", (document) => cellOf(document, "card-3")?.rows === 2);

      // Card-1 across and down its cell.
      await select(page, "card-1");
      await inspector.getByTestId("grid-cell-across").selectOption("center");
      await is("card-1 centred across", (document) => cellOf(document, "card-1")?.justify === "center");
      await inspector.getByTestId("grid-cell-down").selectOption("end");
      await is("card-1 at the end down", (document) => cellOf(document, "card-1")?.align === "end");

      // The canvas boxes are the exported page's boxes.
      const { exported, engine } = await exportAndEngineBoxes(app.browser, (await storedProject(page, id)).document);
      const diffs: string[] = [];
      for (const [nodeId, box] of Object.entries(engine)) {
        for (const key of ["x", "y", "width", "height"] as const) {
          if (Math.abs(exported[nodeId]![key] - box[key]) > TOLERANCE) diffs.push(`${nodeId}.${key}: engine ${box[key]}, page ${exported[nodeId]![key]}`);
        }
      }
      expect(diffs).toEqual([]);
      expect(await unknownSettings(page)).toBe("");

      // Save and reopen: the cells are still there.
      await saved(page);
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await is("the cells after reopening", (document) => cellOf(document, "card-2")?.column === 3 && cellOf(document, "card-3")?.rows === 2);

      // Take the first column away: card-2 goes one back with it.
      await select(page, "board");
      const columnSizes = inspector.locator("details", { has: page.getByRole("heading", { name: "Column sizes", exact: true }) }).last();
      if (!(await columnSizes.evaluate((element: HTMLDetailsElement) => element.open))) await columnSizes.locator("summary").first().click();
      await inspector.getByRole("button", { name: "Remove column 1", exact: true }).click();
      const confirm = inspector.getByRole("alert");
      if (await confirm.count()) await inspector.getByRole("button", { name: "Remove column", exact: true }).click();
      await is("two columns and card-2 in column 2", (document) => layoutOf(document).columns === 2 && cellOf(document, "card-2")?.column === 2);

      // Undo everything: the bytes are the imported ones again.
      for (let step = 0; step < 5; step += 1) await undo();
      const withoutTimes = (document: StoredDocument) => JSON.stringify({ ...document, manifest: { ...document.manifest, revision: 0, updated_at: 0 } });
      await storedJsonWhen(page, id, (_, document) => withoutTimes(document) === withoutTimes(initial), "the imported bytes again");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows the whole value of a cell's alignment at 1440 and 1024 in both languages", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      await importFile(page, app.base, await project("cells-words"));
      for (const locale of ["en", "pl"]) {
        for (const width of [1440, 1024]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
          await page.reload();
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          await page.getByRole("tree").first().getByRole("treeitem", { name: /^card-1,/ }).click();
          const inspector = page.locator(".lh-inspector").first();
          for (const testId of ["grid-cell-across", "grid-cell-down"]) {
            const select = inspector.getByTestId(testId);
            await select.scrollIntoViewIfNeeded();
            // The room the words of the chosen value need: the same select, as wide as its words.
            const room = await select.evaluate((element: HTMLSelectElement) => {
              const probe = element.cloneNode(false) as HTMLSelectElement;
              probe.add(new Option(element.selectedOptions[0]!.text));
              Object.assign(probe.style, { width: "auto", minWidth: "0", flex: "none", position: "absolute" });
              element.parentElement!.append(probe);
              const need = probe.getBoundingClientRect().width;
              probe.remove();
              return { need, have: element.getBoundingClientRect().width };
            });
            expect(room.have, `${testId} at ${width} px, ${locale}`).toBeGreaterThanOrEqual(room.need);
          }
        }
      }
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("drags a layer to an empty cell, checks the box against the exported page, and moves it by arrows", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("cells-drop"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      const undo = () => page.getByRole("button", { name: "Undo", exact: true }).click();

      // Card-1 from (1,1) to the empty (3,2). The hint is the cell, not a line.
      const from = await pointAt(page, 164, 184);
      const to = await pointAt(page, 669.67, 308);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.getByTestId("canvas-drop-cell").waitFor();
      await page.screenshot({ path: path.join("/tmp", `grid-drop-hint-1440-light.png`) });
      await page.mouse.up();
      await is("card-1 in column 3, row 2", (document) => JSON.stringify(cellOf(document, "card-1")) === JSON.stringify({ column: 3, row: 2 }));

      // The canvas boxes are the exported page's boxes.
      const { exported, engine } = await exportAndEngineBoxes(app.browser, (await storedProject(page, id)).document);
      const diffs: string[] = [];
      for (const [nodeId, box] of Object.entries(engine)) {
        for (const key of ["x", "y", "width", "height"] as const) {
          if (Math.abs(exported[nodeId]![key] - box[key]) > TOLERANCE) diffs.push(`${nodeId}.${key}: engine ${box[key]}, page ${exported[nodeId]![key]}`);
        }
      }
      expect(diffs).toEqual([]);

      // Arrows move it by one cell; at the last column it stays.
      await select(page, "card-1");
      await canvasOf(page).focus();
      await page.keyboard.press("ArrowLeft");
      await is("card-1 in column 2", (document) => cellOf(document, "card-1")?.column === 2);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await is("card-1 back in column 3", (document) => cellOf(document, "card-1")?.column === 3);
      await page.keyboard.press("ArrowUp");
      await is("card-1 in row 1", (document) => cellOf(document, "card-1")?.row === 1);

      // One undo step each: the drop, then the arrows.
      await undo();
      await is("the arrow undone", (document) => cellOf(document, "card-1")?.row === 2);
      await undo();
      await undo();
      await undo();
      await is("the drop undone", (document) => cellOf(document, "card-1") === undefined);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("drops into a turned grid by the cell under the pointer on the page", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await turnedProject("cells-turned"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      // Upright column 2, row 2 sits at (300, 250) on the page once the board is turned 90
      // degrees about its centre (the first row is as high as card-1; the first column flows
      // to (2, 1), so a drop there stores no cell).
      const from = await pointAt(page, 620, 120);
      const to = await pointAt(page, 300, 250);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.getByTestId("canvas-drop-cell").waitFor();
      await page.screenshot({ path: path.join("/tmp", `grid-drop-hint-turned.png`) });
      await page.mouse.up();
      await is("loose in column 2, row 2", (document) => JSON.stringify(cellOf(document, "loose")) === JSON.stringify({ column: 2, row: 2 }));
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("the drop undone", (document) => cellOf(document, "loose") === undefined);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows the cell hint in the dark theme, and Escape writes nothing", { timeout: 600_000 }, async () => {
    const context = await app.context({ colorScheme: "dark" });
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("cells-drop-dark"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const from = await pointAt(page, 164, 184);
      const to = await pointAt(page, 669.67, 308);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.getByTestId("canvas-drop-cell").waitFor();
      await page.screenshot({ path: path.join("/tmp", `grid-drop-hint-1440-dark.png`) });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      const document = (await storedProject(page, id)).document;
      expect(cellOf(document as unknown as StoredDocument, "card-1")).toBeUndefined();
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("carries a placed layer with a dragged column header, in one undo step", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("cells-drag"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const inspector = page.locator(".lh-inspector").first();
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      // Put card-1 in column 1 by the keyboard, then take the board.
      await select(page, "card-1");
      const column = inspector.getByTestId("grid-cell-column");
      await column.click();
      await page.keyboard.type("1");
      await page.keyboard.press("Enter");
      await is("card-1 in column 1", (document) => cellOf(document, "card-1")?.column === 1);
      await select(page, "board");
      const head = (index: number) => page.locator(`[data-track-head="column-${index}"]`);
      await head(0).waitFor();
      const from = await head(0).boundingBox();
      const to = await head(2).boundingBox();
      expect(from).not.toBeNull();
      expect(to).not.toBeNull();
      await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
      await page.mouse.down();
      await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 8 });
      await page.mouse.up();
      await is("card-1 in column 3", (document) => cellOf(document, "card-1")?.column === 3);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("card-1 back in column 1", (document) => cellOf(document, "card-1")?.column === 1);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows the cell controls at 1440 and 390 px, light and dark, without one off the screen", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const errors = errorsOf(page);
        try {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await project(`view-${width}-${theme}`) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "card-1");
          if (phone) await page.keyboard.press("Escape");
          if (phone) await page.locator(".lh-design-panel-controls button").nth(2).click();
          const panel = phone ? page.getByRole("dialog") : page.locator(".lh-inspector").first();
          const section = panel.getByTestId("grid-cell-section");
          await section.waitFor();
          await section.scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join("/tmp", `grid-cells-${width}-${theme}.png`) });
          const rects = await section.locator(":is(input, select, button):visible").evaluateAll((elements) =>
            elements.map((element) => {
              const rect = element.getBoundingClientRect();
              return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: rect.left, right: rect.right, height: rect.height, width: rect.width };
            }),
          );
          expect(rects.length, `${width} ${theme}`).toBeGreaterThanOrEqual(5);
          for (const rect of rects) {
            if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme}: ${rect.name} is off the screen`);
            if (rect.width < 20) problems.push(`${width} ${theme}: ${rect.name} is ${rect.width} px wide`);
            if (touch && rect.height < 43.5) problems.push(`${width} ${theme}: ${rect.name} is ${rect.height} px high`);
          }
          expect(errors).toEqual([]);
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("puts the handles of the gaps between columns and rows beside a layer of two rows, and stores whole px", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      // Card-1 takes both rows of the first column; card-3 and card-4 stand one under the other in the third.
      const id = await importFile(page, app.base, await project("bars", { "card-1": { column: 1, row: 1, rows: 2 }, "card-2": { column: 2, row: 1 }, "card-3": { column: 3, row: 1 }, "card-4": { column: 3, row: 2 } }));
      await select(page, "board");
      const bars = page.locator('[data-space-handle^="gap-"], [data-space-handle^="row-"]');
      await page.locator('[data-space-handle="row-0"]').waitFor();
      const seen = await bars.evaluateAll((all) => all.map((bar) => [bar.getAttribute("data-space-handle"), bar.getAttribute("data-space-axis")]));
      expect(seen).toEqual([["gap-0-0", "x"], ["gap-0-1", "x"], ["row-0", "y"]]);
      const middle = async (selector: string) => {
        const box = (await page.locator(selector).boundingBox())!;
        return [box.x + box.width / 2, box.y + box.height / 2] as const;
      };
      const drag = async (selector: string, dx: number, dy: number) => {
        const [x, y] = await middle(selector);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 5 });
        await page.mouse.up();
      };
      await drag('[data-space-handle="row-0"]', 0, 12);
      const after = await storedWhen(page, id, (_, document) => (layoutOf(document).row_gap ?? 0) > equal.row_gap, "a larger gap between the rows");
      expect(layoutOf(after).gap).toBe(equal.gap);

      await drag('[data-track-line="column-0"]', 31, 0);
      const sized = await storedWhen(page, id, (_, document) => layoutOf(document).column_tracks?.[0]?.kind === "px", "the first column in px");
      expect(Number.isInteger(layoutOf(sized).column_tracks![0]!.value)).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
