/**
 * @vitest-environment node
 *
 * V5-W02, 0.5.0 "Tracks", in the built app: a grid of cards gets sizes of its own with the headers and lines on the
 * canvas and with the lists of the inspector. The stored document is read after each step. Then the controls at
 * 1440, 1100 and 390 px, light and dark.
 * `V5W02_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type LayoutGrid, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, projectIdOf, select, startRealApp, storedWhen, unknownSettings, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

const OUT = process.env.V5W02_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-W02") : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const equal: LayoutGrid = { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" };
const sized: LayoutGrid = { ...equal, column_tracks: [{ kind: "px", value: 200 }, { kind: "fr" }, { kind: "auto" }], row_tracks: [{ kind: "hug" }, { kind: "px", value: 120 }, { kind: "hug" }] };

async function project(id: string, layout: LayoutGrid, sizes?: Node["size_mode"]): Promise<Buffer> {
  const names = ["card-1", "card-2", "card-3", "card-4", "card-5"];
  const nodes: Node[] = [
    boxNode("board", null, names, { geometry: { x: 80, y: 120, width: 720, height: 480, rotation: 0 }, layout, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 }, ...(sizes ? { size_mode: sizes, max: [33_554_432, 33_554_432] } : {}) }),
    ...names.map((name, index) =>
      boxNode(name, "board", [], { kind: "rect", geometry: { x: 0, y: 0, width: 120, height: 96, rotation: 0 }, paint: { kind: "solid", r: 60 + index * 30, g: 100, b: 200 - index * 25, a: 255 } }),
    ),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = [nodes[0]!.id];
  return pack(document);
}

/** What the page reports as an error. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

const layoutOf = (document: StoredDocument) => (nodesOf(document).find((node) => node.name === "board") as unknown as { layout: LayoutGrid }).layout;
const head = (page: Page, key: string) => page.locator(`[data-track-head="${key}"]`);
const line = (page: Page, key: string) => page.locator(`[data-track-line="${key}"]`);
const heads = (page: Page, axis: string) => page.locator(`[data-track-head^="${axis}-"]`).allTextContents();
/** Screen px for one px of the design. */
const scaleOf = async (page: Page) => ((await pointAt(page, 1000, 0))[0] - (await pointAt(page, 0, 0))[0]) / 1000;
const middleOf = async (page: Page, selector: string): Promise<[number, number]> => {
  const box = (await page.locator(selector).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};

describe("the card: grid tracks", () => {
  it("leaves the handles of the frame to the frame, though a line lies along the same edge", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const flush: LayoutGrid = { ...equal, padding: { top: 0, right: 0, bottom: 0, left: 0 } };
      const id = await importFile(page, app.base, await project("edges", flush));
      await select(page, "board");
      await head(page, "column-0").waitFor();
      const [x, y] = await middleOf(page, '.lh-canvas-handle[data-handle="e"]');
      const scale = await scaleOf(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60 * scale, y, { steps: 8 });
      await page.mouse.up();
      const stored = await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "board")!.geometry.width > 740, "a wider frame");
      expect(layoutOf(stored)).toEqual(flush);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it("keeps every column and row header clear of the cards, the name and the handles", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100]) {
      const context = await app.context({ viewport: { width, height: 900 } });
      try {
        for (const pad of [0, 8, 24]) {
          const page = await context.newPage();
          const errors = errorsOf(page);
          try {
            const layout: LayoutGrid = { ...equal, padding: { top: pad, right: pad, bottom: pad, left: pad } };
            await importFile(page, app.base, await project(`clear-${width}-${pad}`, layout));
            await select(page, "board");
            await head(page, "column-0").waitFor();
            await page.locator(".lh-frame-name").first().waitFor();
            await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
            const canvas = canvasOf(page);
            const [cx, cy, zoom] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
            const origin = (await canvas.boundingBox())!;
            const colWidth = (720 - 2 * pad - 32) / 3;
            const cards = [0, 1, 2, 3, 4].map((index) => {
              const col = index % 3;
              const row = Math.floor(index / 3);
              const x = 80 + pad + col * (colWidth + 16);
              const y = 120 + pad + row * (96 + 16);
              return { name: `card-${index + 1}`, left: origin.x + (x - cx) * zoom, top: origin.y + (y - cy) * zoom, right: origin.x + (x + 120 - cx) * zoom, bottom: origin.y + (y + 96 - cy) * zoom };
            });
            const measured = await page.evaluate(() => {
              const boxOf = (element: Element) => {
                const rect = element.getBoundingClientRect();
                return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
              };
              const heads = [...document.querySelectorAll("[data-track-head]")].map((element) => ({
                key: element.getAttribute("data-track-head")!,
                axis: element.getAttribute("data-axis")!,
                text: element.textContent ?? "",
                title: element.getAttribute("title") ?? "",
                box: boxOf(element),
              }));
              const others = [
                ...[...(document.querySelectorAll(".lh-frame-name") as NodeListOf<HTMLElement>)].map((element) => ({ name: "name", box: boxOf(element) })),
                ...(document.querySelector('[data-testid="selection-chip"]') ? [{ name: "size chip", box: boxOf(document.querySelector('[data-testid="selection-chip"]')!) }] : []),
                ...[...document.querySelectorAll("[data-handle], [data-turn], .lh-canvas-space, .lh-canvas-round")].map((element) => ({
                  name: element.getAttribute("data-handle") ?? element.getAttribute("data-turn") ?? element.className,
                  box: boxOf(element),
                })),
              ];
              return { heads, others };
            });
            expect(measured.heads.length, `${width} pad ${pad}`).toBeGreaterThanOrEqual(5);
            const meets = (a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) =>
              a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
            for (const header of measured.heads) {
              for (const card of cards) if (meets(header.box, card)) problems.push(`${width} pad ${pad}: ${header.key} meets ${card.name}`);
              for (const other of measured.others) {
                const box = other.box;
                if (box.right > box.left && box.bottom > box.top && meets(header.box, box)) problems.push(`${width} pad ${pad}: ${header.key} meets ${other.name}`);
              }
              if (!header.title) problems.push(`${width} pad ${pad}: ${header.key} has no title`);
              const narrow = header.axis === "column" ? header.box.right - header.box.left < 24 : header.box.bottom - header.box.top < 24;
              if (!narrow && header.text.trim() === "") problems.push(`${width} pad ${pad}: ${header.key} says nothing`);
              if (narrow && header.text.trim() !== "") problems.push(`${width} pad ${pad}: ${header.key} shows text in a header under 24 px`);
            }
            expect(errors).toEqual([]);
          } catch (error) {
            throw await withScreen(page, error);
          } finally {
            await page.close();
          }
        }
      } finally {
        await context.close();
      }
    }
    expect(problems).toEqual([]);
  });

  it("keeps the plus where it can be pressed when the tracks are very large", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    try {
      // A frame that keeps its size under the largest tracks, and one that takes the size of large ones. A frame far
      // past a million px is not drawn at all, so the second case stays under that.
      for (const hug of [false, true]) {
        const page = await context.newPage();
        const errors = errorsOf(page);
        try {
          const size = hug ? 100_000 : 33_554_432;
          const huge: LayoutGrid = { ...equal, column_tracks: [{ kind: "px", value: size }, { kind: "fr" }, { kind: "fr" }], row_tracks: [{ kind: "px", value: size }] };
          const id = await importFile(page, app.base, await project(`huge-${hug}`, huge, hug ? ["hug", "hug"] : undefined));
          await select(page, "board");
          for (const axis of ["column", "row"]) {
            const plus = page.getByTestId(`canvas-track-add-${axis}`);
            await plus.waitFor();
            const reached = await plus.evaluate((element) => {
              const box = element.getBoundingClientRect();
              const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
              return box.width >= 12 && box.height >= 12 && !!hit && element.contains(hit);
            });
            expect(reached, `${axis} plus, hug ${hug}`).toBe(true);
          }
          await page.getByTestId("canvas-track-add-column").click();
          await storedWhen(page, id, (_, document) => layoutOf(document).columns === 4, "a fourth column");
          await page.getByTestId("canvas-track-add-row").click();
          await storedWhen(page, id, (_, document) => layoutOf(document).row_tracks?.length === 3, "a third row, after the two the cards fill");
          expect(errors).toEqual([]);
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  });

  it("keeps the keyboard on a column that it moves and in the list after a removal", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("keys", sized));
      await select(page, "board");
      const inspector = page.locator(".lh-inspector").first();
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
      await inspector.getByRole("button", { name: "Move column 1 right", exact: true }).press("Enter");
      await storedWhen(page, id, (_, document) => layoutOf(document).column_tracks?.[1]?.kind === "px", "the pixels second");
      await expect.poll(focused).toBe("Move column 2 right");
      await inspector.getByRole("button", { name: "Remove column 3", exact: true }).press("Enter");
      await expect.poll(focused).toBe("Cancel");
      await page.keyboard.press("Enter");
      await expect.poll(focused).toBe("Remove column 3");
      await page.keyboard.press("Enter");
      await inspector.getByRole("button", { name: "Remove column", exact: true }).press("Enter");
      await storedWhen(page, id, (_, document) => layoutOf(document).columns === 2, "two columns");
      await expect.poll(focused).toBe("Remove column 2");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it("sizes, moves, adds and removes columns and rows on the canvas and in the inspector", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("tracks", equal));
      const inspector = page.locator(".lh-inspector").first();
      const is = (what: string, ok: (layout: LayoutGrid) => boolean) => storedWhen(page, id, (_, document) => ok(layoutOf(document)), what);
      const undo = () => page.getByRole("button", { name: "Undo", exact: true }).click();
      const plain = (layout: LayoutGrid) => layout.columns === 3 && !layout.column_tracks && !layout.row_tracks;

      await select(page, "board");
      await head(page, "column-0").waitFor();
      expect(await heads(page, "column")).toEqual(["1fr", "1fr", "1fr"]);
      expect(await heads(page, "row")).toEqual(["Hug", "Hug"]);

      // The plus on the canvas adds a column, and a row.
      await page.getByTestId("canvas-track-add-column").click();
      await is("four columns", (layout) => layout.columns === 4);
      await undo();
      await page.getByTestId("canvas-track-add-row").click();
      await is("an empty third row", (layout) => layout.row_tracks?.length === 3);
      await undo();
      await is("as before", plain);

      // A drag of the first line: the share becomes pixels, 80 px of the design wider.
      await head(page, "column-0").waitFor();
      const scale = await scaleOf(page);
      const width = (720 - 48 - 32) / 3;
      const [x, y] = await middleOf(page, '[data-track-line="column-0"]');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 80 * scale, y, { steps: 8 });
      await page.getByTestId("canvas-track-chip").waitFor();
      // The headers follow the picture of the drag.
      await expect.poll(() => heads(page, "column").then((all) => all[0])).toMatch(/ px$/);
      await page.mouse.up();
      await is("the first column in pixels", (layout) => layout.column_tracks?.[0]?.kind === "px" && Math.abs(layout.column_tracks[0].value! - (width + 80)) <= 2.5);

      // Its header dragged over the third: the size goes there.
      await head(page, "column-0").waitFor();
      const from = await middleOf(page, '[data-track-head="column-0"]');
      const to = await middleOf(page, '[data-track-head="column-2"]');
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.mouse.up();
      await is("the pixels in the third column", (layout) => layout.column_tracks?.[2]?.kind === "px" && layout.column_tracks[0]?.kind === "fr");
      await page.getByRole("status").filter({ hasText: "The sizes moved with the layers placed in them" }).first().waitFor();

      // A double click on the line after it gives the share back, and with it the grid of before.
      await line(page, "column-2").waitFor();
      const [lx, ly] = await middleOf(page, '[data-track-line="column-2"]');
      await page.mouse.dblclick(lx, ly - 20);
      await is("equal columns again", plain);

      // A row line, then Escape during a second drag leaves it.
      await line(page, "row-0").waitFor();
      const [rx, ry] = await middleOf(page, '[data-track-line="row-0"]');
      await page.mouse.move(rx - 30, ry);
      await page.mouse.down();
      await page.mouse.move(rx - 30, ry + 40 * scale, { steps: 8 });
      await page.mouse.up();
      await is("the first row in pixels", (layout) => layout.row_tracks?.[0]?.kind === "px" && Math.abs(layout.row_tracks[0].value! - 136) <= 2.5);
      await line(page, "row-0").waitFor();
      const [sx, sy] = await middleOf(page, '[data-track-line="row-0"]');
      await page.mouse.move(sx - 30, sy);
      await page.mouse.down();
      await page.mouse.move(sx - 30, sy + 60 * scale, { steps: 8 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await is("the row as before the second drag", (layout) => Math.abs(layout.row_tracks![0]!.value! - 136) <= 2.5);

      // The lists, with the keyboard where there is one to use. A part of a sized axis is open already.
      const open = async (name: string) => {
        const part = inspector.locator("details", { has: page.getByRole("heading", { name, exact: true }) }).last();
        if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator("summary").first().click();
      };
      await open("Column sizes");
      await inspector.getByLabel("Unit of column 2", { exact: true }).selectOption("hug");
      await is("the second column hugs", (layout) => layout.column_tracks?.[1]?.kind === "hug");
      await inspector.getByLabel("Unit of column 3", { exact: true }).selectOption("px");
      const size = inspector.getByLabel("Size of column 3", { exact: true });
      await size.fill("240");
      await size.press("Enter");
      await is("240 in the third", (layout) => layout.column_tracks?.[2]?.value === 240);
      await inspector.getByRole("button", { name: "Move column 3 left", exact: true }).press("Enter");
      await is("240 in the second", (layout) => layout.column_tracks?.[1]?.value === 240);
      // Removing a column says how many layers move before it does.
      await inspector.getByRole("button", { name: "Remove column 1", exact: true }).click();
      await inspector.getByRole("alert").filter({ hasText: "3 layers will move." }).waitFor();
      await inspector.getByRole("button", { name: "Remove column", exact: true }).click();
      await is("two columns", (layout) => layout.columns === 2 && layout.column_tracks?.[0]?.value === 240);
      // The number of columns typed keeps one size for each.
      const columns = inspector.locator('input[id$="-layout-columns"]');
      await columns.fill("3");
      await columns.press("Enter");
      await is("three again", (layout) => layout.column_tracks?.length === 3);
      await open("Row sizes");
      const rows = inspector.getByLabel("Rows of the grid", { exact: true });
      await rows.fill("4");
      await rows.press("Enter");
      await is("four rows", (layout) => layout.row_tracks?.length === 4);

      expect(await unknownSettings(page)).toBe("");
      // The sizes are there after the page is loaded again.
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await is("kept", (layout) => layout.columns === 3 && layout.row_tracks?.length === 4 && layout.column_tracks?.[0]?.value === 240);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows each chosen unit and each size whole, at 1440, 1024 and 390 px, in English and Polish", { timeout: 600_000 }, async () => {
    const long: LayoutGrid = { ...equal, columns: 4, column_tracks: [{ kind: "px", value: 33_554_431.99 }, { kind: "fr", value: 999.99 }, { kind: "auto" }, { kind: "hug" }], row_tracks: [{ kind: "px", value: 12_345.67 }, { kind: "hug" }] };
    const cut: string[] = [];
    for (const locale of ["en", "pl"]) {
      const context = await app.context({ viewport: { width: 1440, height: 900 } });
      try {
        const page = await context.newPage();
        const errors = errorsOf(page);
        try {
          await importFile(page, app.base, await project(`whole-${locale}`, long));
          await page.evaluate((chosen) => window.localStorage.setItem("layouthero:locale-v1", chosen), locale);
          for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: width < 1000 ? 780 : 900 });
            await page.reload();
            await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
            const phone = width < 1000;
            if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
            await page.getByRole("tree").first().getByRole("treeitem", { name: /^board,/ }).click();
            if (phone) {
              await page.keyboard.press("Escape");
              await page.locator(".lh-design-panel-controls button").nth(2).click();
            }
            const tracks = (phone ? page.getByRole("dialog") : page.locator(".lh-inspector").first()).getByTestId("grid-tracks");
            await tracks.waitFor();
            const measured = await tracks.locator(".lh-track-row :is(select, input)").evaluateAll((elements) => {
              const pen = document.createElement("canvas").getContext("2d")!;
              return (elements as (HTMLSelectElement | HTMLInputElement)[]).map((element) => {
                const style = getComputedStyle(element);
                pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                const select = element instanceof HTMLSelectElement;
                const text = select ? element.selectedOptions[0]!.textContent! : element.value;
                // The arrow of a list takes its own room.
                const room = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - (select ? 16 : 0);
                return { name: element.getAttribute("aria-label"), text, need: pen.measureText(text).width, room };
              });
            });
            expect(measured.length, `${locale} ${width}`).toBe(9);
            for (const field of measured) if (field.need > field.room) cut.push(`${locale} ${width}: ${field.name} "${field.text}" needs ${field.need.toFixed(0)} of ${field.room.toFixed(0)} px`);
          }
          expect(errors).toEqual([]);
        } catch (error) {
          throw await withScreen(page, error);
        }
      } finally {
        await context.close();
      }
    }
    expect(cut).toEqual([]);
  });

  it("shows its controls at 1440, 1100 and 390 px, light and dark, without one off the screen", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const errors = errorsOf(page);
        try {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await project(`view-${width}-${theme}`, sized) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "board");
          if (phone) await page.keyboard.press("Escape");
          // The first column has no header on a phone: the name of the frame stands there.
          await head(page, "column-1").waitFor();
          // The plus is whole in the view and lies on no header.
          const plusIsClear = async (where: string) => {
            const plus = (await page.getByTestId("canvas-track-add-column").boundingBox())!;
            if (plus.x < 0 || plus.x + plus.width > width) problems.push(`${width} ${theme}${where}: the plus of the columns is cut off`);
            for (const box of await page.locator('[data-track-head^="column-"]').evaluateAll((all) => all.map((item) => item.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number }))) {
              if (plus.x < box.right && plus.x + plus.width > box.left && plus.y < box.bottom && plus.y + plus.height > box.top) problems.push(`${width} ${theme}${where}: the plus of the columns covers a header`);
            }
          };
          await plusIsClear("");
          if (OUT) await page.screenshot({ path: path.join(OUT, `tracks-canvas-${width}-${theme}.png`) });
          if (phone) {
            // With the tutorial open the sheet leaves the canvas too low for the headers of any grid.
            await page.getByRole("button", { name: "Skip tutorial" }).click();
            await page.locator(".lh-design-panel-controls button").nth(2).click();
          }
          const panel = phone ? page.getByRole("dialog") : page.locator(".lh-inspector").first();
          const tracks = panel.getByTestId("grid-tracks");
          if (phone) {
            // The sheet takes the lower half and the bar of the widths goes; the canvas is drawn again for its new size.
            await tracks.waitFor();
            await page.getByTestId("canvas-track-add-column").waitFor();
            await page.waitForTimeout(500);
            await plusIsClear(", open sheet");
            if (OUT) await page.screenshot({ path: path.join(OUT, `tracks-sheet-${width}-${theme}.png`) });
          }
          for (const name of ["Column sizes", "Row sizes"]) {
            const heading = tracks.getByRole("heading", { name });
            // The lists of a sized grid are open already.
            await heading.scrollIntoViewIfNeeded();
          }
          await tracks.getByRole("button", { name: "Add row" }).scrollIntoViewIfNeeded();
          const rects = await tracks.locator(":is(input, select, button, summary):visible").evaluateAll((elements) =>
            elements.map((element) => {
              const rect = element.getBoundingClientRect();
              return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: rect.left, right: rect.right, height: rect.height, width: rect.width };
            }),
          );
          expect(rects.length, `${width} ${theme}`).toBeGreaterThan(20);
          for (const rect of rects) {
            if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme}: ${rect.name} is off the screen`);
            if (rect.width < 20) problems.push(`${width} ${theme}: ${rect.name} is ${rect.width} px wide`);
            if (touch && rect.height < 43.5) problems.push(`${width} ${theme}: ${rect.name} is ${rect.height} px high`);
          }
          if (OUT) await page.screenshot({ path: path.join(OUT, `tracks-rows-${width}-${theme}.png`) });
          await tracks.getByRole("button", { name: "Add column" }).scrollIntoViewIfNeeded();
          await tracks.getByRole("heading", { name: "Column sizes" }).scrollIntoViewIfNeeded();
          if (OUT) await page.screenshot({ path: path.join(OUT, `tracks-columns-${width}-${theme}.png`) });
          // A finger on the plus of the canvas adds a column.
          if (touch) {
            await page.keyboard.press("Escape");
            await page.getByTestId("canvas-track-add-column").tap();
            await storedWhen(page, projectIdOf(page), (_, document) => layoutOf(document).columns === 4, `a fourth column by a tap at ${width}`);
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
});
