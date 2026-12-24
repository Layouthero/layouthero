/** @vitest-environment node */
// Assessment 9, item 3: Explore has one way to each thing, the document card is headed like a direction, the pictures
// leave no empty ground. Assessment 10, items 3 and 21: a picture is whole, though the second row then begins lower, and
// the text under it is one column with the same lines in every card. SHOTS=<folder> keeps a picture of each state.
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { PHONE, useApp } from "./assessment6.shared.ts";
import { quiet } from "./assessment8.shared.ts";
import { directions, explored } from "./assessment7.shared.ts";

const app = useApp();
const results = (options: Parameters<typeof explored>[1], visit: (page: Page) => Promise<void>) =>
  explored(app, options, {}, async (page) => {
    await directions(page);
    await page.waitForTimeout(600);
    await visit(page);
  });
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 80 });
};
/** For each card shown: how far its picture falls short of its place on any side, the parts of its head, and its foot. */
const cards = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".lh-explore-grid--row > .lh-explore-card")].filter((card) => card.checkVisibility()).map((card) => {
      const place = card.querySelector(".lh-explore-preview")!.getBoundingClientRect();
      const picture = card.querySelector(".lh-explore-preview img")!.getBoundingClientRect();
      const top = card.getBoundingClientRect().top;
      const at = (part: string) => { const found = card.querySelector(part); return found ? Math.round(found.getBoundingClientRect().top - top) : null; };
      return {
        ground: Math.round(Math.max(picture.left - place.left, picture.top - place.top, place.right - picture.right, place.bottom - picture.bottom)),
        head: { name: at("h3"), choice: at("input[type='radio']"), action: at(".lh-explore-card-actions button"), enlarge: at(".lh-explore-enlarge"), picture: at(".lh-explore-preview") },
        foot: Math.round(card.getBoundingClientRect().bottom),
        room: Math.round(document.querySelector("main")!.getBoundingClientRect().bottom),
      };
    }),
  );

describe("Explore", () => {
  it.each([["1440", {}], ["1024", { viewport: { width: 1024, height: 768 } }]] as const)("at %s px heads the document like a direction and leaves no ground around a picture", async (width, options) => {
    await results(options, async (page) => {
      await shot(page, `explore-results-${width}`);
      const all = await cards(page);
      expect(all).toHaveLength(4);
      for (const card of all) expect(card.ground).toBeLessThanOrEqual(1);
      // The head of the document is that of a direction, but it is not one of the choices (the eleventh assessment) and
      // holds no button: what is decided about all the cards is decided under them (the twelfth).
      expect(all[0]!.head).toEqual({ ...all[1]!.head, choice: null, action: null });
      expect(all[1]!.head.choice).not.toBeNull();
      expect(await page.locator(".lh-explore-card input[type='radio']:checked").count()).toBe(0);
      // One way to the merge, and it leads there.
      const merge = page.getByRole("button", { name: "Połącz zmiany", exact: true });
      expect(await merge.count()).toBe(1);
      await merge.click();
      await expect.poll(() => page.getByTestId("explore-merge-part").evaluate((part) => part.contains(document.activeElement))).toBe(true);
    });
  });

  it.each([["1440", {}], ["1280", { viewport: { width: 1280, height: 800 } }], ["1024", { viewport: { width: 1024, height: 768 } }]] as const)("at %s px shows every picture whole and the text under it in one column", async (width, options) => {
    await results(options, async (page) => {
      // Without the first-run steps and the storage warning, which the person closes once.
      await quiet(page);
      await page.locator("#main").evaluate((main) => { main.scrollTop = 0; });
      await shot(page, `explore-results-${width}-quiet`);
      const read = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".lh-explore-grid--row > .lh-explore-card")].map((card) => {
          const image = card.querySelector<HTMLImageElement>(".lh-explore-preview img")!;
          const shown = image.getBoundingClientRect();
          const place = image.parentElement!.getBoundingClientRect();
          const inner = card.clientWidth - 2 * Number.parseFloat(getComputedStyle(card).paddingLeft);
          const texts = [".lh-explore-summary", ".lh-explore-card-facts", ".lh-technical-details"].map((part) => card.querySelector(part)?.getBoundingClientRect()).filter((rect) => rect !== undefined);
          return {
            // The shape of the drawing is kept and its place is no lower than it, so nothing of it is cut away.
            stretched: Math.abs(shown.width / shown.height - image.naturalWidth / image.naturalHeight),
            cut: Math.round(shown.height - place.height),
            narrower: Math.round(inner - shown.width),
            height: shown.height,
            columns: new Set(texts.map((rect) => `${Math.round(rect.left)}+${Math.round(rect.width)}`)).size,
            lines: texts.map((rect) => Math.round(rect.top)),
            row: Math.round(card.getBoundingClientRect().top),
            foot: Math.round(place.bottom),
          };
        }),
      );
      const room = await page.locator("#main").evaluate((main) => main.getBoundingClientRect().bottom);
      expect(read).toHaveLength(4);
      for (const card of read) {
        expect(card.stretched).toBeLessThan(0.02);
        expect(card.cut).toBeLessThanOrEqual(1);
        expect(card.narrower).toBeLessThanOrEqual(2);
        expect(card.height).toBeGreaterThan(150);
        expect(card.columns).toBe(1);
      }
      // The pictures of the first row are in sight without scrolling.
      for (const card of read.filter((it) => it.row === read[0]!.row)) expect(card.foot).toBeLessThanOrEqual(room);
      // Cards of one row keep the same lines: the description, then what changed (the document card has no changes).
      for (const card of read)
        for (const other of read.filter((it) => it.row === card.row)) {
          const shared = Math.min(card.lines.length, other.lines.length);
          expect(card.lines.slice(0, shared)).toEqual(other.lines.slice(0, shared));
        }
      // One place for the decision (twelfth assessment), and it is in sight where the choice was made.
      await page.getByTestId("explore-pick-direction-1").check();
      expect(await page.locator(".lh-button--primary:visible", { hasText: "Zastosuj" }).count()).toBe(1);
      const apply = page.getByTestId("explore-decision").getByTestId("explore-apply");
      const at = (await apply.boundingBox())!;
      expect(at.y + at.height).toBeLessThanOrEqual(await page.locator("#main").evaluate((main) => main.getBoundingClientRect().bottom));
    });
  });

  it("on a phone shows the task before the result, as on a computer, its picture without ground", async () => {
    await results(PHONE, async (page) => {
      await shot(page, "explore-results-390");
      const [card] = await cards(page);
      expect(card!.ground).toBeLessThanOrEqual(1);
      const order = await page.evaluate(() => [".lh-explore-results", ".lh-explore-asked"].map((part) => document.querySelector(part)!.getBoundingClientRect().top));
      expect(order[1]).toBeLessThan(order[0]!);
    });
  });
});
