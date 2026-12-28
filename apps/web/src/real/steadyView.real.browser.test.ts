/**
 * @vitest-environment node
 *
 * The view stays under the hand when a bar gives its room back. The notice about storage under the canvas closes
 * by itself 8 s after a project opens and the canvas grows: a page that was only opened is fitted to the new
 * room, one that was drawn on or selected on stays where it is. While something is pressed the notice waits.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { POINTER_REST_MS } from "../components/pointerRest.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, createBlank, draw, importFile, layerNames, pack, select, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** Wide and low, so that the height of the canvas decides where its middle is. */
const board = () =>
  documentOf("Steady", [[layer("frame", "Board", [0, 0, 1200, 600], { rgb: [240, 240, 240] }), layer("rect", "Box", [80, 80, 300, 200], { inside: "Board", rgb: [200, 60, 40] })]]);

const notice = (page: Page) => page.getByTestId("storage-warning");
const camera = (page: Page) => canvasOf(page).getAttribute("data-camera");
const heightOf = async (page: Page) => (await canvasOf(page).boundingBox())!.height;

/** The camera once two looks a moment apart agree. */
async function settled(page: Page): Promise<string> {
  let last = "";
  await until(
    async () => {
      const now = (await camera(page))!;
      const same = now === last;
      last = now;
      return same;
    },
    (same) => same,
    "the camera at rest",
  );
  return last;
}

/** Waits for the notice to go and for the canvas to have taken its room. */
async function noticeGone(page: Page, before: number): Promise<void> {
  await notice(page).waitFor({ state: "hidden", timeout: 30_000 });
  await until(() => heightOf(page), (height) => height > before + 1, "a higher canvas");
}

async function open(run: (page: Page) => Promise<void>, start: (page: Page) => Promise<unknown> = async (page) => importFile(page, app.base, await pack(board()))): Promise<void> {
  const context = await app.context({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await start(page);
    await canvasOf(page).waitFor();
    await notice(page).waitFor();
    await run(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

describe("the view when the notice under the canvas closes", () => {
  it("takes the room on a page that was only opened", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      const [before, height] = [await settled(page), await heightOf(page)];
      await noticeGone(page, height);
      await until(() => camera(page), (now) => now !== before, "fitted to the higher canvas");
    });
  });

  it("stays after something was drawn", { timeout: 90_000 }, async () => {
    await open(
      async (page) => {
        for (const [index, key] of (["r", "r", "r"] as const).entries()) {
          await draw(page, key, [200 + index * 120, 200], [280 + index * 120, 260]);
        }
        await until(() => layerNames(page), (names) => names.length === 3, "three rectangles");
        const [before, height] = [await settled(page), await heightOf(page)];
        expect(await notice(page).isVisible(), "the notice is still up").toBe(true);
        await noticeGone(page, height);
        expect(await settled(page)).toBe(before);
      },
      (page) => createBlank(page, app.base, "Steady"),
    );
  });

  it("stays when the first layer of an empty page is drawn", { timeout: 90_000 }, async () => {
    await open(
      async (page) => {
        const before = await settled(page);
        await draw(page, "r", [200, 200], [280, 260]);
        await until(() => layerNames(page), (names) => names.length === 1, "one rectangle");
        expect(await settled(page)).toBe(before);
      },
      (page) => createBlank(page, app.base, "Steady"),
    );
  });

  it("keeps the notice while a marquee is dragged, and stays when it closes after it", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      const [before, height] = [await settled(page), await heightOf(page)];
      const box = (await canvasOf(page).boundingBox())!;
      await page.mouse.move(box.x + 30, box.y + 80);
      await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 220, { steps: 4 });
      // Longer than the notice stands by itself: nothing moves under a press.
      await page.waitForTimeout(8_000 + POINTER_REST_MS + 500);
      expect(await notice(page).isVisible(), "the notice is still up").toBe(true);
      expect(await heightOf(page)).toBe(height);
      await page.mouse.move(box.x + 260, box.y + 260, { steps: 2 });
      await page.mouse.up();
      await noticeGone(page, height);
      expect(await settled(page)).toBe(before);
    });
  });

  it("stays after a layer was selected in the list", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await select(page, "Box");
      const [before, height] = [await settled(page), await heightOf(page)];
      await noticeGone(page, height);
      expect(await settled(page)).toBe(before);
    });
  });
});
