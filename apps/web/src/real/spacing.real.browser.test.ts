/**
 * @vitest-environment node
 *
 * V5-F08, 0.4.7, equal spacing, in the built app: twelve scattered cards are tidied and their stored positions are
 * compared with the expected table; one row gets a spacing and is packed; the cards are aligned to one of them; a
 * moved layer takes the distance its neighbors have. Then the controls at 1440, 1100 and 390 px, light and dark.
 * The second test group works the handles on the canvas, a double click on a side, the two commands and the handle
 * that makes a grid.
 * `V5F08_WRITE=1` keeps the recording and the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, select, startRealApp, storedWhen, tempDir, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

const OUT = process.env.V5F08_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F08") : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** Where the twelve cards are thrown, row by row. */
const SCATTERED: Array<[number, number]> = [
  [100, 100], [330, 112], [585, 94], [820, 108],
  [112, 262], [322, 250], [570, 274], [838, 258],
  [96, 430], [344, 418], [580, 412], [826, 436],
];
/**
 * Worked out by hand: four columns from 96, each 200 wide, 26 apart (the median of 10, 26 and 35); three rows from
 * 94, each 120 high, 18 apart.
 */
const TIDY: Array<[number, number]> = [94, 232, 370].flatMap((y) => [96, 322, 548, 774].map((x): [number, number] => [x, y]));
const names = SCATTERED.map((_, index) => `card-${String(index + 1).padStart(2, "0")}`);

const box = (name: string, x: number, y: number, width: number, height: number, tone: number, over: Partial<Node> = {}): Node =>
  boxNode(name, null, [], { kind: "rect", geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: 40 + tone, g: 90, b: 200 - tone, a: 255 }, ...over });

