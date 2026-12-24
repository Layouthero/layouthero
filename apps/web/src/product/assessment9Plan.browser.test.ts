/** @vitest-environment node */
// The ninth assessment, Plan: the buttons of a part say what they do, the brief can be corrected as every other part,
// and the steps of the first project stand under the title of every stage.
import { describe, expect, it } from "vitest";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { quiet } from "./assessment8.shared.ts";

const { on, base } = useApp();

const example = (options: object, look: Look, visit: (page: import("playwright").Page, project: string) => Promise<void>) =>
  on(options, look, async (page) => {
    await page.goto(`${base()}/projects/new`);
    await page.getByTestId("starter-option-example-landing").click();
    await page.locator("form button[type=submit]").first().click();
    await page.waitForURL(/\/p\/[^/]+\/design/);
    await visit(page, /^.*\/p\/[^/]+/.exec(page.url())![0]);
  });

describe("the parts of Plan", () => {
  it.each([["1440", {}, {}], ["1024", { viewport: { width: 1024, height: 768 } }, { theme: "dark", locale: "en" }], ["390", PHONE, {}], ["right to left", {}, { rtl: true, locale: "en" }]] as [string, object, Look][])("at %s have buttons with words, and no name is cut", async (_, options, look) => {
    await example(options, look, async (page, project) => {
      await page.goto(`${project}/plan`);
      const heads = page.locator(".lh-plan-card-head");
      await heads.first().waitFor();
      const found = await heads.evaluateAll((all) => all.map((head) => ({
        words: [...head.querySelectorAll("button > span")].map((it) => it.getBoundingClientRect().width > 10),
        cut: head.scrollWidth > head.clientWidth + 1 || head.querySelector("h2")!.scrollWidth > head.querySelector("h2")!.clientWidth,
      })));
      // Six parts: the brief has one button, the others two.
      expect(found.map((it) => it.words.length)).toEqual([1, 2, 2, 2, 2, 2]);
      expect(found.filter((it) => it.cut || it.words.includes(false))).toEqual([]);
    });
  }, 90_000);

  it("the brief is corrected in a field that has the focus, and the words are there after a reload", async () => {
    await example({}, {}, async (page, project) => {
      await page.goto(`${project}/plan`);
      await quiet(page);
      const edit = page.getByRole("button", { name: "Popraw: Brief produktu" });
      await edit.focus();
      await page.keyboard.press("Enter");
      const field = page.getByTestId("brief-summary");
      await expect.poll(() => field.evaluate((it) => it === document.activeElement)).toBe(true);
      const version = page.getByTestId("brief-version");
      const before = await version.innerText();
      await field.fill("Strona pracowni, która sprzedaje naczynia.");
      // The version at the end of the plan is the one that is stored.
      await expect.poll(async () => (await version.innerText()) !== before).toBe(true);
      await page.reload();
      await page.getByText("Strona pracowni, która sprzedaje naczynia.").first().waitFor();
    });
  }, 90_000);
});

describe("the steps of the first project", () => {
  it.each([["1440", {}], ["390", PHONE]] as [string, object][])("stand under the title of every stage, over the canvas of Design (%s)", async (_, options) => {
    await example(options, {}, async (page, project) => {
      const strip = page.locator(".lh-tutorial");
      await strip.waitFor();
      for (const stage of ["plan", "explore", "review", "deliver"]) {
        await page.goto(`${project}/${stage}`);
        await strip.waitFor();
        // On a busy computer the page draws its parts again after the strip came: measure it when it stands.
        await expect.poll(() => strip.boundingBox()).not.toBeNull();
        const [title, steps] = [await box(page.getByRole("heading", { level: 1 })), await box(strip)];
        expect(steps.y).toBeGreaterThanOrEqual(title.y + title.height);
        expect(await strip.count()).toBe(1);
      }
    });
  }, 90_000);
});
