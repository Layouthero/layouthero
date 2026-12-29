/**
 * @vitest-environment node
 *
 * What the editor says about a step, in the built app: it goes when the step is undone. Also the small popups of the
 * layer list, pressed on their words, where the tab of Chromium ended.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { fromPalette } from "../test/designBarPage.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, layerNames, pack, select, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const page1 = () => [
  layer("frame", "Card", [0, 0, 200, 200], { rgb: [230, 240, 250] }),
  layer("text", "Badge", [10, 10, 80, 20], { inside: "Card", rgb: [20, 20, 20], locked: true, ...words("Badge") }),
  layer("rect", "Sun", [300, 0, 80, 80], { rgb: [240, 200, 40] }),
  layer("ellipse", "Moon", [320, 20, 80, 80], { rgb: [40, 60, 90] }),
];

async function inEditor(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("crash", () => void problems.push("the tab ended"));
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await importFile(page, app.base, await pack(documentOf("Said", [page1(), [layer("rect", "Idea", [0, 0, 60, 60], { rgb: [9, 9, 9] })]])));
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw problems.includes("the tab ended") ? new Error(problems.join("; ")) : await withScreen(page, error);
  } finally {
    await context.close();
  }
}
const line = (page: Page) => page.locator(".lh-statusbar-hint").allTextContents().then((all) => all.join());
const says = (page: Page, text: string) => until(() => line(page), (now) => now === text, `the status bar says “${text}”`);
const press = async (page: Page, combo: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(combo);
};
const T = { timeout: 120_000 };

describe("what the editor says", () => {
  it("goes when the step is undone, for the canvas, the layer list and a mask", T, () =>
    inEditor(async (page) => {
      await select(page, "Sun");
      await press(page, "Delete");
      await says(page, "Layers deleted: 1.");
      await press(page, "ControlOrMeta+z");
      await until(() => layerNames(page), (names) => names.includes("Sun"), "the layer is back");
      await says(page, "");
      expect(await page.locator(".lh-canvas-status").textContent()).toBe("");
      // Also what the layer list says itself.
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Sun,/ }).click();
      await page.keyboard.press("Delete");
      await until(() => layerNames(page), (names) => !names.includes("Sun"), "the layer is gone");
      expect(await page.locator(".lh-layer-status").allTextContents()).toEqual(["Deleted 1 layer."]);
      await press(page, "ControlOrMeta+z");
      await until(() => layerNames(page), (names) => names.includes("Sun"), "the layer is back again");
      expect(await page.locator(".lh-layer-status").allTextContents()).toEqual([""]);

      // The inspector, after layers were aligned in it.
      const said = page.locator(".lh-inspector-status");
      await select(page, "Sun", "Moon");
      await page.getByRole("button", { name: /^Align left/ }).first().click();
      await said.first().waitFor();
      await press(page, "ControlOrMeta+z");
      await until(() => said.count(), (count) => count === 0, "the inspector says nothing about the undone step");

      await select(page, "Sun", "Moon");
      await fromPalette(page, /^Mask from selection/);
      await page.getByText("Mask created.", { exact: true }).waitFor();
      await press(page, "ControlOrMeta+z");
      await page.getByText(/^Undone\./).first().waitFor();
      expect(await page.getByText("Mask created.", { exact: true }).count()).toBe(0);
    }));

  it("names the locked layer inside a chosen frame, a new export area and a new auto layout", T, () =>
    inEditor(async (page) => {
      await select(page, "Card", "Moon");
      await press(page, "Delete");
      await says(page, "“Badge” is locked, so nothing was changed. Unlock it first.");
      expect(await layerNames(page)).toContain("Moon");
      await select(page, "Sun", "Moon");
      await fromPalette(page, /^Add auto layout/);
      await until(() => line(page), (now) => /^Put 2 layers into the frame “.+” and added auto layout\.$/.test(now), "the auto layout is named");
      await press(page, "ControlOrMeta+z");
      await select(page, "Sun");
      await fromPalette(page, /^Area from selection/);
      await until(() => line(page), (now) => /^Added .+: 80 × 80 at 300, 0\.$/.test(now), "the area is named");
    }));

  it("does not call a page wrong that was deleted a moment ago, when the browser goes back to it", T, () =>
    inEditor(async (page) => {
      const bar = page.getByLabel("Project pages");
      await bar.getByRole("button", { name: "Page 2", exact: true }).first().click();
      await until(() => layerNames(page), (names) => names.join() === "Idea", "page two is open");
      const button = page.getByRole("button", { name: "Delete page", exact: true }).first();
      if (await button.isVisible()) await button.click();
      else {
        await page.getByRole("button", { name: "Active page actions" }).first().click();
        await page.getByRole("menuitem", { name: "Delete page", exact: true }).click();
      }
      await until(() => layerNames(page), (names) => names.includes("Card"), "page one is open");
      await page.getByText("Deleted page Page 2.", { exact: true }).first().waitFor();
      expect(await page.getByText("Deleted page Page 2.", { exact: true }).count()).toBe(1);
      // Safari's engine goes back too far while the address is still being written.
      await until(async () => page.url(), (url) => url.endsWith("/design/page-1"), "the address of page one");
      await page.waitForTimeout(300);
      await page.goBack();
      await page.waitForTimeout(500);
      expect(await layerNames(page)).toContain("Card");
      // The address of the first page, or the one that means it.
      expect(page.url()).toMatch(/\/design\/(page-1|overview)$/);
      expect(await page.getByText("This page is not in the project", { exact: false }).count()).toBe(0);
    }));
});

describe("the small popups of the layer list", () => {
  it("work when their words and their empty edge are pressed", T, () =>
    inEditor(async (page) => {
      const kinds = page.locator(".lh-layer-kinds");
      await kinds.locator("summary").click();
      await kinds.getByText("Texts", { exact: true }).click();
      await page.getByText("Texts · 1 of 4").waitFor();
      expect(await kinds.evaluate((node: HTMLDetailsElement) => node.open)).toBe(true);
      const list = (await kinds.locator("fieldset").boundingBox())!;
      await page.mouse.click(list.x + 3, list.y + list.height / 2);
      expect(await kinds.evaluate((node: HTMLDetailsElement) => node.open)).toBe(true);
      await kinds.getByText("Texts", { exact: true }).click();
      await until(() => layerNames(page), (names) => names.length === 4, "every kind is listed again");
      // A press somewhere else closes it.
      await canvasOf(page).click({ position: { x: 20, y: 200 } });
      expect(await kinds.evaluate((node: HTMLDetailsElement) => node.open)).toBe(false);

      const help = page.locator(".lh-layer-help");
      await help.locator("summary").click();
      await help.locator("p").click();
      expect(await help.evaluate((node: HTMLDetailsElement) => node.open)).toBe(true);
      await page.keyboard.press("Escape");
      expect(await help.evaluate((node: HTMLDetailsElement) => node.open)).toBe(false);

      await page.getByTestId("save-details").click();
      const facts = page.locator(".lh-save-details-panel");
      await facts.click();
      expect(await facts.isVisible()).toBe(true);
    }));
});
