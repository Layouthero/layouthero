/**
 * @vitest-environment node
 *
 * The first seconds of the canvas on a slow line: the engine file is held back, in the built app.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canvasOf, createBlank, layerNames, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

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
      await createBlank(page, app.base, "Slow line");
      const canvas = canvasOf(page);
      const loading = page.getByTestId("canvas-loading");
      await loading.waitFor();
      expect(await loading.innerText()).toBe("Loading the canvas…");
      const box = (await canvas.boundingBox())!;
      const words = (await loading.boundingBox())!;
      expect(Math.abs(words.x + words.width / 2 - (box.x + box.width / 2))).toBeLessThan(2);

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
