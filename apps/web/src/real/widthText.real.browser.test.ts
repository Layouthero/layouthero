/**
 * @vitest-environment node
 *
 * layout.width-text.1: a text size is set for a width range in the inspector. The canvas draws it at a width of that
 * range and not at another, one undo takes it back, it is there after a reload, and the exported page has it.
 * In the built app, with the engine, a real mouse and keyboard.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, coloursAt, cutOffByNextPage, importFile, pack, projectIdOf, saved, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { exportedPage } from "../test/textWalk.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
const PHONE = { range_ids: [parseId("phone")], set: { text: { font_size: 16 } } };

async function design(ranged: boolean): Promise<Buffer> {
  const layers: Node[] = [
    // It fills the width, so that it takes the width of a preview and a page exports its values per width.
    layer("frame", "Home", [0, 0, 900, 300], { rgb: [255, 255, 255], size_mode: ["fill", "fixed"] }),
    layer("text", "Title", [20, 40, 350, 120], { inside: "Home", rgb: [0, 0, 0], ...words("MMMM", 48), ...(ranged ? { width_overrides: [PHONE] } : {}) }),
  ];
  const document = documentOf("Widths", [layers]);
  document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 }];
  return pack(document);
}

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${app.engine}-width-text-${name}.png`) });
};

/** How far the black letters of the title reach to the right of where they begin, in document px. */
async function inkWidth(page: Page): Promise<number> {
  const points: Array<[number, number]> = [];
  for (let y = 41; y < 120; y += 1) for (let x = 20; x < 300; x += 1) points.push([x, y]);
  const colours = await coloursAt(page, points);
  const dark = points.filter((_, index) => colours[index]!.every((value) => value < 128));
  return dark.length === 0 ? 0 : Math.max(...dark.map(([x]) => x)) - 20;
}
/** Choosing a range shows its preview; the canvas itself is read after going back. */
const toCanvas = async (page: Page) => {
  const back = page.getByRole("button", { name: "Back to canvas" });
  if (await back.isVisible()) await back.click();
};
const drawnSmall = (page: Page, what: string) => until(() => inkWidth(page), (width) => width > 20 && width < 90, what);
const drawnBase = (page: Page, what: string) => until(() => inkWidth(page), (width) => width > 130, what);

const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");
const title = (nodes: StoredNode[]) => nodes.find((node) => node.name === "Title")! as StoredNode & { text: { font_size: number }; width_overrides?: unknown };
const editing = (page: Page, range: string) => inspector(page).getByRole("combobox", { name: "Editing", exact: true }).selectOption(range);
const enter = async (page: Page, label: string, value: string) => {
  const field = inspector(page).getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press("Enter");
};
const press = async (page: Page, keys: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(keys);
};
/** The size of the title on the exported page, in a window of the frame's width: a page picks its range by the window. */
const exportedSize = (page: Page, id: string, width: number) =>
  exportedPage(app, page, id, { width, height: 700 }, (site) => site.getByText("MMMM").evaluate((element) => getComputedStyle(element).fontSize));

/** The preview widths of the canvas: "Frames" draws every frame in its own size, a number draws the filling ones that wide. */
const previewAt = (page: Page, name: "Frames" | "390") => page.getByRole("group", { name: /width/i }).getByRole("button", { name, exact: true }).click();

