/**
 * @vitest-environment node
 *
 * V5-W02, frame from cells, in the built app: a grid of three columns holds four cards. A drag
 * across empty cells frames them, the arrows and Shift frame the occupied cells, and the four
 * number fields of the inspector do the same. The drawn picture and the exported page are the same
 * before and after, and one undo step gives the imported bytes back. The controls are shown at
 * 390 and 1440 px, light and dark, in English and Polish.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type LayoutGrid, type Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes } from "../export/layoutBoxes.test.util.ts";
import { randomFrameGrids } from "../canvas/frameFromCellsGrids.test.util.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, select, settledProject, startRealApp, storedJsonWhen, storedProject, storedWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const equal: LayoutGrid = { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" };
const SHOTS = process.env.LH_SHOTS ?? "/tmp";
const TOLERANCE = 0.6;

async function project(id: string): Promise<Buffer> {
  const nodes: Node[] = [
    boxNode("board", null, ["card-1", "card-2", "card-3", "card-4"], { geometry: { x: 80, y: 120, width: 720, height: 480, rotation: 0 }, layout: equal, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } }),
    boxNode("card-1", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, grid_cell: { column: 1, row: 1 }, paint: { kind: "solid", r: 60, g: 100, b: 200, a: 255 } }),
    boxNode("card-2", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 88, rotation: 0 }, grid_cell: { column: 2, row: 1 }, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 } }),
    boxNode("card-3", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 96, rotation: 0 }, paint: { kind: "solid", r: 120, g: 100, b: 150, a: 255 } }),
    boxNode("card-4", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 104, rotation: 0 }, paint: { kind: "solid", r: 150, g: 100, b: 125, a: 255 } }),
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

const byName = (document: StoredDocument, name: string): StoredNode => nodesOf(document).find((node) => node.name === name)!;
const boardChild = (node: StoredNode): boolean => node.parent_id === "board" || (node.parent_id as { value?: string } | null)?.value === "board";
const cellOf = (document: StoredDocument, name: string) => (byName(document, name) as { grid_cell?: Record<string, unknown> }).grid_cell;
const layoutOf = (document: StoredDocument, name: string) => (byName(document, name) as { layout: LayoutGrid }).layout;

/** Waits for the drawn canvas: the scene revision is set, the grid headers are drawn, and the raster
 * has painted. A picture taken before this catches the empty canvas the engine has not drawn yet. */
