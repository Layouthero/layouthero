/**
 * @vitest-environment node
 *
 * What the sixth assessment of the look found in the project list and in "New project", in the production build in
 * headless Chromium.
 */
import type { Locator, Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

const { on, base } = useApp();

function called(title: string): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  document.manifest.title = title;
  return document;
}

/** The lines of a shortened name: how much of the width of the card each one leaves empty, and the words on screen. */
const lines = (name: Locator) =>
  name.evaluate((box) => {
    const short = box.querySelector<HTMLElement>("[data-short]");
    const shown = short?.dataset.short ?? box.textContent!;
    // The text drawn by CSS is laid out again as a real text, in the same place, to read its lines.
    const copy = document.createElement("span");
    copy.textContent = shown;
    copy.style.cssText = "display:block;overflow-wrap:anywhere";
    box.parentElement!.append(copy);
    const range = document.createRange();
    range.selectNodeContents(copy);
    const ends = [...range.getClientRects()].map((line) => Math.round(copy.getBoundingClientRect().right - line.right));
    copy.remove();
    return { shown, ends, height: Math.round(box.getBoundingClientRect().height / parseFloat(getComputedStyle(box).lineHeight)) };
  });

describe("Projects", () => {
  const LONG = "Bardzo długa nazwa projektu, która opisuje całą kampanię świąteczną dla trzech rynków i dwóch języków 11";

  it.each([["pl", 1440], ["pl", 390], ["en", 390]] as const)("a long name keeps its number and has no hole before the ellipsis (%s, %i)", async (locale, width) => {
    await on(width === 390 ? PHONE : {}, { locale }, async (page) => {
      await importDocument(page, base(), called(LONG));
      await page.goto(`${base()}/projects`);
      await page.getByTestId("project-title").waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => new Promise(requestAnimationFrame)));
      const name = page.locator(".lh-two-lines");
      const { shown, ends, height } = await lines(name);
      expect(shown).toMatch(/^Bardzo długa.*\p{L}…języków 11$/u);
      expect(height).toBe(2);
      expect(ends).toHaveLength(2);
      // The second line is full to within one word: nothing is left empty in the middle of the name.
      expect(ends[1]).toBeLessThan(24);
      expect(await page.getByTestId("project-title").textContent()).toBe(LONG);
    });
  });

  it("every item of the side menu has the same space above it", async () => {
    await on({}, {}, async (page) => {
      await importDocument(page, base(), called("One"));
      await page.goto(`${base()}/projects`);
      await page.getByTestId("library-trash").waitFor();
      const tops = await page.locator(".lh-sidebar :is(.lh-sidebar-nav > .lh-sidebar-item:first-child, .lh-library-list:first-of-type .lh-sidebar-item)").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
      expect(tops).toHaveLength(4);
      expect(new Set(tops.slice(1).map((top, i) => top - tops[i]!)).size, String(tops)).toBe(1);
    });
  });

  it.each([[1024, {}], [390, PHONE], [320, { ...PHONE, viewport: { width: 320, height: 700 } }]] as const)("at %i px the page itself leads to the recent, the favourite, the folders and the bin", async (width, options) => {
    await on({ viewport: { width, height: 768 }, ...options }, { locale: width === 1024 ? "en" : "pl" }, async (page) => {
      await importDocument(page, base(), called("One"));
      await page.goto(`${base()}/projects`);
      const places = page.getByTestId("library-places");
      await places.waitFor();
      const row = await box(places);
      expect(row.x).toBeGreaterThanOrEqual(0);
      expect(row.x + row.width).toBeLessThanOrEqual(width);
      const parts = places.locator(":scope > a, :scope button");
      expect(await parts.count()).toBe(5);
      for (const part of await parts.all()) expect(await part.evaluate((it) => it.scrollWidth <= it.clientWidth && it.getClientRects().length === 1), await part.innerText()).toBe(true);
      expect(new Set(await parts.evaluateAll((all) => all.map((it) => Math.round(it.getBoundingClientRect().top)))).size).toBe(1);
      await page.getByTestId("library-place-trash").click();
      await expect.poll(() => page.url()).toContain("view=trash");
      await expect.poll(() => places.locator("[aria-current=page]").innerText()).toMatch(/Kosz|Bin|Trash/);
      // Folders are made in the drawer; the menu leads there, and Escape brings the keyboard back.
      const folders = page.getByTestId("library-place-folders");
      await folders.focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("library-manage").waitFor();
      await page.keyboard.press("Escape");
      expect(await folders.evaluate((it) => it === document.activeElement)).toBe(true);
      await page.keyboard.press("Enter");
      await page.getByTestId("library-manage").click();
      const drawer = page.locator("#mobile-drawer");
      await drawer.getByTestId("folder-new").click();
      await drawer.getByTestId("folder-name-input").fill("Klienci");
      await page.keyboard.press("Enter");
      await drawer.getByTestId("folder-link").click();
      await expect.poll(() => page.url()).toContain("view=folder");
      await expect.poll(() => folders.getAttribute("class")).toContain("current");
    });
  });
});

describe("New project", () => {
  const picker = (page: Page) => page.getByRole("radiogroup");

  it.each([[1440, 900], [1024, 768], [390, 844]] as const)("at %i px the choice is read before the action, which stays at the bottom, and Enter in the name creates", async (width, height) => {
    await on({ viewport: { width, height } }, {}, async (page) => {
      await page.goto(`${base()}/projects/new`);
      const create = page.locator("form button[type=submit]");
      await create.waitFor();
      expect(await create.count()).toBe(1);
      const order = await page.locator("form").evaluate((form) => {
        const parts = [form.querySelector("input")!, form.querySelector('[role="radiogroup"]')!, form.querySelector("button[type=submit]")!];
        return parts.slice(1).every((part, i) => Boolean(parts[i]!.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING));
      });
      expect(order).toBe(true);
      // The page comes in with a short movement.
      await expect.poll(() => page.locator(".lh-new-project-actions").evaluate((bar) => Math.abs(document.querySelector("main")!.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom)), { timeout: 10_000 }).toBeLessThan(2);
      expect(await page.locator(".lh-new-project-actions").locator("button[type=submit]").count()).toBe(1);
      const name = page.getByLabel(/Nazwa projektu/);
      expect(await name.evaluate((it) => it === document.activeElement)).toBe(true);
      await page.keyboard.type("Moja nazwa");
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/p\/[^/]+\/design/);
    });
  });

  it.each(["light", "dark"] as const)("under the pointer a card gets only a darker edge; purple is the chosen one (%s)", async (theme) => {
    await on({}, { theme }, async (page) => {
      await page.goto(`${base()}/projects/new`);
      const cards = picker(page).getByRole("radio");
      const card = cards.nth(5);
      const look = () => card.evaluate((it) => { const { backgroundColor, borderColor } = getComputedStyle(it); return { backgroundColor, borderColor }; });
      const chosen = await cards.first().evaluate((it) => getComputedStyle(it).borderColor);
      const rest = await look();
      await card.hover();
      await page.waitForTimeout(250);
      const under = await look();
      expect(under.backgroundColor).toBe(rest.backgroundColor);
      expect(under.borderColor).not.toBe(rest.borderColor);
      expect(under.borderColor).not.toBe(chosen);
    });
  });
});
