/** @vitest-environment node */
// Assessment 9, item 2: the menu of Explore and of Plan keeps its places whatever the data is.
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { PHONE, useApp } from "./assessment6.shared.ts";
import { directions, explored } from "./assessment7.shared.ts";

const app = useApp();
const { on, base } = app;

/** The places of the menu: the name, and for an inactive one the reason a screen reader is told. */
const places = (page: Page) =>
  page.getByTestId("stage-subnav").locator("button").evaluateAll((buttons) =>
    buttons.map((button) => {
      const why = button.getAttribute("aria-describedby");
      return `${button.querySelector("span")!.textContent}${button.getAttribute("aria-disabled") ? ` – ${document.getElementById(why!)!.textContent}` : ""}`;
    }),
  );
const project = async (page: Page, starter: string) => {
  await page.goto(`${base()}/projects/new`);
  await page.getByLabel(/Nazwa projektu/).fill("Menu");
  await page.getByTestId(`starter-option-${starter}`).click();
  await page.locator("form button[type=submit]").first().click();
  await page.waitForURL(/\/p\/[^/]+\/design/);
  return /^.*\/p\/[^/]+/.exec(page.url())![0];
};
const EXPLORE = ["Zadanie", "Kierunki", "Co się różni", "Połącz zmiany"];

describe("The menu of a work page", () => {
  it("has the four places of Explore without a model, and says why they are inactive", async () => {
    await on({}, {}, async (page) => {
      await page.goto(`${await project(page, "example-landing")}/explore`);
      await page.getByTestId("explore-no-provider").waitFor();
      expect(await places(page)).toEqual([`${EXPLORE[0]} – Po połączeniu modelu`, ...EXPLORE.slice(1).map((name) => `${name} – Pojawi się po wygenerowaniu`)]);
      // The reason is there to read in the sidebar, and the keyboard reaches the place.
      expect(await page.locator(".lh-subnav-why").first().isVisible()).toBe(true);
      // Three places wait for the same thing: one sentence stands under them, not one under each.
      const said = () => page.locator(".lh-subnav-why").evaluateAll((all) => all.filter((why) => why.getBoundingClientRect().height > 2).map((why) => why.textContent));
      expect(await said()).toEqual(["Po połączeniu modelu", "Pojawią się po wygenerowaniu"]);
      await page.getByTestId("stage-subnav").locator("button").first().focus();
      await page.keyboard.press("ArrowDown");
      expect(await page.evaluate(() => document.activeElement!.querySelector("span")!.textContent)).toBe(EXPLORE[1]);
      expect(await page.locator("[aria-current='location']").count()).toBe(0);
    });
  });

  it("keeps the places of Explore from the task to the results", async () => {
    await explored(app, {}, {}, async (page) => {
      expect(await places(page)).toEqual([EXPLORE[0], ...EXPLORE.slice(1).map((name) => `${name} – Pojawi się po wygenerowaniu`)]);
      await directions(page);
      expect((await places(page)).map((place) => place.split(" – ")[0])).toEqual(EXPLORE);
      expect((await places(page)).slice(0, 2)).toEqual(EXPLORE.slice(0, 2));
      await page.getByRole("radio", { name: /Kilka zadań/ }).check({ force: true });
      await expect.poll(() => places(page)).toEqual(EXPLORE.map((name) => `${name} – Tylko przy kilku kierunkach`));
    });
  });

  it("has the same seven places of Plan for an empty project and for an example", async () => {
    const seen: string[][] = [];
    for (const starter of ["blank", "example-landing"]) {
      await on({}, {}, async (page) => {
        await page.goto(`${await project(page, starter)}/plan`);
        await page.getByTestId("plan-read").waitFor();
        seen.push(await places(page));
      });
    }
    expect(seen[1]).toHaveLength(7);
    // Every place of the empty plan says its state the same way: nothing. None is greyed while the others are not.
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0]!.filter((place) => place.includes(" – "))).toEqual([]);
  });

  it("leads the two parts an empty plan does not draw yet to where they start", async () => {
    await on({}, {}, async (page) => {
      await page.goto(`${await project(page, "blank")}/plan`);
      await page.getByTestId("plan-read").waitFor();
      const button = (target: string) => page.locator(`[data-testid="stage-subnav"] button[data-target="${target}"]`);
      for (const [place, lands] of [["brief-product-heading", "brief-traceability-heading"], ["brief-coverage-heading", "brief-inventory-heading"]] as const) {
        await button(place).focus();
        await page.keyboard.press("Enter");
        await expect.poll(() => page.locator(`#${lands}`).evaluate((heading) => heading.contains(document.activeElement) || heading === document.activeElement), { timeout: 15_000 }).toBe(true);
      }
    });
  });

  it("says the reason on a phone when an inactive place is pressed", async () => {
    await on(PHONE, {}, async (page) => {
      await page.goto(`${await project(page, "example-landing")}/explore`);
      await page.getByTestId("explore-no-provider").waitFor();
      const place = page.getByTestId("stage-subnav").locator("button").nth(1);
      await place.click({ force: true });
      expect(await page.locator(".lh-subnav-asked").textContent()).toBe("Pojawi się po wygenerowaniu");
    });
  });
});
