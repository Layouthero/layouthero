/** @vitest-environment node */
// Assessment 9, item 1: small grey text on the work pages. Body 14/21 and labels 13/18; information pages read at 15/24.
import type { BrowserContextOptions, Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { directions, explored, faulty } from "./assessment7.shared.ts";

const app = useApp();
const { on, base } = app;

/** Every work page and the parts of those that have several, one after another. */
async function tour(options: BrowserContextOptions, look: Look, see: (page: Page, where: string) => Promise<void>): Promise<void> {
  await on(options, look, async (page) => {
    await page.goto(`${base()}/projects/new`);
    await page.locator(".lh-starter-card img").first().waitFor();
    await see(page, "new");
    await page.getByLabel(/Nazwa projektu/).fill("Pierwszy");
    await page.getByTestId("starter-option-example-landing").click();
    await page.locator("form button[type=submit]").first().click();
    await page.waitForURL(/\/p\/[^/]+\/design/);
    const root = /^.*\/p\/[^/]+/.exec(page.url())![0];
    await page.goto(`${root}/plan`);
    await page.locator(".lh-plan-card").first().waitFor();
    await see(page, "plan");
    await page.getByTestId("plan-mode-edit").click();
    await see(page, "plan-edit");
    await page.goto(`${root}/explore`);
    await page.locator("main h1").first().waitFor();
    await see(page, "explore-none");
    await page.goto(`${root}/deliver`);
    await page.getByTestId("export-files").waitFor();
    await see(page, "deliver");
    for (const part of ["diagnostics", "preview", "code", "export-areas"] as const) {
      await openDeliverPart(page, part);
      await see(page, `deliver-${part}`);
    }
    await page.goto(`${base()}/projects`);
    await page.locator("[data-testid='project-card']").first().waitFor();
    await see(page, "projects");
    await page.goto(`${base()}/projects?layout=rows`);
    await page.locator("main h1").first().waitFor();
    await see(page, "projects-rows");
    for (const [path, where] of [["settings/connections", "connections"], ["settings/preferences", "preferences"], ["product", "product"], ["starter-materials", "materials"]] as const) {
      await page.goto(`${base()}/${path}`);
      await page.locator("main h1").first().waitFor();
      await see(page, where);
    }
    const reviewed = await importDocument(page, base(), faulty(2));
    await page.goto(`${base()}/p/${reviewed}/review`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt/ }).first().click();
    await page.getByTestId("finding-fix").first().waitFor();
    await see(page, "review");
  });
  await explored(app, options, look, async (page) => {
    await directions(page);
    await see(page, "explore-results");
  });
}

/** Text of the page area under the label size, and how far the page or its area scrolls sideways. */
async function read(page: Page): Promise<{ small: string[]; sideways: number }> {
  await page.waitForTimeout(500);
  return page.evaluate(() => {
    const main = document.querySelector("main")!;
    const small = new Set<string>();
    const tell = (el: Element) => {
      const size = parseFloat(getComputedStyle(el).fontSize);
      // Text of no size is not on the screen: a small picture of a project says its state to a screen reader and in its tip.
      if (size > 0 && size < 13 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !el.closest(".lh-sr-only, svg"))
        small.add(`${size} ${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? el.parentElement!.getAttribute("class")}`);
    };
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent!.trim()) tell(node.parentElement!);
    for (const field of main.querySelectorAll("input, select, textarea")) tell(field);
    // The larger text leaves fields and lists at their one height.
    for (const field of main.querySelectorAll("select, input:not([type='checkbox'], [type='radio'], [type='file'], [type='range'], [type='color'])")) {
      const height = field.getBoundingClientRect().height;
      if (matchMedia("(pointer: fine)").matches && height > 32 && height < 40 && Math.abs(height - 34) > 0.5) small.add(`${height} px high: ${field.id || field.getAttribute("class")}`);
    }
    for (const group of main.querySelectorAll(".lh-segmented")) {
      const height = group.getBoundingClientRect().height;
      if (matchMedia("(pointer: fine)").matches && group.checkVisibility() && height > 34.5 && height < 40) small.add(`${height} px high: ${group.getAttribute("class")} ${group.getAttribute("data-testid")}`);
    }
    // Nothing to read or press stands over the edge of the window.
    for (const field of main.querySelectorAll("input, select, textarea, button")) {
      const box = field.getBoundingClientRect();
      const scrolls = field.closest(".lh-subnav, .lh-code, .lh-code-tabs, [data-scrolls]");
      if (box.width > 1 && !scrolls && field.checkVisibility() && (box.left < -0.5 || box.right > window.innerWidth + 0.5)) small.add(`over the edge: ${field.getAttribute("data-testid") ?? field.getAttribute("class")}`);
    }
    return { small: [...small], sideways: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - window.innerWidth) };
  });
}

