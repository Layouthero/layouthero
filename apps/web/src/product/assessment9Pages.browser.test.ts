/** @vitest-environment node */
// The ninth assessment, the pages around the editor: Review shows the place of a finding, Deliver says why the page is
// wide and shows its buttons at once, Play keeps its words, and New project, Projects and Connections fit a phone.
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { faulty, pair } from "./assessment7.shared.ts";
import { quiet } from "./assessment8.shared.ts";

const { on, base } = useApp();
const TABLET = { viewport: { width: 1024, height: 768 } };
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

describe("Review", () => {
  it.each([["1440", {}, {}], ["1024", TABLET, { theme: "dark", locale: "en" }], ["390", PHONE, {}], ["right to left", {}, { rtl: true, locale: "en" }]] as [string, object, Look][])("shows the place of the finding, or the whole page (%s)", async (_, options, look) => {
    await on(options, look, async (page) => {
      const id = await importDocument(page, base(), faulty(1));
      await page.goto(`${base()}/p/${id}/review`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt|Run audit|Run the audit/ }).first().click();
      const picture = page.getByTestId("quality-audit").getByTestId("page-picture");
      const range = page.getByTestId("review-picture-range");
      await range.waitFor();
      // The picture is drawn again when the audit is ready.
      await page.waitForTimeout(300);
      await picture.getByTestId("page-mark").first().waitFor();
      // The picture of the whole page; over it lies the part the engine draws again at the size it is shown.
      const sheet = picture.locator("img:not(.lh-page-part)");
      const drawn = async () => ({ image: await box(sheet), mark: await box(picture.getByTestId("page-mark").first()), frame: await box(picture) });
      const near = await drawn();
      // The whole mark is in sight, larger than on the whole page, and the page is not blown up beyond twice its size.
      expect(near.mark.x).toBeGreaterThanOrEqual(near.frame.x);
      expect(near.mark.x + near.mark.width).toBeLessThanOrEqual(near.frame.x + near.frame.width);
      expect(near.mark.y).toBeGreaterThanOrEqual(near.frame.y);
      expect(near.mark.y + near.mark.height).toBeLessThanOrEqual(near.frame.y + near.frame.height);
      expect(near.image.width / (await sheet.evaluate((it: HTMLImageElement) => it.naturalWidth))).toBeLessThanOrEqual(2.01);
      const whole = range.getByRole("button").nth(1);
      await whole.focus();
      await page.keyboard.press("Enter");
      expect(await whole.getAttribute("aria-pressed")).toBe("true");
      const far = await drawn();
      expect(near.mark.width).toBeGreaterThan(far.mark.width * 1.3);
      expect(await fits(page)).toBe(true);
      // The card does not repeat the name of the section.
      expect(await page.locator("#quality-audit-heading").innerText()).toMatch(/^(Wynik audytu|Audit result)/);
    });
  }, 90_000);
});