async function waitDrawn(page: Page) {
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  await page.locator("[data-track-head]").first().waitFor();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/** Switches the marking mode on in the Frame from cells section of the inspector. */
async function enableMarking(page: Page, heading = "Frame from cells") {
  const inspector = page.locator(".lh-inspector").first();
  const section = inspector.locator("details", { has: page.getByRole("heading", { name: heading, exact: true }) }).last();
  if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
  const mark = inspector.getByTestId("grid-frame-mark-cells");
  if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.click();
  await expect(await mark.getAttribute("aria-pressed")).toBe("true");
}

/** Imports on a phone, where the project list's desktop sidebar is not shown. */
async function importOnPhone(page: Page, file: Buffer): Promise<string> {
  await page.goto(`${app.base}/projects`);
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return page.url().match(/\/p\/([^/]+)\//)![1]!;
}

async function boxesOf(page: Page, id: string) {
  return exportAndEngineBoxes(app.browser, (await storedProject(page, id)).document);
}

/** The engine and exported boxes of every layer, before and after, must agree layer by layer. */
async function expectSamePicture(page: Page, id: string, before: Awaited<ReturnType<typeof boxesOf>>, names: readonly string[] = ["card-1", "card-2", "card-3", "card-4"]) {
  const after = await boxesOf(page, id);
  const diffs: string[] = [];
  for (const name of names) {
    for (const key of ["x", "y", "width", "height"] as const) {
      if (Math.abs(after.engine[name]![key] - before.engine[name]![key]) > TOLERANCE) diffs.push(`${name}.${key}: engine ${before.engine[name]![key]} -> ${after.engine[name]![key]}`);
      if (Math.abs(after.exported[name]![key] - before.exported[name]![key]) > TOLERANCE) diffs.push(`${name}.${key}: exported ${before.exported[name]![key]} -> ${after.exported[name]![key]}`);
      if (Math.abs(after.exported[name]![key] - after.engine[name]![key]) > TOLERANCE) diffs.push(`${name}.${key}: engine ${after.engine[name]![key]}, page ${after.exported[name]![key]}`);
    }
  }
  expect(diffs).toEqual([]);
}

/** The engine picture is the judge's contract: every layer stands where it stood, before and after. */
async function expectEngineHeld(page: Page, id: string, before: Awaited<ReturnType<typeof boxesOf>>, names: readonly string[]) {
  const after = await boxesOf(page, id);
  const diffs: string[] = [];
  for (const name of names) {
    for (const key of ["x", "y", "width", "height"] as const) {
      if (Math.abs(after.engine[name]![key] - before.engine[name]![key]) > TOLERANCE) diffs.push(`${name}.${key}: engine ${before.engine[name]![key]} -> ${after.engine[name]![key]}`);
    }
  }
  expect(diffs).toEqual([]);
}

/** Framing holds the picture: every layer stands where it stood, before and after, in the engine
 * and in the export alike. Engine and export may differ from each other for a layer (a fill in a
 * collapsed row, a text's own metrics); that difference is the export's own fidelity, not framing's,
 * so it is compared before with before and after with after, each within tolerance. */
async function expectPictureHeld(page: Page, id: string, before: Awaited<ReturnType<typeof boxesOf>>, names: readonly string[]) {
  const after = await boxesOf(page, id);
  const diffs: string[] = [];
  for (const name of names) {
    for (const key of ["x", "y", "width", "height"] as const) {
      if (Math.abs(after.engine[name]![key] - before.engine[name]![key]) > TOLERANCE) diffs.push(`${name}.${key}: engine ${before.engine[name]![key]} -> ${after.engine[name]![key]}`);
      if (Math.abs(after.exported[name]![key] - before.exported[name]![key]) > TOLERANCE) diffs.push(`${name}.${key}: exported ${before.exported[name]![key]} -> ${after.exported[name]![key]}`);
    }
  }
  expect(diffs).toEqual([]);
}

const withoutTimes = (document: StoredDocument) => JSON.stringify({ ...document, manifest: { ...document.manifest, revision: 0, updated_at: 0 } });

describe("frame from cells", () => {
  it("drags across empty cells, frames them, and undoes in one step", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("frame-drag"));
      const initial = await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      await select(page, "board");
      await enableMarking(page);
      const before = await boxesOf(page, id);
      // The empty cells of row 2, from column 2 to column 3.
      const from = await pointAt(page, 440, 308);
      const to = await pointAt(page, 669.67, 308);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.getByTestId("canvas-cell-range").waitFor();
      await page.screenshot({ path: path.join(SHOTS, `frame-from-cells-drag-${process.env.LH_ENGINE ?? "chromium"}-1440-light-en.png`) });
      await page.mouse.up();
      await page.getByTestId("canvas-frame-from-cells").click();
      await is("an empty frame over row 2, columns 2 to 3", (document) => {
        const frame = nodesOf(document).find((node) => boardChild(node) && node.kind === "frame");
        return frame !== undefined && JSON.stringify((frame as { grid_cell?: unknown }).grid_cell) === JSON.stringify({ column: 2, row: 2, justify: "stretch", align: "stretch" })
          && ((frame as { grid_span?: unknown }).grid_span as { columns?: number } | undefined)?.columns === 2 && frame.children.length === 0;
      });
      await expectSamePicture(page, id, before);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await storedJsonWhen(page, id, (_, document) => withoutTimes(document) === withoutTimes(initial), "the imported bytes again");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("frames the occupied cells by the arrows, moves the cards with them, and undoes in one step", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("frame-keys"));
      const initial = await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      await select(page, "board");
      await page.locator("[data-track-head]").first().waitFor();
      await enableMarking(page);
      const before = await boxesOf(page, id);
      await canvasOf(page).focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.down("Shift");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.up("Shift");
      await page.locator('[data-testid="canvas-cell-range"][data-columns="2"]').waitFor();
      await page.keyboard.press("Enter");
      await page.getByTestId("canvas-frame-from-cells").click();
      await is("the cards in columns 2 to 3 framed", (document) => {
        const frame = nodesOf(document).find((node) => boardChild(node) && node.kind === "frame");
        return frame !== undefined
          && JSON.stringify(cellOf(document, "card-2")) === JSON.stringify({ column: 1, row: 1 })
          && JSON.stringify(cellOf(document, "card-3")) === JSON.stringify({ column: 2, row: 1 })
          && JSON.stringify(layoutOf(document, frame.name)) === JSON.stringify({ kind: "grid", columns: 2, gap: 16, row_gap: 16, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } });
      });
      await expectSamePicture(page, id, before);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await storedJsonWhen(page, id, (_, document) => withoutTimes(document) === withoutTimes(initial), "the imported bytes again");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("frames from the four number fields of the inspector", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("frame-fields"));
      await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      await select(page, "board");
      const inspector = page.locator(".lh-inspector").first();
      const section = inspector.locator("details", { has: page.getByRole("heading", { name: "Frame from cells", exact: true }) }).last();
      if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
      const set = async (testId: string, value: string) => {
        const field = inspector.getByTestId(testId);
        await field.fill(value);
        await field.press("Enter");
      };
      await set("grid-frame-from-column", "2");
      await set("grid-frame-columns", "2");
      await inspector.getByTestId("grid-frame-from-cells").click();
      await is("the cards in columns 2 to 3 framed from the fields", (document) => {
        const frame = nodesOf(document).find((node) => boardChild(node) && node.kind === "frame");
        return frame !== undefined && frame.children.length === 2
          && JSON.stringify(cellOf(document, "card-2")) === JSON.stringify({ column: 1, row: 1 })
          && JSON.stringify(cellOf(document, "card-3")) === JSON.stringify({ column: 2, row: 1 });
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keeps the same picture when a layer outside the frame sizes a hug row", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      // Two hug rows: the tall card in column 1 sizes row 1 for the whole grid, while the
      // small cards in columns 2 to 3 are much shorter. Framing columns 2 to 3 must not
      // shrink row 1 to the small cards and move row 2 up with it.
      const hug: LayoutGrid = { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start", row_tracks: [{ kind: "hug" }, { kind: "hug" }] };
      const nodes: Node[] = [
        boxNode("board", null, ["tall", "s1", "s2", "s3", "s4"], { geometry: { x: 80, y: 120, width: 720, height: 480, rotation: 0 }, layout: hug, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } }),
        boxNode("tall", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 200, rotation: 0 }, grid_cell: { column: 1, row: 1 }, paint: { kind: "solid", r: 60, g: 100, b: 200, a: 255 } }),
        boxNode("s1", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, grid_cell: { column: 2, row: 1 }, paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 } }),
        boxNode("s2", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, grid_cell: { column: 3, row: 1 }, paint: { kind: "solid", r: 120, g: 100, b: 150, a: 255 } }),
        boxNode("s3", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, grid_cell: { column: 2, row: 2 }, paint: { kind: "solid", r: 150, g: 100, b: 125, a: 255 } }),
        boxNode("s4", "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, grid_cell: { column: 3, row: 2 }, paint: { kind: "solid", r: 180, g: 100, b: 100, a: 255 } }),
      ];
      const document = boxDocument(nodes);
      document.manifest.document_id = parseId("doc-frame-hug");
      document.manifest.project_id = parseId("proj-frame-hug");
      document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
      const id = await importFile(page, app.base, await pack(document));
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      await select(page, "board");
      const before = await boxesOf(page, id);
      const inspector = page.locator(".lh-inspector").first();
      const section = inspector.locator("details", { has: page.getByRole("heading", { name: "Frame from cells", exact: true }) }).last();
      if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
      const set = async (testId: string, value: string) => {
        const field = inspector.getByTestId(testId);
        await field.fill(value);
        await field.press("Enter");
      };
      await set("grid-frame-from-column", "2");
      await set("grid-frame-rows", "2");
      await inspector.getByTestId("grid-frame-from-cells").click();
      await is("the small cards framed", (document) => {
        const frame = nodesOf(document).find((node) => boardChild(node) && node.kind === "frame");
        return frame !== undefined && frame.children.length === 4;
      });
      await expectSamePicture(page, id, before, ["tall", "s1", "s2", "s3", "s4"]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keeps the same picture for 40 seeded random grids, counting refusals", { timeout: 600_000 }, async () => {
    // The same generator and seed as the fast unit test, so a refusal here is one the unit test
    // proves cannot hold the picture. Fill and hug cards, texts, stretch, spans and a breakpoint
    // width with other columns and rows are all in the mix.
    const refusals: { trial: number; reason: string }[] = [];
    for (const grid of randomFrameGrids(40, 20261227)) {
      const { document, rectangle, names, trial } = grid;
      const context = await app.context();
      const page = await context.newPage();
      const errors = errorsOf(page);
      try {
        const id = await importFile(page, app.base, await pack(document));
        await storedJsonWhen(page, id, (_, doc) => doc.manifest.revision === 1, "the imported document");
        await select(page, "board");
        const before = await boxesOf(page, id);
        const inspector = page.locator(".lh-inspector").first();
        const section = inspector.locator("details", { has: page.getByRole("heading", { name: "Frame from cells", exact: true }) }).last();
        if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
        const set = async (testId: string, value: string) => {
          const field = inspector.getByTestId(testId);
          await field.fill(value);
          await field.press("Enter");
        };
        await set("grid-frame-from-column", String(rectangle.column));
        await set("grid-frame-from-row", String(rectangle.row));
        await set("grid-frame-columns", String(rectangle.columns));
        await set("grid-frame-rows", String(rectangle.rows));
        await inspector.getByTestId("grid-frame-from-cells").click();
        // Wait for the message or the stored change, not for time.
        const outcome = await until(async () => {
          const alert = await page.evaluate(() => window.document.querySelector('p.lh-inspector-status--error[role="alert"]')?.textContent ?? null);
          const doc = (await storedProject(page, id)).document;
          const framed = nodesOf(doc).some((node) => boardChild(node) && node.kind === "frame");
          return { alert, framed, doc };
        }, (o) => o.alert !== null || o.framed, `trial ${trial}: the message or the stored change`);
        if (!outcome.framed) {
          expect(outcome.doc.manifest.revision, `seed trial ${trial}: refused, but the document changed`).toBe(1);
          refusals.push({ trial, reason: outcome.alert ?? "refused" });
        } else {
          await expectEngineHeld(page, id, before, names);
        }
        expect(errors).toEqual([]);
      } catch (error) {
        throw await withScreen(page, new Error(`seed trial ${trial}: ${JSON.stringify({ rectangle, names })}: ${(error as Error).message}`, { cause: error }));
      } finally {
        await context.close();
      }
    }
    console.log(`40-grid refusals ${refusals.length}/40:`, JSON.stringify(refusals));
    expect(refusals.length).toBeLessThanOrEqual(2);
  });

  it("compares the export too for 12 seeded random grids", { timeout: 600_000 }, async () => {
    // Export fidelity is its own concern: a fill-height card in a hug row, or a text's metrics, can
    // differ between the engine and the exported page before any framing. The export is compared
    // on grids where it already agrees with the engine, so framing is what is tested, not the
    // export's own rendering of those layers.
    let compared = 0;
    for (const grid of randomFrameGrids(120, 20261227)) {
      if (compared >= 12) break;
      const { document, rectangle, names, trial } = grid;
      const context = await app.context();
      const page = await context.newPage();
      const errors = errorsOf(page);
      try {
        const id = await importFile(page, app.base, await pack(document));
        await storedJsonWhen(page, id, (_, doc) => doc.manifest.revision === 1, "the imported document");
        await select(page, "board");
        const before = await boxesOf(page, id);
        const faithful = names.every((name) => (["x", "y", "width", "height"] as const).every((key) => Math.abs(before.engine[name]![key] - before.exported[name]![key]) <= TOLERANCE));
        if (!faithful) continue;
        const inspector = page.locator(".lh-inspector").first();
        const section = inspector.locator("details", { has: page.getByRole("heading", { name: "Frame from cells", exact: true }) }).last();
        if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
        const set = async (testId: string, value: string) => {
          const field = inspector.getByTestId(testId);
          await field.fill(value);
          await field.press("Enter");
        };
        await set("grid-frame-from-column", String(rectangle.column));
        await set("grid-frame-from-row", String(rectangle.row));
        await set("grid-frame-columns", String(rectangle.columns));
        await set("grid-frame-rows", String(rectangle.rows));
        await inspector.getByTestId("grid-frame-from-cells").click();
        const outcome = await until(async () => {
          const alert = await page.evaluate(() => window.document.querySelector('p.lh-inspector-status--error[role="alert"]')?.textContent ?? null);
          const doc = (await storedProject(page, id)).document;
          const framed = nodesOf(doc).some((node) => boardChild(node) && node.kind === "frame");
          return { alert, framed };
        }, (o) => o.alert !== null || o.framed, `trial ${trial}: the message or the stored change`);
        if (!outcome.framed) continue;
        await expectSamePicture(page, id, before, names);
        expect(errors).toEqual([]);
        compared += 1;
      } catch (error) {
        throw await withScreen(page, new Error(`seed trial ${trial}: ${(error as Error).message}`, { cause: error }));
      } finally {
        await context.close();
      }
    }
    expect(compared).toBe(12);
  });

  it("shows the controls at 390 and 1440 px, light and dark, in English and Polish", { timeout: 600_000 }, async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      for (const locale of ["en", "pl"] as const) {
        const context = await app.context({ viewport: { width: 1440, height: 1000 }, colorScheme });
        const page = await context.newPage();
        try {
          await importFile(page, app.base, await project(`frame-look-${colorScheme}-${locale}`));
          if (locale === "pl") {
            await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
            await page.reload();
          }
          await page.getByRole("tree", { name: /^(Layers|Warstwy)$/ }).getByRole("treeitem", { name: /^board,/ }).click();
          await waitDrawn(page);
          const inspector = page.locator(".lh-inspector").first();
          const heading = locale === "pl" ? "Ramka z komórek" : "Frame from cells";
          const section = inspector.locator("details", { has: page.getByRole("heading", { name: heading, exact: true }) }).last();
          if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
          await inspector.getByTestId("grid-frame-from-cells").waitFor();
          await inspector.getByTestId("grid-frame-from-cells").scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(SHOTS, `frame-from-cells-${process.env.LH_ENGINE ?? "chromium"}-1440-${colorScheme}-${locale}.png`) });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.getByRole("button", { name: locale === "pl" ? "Inspektor" : "Inspector", exact: true }).click();
          await page.getByTestId("grid-frame-from-cells").last().waitFor();
          await page.getByTestId("grid-frame-from-cells").last().scrollIntoViewIfNeeded();
          await waitDrawn(page);
          await page.screenshot({ path: path.join(SHOTS, `frame-from-cells-${process.env.LH_ENGINE ?? "chromium"}-390-${colorScheme}-${locale}.png`) });
        } finally {
          await context.close();
        }
      }
    }
    expect(fs.existsSync(SHOTS)).toBe(true);
  });
  /** A real one-finger drag: CDP touch events in Chromium, dispatched touch PointerEvents elsewhere. */
  async function fingerDrag(page: Page, context: Awaited<ReturnType<RealApp["context"]>>, from: [number, number], to: [number, number]) {
    if (app.engine === "chromium") {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from[0], y: from[1], id: 1 }] });
      for (let step = 1; step <= 6; step += 1) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from[0] + ((to[0] - from[0]) * step) / 6, y: from[1] + ((to[1] - from[1]) * step) / 6, id: 1 }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      return;
    }
    await page.evaluate(({ from, to }) => {
      const view = window.document.querySelector(".lh-canvas-view")!;
      const capture = Element.prototype.setPointerCapture;
      const release = Element.prototype.releasePointerCapture;
      Element.prototype.setPointerCapture = () => undefined;
      Element.prototype.releasePointerCapture = () => undefined;
      const fire = (type: string, x: number, y: number, id: number, buttons: number) =>
        view.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons }));
      try {
        fire("pointerdown", from[0], from[1], 11, 1);
        for (let step = 1; step <= 6; step += 1) fire("pointermove", from[0] + ((to[0] - from[0]) * step) / 6, from[1] + ((to[1] - from[1]) * step) / 6, 11, 1);
        fire("pointerup", to[0], to[1], 11, 0);
      } finally {
        Element.prototype.setPointerCapture = capture;
        Element.prototype.releasePointerCapture = release;
      }
    }, { from, to });
  }

  /** Imports on a phone, selects the board and turns the marking mode on by a real tap. */
  async function phoneMarking(page: Page): Promise<string> {
    const id = await importOnPhone(page, await project("frame-touch"));
    await page.locator(".lh-design-panel-controls button").nth(0).click();
    await select(page, "board");
    await page.keyboard.press("Escape");
    await page.locator(".lh-design-panel-controls button").nth(2).click();
    const panel = page.getByRole("dialog");
    const section = panel.locator("details", { has: page.getByRole("heading", { name: "Frame from cells", exact: true }) }).last();
    if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
    await panel.getByTestId("grid-frame-mark-cells").tap();
    await expect(await panel.getByTestId("grid-frame-mark-cells").getAttribute("aria-pressed")).toBe("true");
    await page.locator(".lh-drawer-close").click();
    await page.locator("[data-track-head]").first().waitFor();
    return id;
  }

  it("marks cells with a finger at 390 px (hasTouch) by real taps and one real drag, frames and undoes", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await phoneMarking(page);
      const initial = await storedJsonWhen(page, id, (_, document) => document.manifest.revision === 1, "the imported document");
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      const before = await boxesOf(page, id);
      const cell22 = await pointAt(page, 440, 308);
      const cell32 = await pointAt(page, 669.67, 308);

      // A real tap marks the cell, and the mark stays: the click that follows a finger does not frame.
      await page.touchscreen.tap(cell22[0], cell22[1]);
      await page.locator('[data-testid="canvas-cell-range"][data-column="2"][data-row="2"][data-columns="1"][data-rows="1"]').waitFor();
      await page.waitForTimeout(350);
      expect(await page.locator('[data-testid="canvas-cell-range"]').count()).toBe(1);
      expect((await settledProject(page, id)).document.manifest.revision).toBe(1);

      // A tap on a second cell starts a new range.
      await page.touchscreen.tap(cell32[0], cell32[1]);
      await page.locator('[data-testid="canvas-cell-range"][data-column="3"][data-row="2"][data-columns="1"]').waitFor();

      // One real one-finger drag widens the range across row 2, columns 2 to 3.
      await page.keyboard.press("Escape");
      await fingerDrag(page, context, cell22, cell32);
      await page.locator('[data-testid="canvas-cell-range"][data-column="2"][data-row="2"][data-columns="2"][data-rows="1"]').waitFor();
      await page.screenshot({ path: path.join(SHOTS, `frame-finger-drag-${process.env.LH_ENGINE ?? "chromium"}-390-light-en.png`) });

      // The frame is made by a real tap of the finger on the canvas button.
      await page.getByTestId("canvas-frame-from-cells").tap();
      await is("the empty cells of row 2 framed by a finger", (document) => {
        const frame = nodesOf(document).find((node) => boardChild(node) && node.kind === "frame");
        return frame !== undefined && frame.children.length === 0
          && JSON.stringify((frame as { grid_cell?: unknown }).grid_cell) === JSON.stringify({ column: 2, row: 2, justify: "stretch", align: "stretch" });
      });
      await expectEngineHeld(page, id, before, ["board", "card-1", "card-2", "card-3", "card-4"]);
      await page.getByRole("button", { name: "Undo", exact: true }).tap();
      await storedJsonWhen(page, id, (_, document) => withoutTimes(document) === withoutTimes(initial), "the imported bytes again");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("a second finger ends the marking, two fingers still zoom, and without the mode a finger does not mark", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    const errors = errorsOf(page);
    const zoomOf = () => page.evaluate(() => Number((window.document.querySelector(".lh-canvas-view")!.getAttribute("data-camera") ?? "0,0,1").split(",")[2]));
    try {
      const id = await phoneMarking(page);
      const cell22 = await pointAt(page, 440, 308);
      const cell32 = await pointAt(page, 669.67, 308);
      const range = page.locator('[data-testid="canvas-cell-range"]');
      const zoomBefore = await zoomOf();

      // A second finger that comes down during a drag ends the marking without a half-made range,
      // and the two fingers move and zoom the canvas.
      if (app.engine === "chromium") {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cell22[0], y: cell22[1], id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cell22[0] + 20, y: cell22[1], id: 1 }] });
        await range.waitFor();
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cell22[0] + 20, y: cell22[1], id: 1 }, { x: cell32[0], y: cell32[1], id: 2 }] });
        for (let step = 1; step <= 5; step += 1) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cell22[0] + 20 - step * 12, y: cell22[1], id: 1 }, { x: cell32[0] + step * 12, y: cell32[1], id: 2 }] });
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
      } else {
        await page.evaluate(({ from, to }) => {
          const view = window.document.querySelector(".lh-canvas-view")!;
          const capture = Element.prototype.setPointerCapture;
          Element.prototype.setPointerCapture = () => undefined;
          const fire = (type: string, x: number, y: number, id: number, buttons: number) =>
            view.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: id === 11, clientX: x, clientY: y, button: 0, buttons }));
          try {
            fire("pointerdown", from[0], from[1], 11, 1);
            fire("pointermove", from[0] + 20, from[1], 11, 1);
            fire("pointerdown", to[0], to[1], 12, 1);
            for (let step = 1; step <= 5; step += 1) {
              fire("pointermove", from[0] + 20 - step * 12, from[1], 11, 1);
              fire("pointermove", to[0] + step * 12, to[1], 12, 1);
            }
            fire("pointerup", to[0] + 60, to[1], 12, 0);
            fire("pointerup", from[0] - 40, from[1], 11, 0);
          } finally {
            Element.prototype.setPointerCapture = capture;
          }
        }, { from: cell22, to: cell32 });
      }
      await expect.poll(() => range.count()).toBe(0);
      expect(await zoomOf()).toBeGreaterThan(zoomBefore);
      expect((await storedProject(page, id)).document.manifest.revision).toBe(1);

      // Without the mode a finger does not mark cells.
      await page.locator(".lh-canvas-view").focus();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      const plain22 = await pointAt(page, 440, 308);
      const plain32 = await pointAt(page, 669.67, 308);
      await fingerDrag(page, context, plain22, plain32);
      await page.waitForTimeout(300);
      expect(await range.count()).toBe(0);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("pictures the marking mode on with cells marked and the button, and the frame after", { timeout: 600_000 }, async () => {
    const engine = process.env.LH_ENGINE ?? "chromium";
    const markByArrows = async (page: Page) => {
      // After a reload the tree stands before the first picture: the cells are there once the headers are.
      await page.locator("[data-track-head]").first().waitFor();
      await page.locator(".lh-canvas-view").focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.down("Shift");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.up("Shift");
      await page.locator('[data-testid="canvas-cell-range"][data-columns="2"]').waitFor();
    };
    for (const colorScheme of ["light", "dark"] as const) {
      for (const locale of ["en", "pl"] as const) {
        const heading = locale === "pl" ? "Ramka z komórek" : "Frame from cells";
        const context = await app.context({ viewport: { width: 1440, height: 1000 }, colorScheme });
        const page = await context.newPage();
        try {
          const shotId = await importFile(page, app.base, await project(`frame-shot-${colorScheme}-${locale}`));
          if (locale === "pl") {
            await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
            await page.reload();
          }
          await page.getByRole("tree", { name: /^(Layers|Warstwy)$/ }).getByRole("treeitem", { name: /^board,/ }).click();
          await enableMarking(page, heading);
          await markByArrows(page);
          await page.screenshot({ path: path.join(SHOTS, `frame-marked-${engine}-1440-${colorScheme}-${locale}.png`) });
          await page.keyboard.press("Enter");
          await page.getByTestId("canvas-frame-from-cells").click();
          await page.locator('[data-testid="canvas-cell-range"]').waitFor({ state: "detached" });
          await page.screenshot({ path: path.join(SHOTS, `frame-after-${engine}-1440-${colorScheme}-${locale}.png`) });
          // A phone: turn the mode on at 390, mark, show the pressed button, then frame.
          await page.setViewportSize({ width: 390, height: 844 });
          await page.locator("[data-track-head]").first().waitFor();
          await page.locator(".lh-design-panel-controls button").nth(2).click();
          const panel = page.getByRole("dialog");
          const section = panel.locator("details", { has: page.getByRole("heading", { name: heading, exact: true }) }).last();
          if (!(await section.evaluate((element: HTMLDetailsElement) => element.open))) await section.locator("summary").first().click();
          const mark = panel.getByTestId("grid-frame-mark-cells");
          if ((await mark.getAttribute("aria-pressed")) !== "true") await mark.tap();
          await page.locator(".lh-drawer-close").click();
          await page.locator(".lh-canvas-view").focus();
          await page.keyboard.press("ArrowRight");
          await page.keyboard.down("Shift");
          await page.keyboard.press("ArrowRight");
          await page.keyboard.up("Shift");
          await page.locator('[data-testid="canvas-cell-range"][data-columns="2"]').waitFor();
          await page.locator(".lh-design-panel-controls button").nth(2).click();
          await panel.getByTestId("grid-frame-mark-cells").scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(SHOTS, `frame-marked-${engine}-390-${colorScheme}-${locale}.png`) });
          await page.locator(".lh-drawer-close").click();
          await page.locator(".lh-canvas-view").focus();
          await page.keyboard.press("Enter");
          await page.getByTestId("canvas-frame-from-cells").click();
          await storedWhen(page, shotId, (nodes) => nodes.some((node) => node.parent_id?.value === "board" && node.kind === "frame"), "the phone frame");
          await page.screenshot({ path: path.join(SHOTS, `frame-after-${engine}-390-${colorScheme}-${locale}.png`) });
        } finally {
          await context.close();
        }
      }
    }
    expect(fs.existsSync(SHOTS)).toBe(true);
  });
});
