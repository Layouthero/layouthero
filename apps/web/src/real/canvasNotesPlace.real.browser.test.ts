/**
 * @vitest-environment node
 *
 * "Canvas warnings" stand at the left foot of the canvas, where the tools stand in the middle. An open panel leaves
 * less room for both than the window has: no note may lie on a tool or on the bar of the selected layer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { canvasOf, importFile, pack, select, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** A text in a font that nobody has, so that the canvas has something to say. */
const design = documentOf("Notes", [
  [
    layer("frame", "Home", [0, 0, 800, 500]),
    layer("text", "Title", [40, 40, 400, 60], { inside: "Home", text: { ...words("Autumn sale").text, font_id: "Garamond" } }),
  ],
]);

/** What of the tools and of the bar lies under the notes, and whether every tool that shows can be pressed. */
const covered = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const seen = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
    const notes = [...document.querySelectorAll("[data-testid=canvas-notes]")].filter(seen).map((element) => element.getBoundingClientRect());
    if (notes.length !== 1) return [`${notes.length} notes`];
    const [note] = notes;
    const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
    const tools = [...document.querySelectorAll(".lh-tool-pill")].filter(seen).map((element) => element.getBoundingClientRect());
    const bar = [...document.querySelectorAll(".lh-selected-bar")].filter(seen).map((element) => element.getBoundingClientRect());
    const pressed = (button: Element) => {
      const box = button.getBoundingClientRect();
      return [box.left + 2, box.left + box.width / 2, box.right - 2].every((x) => button.contains(document.elementFromPoint(x, box.top + box.height / 2)));
    };
    return [
      ...[...document.querySelectorAll(".lh-tool-pill button")].filter((button) => seen(button) && !pressed(button)).map((button) => `${button.getAttribute("aria-label") ?? button.textContent?.trim()} cannot be pressed`),
      ...[...document.querySelectorAll(".lh-tool-pill button, .lh-selected-bar")].filter(seen).flatMap((element) =>
        apart(element.getBoundingClientRect(), note!) ? [] : [element.getAttribute("aria-label") ?? element.textContent?.trim() ?? element.className]),
      ...(tools[0] && bar[0] && !apart(tools[0], bar[0]) ? ["the bar of the layer on the tools"] : []),
    ];
  });

describe("the notes of the canvas", () => {
  // A tablet held flat has finger-sized tools, which stand in two rows between its panels.
  it.each([
    { hand: "a mouse", touch: false, widths: [1000, 1024, 1120, 1180, 1280, 1366, 1440, 1600, 1920] },
    { hand: "a finger", touch: true, widths: [1000, 1024, 1060, 1100, 1120, 1180, 1240, 1366, 1440] },
  ])("lie on no tool and on no bar, whatever panel is open, for $hand", { timeout: 300_000 }, async ({ touch, widths }) => {
    const context = await app.context({ hasTouch: touch, ...(touch && app.engine !== "firefox" ? { isMobile: true } : {}) });
    const page = await context.newPage();
    try {
      await importFile(page, app.base, await pack(design));
      await page.getByTestId("canvas-notes").waitFor();
      const found: string[] = [];
      for (const panel of ["inspector", "assistant"]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        if (panel === "assistant") await page.locator(".lh-design-bar").getByRole("button", { name: "AI assistant", exact: true }).click();
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 });
          for (const chosen of [false, true]) {
            if (chosen) await select(page, "Title");
            else {
              await canvasOf(page).focus();
              await page.keyboard.press("Escape");
              await page.keyboard.press("Escape");
            }
            // The panels and the bar settle with the size of the window.
            await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
            found.push(...(await covered(page)).map((what) => `${panel} ${width}${chosen ? " selected" : ""}: ${what}`));
            if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/notes-${touch ? "finger-" : ""}${panel}-${width}-${chosen ? "chosen" : "none"}-${app.engine}.png` });
          }
        }
      }
      expect(found).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
