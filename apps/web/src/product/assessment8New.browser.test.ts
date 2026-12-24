/** @vitest-environment node */
// The eighth assessment, New project: one place for the ring of the choice, room under the name, one foot of the page.
import { describe, expect, it } from "vitest";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";

const { on, base } = useApp();

describe("New project", () => {
  it.each([["1440", {}, {}], ["1024", { viewport: { width: 1024, height: 768 } }, { theme: "dark", locale: "en" }], ["390", PHONE, {}], ["right to left", {}, { rtl: true, locale: "en" }]] as [string, object, Look][])("at %s", async (_, options, look) => {
    await on(options, look, async (page) => {
      await page.goto(`${base()}/projects/new`);
      await page.locator(".lh-starter-card img").first().waitFor();
      // The ring of the choice (eleventh assessment): on an empty canvas it stands in the upper corner of the card; on an
      // example, whose corner is the picture, it stands at the end of the line of the name. One place in every card of a
      // kind, and never over a word.
      const cards = await page.locator(".lh-starter-card").evaluateAll((all) => all.map((card) => {
        const ring = card.querySelector(".lh-starter-check")!.getBoundingClientRect();
        const at = card.getBoundingClientRect();
        const rtl = getComputedStyle(card).direction === "rtl";
        const picture = card.querySelector(".lh-starter-picture")!.getBoundingClientRect();
        const words: DOMRect[] = [];
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const holder = text.parentElement!;
          // Words left to a screen reader take no place.
          if (!text.textContent!.trim() || holder.getBoundingClientRect().width <= 1) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          words.push(...range.getClientRects());
        }
        // The first line of the name, as it is drawn.
        const range = document.createRange();
        range.selectNodeContents(card.querySelector("strong")!);
        const name = range.getClientRects()[0]!;
        return {
          blank: card.classList.contains("lh-starter-card--blank"),
          fromTop: ring.top - at.top,
          fromEnd: rtl ? ring.left - at.left : at.right - ring.right,
          fromName: ring.top + ring.height / 2 - (name.top + name.height / 2),
          belowPicture: ring.top - picture.bottom,
          covers: words.filter((word) => word.right > ring.left + 0.5 && word.left < ring.right - 0.5 && word.bottom > ring.top + 0.5 && word.top < ring.bottom - 0.5).length,
        };
      }));
      const blank = cards.filter((card) => card.blank);
      const examples = cards.filter((card) => !card.blank);
      expect(blank.length).toBeGreaterThan(0);
      expect(examples.length).toBeGreaterThan(1);
      expect(cards.filter((card) => card.covers > 0)).toEqual([]);
      expect(blank.filter((card) => card.fromTop < 5 || card.fromTop > 12 || card.fromEnd < 5 || card.fromEnd > 12)).toEqual([]);
      expect(examples.filter((card) => card.belowPicture < 0 || card.fromEnd < 5 || card.fromEnd > 20 || Math.abs(card.fromName) > 3)).toEqual([]);
      for (const kind of [blank, examples])
        for (const part of ["fromTop", "fromEnd"] as const) {
          // In a row of examples a name of two lines may not move the ring of its neighbour.
          const read = kind.map((card) => (kind === examples && part === "fromTop" ? card.fromName : card[part]));
          expect(Math.max(...read) - Math.min(...read), part).toBeLessThanOrEqual(1);
        }

      const field = await box(page.locator(".lh-new-project-name input"));
      const heading = await box(page.locator(".lh-starter-header h2"));
      expect(heading.y - field.y - field.height).toBeGreaterThanOrEqual(28);

      // The foot reaches both edges of the page area and nothing scrolls sideways.
      const foot = await page.locator(".lh-new-project-actions").evaluate((bar) => [getComputedStyle(bar).backgroundColor, getComputedStyle(bar).boxShadow !== "none", getComputedStyle(bar).clipPath]);
      expect(foot[1]).toBe(true);
      expect(foot[2]).toContain("inset");
      expect(await page.locator("main").evaluate((main) => main.scrollWidth <= main.clientWidth)).toBe(true);
    });
  }, 90_000);
});
