/** @vitest-environment node */
// The eighth assessment, the sections of a stage and of Connections on a phone: one row or one list, every name reachable.
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { PHONE, useApp } from "./assessment6.shared.ts";

const { on, base } = useApp();

/** The places of a block: each has an edge, rows start and end on the same lines, nothing is scrolled away. */
async function even(page: Page, places: string): Promise<void> {
  const drawn = await page.locator(places).evaluateAll((all) => all.map((it) => {
    const at = it.getBoundingClientRect();
    return { left: Math.round(at.left), right: Math.round(at.right), top: Math.round(at.top), edge: getComputedStyle(it).borderTopColor !== "rgba(0, 0, 0, 0)" && parseFloat(getComputedStyle(it).borderTopWidth) > 0, seen: at.left >= 0 && at.right <= innerWidth };
  }));
  expect(drawn.filter((it) => !it.edge || !it.seen)).toEqual([]);
  const rows = [...new Set(drawn.map((it) => it.top))].map((top) => drawn.filter((it) => it.top === top));
  expect(rows.length).toBeGreaterThan(1);
  expect(new Set(rows.map((row) => Math.min(...row.map((it) => it.left)))).size).toBe(1);
  expect(new Set(rows.map((row) => Math.max(...row.map((it) => it.right)))).size).toBe(1);
}

describe("sections on a phone", () => {
  // The ninth assessment asked for the same single row as on the other stages; every name that has no room stays reachable.
  it.each([[320, {}], [390, { locale: "en" }], [390, { rtl: true, locale: "en" }]] as const)("of Plan are one row with a list at its end at %i px", async (width, look) => {
    await on({ ...PHONE, viewport: { width, height: 844 } }, look, async (page) => {
      // The example project has a filled plan: all seven of its sections.
      await page.goto(`${base()}/projects/new`);
      await page.getByTestId("starter-option-example-landing").click();
      await page.locator("form button[type=submit]").first().click();
      await page.waitForURL(/\/p\/[^/]+\/design/);
      await page.goto(`${/^.*\/p\/[^/]+/.exec(page.url())![0]}/plan`);
      const more = page.getByTestId("stage-subnav-more");
      await more.waitFor();
      const drawn = await page.locator(".lh-subnav-item:visible").evaluateAll((all) => all.map((it) => ({ at: it.getBoundingClientRect(), cut: it.scrollWidth > it.clientWidth })).map(({ at, cut }) => ({ top: Math.round(at.top), out: at.left < 0 || at.right > innerWidth, cut, low: at.height < 44 })));
      expect(new Set(drawn.map((it) => it.top)).size).toBe(1);
      expect(drawn.filter((it) => it.out || it.cut || it.low)).toEqual([]);
      await more.click();
      const listed = page.locator(".lh-subnav [role=menuitem]");
      expect(drawn.length - 1 + (await listed.count())).toBe(7);
      const menu = await page.locator(".lh-subnav [role=menu]").evaluate((it) => { const at = it.getBoundingClientRect(); return at.left >= 0 && at.right <= innerWidth; });
      expect(menu).toBe(true);
    });
  }, 60_000);

  // The list button is named after the open part, so its width changes with it: the row must settle for every pair.
  it.each([["pl", {}], ["en, right to left", { rtl: true, locale: "en" }]] as const)("of Plan settle at every width with every part open (%s)", async (_, look) => {
    await on({ ...PHONE, viewport: { width: 320, height: 844 } }, look, async (page) => {
      const broken: string[] = [];
      page.on("pageerror", (error) => broken.push(error.message));
      await page.goto(`${base()}/projects/new`);
      await page.getByTestId("starter-option-example-landing").click();
      await page.locator("form button[type=submit]").first().click();
      await page.waitForURL(/\/p\/[^/]+\/design/);
      await page.goto(`${/^.*\/p\/[^/]+/.exec(page.url())![0]}/plan`);
      await page.getByTestId("stage-subnav-more").waitFor();
      const parts = await page.locator(".lh-subnav [data-target]").evaluateAll((all) => all.map((it) => (it as HTMLElement).dataset.target!));
      expect(parts.length).toBe(7);
      const faults: string[] = [];
      for (const part of parts) {
        await page.setViewportSize({ width: 320, height: 844 });
        await page.waitForTimeout(100);
        const inRow = page.locator(`.lh-subnav [data-target="${part}"]`);
        if (await inRow.isVisible()) await inRow.click();
        else {
          await page.getByTestId("stage-subnav-more").click();
          await page.getByTestId(`stage-part-${part}`).click();
        }
        for (let width = 320; width <= 430; width += 5) {
          await page.setViewportSize({ width, height: 844 });
          const state = await page.evaluate(() => new Promise<{ out: number; marked: number }>((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
            const drawn = [...document.querySelectorAll<HTMLElement>(".lh-subnav-item")].filter((it) => it.checkVisibility());
            done({
              out: drawn.filter((it) => { const at = it.getBoundingClientRect(); return at.left < 0 || at.right > innerWidth || it.scrollWidth > it.clientWidth; }).length,
              marked: drawn.filter((it) => it.matches("[aria-current], .lh-subnav-item--here")).length,
            });
          }))));
          if (state.out || state.marked !== 1) faults.push(`${part} at ${width}: ${JSON.stringify(state)}`);
        }
      }
      expect(broken).toEqual([]);
      expect(faults).toEqual([]);
    });
  }, 90_000);

  it.each([320, 390])("of Connections make one block at %i px", async (width) => {
    await on({ ...PHONE, viewport: { width, height: 844 } }, {}, async (page) => {
      await page.goto(`${base()}/settings/connections`);
      await page.locator(".lh-connection-entry").first().waitFor();
      await even(page, ".lh-connection-entry");
    });
  }, 60_000);
});