describe("a text size per width", () => {
  it("shows in H the height at the width of the range while its preview is open", T, () =>
    inContext({ viewport: { width: 1440, height: 900 } }, async (page) => {
      const document = documentOf("Widths", [[
        layer("frame", "Home", [0, 0, 900, 300], { rgb: [255, 255, 255], size_mode: ["fill", "fixed"] }),
        layer("text", "Title", [20, 40, 350, 58], { inside: "Home", rgb: [0, 0, 0], size_mode: ["fixed", "hug"], ...words("MMMM", 48) }),
      ]]);
      document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 }];
      const id = await importFile(page, app.base, await pack(document));
      const height = () => inspector(page).locator("[data-geometry-field=height]").inputValue().then(Number);
      await select(page, "Title");
      await until(height, (value) => value > 50, "the height of 48 px text");
      await editing(page, "phone");
      await enter(page, "Font size", "24");
      await storedWhen(page, id, (all) => title(all).width_overrides !== undefined, "the value of the range");
      await until(height, (value) => value > 20 && value < 35, "the height of 24 px text");
      await shot(page, "height-in-range");
      expect(title((await storedProject(page, id)).document.manifest.pages.flatMap((item) => item.nodes) as StoredNode[])).toMatchObject({ geometry: { height: 58 } });
      await toCanvas(page);
      await until(height, (value) => value > 50, "back on the canvas");
    }));

  it("is set for the range, drawn at that width only, undone in one step, kept and exported", T, () =>
    inContext({ viewport: { width: 1440, height: 900 } }, async (page) => {
      const id = await importFile(page, app.base, await design(false));
      const stored = async () => title((await storedProject(page, id)).document.manifest.pages.flatMap((item) => item.nodes) as StoredNode[]);
      await drawnBase(page, "the base size");

      await select(page, "Title");
      await editing(page, "phone");
      await enter(page, "Font size", "16");
      await storedWhen(page, id, (all) => title(all).width_overrides !== undefined, "the value of the range");
      expect((await stored()).width_overrides).toEqual([PHONE]);
      expect((await stored()).text.font_size).toBe(48);
      await shot(page, "preview-of-range");
      await toCanvas(page);
      await drawnBase(page, "the frame is 900 px wide: outside the range");
      await shot(page, "frames");
      await previewAt(page, "390");
      await drawnSmall(page, "the size of the range at 390 px");
      await shot(page, "at-390");

      await press(page, "ControlOrMeta+z");
      await storedWhen(page, id, (all) => title(all).width_overrides === undefined, "one undo");
      await drawnBase(page, "undone");
      await press(page, "ControlOrMeta+Shift+z");
      await storedWhen(page, id, (all) => title(all).width_overrides !== undefined, "redone");
      await drawnSmall(page, "redone");

      await page.waitForTimeout(700); // an edit is saved after 500 ms of rest
      await saved(page);
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await previewAt(page, "390");
      await drawnSmall(page, "after a reload");
      await previewAt(page, "Frames");
      await drawnBase(page, "and in the frame as drawn");
      expect((await stored()).width_overrides).toEqual([PHONE]);

      expect(await exportedSize(page, id, 390)).toBe("16px");
      expect(await exportedSize(page, id, 900)).toBe("48px");
    }));

  it("shows the range and its size at 1440 and 390 px, English light and Polish dark", T, async () => {
    for (const [width, height, colorScheme, locale] of [[1440, 900, "light", "en"], [1440, 900, "dark", "pl"], [390, 844, "light", "en"], [390, 844, "dark", "pl"]] as const) {
      const phone = width < 1000;
      await inContext({ viewport: { width, height }, colorScheme, ...(phone && app.engine !== "firefox" ? { hasTouch: true } : {}) }, async (page) => {
        await page.goto(`${app.base}/projects`);
        await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await design(true) });
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        const id = projectIdOf(page);
        await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.goto(`${app.base}/p/${id}/design`);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
        await page.getByRole("tree").getByRole("treeitem", { name: /^Title,/ }).click();
        if (phone) {
          await page.keyboard.press("Escape");
          await page.locator(".lh-design-panel-controls button").nth(2).click();
        }
        const panel = phone ? page.getByRole("dialog") : inspector(page);
        await panel.getByRole("combobox", { name: locale === "pl" ? "Edytujesz" : "Editing", exact: true }).selectOption("phone");
        const size = panel.getByLabel(locale === "pl" ? "Rozmiar tekstu" : "Font size", { exact: true });
        expect(await size.inputValue()).toBe("16");
        await size.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        await shot(page, `inspector-${width}-${locale}-${colorScheme}`);
        if (phone) {
          await page.keyboard.press("Escape");
          await page.waitForTimeout(500);
          await shot(page, `canvas-${width}-${locale}-${colorScheme}`);
        }
      });
    }
  });
});
