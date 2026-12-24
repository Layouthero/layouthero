/**
 * @vitest-environment node
 *
 * What the seventh assessment of the look found in the preferences and on the pages to read, in the production build in
 * headless Chromium.
 */
import type { Locator } from "playwright";
import { describe, expect, it } from "vitest";
import { box, PHONE, useApp } from "./assessment6.shared.ts";

const { on, base } = useApp();

describe("Preferences", () => {
  const NAMES = {
    pl: { look: "Przywróć wygląd", keys: "Przywróć wszystkie skróty", noLook: "Wygląd jest początkowy, nie ma czego przywracać.", noKeys: "Nie masz własnych skrótów, nie ma czego przywracać." },
    en: { look: "Restore appearance", keys: "Restore all shortcuts", noLook: "The appearance is the original one, there is nothing to restore.", noKeys: "You have no shortcuts of your own, there is nothing to restore." },
  };
  const drawn = (button: Locator) => button.evaluate((it) => { const { backgroundColor, borderTopColor, borderTopWidth, color, height, opacity } = getComputedStyle(it); return { backgroundColor, borderTopColor, borderTopWidth, color, height, opacity }; });

  it.each([["pl", "light", {}], ["en", "dark", {}], ["pl", "light", PHONE]] as const)("the two ways back look the same, and one that has nothing to give back says why (%s, %s)", async (locale, theme, options) => {
    const names = NAMES[locale];
    // Nothing was changed: both are off, and both say why.
    await on({ ...options, colorScheme: theme }, { locale, preferences: { theme: "system", density: "comfortable" } }, async (page) => {
      await page.goto(`${base()}/settings/preferences`);
      const [look, keys] = [page.getByRole("button", { name: names.look }), page.getByRole("button", { name: names.keys })];
      await look.waitFor();
      expect(await look.isDisabled()).toBe(true);
      expect(await keys.isDisabled()).toBe(true);
      expect(await drawn(keys)).toEqual(await drawn(look));
      expect((await drawn(keys)).borderTopColor).not.toBe((await drawn(keys)).backgroundColor);
      for (const words of [names.noLook, names.noKeys]) await page.getByText(words, { exact: true }).waitFor();
    });
    // Both were changed: both are on, in one look, at one place of their cards.
    await on(options, { locale, theme, preferences: { theme, density: "compact", keymap: { profile: "custom", overrides: { rect: "Mod+J" } } } }, async (page) => {
      await page.goto(`${base()}/settings/preferences`);
      const [look, keys] = [page.getByRole("button", { name: names.look }), page.getByRole("button", { name: names.keys })];
      await look.waitFor();
      expect(await keys.isEnabled()).toBe(true);
      expect(await drawn(keys)).toEqual(await drawn(look));
      const end = (button: Locator, side: "left" | "right") => button.evaluate((it, edge) => Math.round(it.closest(".lh-settings-section")!.getBoundingClientRect()[edge] - it.getBoundingClientRect()[edge]), side);
      const side = options === PHONE ? "left" : "right";
      expect(Math.abs((await end(keys, side)) - (await end(look, side)))).toBeLessThanOrEqual(1);
      await keys.focus();
      await page.keyboard.press("Enter");
      await page.getByText(names.noKeys, { exact: true }).waitFor();
      // The groups start closed: the shortcuts are read in an open one.
      await page.locator(".lh-keymap-groups summary").first().click();
      expect(await page.getByTestId("keymap-binding-rect").innerText()).toBe("R");
    });
  });
});

describe("Preferences on a phone", () => {
  it("the keys of two shortcuts do not touch", async () => {
    await on(PHONE, {}, async (page) => {
      await page.goto(`${base()}/settings/preferences`);
      // The groups start closed.
      await page.locator(".lh-keymap-groups summary").first().click();
      const keys = page.locator(".lh-keymap-groups details[open] .lh-keymap-key");
      await keys.first().waitFor();
      const gaps = await keys.evaluateAll((all) => all.slice(1).map((key, i) => key.getBoundingClientRect().top - all[i]!.getBoundingClientRect().bottom));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4);
    });
  });
});

describe("Pages to read", () => {
  it("the English guide has no Polish name in it, and the way to report is said once", async () => {
    await on({}, { locale: "en" }, async (page) => {
      await page.goto(`${base()}/starter-materials`);
      const guide = page.getByTestId("starter-material-przewodnik");
      await guide.waitFor();
      expect(await guide.innerText()).not.toMatch(/Pierwsze|minut\b/);
      await page.goto(`${base()}/product`);
      expect((await page.getByTestId("product-report").innerText()).match(/vulnerability/gi)).toHaveLength(1);
    });
  });

  it.each(["pl", "en"] as const)("headings of one level have one size (%s)", async (locale) => {
    await on({}, { locale }, async (page) => {
      for (const path of ["/product", "/starter-materials"]) {
        await page.goto(`${base()}${path}`);
        await page.locator(".lh-doc-page h2").first().waitFor();
        const looks = await page.locator(".lh-doc-page h2").evaluateAll((all) => all.map((it) => { const { fontSize, fontWeight, letterSpacing } = getComputedStyle(it); return [fontSize, fontWeight, letterSpacing].join(); }));
        expect(looks.length).toBeGreaterThan(2);
        expect(new Set(looks).size, `${path}: ${looks.join(" | ")}`).toBe(1);
      }
    });
  });

  it.each([[1440, {}], [390, PHONE]] as const)("what follows the steps stands clear of them (%i)", async (_width, options) => {
    await on(options, {}, async (page) => {
      for (const path of ["/product", "/starter-materials"]) {
        await page.goto(`${base()}${path}`);
        const steps = page.locator(".lh-doc-page ol").first();
        await steps.waitFor();
        const { between, after } = await steps.evaluate((list) => {
          const [one, two] = [...list.children].map((it) => it.getBoundingClientRect());
          return { between: two!.top - one!.bottom, after: list.nextElementSibling!.getBoundingClientRect().top - list.getBoundingClientRect().bottom };
        });
        expect(after, path).toBeGreaterThanOrEqual(1.8 * between);
      }
    });
  });

  it.each([[1440, {}], [1024, { viewport: { width: 1024, height: 768 } }], [390, PHONE]] as const)("a shortcut stands near its name (%i)", async (_width, options) => {
    await on(options, {}, async (page) => {
      await page.goto(`${base()}/starter-materials`);
      const table = page.locator(".lh-doc-table");
      await table.waitFor();
      const far = await table.locator("tbody tr").evaluateAll((rows) =>
        Math.max(...rows.map((row) => {
          const name = document.createRange();
          name.selectNodeContents(row.children[0]!);
          return row.querySelector("code")!.getBoundingClientRect().left - name.getBoundingClientRect().right;
        })));
      expect(far).toBeLessThan(360);
      expect((await box(table)).width).toBeGreaterThan(300);
    });
  });

  it("the pages use words of a person who designs", async () => {
    await on({}, {}, async (page) => {
      for (const path of ["/product", "/starter-materials"]) {
        await page.goto(`${base()}${path}`);
        await page.locator(".lh-doc-page h2").first().waitFor();
        expect(await page.locator(".lh-doc-page").innerText()).not.toMatch(/hosting|zestaw(u)? Forma|AI w chmurze\)/);
      }
      expect(await page.getByTestId("deferred-przewodnik").innerText()).toBe("Jeszcze nie działa: publikacja strony w internecie.");
      expect(parseFloat(await page.getByTestId("deferred-przewodnik").evaluate((it) => getComputedStyle(it).fontSize))).toBeGreaterThanOrEqual(13);
    });
  });
});
