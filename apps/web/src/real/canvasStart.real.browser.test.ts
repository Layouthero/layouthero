/**
 * @vitest-environment node
 *
 * The first seconds of the canvas on a slow line: the engine file is held back, in the built app.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlank, layerNames, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(() => app?.close());

describe("the canvas before the engine is there", () => {
  it("says that it loads, takes no drawing, and draws as soon as the engine is there", { timeout: 120_000 }, async () => {
    const context = await app.context({ serviceWorkers: "block" });
    const page = await context.newPage();
    let letGo = () => {};
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    try {
      await page.route(/\.wasm(\?|$)/, async (route) => {
        await held;
        await route.continue();
      });
      await createBlank(page, app.base, "Slow line", false);
      const canvas = page.getByRole("application", { name: "Design canvas" });
      const loading = page.getByTestId("canvas-loading");
      await loading.waitFor();
      expect(await loading.innerText()).toBe("Loading the canvas…");
      const box = (await canvas.boundingBox())!;

      // The card of an empty page stands in the middle, so it says so itself.
      const card = page.getByTestId("empty-canvas");
      const cardAt = (await card.boundingBox())!;
      const inCard = (await loading.boundingBox())!;
      expect(inCard.y).toBeGreaterThan(cardAt.y);
      expect(inCard.y + inCard.height).toBeLessThan(cardAt.y + 60);
      expect(inCard.x + inCard.width).toBeLessThan(cardAt.x + cardAt.width);

      await card.getByRole("button", { name: "Close" }).click();
      await card.waitFor({ state: "detached" });
      expect(await loading.count()).toBe(1);
      const words = (await loading.boundingBox())!;
      expect(Math.abs(words.x + words.width / 2 - (box.x + box.width / 2))).toBeLessThan(2);
      expect(Math.abs(words.y + words.height / 2 - (box.y + box.height / 2))).toBeLessThan(2);
      expect(words.height).toBeLessThan(50);

      const drag = async (key: string, from: [number, number], to: [number, number]) => {
        await canvas.focus();
        await page.keyboard.press(key);
        await page.mouse.move(box.x + from[0], box.y + from[1]);
        await page.mouse.down();
        await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 5 });
        await page.mouse.up();
      };
      await drag("f", [120, 120], [520, 420]);
      expect(await layerNames(page)).toEqual([]);
      expect(await page.locator("[data-selection-id]").count()).toBe(0);

      letGo();
      await loading.waitFor({ state: "detached" });
      await drag("f", [120, 120], [520, 420]);
      await drag("r", [200, 200], [320, 280]);
      await until(() => layerNames(page), (names) => names.length === 2, "two layers");
      const outline = page.locator(".lh-canvas-selection--interactive");
      const place = await until(async () => (await outline.boundingBox())!, (at) => at !== null, "the outline");
      expect(Math.abs(place.x - (box.x + 200))).toBeLessThan(3);
      expect(Math.abs(place.y - (box.y + 200))).toBeLessThan(3);
      await page.waitForFunction(() => document.querySelector("[data-scene-revision]")?.getAttribute("data-scene-revision") !== "none");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      letGo();
      await context.close();
    }
  });
});

describe("the first text of an empty page", () => {
  it("has no card over it while it is written, and gives the card back when nothing was written", { timeout: 90_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      await createBlank(page, app.base, "First text", false);
      const canvas = page.getByRole("application", { name: "Design canvas" });
      const card = page.getByTestId("empty-canvas");
      await card.waitFor();
      // Until the engine is there the canvas takes nothing, as the test above says.
      await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
      const box = (await canvas.boundingBox())!;
      const write = async (words: string) => {
        await canvas.focus();
        await page.keyboard.press("t");
        await page.mouse.click(box.x + 60, box.y + 80);
        await page.locator(".lh-canvas-inline-textarea").waitFor();
        await page.keyboard.type(words);
      };
      await write("Hi");
      await card.waitFor({ state: "detached" });
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Escape");
      await card.waitFor();
      expect(await layerNames(page)).toEqual([]);
      await write("Hello");
      await card.waitFor({ state: "detached" });
      await page.keyboard.press("ControlOrMeta+Enter");
      await until(() => layerNames(page), (names) => names.length === 1, "the text layer");
      expect(await card.count()).toBe(0);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