describe("Deliver", () => {
  it.each(["pl", "en"] as const)("says that the frames stand side by side, and names them (%s)", async (locale) => {
    await on({}, { locale }, async (page) => {
      const id = await importDocument(page, base(), pair());
      await page.goto(`${base()}/p/${id}/deliver`);
      await openDeliverPart(page, "export");
      // The row says the width in one sentence; why it is that wide opens under it (the eleventh assessment).
      await page.locator(".lh-export-packages > [data-role='web'] summary").click();
      const said = (await page.getByTestId("web-side-why").innerText()).replace(/[\u2066-\u2069]/g, "");
      expect(said).toContain(locale === "pl" ? "bo ramki stoją obok siebie w jednym pliku" : "because the frames stand side by side in one file");
      expect(said).toContain("Landing / Desktop, Landing / Mobile");
    });
  }, 60_000);

  it("has the buttons of the images on the first screen of a phone, and no word of the code cut at its hyphen", async () => {
    await on(PHONE, {}, async (page) => {
      const id = await importDocument(page, base(), pair());
      await page.goto(`${base()}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      // While the files are made, a line that says so stands above the images.
      await page.getByRole("button", { name: "Odśwież pliki" }).waitFor();
      await quiet(page);
      await page.locator("main").evaluate((main) => main.scrollTo(0, 0));
      const button = await box(page.getByTestId("export-area-take"));
      const foot = await box(page.locator(".lh-statusbar"));
      expect(button.y + button.height).toBeLessThanOrEqual(foot.y);
      await openDeliverPart(page, "code");
      const words = page.locator(".lh-code-word");
      await words.first().waitFor();
      expect(await words.evaluateAll((all) => all.filter((it) => it.getClientRects().length > 1).map((it) => it.textContent))).toEqual([]);
      expect(await page.locator(".lh-code-line").evaluateAll((all) => all.filter((it) => it.scrollWidth > it.clientWidth).length)).toBe(0);
    });
  }, 90_000);
});

describe("Play", () => {
  it.each([["1024", TABLET, true], ["768", { viewport: { width: 768, height: 1024 } }, false]] as [string, object, boolean][])("at %s px the list of links has its word or no number", async (_, options, words) => {
    await on(options, {}, async (page) => {
      const id = await importDocument(page, base(), pair());
      await page.goto(`${base()}/p/${id}/play`);
      await page.getByTestId("play-frame-img").waitFor();
      expect((await box(page.getByTestId("play-list-toggle").locator(".lh-play-label"))).width > 1).toBe(words);
      expect(await page.locator(".lh-play-count").isVisible()).toBe(words);
      const name = page.getByTestId("play-frame-name");
      expect(await name.evaluate((it) => it.scrollWidth <= it.clientWidth)).toBe(true);
      expect(await fits(page)).toBe(true);
    });
  }, 60_000);
});

describe("on a phone", () => {
  it("New project shows the first example with its name, and the line of the foot goes from edge to edge", async () => {
    await on(PHONE, {}, async (page) => {
      await page.goto(`${base()}/projects/new`);
      await page.locator(".lh-starter-card img").first().waitFor();
      await quiet(page);
      const name = await box(page.getByTestId("starter-option-example-landing").locator("strong"));
      const foot = await box(page.locator(".lh-new-project-actions"));
      expect(name.y + name.height).toBeLessThanOrEqual(foot.y);
      const start = page.getByRole("radio", { name: /Telefon/ });
      expect((await start.textContent())!.replace(/[\u2066-\u2069]/g, "")).toMatch(/390\s×\s844/);
      expect((await box(start)).height).toBeGreaterThanOrEqual(44);
      // Every name of an empty start lies inside its card, and no ring lies on a picture.
      expect(await page.locator(".lh-starter-card--blank").evaluateAll((all) => all.filter((card) => {
        const [at, words, ring, picture] = [card, ...[".lh-starter-desc", ".lh-starter-check", ".lh-starter-picture"].map((part) => card.querySelector(part)!)].map((it) => it!.getBoundingClientRect());
        const strong = card.querySelector("strong")!;
        return strong.scrollWidth > strong.clientWidth || strong.getBoundingClientRect().right > at!.right || words!.width > 1 || ring!.left < picture!.right - 1;
      }).length)).toBe(0);
      expect(await fits(page)).toBe(true);
    });
  }, 60_000);

  it("Projects begins its list within 220 px, and the order can be chosen", async () => {
    await on(PHONE, {}, async (page) => {
      await importDocument(page, base(), pair());
      await page.goto(`${base()}/projects`);
      const card = page.locator(".lh-project-card").first();
      await card.waitFor();
      expect((await box(card)).y - (await box(page.locator("h1"))).y).toBeLessThan(220);
      const sort = page.getByTestId("projects-sort-menu");
      expect((await box(sort)).width).toBeGreaterThanOrEqual(44);
      expect(await sort.getAttribute("aria-label")).toBe("Sortowanie projektów, Ostatnio zmienione");
      await sort.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Nazwa: A–Z" }).click();
      expect(await sort.getAttribute("aria-label")).toBe("Sortowanie projektów, Nazwa: A–Z");
      await page.getByTestId("projects-layout-rows").click();
      expect((await box(page.locator(".lh-project-row .lh-project-preview").first())).width).toBeGreaterThanOrEqual(80);
      expect(await fits(page)).toBe(true);
    });
  }, 60_000);

  it.each([320, 390])("Connections are a list with the state at the end of each line (%i px)", async (width) => {
    await on({ ...PHONE, viewport: { width, height: 844 } }, {}, async (page) => {
      await page.goto(`${base()}/settings/connections`);
      const entries = page.locator(".lh-connection-entry");
      await entries.first().waitFor();
      const places = await entries.evaluateAll((all) => all.map((it) => { const at = it.getBoundingClientRect(); return [at.left, at.width]; }));
      expect(places).toHaveLength(5);
      expect(new Set(places.map(String)).size).toBe(1);
      expect(await page.locator(".lh-connection-name").evaluateAll((all) => all.every((it) => it.getClientRects().length === 1))).toBe(true);
      expect(await fits(page)).toBe(true);
    });
  }, 60_000);
});

describe("on a computer", () => {
  it.each([["1440", {}, {}], ["1024", TABLET, { theme: "dark" }]] as [string, object, Look][])("the line over the foot of New project reaches both edges, the words of an empty start stand under its name, rows of projects have pictures to know them by (%s)", async (_, options, look) => {
    await on(options, look, async (page) => {
      await page.goto(`${base()}/projects/new`);
      expect(await page.locator(".lh-starter-card--blank").evaluateAll((all) => all.filter((card) => { const [name, words] = ["strong", ".lh-starter-desc"].map((it) => card.querySelector(it)!.getBoundingClientRect()); return Math.abs(name!.left - words!.left) > 1 || words!.top < name!.bottom - 1; }).length)).toBe(0);
      const line = await page.locator(".lh-new-project-actions").evaluate((bar) => { const css = getComputedStyle(bar, "::after"); return [css.boxShadow !== "none", css.clipPath.startsWith("inset(0px -"), css.height]; });
      expect(line).toEqual([true, true, "1px"]);
      expect(await page.locator("main").evaluate((main) => main.scrollWidth <= main.clientWidth)).toBe(true);
      await importDocument(page, base(), pair());
      await page.goto(`${base()}/projects`);
      await page.getByTestId("projects-layout-rows").click();
      expect((await box(page.locator(".lh-project-row .lh-project-preview").first())).width).toBeGreaterThanOrEqual(100);
    });
  }, 60_000);
});
