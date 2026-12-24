/**
 * @vitest-environment node
 *
 * What the eighth assessment of the look found in Explore, in the production build in headless Chromium.
 */
import { describe, expect, it } from "vitest";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { directions, explored } from "./assessment7.shared.ts";
import { quiet } from "./assessment8.shared.ts";

const app = useApp();

describe("Explore: all the pictures are in one window", () => {
  // Assessment 10 asked for whole pictures: all four no longer fit, so the second row begins lower.
  it("at 1440 × 900 the first row of pictures is in sight whole, and none is smaller than before", async () => {
    await explored(app, { viewport: { width: 1440, height: 900 } }, {}, async (page) => {
      await directions(page);
      await quiet(page);
      const pictures = page.getByTestId("explore-results").getByTestId("explore-preview-image");
      expect(await pictures.count()).toBe(4);
      const bottom = await page.locator("#main").evaluate((main) => { main.scrollTop = 0; return main.getBoundingClientRect().bottom; });
      for (const [index, picture] of (await pictures.all()).entries()) {
        const at = await box(picture);
        if (index < 2) expect(at.y + at.height, "the whole picture is above the status bar").toBeLessThanOrEqual(bottom + 1);
        // Two of the frames drawn together, far above the 245 px for which they were called too small.
        expect(at.width).toBeGreaterThan(330);
        expect(at.height).toBeGreaterThan(170);
      }
      // The mode and the task stand on one row.
      const [modes, asked] = [await box(page.locator(".lh-explore-modes")), await box(page.getByTestId("explore-asked"))];
      expect(asked.x).toBeGreaterThan(modes.x + modes.width);
      expect(Math.abs((modes.y + modes.height / 2) - (asked.y + asked.height / 2))).toBeLessThan(6);
      // Choosing and discarding stand beside the name, above the picture.
      const card = page.getByTestId("explore-card-direction-1");
      const [pick, image] = [await box(card.getByTestId("explore-pick-direction-1")), await box(card.getByTestId("explore-preview-image"))];
      expect(pick.y + pick.height).toBeLessThanOrEqual(image.y);
      // The keyboard reaches them in the order they are seen.
      await card.getByTestId("explore-pick-direction-1").focus();
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("explore-discard-direction-1");
    });
  }, 90_000);
});

// The task stands above the comparison since the twelfth assessment, as it does on a computer.
describe("Explore: on a phone", () => {
  it.each([["pl", {}], ["en", { theme: "dark" }]] as const)("the mode is one low switch and the line of the task stands above the result (%s)", async (locale, look) => {
    await explored(app, PHONE, { locale, ...look }, async (page) => {
      await directions(page);
      const [modes, results, asked] = [await box(page.locator(".lh-explore-modes")), await box(page.getByTestId("explore-results")), await box(page.getByTestId("explore-asked"))];
      expect(modes.height).toBeLessThanOrEqual(52);
      expect(asked.y + asked.height).toBeLessThanOrEqual(results.y + 1);
      expect(results.y).toBeLessThan(440);
      // The chosen direction has the way to apply it in sight, in the bar at the foot.
      await page.getByTestId("explore-pick-direction-1").check();
      const apply = await box(page.getByTestId("explore-decision").getByTestId("explore-apply"));
      expect(apply.y + apply.height).toBeLessThanOrEqual(await page.locator("#main").evaluate((main) => main.getBoundingClientRect().bottom));
      // "Change" brings the form back above the result, with the field focused.
      await page.getByTestId("explore-edit").click();
      const setup = await box(page.getByTestId("explore-setup"));
      expect(setup.y).toBeLessThan((await box(page.getByTestId("explore-results"))).y);
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
    });
  }, 90_000);
});

describe("Explore: after a decision", () => {
  it.each([[1440, 900], [1024, 768]] as const)("at %i px the picture has the width of the card and the answers stay in the window", async (width, height) => {
    await explored(app, { viewport: { width, height } }, {}, async (page) => {
      await directions(page);
      await quiet(page);
      await page.getByTestId("explore-pick-direction-1").check();
      await page.getByTestId("explore-apply").click();
      const picture = page.getByTestId("explore-applied-picture");
      await picture.getByRole("img").waitFor();
      const [at, card] = [await box(picture), await box(page.getByTestId("explore-applied"))];
      expect(card.width - at.width).toBeLessThanOrEqual(48);
      const image = await box(picture.getByRole("img"));
      expect(image.height).toBeGreaterThan(height * 0.4);
      const undo = await box(page.getByTestId("explore-undo"));
      expect(undo.y + undo.height).toBeLessThanOrEqual(height - 20);
    });
  }, 90_000);
});
