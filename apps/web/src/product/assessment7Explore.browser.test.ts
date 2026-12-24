/**
 * @vitest-environment node
 *
 * What the seventh assessment of the look found in Explore, in the production build in headless Chromium.
 */
import { describe, expect, it } from "vitest";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { directions, explored } from "./assessment7.shared.ts";

const app = useApp();
/** How wide a picture was when it was called too small, at the same width of the window. */
const WAS = { 1440: 245, 1024: 150 } as const;

describe("Explore: the pictures are seen", () => {
  it.each([[1440, 900], [1024, 768]] as const)("at %i px two directions stand in a row, half as large again, with nothing on the picture", async (width, height) => {
    await explored(app, { viewport: { width, height } }, {}, async (page) => {
      await directions(page);
      const cards = await page.locator(".lh-explore-card").evaluateAll((items) =>
        items.map((item) => {
          const at = (part: string) => item.querySelector(part)!.getBoundingClientRect();
          const [card, image, name, button, answer] = [item.getBoundingClientRect(), at("[data-testid='explore-preview-image']"), at("h3"), at("[data-testid^='explore-enlarge-']"), at(".lh-explore-card-actions :is(.lh-button, .lh-explore-card-start)")];
          const middle = (it: DOMRect) => it.top + it.height / 2;
          return { top: Math.round(card.top), bottom: Math.round(card.bottom), picture: image.width, apart: image.top - button.bottom, row: Math.abs(middle(name) - middle(button)), answer: Math.round(middle(answer)) };
        }),
      );
      expect(cards).toHaveLength(4);
      expect(await page.getByTestId("explore-card-base").locator(".lh-explore-card-actions button").count()).toBe(0);
      for (const [a, b] of [[cards[0]!, cards[1]!], [cards[2]!, cards[3]!]] as const) {
        // The present document ends with its neighbour, and the words that name it stand on the line of its neighbour's
        // answers (twelfth assessment: the document holds no button).
        expect([a.top, a.bottom, a.answer]).toEqual([b.top, b.bottom, b.answer]);
      }
      expect(cards[2]!.top).toBeGreaterThanOrEqual(cards[0]!.bottom + 8);
      for (const card of cards) {
        expect(card.picture).toBeGreaterThanOrEqual(WAS[width] * 1.5);
        expect(card.apart).toBeGreaterThanOrEqual(0);
        expect(card.row).toBeLessThanOrEqual(2);
      }
    });
  }, 90_000);

  it.each([2, 4])("%i directions leave no picture smaller than before", async (count) => {
    await explored(app, {}, {}, async (page) => {
      await directions(page, count);
      const widths = await page.getByTestId("explore-results").getByTestId("explore-preview-image").evaluateAll((images) => images.map((image) => image.getBoundingClientRect().width));
      expect(Math.min(...widths)).toBeGreaterThan(300);
    });
  }, 90_000);

  it("on a phone the button beside the name is as large as a finger, and the picture is free", async () => {
    await explored(app, PHONE, {}, async (page) => {
      await directions(page);
      const [button, image] = [await box(page.getByTestId("explore-enlarge-direction-1")), await box(page.getByTestId("explore-card-direction-1").getByTestId("explore-preview-image"))];
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
      expect(button.y + button.height).toBeLessThanOrEqual(image.y);
    });
  }, 90_000);

  it("the picture itself and the keyboard open it large, and the focus comes back to the button", async () => {
    await explored(app, {}, {}, async (page) => {
      await directions(page);
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
      await page.getByTestId("explore-card-direction-2").getByTestId("explore-preview-image").click();
      await page.getByTestId("explore-view").waitFor();
      await page.keyboard.press("Escape");
      await page.getByTestId("explore-view").waitFor({ state: "detached" });
      expect(await focused()).toBe("explore-enlarge-direction-2");
      await page.keyboard.press("Enter");
      await page.getByTestId("explore-view").waitFor();
      expect(await page.getByRole("button", { name: "Powiększ: Kierunek 2 · Wyrazisty" }).count()).toBe(1);
    });
  }, 90_000);
});

describe("Explore: the words", () => {
  it.each([["pl", "Tło ramki Landing / Desktop: #FFFFFF na #F0F0F0"], ["en", "Background of the frame Landing / Desktop: #FFFFFF to #F0F0F0"]] as const)("one change is a sentence with both colors (%s), and the table has one weight for names", async (locale, sentence) => {
    await explored(app, {}, { locale }, async (page) => {
      await directions(page);
      const told = page.getByTestId("explore-diff-direction-1");
      expect((await told.innerText()).replace(/\s+/g, " ").trim()).toBe(sentence);
      expect(await told.getByTestId("change-swatch").count()).toBe(2);
      const weights = await page.locator(".lh-explore-table tbody th[scope='row'] > :first-child, .lh-explore-table thead th").evaluateAll((items) => items.map((item) => getComputedStyle(item).fontWeight));
      expect(weights.length).toBeGreaterThan(5);
      expect(new Set(weights)).toEqual(new Set(["600"]));
    });
  }, 90_000);

  it("of many changes the card gives the number and those on the largest layers", async () => {
    await explored(app, {}, {}, async (page) => {
      await directions(page);
      const lines = (await page.getByTestId("explore-diff-direction-1").innerText()).split("\n").map((line) => line.trim()).filter(Boolean);
      expect(lines[0]).toBe("Zmienione: 7");
      expect(lines[1]).toBe("Na największych warstwach:");
      expect(lines.slice(2).map((line) => line.split(":")[0])).toEqual(["Tło ramki Landing / Desktop", "Kolor warstwy Karta 1"]);
    }, true);
  }, 90_000);
});