async function project(id: string, over: (index: number) => Partial<Node> = () => ({})): Promise<Buffer> {
  const nodes = [
    ...SCATTERED.map(([x, y], index) => box(names[index]!, x, y, 200, 120, index * 12, over(index))),
    // Three small ones below, two of them 50 apart.
    box("chip-a", 100, 700, 200, 60, 0),
    box("chip-b", 350, 700, 200, 60, 60),
    box("chip-c", 900, 700, 200, 60, 120),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = nodes.map((node) => node.id);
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

const places = (document: StoredDocument, which: readonly string[] = names) =>
  which.map((name) => {
    const { geometry } = nodesOf(document).find((node) => node.name === name) as unknown as { geometry: { x: number; y: number } };
    return [geometry.x, geometry.y];
  });
const inspectorOf = (page: Page) => page.locator(".lh-inspector").first();
const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first().waitFor();

describe("the card: equal spacing", () => {
  it("tidies twelve cards, spaces and packs a row, aligns to one card and takes an equal distance", { timeout: 600_000 }, async () => {
    const video = OUT ? tempDir("v5f08-video") : null;
    const context = await app.context(video ? { recordVideo: { dir: video, size: { width: 1440, height: 1000 } } } : {});
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("spacing"));
      const inspector = inspectorOf(page);
      const is = (what: string, expected: Array<[number, number]>, which: readonly string[] = names) =>
        storedWhen(page, id, (_, document) => JSON.stringify(places(document, which)) === JSON.stringify(expected), what);

      await select(page, ...names);
      await inspector.getByRole("button", { name: "Tidy up", exact: true }).click();
      await is("tidied as the table says", TIDY);
      await said(page, "Tidied up. Rows: 3, columns: 4.");
      if (OUT) await page.screenshot({ path: path.join(OUT, `equal-spacing-tidied-${app.engine}.png`) });
      // One step back and forth; a tidy grid does not move.
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("as thrown", SCATTERED);
      await page.getByRole("button", { name: "Redo", exact: true }).click();
      await is("tidy again", TIDY);
      await canvasOf(page).focus();
      await page.keyboard.press("Alt+Shift+T");
      await said(page, "Layers moved: 0.");
      await is("unmoved", TIDY);

      // One row: its gap is shown, set, and taken away.
      const row = names.slice(0, 4);
      await select(page, ...row);
      const spacing = inspector.getByRole("spinbutton", { name: "Spacing" });
      expect(await spacing.inputValue()).toBe("26");
      await spacing.fill("40");
      await spacing.press("Enter");
      await is("40 apart", [[96, 94], [336, 94], [576, 94], [816, 94]], row);
      await inspector.getByRole("button", { name: "Pack", exact: true }).click();
      await is("packed", [[96, 94], [296, 94], [496, 94], [696, 94]], row);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("the grid again", TIDY);

      // Aligned to the sixth card, which stays.
      await select(page, ...names.slice(0, 8));
      await inspector.getByLabel("Align to", { exact: true }).selectOption({ label: "card-06" });
      await page.getByTestId("canvas-align-to").waitFor();
      await inspector.getByRole("button", { name: "Align left", exact: true }).click();
      await is("in one column with card-06", TIDY.slice(0, 8).map(([, y]): [number, number] => [322, y]), names.slice(0, 8));
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("the grid once more", TIDY);

      // Dragged near the place where its distance is that of the other two, a layer lands on it.
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      const grab = await pointAt(page, 1000, 730);
      const near = await pointAt(page, 702, 730);
      await page.mouse.move(...grab);
      await page.mouse.down();
      await page.mouse.move(...near, { steps: 8 });
      await expect.poll(() => page.locator('[data-measure-value="50"]').count()).toBe(2);
      if (OUT) await page.screenshot({ path: path.join(OUT, `equal-spacing-equal-${app.engine}.png`) });
      await page.mouse.up();
      await is("50 after chip-b", [[600, 700]], ["chip-c"]);
      expect(await page.locator("[data-measure-value]").count()).toBe(0);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
      if (video) {
        const [recorded] = fs.readdirSync(video);
        if (recorded) fs.copyFileSync(path.join(video, recorded), path.join(OUT!, `equal-spacing-twelve-cards-${app.engine}.webm`));
      }
    }
  });

  it("leaves a locked card where it is, and says so", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("locked"));
      await select(page, ...names);
      // A locked layer cannot be picked, so it is locked after the cards are.
      await page.getByTestId("layer-lock-card-06").click();
      await inspectorOf(page).getByRole("button", { name: "Tidy up", exact: true }).click();
      await said(page, "Locked layers that stayed: 1.");
      await storedWhen(page, id, (_, document) => JSON.stringify(places(document, ["card-01", "card-06"])) === JSON.stringify([[96, 94], [322, 250]]), "card-06 as before");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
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
          // On a phone the list of projects has no side bar for importFile to wait for.
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await project(`view-${width}-${theme}`) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          // All layers, then one row of the twelve: the spacing field is there for a row only.
          for (const which of ["all", "row"] as const) {
            if (which === "all") {
              await canvasOf(page).focus();
              await page.keyboard.press("ControlOrMeta+a");
            } else {
              await canvasOf(page).focus();
              await page.keyboard.press("Escape");
              if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
              await select(page, "chip-a", "chip-b", "chip-c");
              if (phone) await page.keyboard.press("Escape");
            }
            if (phone) await page.locator(".lh-design-panel-controls button").nth(2).click();
            const panel = phone ? page.getByRole("dialog") : inspectorOf(page);
            const tools = panel.locator(".lh-arrange-tools");
            await tools.getByRole("button", { name: "Tidy up", exact: true }).scrollIntoViewIfNeeded();
            const rects = await tools.locator(":is(input, select, button):visible").evaluateAll((elements) =>
              elements.map((element) => {
                const rect = element.getBoundingClientRect();
                return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: rect.left, right: rect.right, height: rect.height };
              }),
            );
            expect(rects.length, `${width} ${theme} ${which}`).toBe(which === "all" ? 2 : 4);
            for (const rect of rects) {
              if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme} ${which}: ${rect.name} is off the screen`);
              if (touch && rect.height < 43.5) problems.push(`${width} ${theme} ${which}: ${rect.name} is ${rect.height} px high`);
            }
            if (OUT) await page.screenshot({ path: path.join(OUT, `equal-spacing-${which}-${width}-${theme}.png`) });
            if (phone) await page.keyboard.press("Escape");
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

/** A free layer, or a layer in a frame, by its place there. */
const at = (name: string, parent: string | null, x: number, y: number, width: number, height: number, tone: number): Node =>
  boxNode(name, parent, [], { kind: "rect", geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: 40 + tone, g: 90, b: 200 - tone, a: 255 } });
const pale = (name: string, children: string[], x: number, y: number, width: number, height: number, over: Partial<Node> = {}): Node =>
  boxNode(name, null, children, { geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 }, ...over });

/** An auto layout whose gap comes from a token, three even layers, a frame with room around its layer, and one card. */
async function handled(id: string): Promise<Buffer> {
  const nodes = [
    pale("bar", ["one", "two", "three"], 100, 80, 440, 180, {
      layout: { kind: "row", gap: 20, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" },
      token_bindings: { gap: parseId("space-m") },
    }),
    at("one", "bar", 20, 20, 80, 80, 0),
    at("two", "bar", 120, 20, 80, 80, 60),
    at("three", "bar", 220, 20, 80, 80, 120),
    at("even-a", null, 100, 300, 100, 80, 0),
    at("even-b", null, 240, 300, 100, 80, 60),
    at("even-c", null, 380, 300, 100, 80, 120),
    pale("loose", ["inner"], 640, 80, 300, 200),
    at("inner", "loose", 40, 40, 100, 60, 90),
    at("seed", null, 100, 440, 100, 60, 30),
  ];
  const document = boxDocument(nodes);
  document.tokens = [{ id: parseId("space-m"), name: "space.m", kind: { kind: "spacing" }, value: 24, alias: null }] as unknown as typeof document.tokens;
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  return pack(document);
}

const spaceHandle = (page: Page, key: string) => page.locator(`[data-space-handle="${key}"]`);
/** The handles of spacing and of size that are drawn, and those of them that another thing covers in the middle. */
const coveredHandles = (page: Page) =>
  page.locator("[data-space-handle], [data-handle]").evaluateAll((elements) => {
    const name = (element: Element) => element.getAttribute("data-space-handle") ?? element.getAttribute("data-handle") ?? "";
    const covered = elements.flatMap((element) => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return top === element ? [] : [`${name(element)} under ${top?.getAttribute("class") ?? "nothing"}`];
    });
    return { drawn: elements.map(name), covered };
  });
/** The handles that the size of the selection is drawn over. */
const underTheSize = (page: Page) =>
  page.getByTestId("selection-chip").first().evaluate((chip) => {
    const size = chip.getBoundingClientRect();
    return [...document.querySelectorAll("[data-space-handle]")].flatMap((element) => {
      const rect = element.getBoundingClientRect();
      const meet = rect.left < size.right && rect.right > size.left && rect.top < size.bottom && rect.bottom > size.top;
      return meet ? [element.getAttribute("data-space-handle")] : [];
    });
  });
/** Screen px for one px of the design. */
const scaleOf = async (page: Page) => ((await pointAt(page, 1000, 0))[0] - (await pointAt(page, 0, 0))[0]) / 1000;
const middleOf = async (page: Page, key: string): Promise<[number, number]> => {
  const box = (await spaceHandle(page, key).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};
/** Presses a handle and moves it by so many px of the design; the button stays down. */
async function hold(page: Page, key: string, dx: number, dy: number): Promise<void> {
  const [x, y] = await middleOf(page, key);
  const scale = await scaleOf(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx * scale, y + dy * scale, { steps: 8 });
}
/** A double click just outside the right side of a box that ends at this point. */
async function doubleBeside(page: Page, x: number, y: number): Promise<void> {
  const [sx, sy] = await pointAt(page, x, y);
  await page.mouse.dblclick(sx + 3, sy);
}
const run = async (page: Page, command: string) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search commands").first().fill(command);
  await page.keyboard.press("Enter");
};
/** Within what one screen px is worth at the zoom of the walk. */
const about = (value: number | undefined, expected: number) => value !== undefined && Math.abs(value - expected) <= 2.5;

describe("handles and fitting", () => {
  it("changes gap and padding on the canvas, fits and fills by a double click, and makes a grid", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await handled("handles"));
      const shot = async (name: string) => void (OUT && (await page.screenshot({ path: path.join(OUT, `spacing-${name}-${app.engine}.png`) })));
      const nodeNamed = (document: StoredDocument, name: string) => nodesOf(document).find((node) => node.name === name) as unknown as {
        geometry: { x: number; y: number; width: number; height: number };
        layout: { gap: number; padding: Record<string, number> };
        token_bindings?: Record<string, unknown>;
      };
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      const bound = (document: StoredDocument) => Boolean(nodeNamed(document, "bar").token_bindings?.gap);
      const undo = () => page.getByRole("button", { name: "Undo", exact: true }).click();

      // The gap, from the 24 of the token that is drawn: 10 px of drag on the first handle are 20 px of gap.
      await select(page, "bar");
      await spaceHandle(page, "gap-0-0").waitFor();
      await shot("handles-layout");
      await hold(page, "gap-0-0", 10, 0);
      await page.getByTestId("canvas-space-chip").waitFor();
      await shot("handles-gap-drag");
      await page.mouse.up();
      await said(page, "Unlinked from the token.");
      await is("gap 44, no token", (document) => about(nodeNamed(document, "bar").layout.gap, 44) && !bound(document));
      await undo();
      await is("the token again", (document) => nodeNamed(document, "bar").layout.gap === 20 && bound(document));

      // A click on a handle takes a typed number.
      await spaceHandle(page, "gap-0-0").click();
      const field = page.getByRole("textbox", { name: "Gap", exact: true });
      await field.fill("16");
      await field.press("Enter");
      await is("16 typed", (document) => nodeNamed(document, "bar").layout.gap === 16 && !bound(document));
      // Escape during a drag leaves nothing.
      await hold(page, "gap-0-0", 30, 0);
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await said(page, "Drag cancelled. Nothing changed.");
      await is("still 16", (document) => nodeNamed(document, "bar").layout.gap === 16);
      await hold(page, "top", 0, 10);
      await page.mouse.up();
      await is("top padding 30", (document) => about(nodeNamed(document, "bar").layout.padding.top, 30) && nodeNamed(document, "bar").layout.padding.bottom === 20);

      // Three even layers: one handle changes both gaps, and a layer dragged onto another changes places with it.
      const even = ["even-a", "even-b", "even-c"];
      const xs = (document: StoredDocument) => even.map((name) => nodeNamed(document, name).geometry.x);
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      await select(page, ...even);
      await spaceHandle(page, "between-x-0").waitFor();
      await shot("handles-even");
      await hold(page, "between-x-0", 10, 0);
      await page.mouse.up();
      await is("60 apart", (document) => xs(document).every((x, index) => about(x, [100, 260, 420][index]!)));
      await undo();
      await is("40 apart", (document) => xs(document).join() === "100,240,380");
      // The pointer left the canvas for Undo: no dot lies on a layer until it points at one.
      expect(await page.locator('[data-space-handle^="swap-"]').count()).toBe(0);
      await page.mouse.move(...(await pointAt(page, 150, 340)));
      await hold(page, "swap-even-a", 280, 0);
      await page.mouse.up();
      await said(page, "The two layers changed places.");
      await is("first and last traded", (document) => xs(document).join() === "380,240,100");
      await undo();

      // A double click beside the side of a layer fills its parent along that side; of a frame, fits its layers.
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      await select(page, "inner");
      await doubleBeside(page, 780, 150);
      await said(page, "Fills its parent.");
      await is("as wide as the frame", (document) => {
        const { geometry } = nodeNamed(document, "inner");
        return geometry.x === 0 && geometry.width === 300 && geometry.height === 60;
      });
      await undo();
      await select(page, "loose");
      await doubleBeside(page, 940, 220);
      await said(page, "Fitted to the content.");
      await is("as wide as its layer", (document) => {
        const { geometry } = nodeNamed(document, "loose");
        return geometry.x === 680 && geometry.width === 100 && geometry.height === 200 && nodeNamed(document, "inner").geometry.x === 0;
      });
      await undo();
      await run(page, "Fit content");
      await is("closed around its layer", (document) => {
        const { x, y, width, height } = nodeNamed(document, "loose").geometry;
        return x === 680 && y === 120 && width === 100 && height === 60;
      });
      await undo();

      // The handle beside the corner repeats a layer into two columns and two rows.
      const seeds = (document: StoredDocument) =>
        nodesOf(document)
          .filter((node) => node.name.startsWith("seed"))
          .map((node) => {
            const { geometry } = node as unknown as { geometry: { x: number; y: number } };
            return `${geometry.x},${geometry.y}`;
          })
          .sort();
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      await select(page, "seed");
      await spaceHandle(page, "repeat").waitFor();
      await hold(page, "repeat", 116, 76);
      await expect.poll(() => page.getByTestId("canvas-space-chip").textContent()).toBe("2 × 2");
      await shot("grid-drag");
      await page.mouse.up();
      await said(page, "Copies made: 3.");
      await is("four cards", (document) => JSON.stringify(seeds(document)) === JSON.stringify(["100,440", "100,516", "216,440", "216,516"]));
      await undo();
      await is("one card", (document) => seeds(document).length === 1);
      // The same without a drag, in the panel.
      await select(page, "seed");
      const panel = inspectorOf(page);
      await panel.locator('[data-section="repeat"] > summary').click();
      await panel.getByRole("spinbutton", { name: "Columns" }).fill("3");
      await panel.getByRole("button", { name: "Make copies" }).click();
      await said(page, "Copies made: 2.");
      await is("three in a row", (document) => JSON.stringify(seeds(document)) === JSON.stringify(["100,440", "216,440", "332,440"]));
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("takes the outline, the size and W along while a gap or a padding of a layout that hugs is dragged", { timeout: 120_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      // The row hugs its three cards, and the frame around it hugs the row: 3 × 80 + 2 × 20 + 40 = 320, and 40 more.
      const row = { kind: "row", gap: 20, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" } as const;
      const nodes = [
        pale("outer", ["bar"], 100, 80, 360, 160, { layout: { ...row }, size_mode: ["hug", "hug"] }),
        { ...pale("bar", ["one", "two", "three"], 20, 20, 320, 120, { layout: { ...row }, size_mode: ["hug", "hug"] }), parent_id: parseId("outer") },
        at("one", "bar", 20, 20, 80, 80, 0),
        at("two", "bar", 120, 20, 80, 80, 60),
        at("three", "bar", 220, 20, 80, 80, 120),
      ];
      const document = boxDocument(nodes);
      document.manifest.document_id = parseId("doc-hugs");
      document.manifest.project_id = parseId("proj-hugs");
      document.manifest.pages[0]!.ordered_root_ids = [parseId("outer")];
      const id = await importFile(page, app.base, await pack(document));
      const bounds = async (name: string) => (await page.locator(`[data-selection-id="${name}"][data-selection-bounds].lh-canvas-selection`).getAttribute("data-selection-bounds"))!.split(",").map(Number) as [number, number, number, number];
      const chip = page.getByTestId("selection-chip");
      const field = (which: "width" | "height") => inspectorOf(page).locator(`[data-geometry-field="${which}"]`).first();

      await select(page, "bar");
      await spaceHandle(page, "gap-0-0").waitFor();
      expect(await bounds("bar")).toEqual([120, 100, 320, 120]);
      await hold(page, "gap-0-0", 10, 0);
      const gap = Number(await page.getByTestId("canvas-space-chip").textContent());
      expect(gap).toBeGreaterThan(36);
      expect(Number.isInteger(gap)).toBe(true);
      await expect.poll(() => bounds("bar")).toEqual([120, 100, 280 + 2 * gap, 120]);
      expect(await chip.textContent()).toBe(`${280 + 2 * gap} × 120`);
      const inPanel = (name: string) => inspectorOf(page).getByLabel(name, { exact: true }).first();
      await expect.poll(() => inPanel("Gap").inputValue()).toBe(String(gap));
      await expect.poll(() => field("width").inputValue()).toBe(String(280 + 2 * gap));
      if (OUT) await page.screenshot({ path: path.join(OUT, `spacing-hug-gap-${app.engine}.png`) });
      // Escape: everything is as it was.
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await expect.poll(() => bounds("bar")).toEqual([120, 100, 320, 120]);
      await expect.poll(() => field("width").inputValue()).toBe("320");
      expect(await inPanel("Gap").inputValue()).toBe("20");

      await hold(page, "bottom", 0, -10);
      const padding = Number(await page.getByTestId("canvas-space-chip").textContent());
      expect(padding).toBeGreaterThan(26);
      await expect.poll(() => bounds("bar")).toEqual([120, 100, 320, 100 + padding]);
      await expect.poll(() => field("height").inputValue()).toBe(String(100 + padding));
      await expect.poll(() => inPanel("Padding bottom").inputValue()).toBe(String(padding));
      await page.mouse.up();
      await storedWhen(page, id, (_, stored) => (nodesOf(stored).find((node) => node.name === "bar") as unknown as { layout: { padding: { bottom: number } } }).layout.padding.bottom === padding, "the padding is stored");
      await expect.poll(() => bounds("bar")).toEqual([120, 100, 320, 100 + padding]);

      // The same from the panel: while the arrow key is held, the gap is only in the picture.
      await inPanel("Gap").focus();
      for (let press = 0; press < 4; press += 1) await page.keyboard.down("ArrowUp");
      await expect.poll(() => bounds("bar")).toEqual([120, 100, 328, 100 + padding]);
      await expect.poll(() => field("width").inputValue()).toBe("328");
      await page.keyboard.up("ArrowUp");
      await storedWhen(page, id, (_, stored) => (nodesOf(stored).find((node) => node.name === "bar") as unknown as { layout: { gap: number } }).layout.gap === 24, "the gap is stored");
      expect(await bounds("bar")).toEqual([120, 100, 328, 100 + padding]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("does not draw the size of a selection over a handle where nothing beside it is free", { timeout: 600_000 }, async () => {
    const cards = [96, 322, 548].flatMap((x, column) => [94, 232].map((y, row) => at(`tile-${row}-${column}`, null, x, y, 200, 120, column * 40 + row * 20)));
    const nodes = [...cards, at("low", null, 100, 700, 200, 60, 60), pale("wall", [], 900, 60, 260, 700)];
    const document = boxDocument(nodes);
    document.manifest.document_id = parseId("doc-chip");
    document.manifest.project_id = parseId("proj-chip");
    document.manifest.pages[0]!.ordered_root_ids = nodes.map((node) => node.id);
    const context = await app.context({ viewport: { width: 1024, height: 900 } });
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      // At this width the list of projects has no side bar for importFile to wait for.
      await page.goto(`${app.base}/projects`);
      await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await pack(document) });
      await page.waitForURL(/\/p\/[^/]+\/design\//);
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+1");
      await select(page, "tile-0-0", "tile-0-1", "tile-0-2");
      // The dot of a layer is there while the pointer is on it.
      await page.mouse.move(...(await pointAt(page, 422, 154)));
      await spaceHandle(page, "swap-tile-0-1").waitFor();
      await expect.poll(() => underTheSize(page)).toEqual([]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows handles and fit controls at 1440, 1100 and 390 px, light and dark", { timeout: 600_000 }, async () => {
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
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await handled(`fit-${width}-${theme}`) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "loose");
          if (phone) {
            await page.keyboard.press("Escape");
            // A finger draws no handle on the canvas: the numbers are in the panel.
            if (touch) {
              expect(await page.locator("[data-space-handle]:visible").count()).toBe(0);
              // The same for the gap and the padding of an auto layout.
              await page.locator(".lh-design-panel-controls button").nth(0).click();
              await select(page, "bar");
              await page.keyboard.press("Escape");
              expect(await page.locator("[data-space-handle]:visible").count(), `${width} ${theme}`).toBe(0);
              await page.locator(".lh-design-panel-controls button").nth(0).click();
              await select(page, "loose");
              await page.keyboard.press("Escape");
            }
            await page.locator(".lh-design-panel-controls button").nth(2).click();
          }
          const panel = phone ? page.getByRole("dialog") : inspectorOf(page);
          await panel.locator('[data-section="repeat"] > summary').click();
          await panel.getByRole("button", { name: "Make copies" }).scrollIntoViewIfNeeded();
          const rects = await panel.locator(":is(.lh-inspector-fit, .lh-repeat) :is(input, button):visible").evaluateAll((elements) =>
            elements.map((element) => {
              const rect = element.getBoundingClientRect();
              return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: rect.left, right: rect.right, height: rect.height };
            }),
          );
          // Fit content of this frame, the three numbers and the button of a grid.
          expect(rects.length, `${width} ${theme}`).toBe(5);
          for (const rect of rects) {
            if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme}: ${rect.name} is off the screen`);
            if (touch && rect.height < 43.5) problems.push(`${width} ${theme}: ${rect.name} is ${rect.height} px high`);
          }
          if (OUT) await page.screenshot({ path: path.join(OUT, `spacing-fit-${width}-${theme}.png`) });
          if (!phone) {
            await select(page, "bar");
            await spaceHandle(page, "gap-0-0").waitFor();
            if (OUT) await page.screenshot({ path: path.join(OUT, `spacing-handles-${width}-${theme}.png`) });
            // Where handles of spacing and of size are drawn together, each takes the press in its own middle.
            for (const [which, one] of [["bar", "gap-0-0"], ["seed", "repeat"]] as const) {
              await select(page, which);
              await spaceHandle(page, one).waitFor();
              const { drawn, covered } = await coveredHandles(page);
              expect(drawn, `${width} ${theme} ${which}`).toContain(one);
              expect(drawn.length, `${width} ${theme} ${which}`).toBeGreaterThan(1);
              expect(covered, `${width} ${theme} ${which}`).toEqual([]);
            }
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
