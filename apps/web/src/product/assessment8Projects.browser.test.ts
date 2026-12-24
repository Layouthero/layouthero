/** @vitest-environment node */
// The eighth assessment, Projects and Preferences: the notice's instruction stands by its words, the header of a phone has
// room between its controls, and the switches of the preferences are large enough for a finger.
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { pair } from "./assessment7.shared.ts";

const { on, base } = useApp();

describe("the storage notice", () => {
  it.each([["1440", {}, {}], ["right to left", {}, { rtl: true, locale: "en" }], ["1024", { viewport: { width: 1024, height: 768 } }, {}]] as [string, object, Look][])("at %s: the warning stays, and what to do follows it", async (_, options, look) => {
    await on(options, look, async (page) => {
      await importDocument(page, base(), pair());
      await page.goto(`${base()}/projects`);
      const notice = page.getByTestId("storage-warning");
      await notice.waitFor();
      // The words as drawn: the box of their paragraph is as wide as its column, however short they are.
      const words = await notice.locator(".lh-storage-notice-text").evaluate((it) => {
        const range = document.createRange();
        range.selectNodeContents(it);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y, width, height };
      });
      const next = await box(notice.locator(".lh-storage-notice-actions > :first-child"));
      const between = look.rtl ? words.x - next.x - next.width : next.x - words.x - words.width;
      // Beside the words, or on the line under them. Words that break leave some room at the end of their longest
      // line; before, the instruction stood 160 px and more from them, at the far end of the window.
      expect(next.y >= words.y + words.height ? 0 : between).toBeLessThanOrEqual(100);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("the header of the project list on a phone", () => {
  it.each([320, 390])("at %i px has four controls with room between them, and Settings in the menu", async (width) => {
    await on({ ...PHONE, viewport: { width, height: 844 } }, {}, async (page) => {
      await page.goto(`${base()}/projects`);
      await page.locator(".lh-header").waitFor();
      const places = await page.locator(".lh-header-actions :is(select, button, a)").evaluateAll((all) => all.filter((it) => it.checkVisibility()).map((it) => it.getBoundingClientRect()).map((at) => [at.left, at.right] as const));
      expect(places).toHaveLength(4);
      for (let i = 1; i < places.length; i += 1) expect(places[i]![0] - places[i - 1]![1]).toBeGreaterThanOrEqual(6);
      expect(places.at(-1)![1]).toBeLessThanOrEqual(width);
      await page.getByRole("button", { name: "Otwórz menu", exact: true }).click();
      await page.getByRole("link", { name: "Ustawienia" }).click();
      await page.waitForURL(/\/settings\/preferences/);
    });
  }, 60_000);
});
