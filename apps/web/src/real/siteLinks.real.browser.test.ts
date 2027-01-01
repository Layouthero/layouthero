// @vitest-environment node
//
// Links that work on the site, walked through on the built app: an instance with its own link and a linked layer
// inside it in Play, "Set as home page", the question before a page that links lead to is deleted, and the page list
// of the Link field by typing. Real clicks and keys, in Chromium, Firefox and WebKit. LH_SHOTS=<folder> keeps pictures.
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { parseId, type Component, type Document } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, saved, startRealApp, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";
import { importDocument } from "../test/browserApp.ts";
import { fromPageMenu, pageMenuButton } from "../test/designBarPage.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
const shot = async (page: Page, name: string) => void (process.env.LH_SHOTS && (await page.screenshot({ path: path.join(process.env.LH_SHOTS, `${app.engine}-${name}.png`) })));

async function inContext(options: BrowserContextOptions, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && problems.push(message.text())));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

function site(): Document {
  const buy = layer("rect", "Buy", [20, 60, 100, 44], { inside: "card-root", rgb: [200, 80, 40], link: { to: "page:page-3" } });
  const root = layer("frame", "card-root", [0, 0, 240, 140], { rgb: [225, 228, 240], children: [buy.id] });
  const card: Component = { id: parseId("card"), name: "Card", root_node_id: root.id, nodes: [root, buy], overrides_whitelist: [] };
  const document = documentOf("Site walk", [
    [
      layer("frame", "Start", [0, 0, 390, 700], { rgb: [245, 245, 248] }),
      layer("instance", "Offer", [40, 100, 240, 140], { inside: "Start", component_ref: parseId("card"), link: { to: "page:page-2" } }),
      layer("rect", "More", [40, 300, 200, 60], { inside: "Start", rgb: [10, 160, 60] }),
    ],
    [
      layer("frame", "Second", [0, 0, 390, 700], { rgb: [200, 220, 255] }),
      layer("rect", "Home link", [40, 100, 200, 60], { inside: "Second", rgb: [10, 60, 160], link: { to: "page:page-1" } }),
    ],
    [layer("frame", "Third", [0, 0, 390, 700], { rgb: [255, 236, 200] })],
  ], [card]);
  const [first, second, third] = document.manifest.pages;
  [first!.name, second!.name, third!.name] = ["Start", "Second", "Third"];
  return document;
}

const names = async (page: Page, project: string) => (await storedProject(page, project)).document.manifest.pages.map((entry) => entry.name);
const shows = (page: Page, name: string) => until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === name || text === `Frame: ${name}`, name);
const open = async (page: Page) => {
  const project = await importDocument(page, app.base, site());
  await canvasOf(page).waitFor();
  return project;
};
const row = (page: Page, name: string) => page.locator(`.lh-page-tabs .lh-page-tab[title="${name}"]`);