/** Sentences a person reads: the body size on a work page. */
const PROSE: Record<string, string> = {
  new: ".lh-starter-desc",
  plan: ".lh-plan-screens > li > p",
  deliver: ".lh-deliver-card > p:not(.lh-hint)",
  "deliver-diagnostics": ".lh-diagnostics-list .lh-finding-message",
  preferences: ".lh-setting-row-text p",
  connections: ".lh-connection-later > p",
  review: ".lh-finding-advice",
  "explore-results": ".lh-explore-summary",
};
const INFO = ["product", "materials"];
const style = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => `${getComputedStyle(el).fontSize} ${getComputedStyle(el).lineHeight}`);

describe("Text of the work pages", () => {
  it("is 14/21 with nothing under 13, and 15/24 with tables at 14 where one reads", async () => {
    const wrong: string[] = [];
    await tour({}, {}, async (page, where) => {
      const { small } = await read(page);
      wrong.push(...small.map((one) => `${where}: ${one}`));
      const area = await style(page, "main");
      const meant = INFO.includes(where) ? "15px 24px" : "14px 21px";
      if (area !== meant) wrong.push(`${where}: the area is ${area}`);
      if (PROSE[where]) {
        const size = (await style(page, PROSE[where])).split(" ")[0];
        if (size !== "14px") wrong.push(`${where}: ${PROSE[where]} is ${size}`);
      }
      if (where === "materials" && !(await style(page, ".lh-doc-table td")).startsWith("14px")) wrong.push("materials: table");
    });
    expect(wrong).toEqual([]);
  }, 300_000);

  it.each([["320", { viewport: { width: 320, height: 720 } }], ["390", PHONE], ["1024", { viewport: { width: 1024, height: 768 } }]] as const)("does not scroll sideways at %s px with longer texts, right to left", async (_width, options) => {
    const wide: string[] = [];
    await tour(options, { rtl: true }, async (page, where) => {
      const { sideways, small } = await read(page);
      if (sideways > 1) wide.push(`${where}: ${sideways} px`);
      wide.push(...small.map((one) => `${where}: ${one}`));
    });
    expect(wide).toEqual([]);
  }, 300_000);

  it("leaves the editor and the header as they were", async () => {
    await on({}, {}, async (page) => {
      await page.goto(`${base()}/projects/new`);
      await page.getByLabel(/Nazwa projektu/).fill("Drugi");
      await page.getByTestId("starter-option-example-landing").click();
      await page.locator("form button[type=submit]").first().click();
      await page.waitForURL(/\/p\/[^/]+\/design/);
      await page.locator(".lh-design").first().waitFor();
      expect(await style(page, "main")).toBe("13px 19px");
      expect(await page.locator("main").evaluate((main) => getComputedStyle(main).getPropertyValue("--type-label-size"))).toBe("12px");
      expect((await style(page, "header")).split(" ")[0]).toBe("13px");
      await page.goto(`${base()}/projects`);
      await page.locator("main h1").waitFor();
      expect((await style(page, "header")).split(" ")[0]).toBe("13px");
    });
  });
});
