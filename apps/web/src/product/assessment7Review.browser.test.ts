/**
 * @vitest-environment node
 *
 * What the seventh assessment of the look found in Review, in the production build in headless Chromium.
 */
import type { BrowserContextOptions, Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { faulty } from "./assessment7.shared.ts";

const { on, base } = useApp();

async function audited(pale: number, options: BrowserContextOptions, look: Look, visit: (page: Page) => Promise<void>): Promise<void> {
  await on(options, look, async (page) => {
    const id = await importDocument(page, base(), faulty(pale));
    await page.goto(`${base()}/p/${id}/review`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt|Run audit|Run the audit/ }).first().click();
    await page.locator(".lh-finding-row").first().waitFor();
    await page.getByTestId("quality-audit").getByTestId("page-picture").waitFor();
    await page.getByTestId("quality-loading").waitFor({ state: "detached" });
    await visit(page);
  });
}

describe("the words of the audit", () => {
  it.each([
    ["pl", /^1 błąd$/, /^1 ostrzeżenie$/, "Waga", "Popraw automatycznie: 1"],
    ["en", /^1 error$/, /^1 warning$/, "Severity", "Fix automatically: 1"],
  ] as const)("numbers and words agree, and a button says how much it repairs (%s)", async (locale, error, warning, column, button) => {
    await audited(1, {}, { locale }, async (page) => {
      const said = async (level: string) => (await page.locator(`[data-testid='quality-tiles'] [data-severity='${level}']`).innerText()).replace(/\s+/g, " ").trim();
      expect(await said("error")).toMatch(error);
      expect(await said("warning")).toMatch(warning);
      expect((await page.getByTestId("finding-list").locator("th").first().innerText()).trim()).toBe(column);
      expect((await page.getByTestId("fix-open-all").innerText()).trim()).toBe(button);
    });
  }, 60_000);
});

describe("the card of the audit", () => {
  it.each([["1440", { viewport: { width: 1440, height: 900 } }], ["1024", { viewport: { width: 1024, height: 768 } }], ["390", PHONE]] as const)("has one distance between its parts at %s px", async (_name, options) => {
    await audited(1, options, {}, async (page) => {
      const gaps = await page.getByTestId("quality-audit").evaluate((card) => {
        const parts = [...card.children].map((part) => part.getBoundingClientRect()).filter((part) => part.height > 0);
        return parts.slice(1).map((part, i) => Math.round(part.top - parts[i]!.bottom));
      });
      expect(gaps.length).toBeGreaterThanOrEqual(4);
      expect([...new Set(gaps)]).toEqual([16]);
    });
  }, 60_000);

  it("the list and the picture start on one line, and the picture stays in view beside a long list", async () => {
    await audited(12, {}, {}, async (page) => {
      const picture = page.getByTestId("quality-audit").getByTestId("page-picture");
      const [list, beside] = await page.evaluate(() => [".lh-table-wrap", ".lh-page-picture"].map((part) => document.querySelector(`.lh-review-split ${part}`)!.getBoundingClientRect().top));
      expect(Math.abs(list! - beside!), `${list} ${beside}`).toBeLessThanOrEqual(1);
      await page.locator(".lh-finding-row").nth(10).evaluate((row) => row.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(100);
      const [at, main] = [await box(picture), await box(page.locator("#main"))];
      expect(at.y).toBeGreaterThanOrEqual(main.y);
      expect(at.y + at.height).toBeLessThanOrEqual(main.y + main.height);
    });
  }, 60_000);

  it.each([["a computer", {}, 28], ["a phone", PHONE, 44]] as const)("the picture opens large from a button beside its name on %s, also with the keyboard", async (_name, options, size) => {
    await audited(1, options, {}, async (page) => {
      const button = page.getByTestId("review-enlarge");
      const [at, picture] = [await box(button), await box(page.getByTestId("quality-audit").getByTestId("page-picture"))];
      expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(size);
      expect(at.y + at.height).toBeLessThanOrEqual(picture.y);
      // Beside the list stands the place of the finding (the ninth assessment); the window shows the page around it.
      await page.getByTestId("review-picture-range").getByRole("button").nth(1).click();
      const small = await box(page.getByTestId("quality-audit").getByTestId("page-picture").locator("img"));
      await button.focus();
      await page.keyboard.press("Enter");
      const large = page.getByTestId("review-enlarge-large").locator("img");
      await large.waitFor();
      // The room of the window: the height gives the measure for a page this high.
      expect((await box(large)).height).toBeGreaterThan(small.height * 1.05);
      expect(await page.getByTestId("review-enlarge-large").getByTestId("page-mark").count()).toBe(1);
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("review-enlarge");
    });
  }, 60_000);

  it("on a phone the words of the chosen finding stay on the line of the others", async () => {
    await audited(1, PHONE, {}, async (page) => {
      const bodies = page.locator(".lh-finding-row .lh-finding-body");
      const starts = await bodies.evaluateAll((all) => all.map((it) => it.getBoundingClientRect().left));
      expect(starts.length).toBeGreaterThan(1);
      expect(await page.locator(".lh-finding-row[data-selected=true]").count()).toBe(1);
      expect(new Set(starts).size, starts.join()).toBe(1);
    });
  }, 60_000);
});