describe("links that work on the site", () => {
  it("an instance with its own link and a linked layer inside it lead where each says in Play", T, () =>
    inContext({}, async (page) => {
      await open(page);
      await saved(page);
      await page.getByTestId("open-prototype-preview").click();
      await shows(page, "Start");
      const links = page.getByTestId("play-layerlink-Offer");
      await until(() => links.count(), (count) => count === 2, "the instance's link and the inner one");
      const boxes = (await Promise.all([0, 1].map(async (at) => (await links.nth(at).boundingBox())!))).sort((a, b) => a.width - b.width);
      const [inner, whole] = boxes as [(typeof boxes)[number], (typeof boxes)[number]];
      // The inner link stands where the engine drew the layer: 20 and 60 from the corner of the instance.
      const scale = whole.width / 240;
      expect(Math.abs(inner.x - whole.x - 20 * scale)).toBeLessThan(2);
      expect(Math.abs(inner.y - whole.y - 60 * scale)).toBeLessThan(2);
      await shot(page, "play-instance");
      await page.mouse.click(inner.x + inner.width / 2, inner.y + inner.height / 2);
      await shows(page, "Third");
      await page.getByTestId("play-back").click();
      await shows(page, "Start");
      await until(() => links.count(), (count) => count === 2, "both links again");
      await shot(page, "play-instance-back");
      await page.mouse.click(whole.x + whole.width - 10, whole.y + 10);
      await shows(page, "Second");
    }));

  it("sets another page as the home page, in one undo step", T, () =>
    inContext({}, async (page) => {
      const project = await open(page);
      await row(page, "Second").click();
      await fromPageMenu(page, "Set as home page");
      await until(() => names(page, project), (list) => list[0] === "Second", "Second is first");
      await until(() => row(page, "Second").locator("[data-home-mark]").count(), (count) => count === 1, "the mark");
      expect(await row(page, "Start").locator("[data-home-mark]").count()).toBe(0);
      await pageMenuButton(page).click();
      expect(await page.getByRole("menuitem", { name: "Set as home page" }).count()).toBe(0);
      await page.keyboard.press("Escape");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => names(page, project), (list) => list[0] === "Start", "undone in one step");
    }));

  it("says before a delete how many links lead to the page", T, () =>
    inContext({}, async (page) => {
      const project = await open(page);
      await row(page, "Second").click();
      await fromPageMenu(page, "Delete page");
      const dialog = page.getByRole("dialog", { name: "Delete pages" });
      expect(await dialog.getByTestId("pages-delete-incoming").innerText()).toBe("1 link leads to the chosen pages. After the delete it leads nowhere.");
      expect(await names(page, project)).toEqual(["Start", "Second", "Third"]);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      // Nothing leads to a page without links to it: it goes at once.
      await row(page, "Third").click();
      await fromPageMenu(page, "Delete page");
      await until(() => dialog.count(), (count) => count === 1, "the component's layer links to Third, so this asks too");
      expect(await dialog.getByTestId("pages-delete-incoming").innerText()).toContain("1 link leads");
      await dialog.getByRole("button", { name: "Delete pages (1)" }).click();
      await until(() => names(page, project), (list) => list.length === 2, "deleted");
    }));

  it("reaches a page in the Link field by typing its name", T, () =>
    inContext({}, async (page) => {
      const project = await open(page);
      await page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem", { name: /^More,/ }).click();
      const section = page.locator('[data-section="link"]').last();
      if ((await section.getAttribute("open")) === null) await section.locator("summary").click();
      await section.getByRole("button", { name: "Page", exact: true }).click();
      const list = page.getByRole("listbox", { name: "Choose a page" });
      const marked = () => list.evaluate((element) => document.getElementById(element.getAttribute("aria-activedescendant")!)!.textContent);
      await page.keyboard.type("th");
      expect(await marked()).toBe("Third");
      await page.waitForTimeout(700);
      // From the last page the next "s" is the first again, and the same letter goes on to the second.
      await page.keyboard.type("s");
      expect(await marked()).toBe("Start");
      await page.keyboard.type("s");
      expect(await marked()).toBe("Second");
      // No letter reached the editor's shortcuts: the layer is still the chosen one and the list still open.
      expect(await list.count()).toBe(1);
      await page.keyboard.press("Enter");
      await until(
        async () => (await storedProject(page, project)).document.manifest.pages[0]!.nodes.find((node) => node.name === "More")!.link,
        (link) => JSON.stringify(link)?.includes("page:page-2") === true,
        "the link to Second",
      );
    }));

  for (const [locale, colorScheme] of [["en", "light"], ["pl", "dark"]] as const)
    for (const width of [1440, 390] as const)
      it(`pictures of the page list, the delete question and the link field: ${locale} ${colorScheme} ${width}`, T, () => {
        const phone = width === 390;
        const options: BrowserContextOptions = phone
          ? { viewport: { width, height: 844 }, colorScheme, hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) }
          : { viewport: { width, height: 900 }, colorScheme };
        return inContext(options, async (page) => {
          await open(page);
          await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
          await page.reload();
          const label = `${width}-${locale}-${colorScheme}`;
          await canvasOf(page).or(page.locator('[role="application"]:not([aria-busy])')).first().waitFor();
          const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          const layers = page.getByRole("button", { name: /^(Layers|Warstwy)$/ }).first();
          // On a phone a choice closes the sheet of pages and layers.
          const sheet = async () => {
            if (!phone) return;
            // The sheet slides; looked at too early it still seems to be there.
            await page.waitForTimeout(600);
            const inSight = await page.locator(".lh-page-tabs").evaluate((element) => {
              const box = element.getBoundingClientRect();
              return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility === "visible" && element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
            }).catch(() => false);
            if (!inSight) await layers.click();
            await page.waitForTimeout(600);
          };
          await sheet();
          await row(page, "Second").click();
          await sheet();
          await pageMenuButton(page).click();
          await shot(page, `page-menu-${label}`);
          await page.keyboard.press("Escape");
          await shot(page, `page-list-${label}`);
          await pageMenuButton(page).click();
          await page.getByRole("menuitem", { name: /^(Delete page|Usuń stronę)(?!s|y)/ }).click();
          await page.getByTestId("pages-delete-incoming").waitFor();
          await shot(page, `delete-question-${label}`);
          expect(await sideways()).toBeLessThanOrEqual(0);
          await page.getByRole("dialog").getByRole("button", { name: /^(Cancel|Anuluj)$/ }).click();
          await sheet();
          await row(page, "Start").click();
          await sheet();
          await page.getByRole("tree").getByRole("treeitem", { name: /^More,/ }).click();
          if (phone) {
            await page.keyboard.press("Escape");
            await page.getByRole("button", { name: /^(Inspector|Inspektor)$/ }).first().click();
            const properties = page.getByRole("tab", { name: /^(Properties|Właściwości)$/ });
            if (await properties.count()) await properties.click();
          }
          const section = page.locator('[data-section="link"]').last();
          if ((await section.getAttribute("open")) === null) await section.locator("summary").click();
          await section.scrollIntoViewIfNeeded();
          await section.getByRole("button", { name: /^(Page|Strona)$/ }).click();
          // The list opens under the pointer and marks that row first; typing then goes on from there.
          await page.waitForTimeout(300);
          await page.keyboard.type("se");
          expect(await page.getByRole("listbox").evaluate((element) => document.getElementById(element.getAttribute("aria-activedescendant")!)!.textContent)).toBe("Second");
          await shot(page, `link-field-${label}`);
          expect(await sideways()).toBeLessThanOrEqual(0);
        });
      });
});
