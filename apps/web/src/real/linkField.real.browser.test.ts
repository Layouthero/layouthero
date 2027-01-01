// @vitest-environment node
//
// The Link field in the editor, on the real path: link a layer to a page, to a place and to an
// address, follow each in Play, undo each, and delete the target page. Real clicks and keys, in
// Chromium, Firefox and WebKit, on the production build.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { close, cutOffByNextPage, importFile, pack, saved, select, startRealApp, storedWhen, until, withScreen, type RealApp } from "../test/realApp.ts";
import { fromPageMenu } from "../test/designBarPage.ts";

const SHOTS = process.env.LH_SHOTS;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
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

type Rgb = [number, number, number];
const RED: Rgb = [210, 20, 30];
const BLUE: Rgb = [20, 40, 200];
const frame = (name: string, box: [number, number, number, number], rgb: Rgb): Node => layer("frame", name, box, { rgb });

function site(): Document {
  return documentOf("Link field", [
    [
      frame("Home", [0, 0, 390, 2000], RED),
      layer("rect", "GoSecond", [40, 100, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
      layer("rect", "GoDeep", [40, 200, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
      layer("rect", "GoWeb", [40, 300, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
      layer("rect", "DeepTarget", [40, 1500, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
    ],
    [frame("Second", [0, 0, 390, 1600], BLUE)],
  ]);
}

const linkOf = (nodes: { name: string; link?: unknown }[], name: string) => nodes.find((entry) => entry.name === name)?.link;

async function openLinkSection(page: Page) {
  const section = page.locator('[data-section="link"]');
  await until(() => section.count(), (count) => count === 1, "the Link section");
  if (!(await section.getAttribute("open"))) await section.locator("summary").click();
}

async function undo(page: Page) {
  await page.getByRole("application", { name: "Design canvas" }).focus();
  await page.keyboard.press("ControlOrMeta+z");
}

const shows = async (page: Page, name: string) =>
  until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === name || text === `Frame: ${name}`, name);

const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` })));

describe("the Link field", () => {
  it("links a layer to a page, follows it in Play, and undoes it", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(site()));
      await saved(page);
      await select(page, "GoSecond");
      await openLinkSection(page);
      await page.getByRole("button", { name: "Page", exact: true }).click();
      // The list has the keys as soon as it is open: Escape closes it alone, the arrows and Enter choose.
      await page.keyboard.press("Escape");
      expect(await page.locator("[data-link-picker]").count()).toBe(0);
      await page.keyboard.press("Enter");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoSecond") !== undefined && JSON.stringify(linkOf(nodes as never, "GoSecond")).includes("page:page-2"), "a page link on GoSecond");
      await shot(page, "linkfield-page");
      await page.getByTestId("open-prototype-preview").click();
      await shows(page, "Home");
      await page.getByTestId("play-layerlink-GoSecond").click();
      await shows(page, "Second");
      await page.getByTestId("play-end").click();
      await undo(page);
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoSecond") === undefined, "the page link undone");
    }),
  );

  it("links a layer to a place, scrolls to it in Play, and undoes it", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(site()));
      await saved(page);
      await select(page, "GoDeep");
      await openLinkSection(page);
      await page.getByRole("button", { name: "Place on a page", exact: true }).click();
      await page.getByLabel("Search by name").fill("DeepTarget");
      await page.keyboard.press("Enter");
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoDeep") !== undefined && JSON.stringify(linkOf(nodes as never, "GoDeep")).includes("node:DeepTarget"), "a place link on GoDeep");
      await page.getByTestId("open-prototype-preview").click();
      await shows(page, "Home");
      await page.getByTestId("play-layerlink-GoDeep").click();
      const scrolled = await until(async () => page.getByTestId("play-viewport").evaluate((element) => (element as HTMLElement).scrollTop), (value) => value > 900, "scroll to DeepTarget");
      expect(scrolled).toBeGreaterThan(900);
      await page.getByTestId("play-end").click();
      await undo(page);
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoDeep") === undefined, "the place link undone");
    }),
  );

  it("links a layer to an address, shows it in Play, and undoes it", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(site()));
      await saved(page);
      await select(page, "GoWeb");
      await openLinkSection(page);
      await page.getByLabel("Address", { exact: true }).fill("example.com");
      await page.keyboard.press("Enter");
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoWeb") !== undefined && JSON.stringify(linkOf(nodes as never, "GoWeb")).includes("https://example.com"), "an address link on GoWeb");
      await page.getByTestId("open-prototype-preview").click();
      await shows(page, "Home");
      // An address opens in a new tab, so it is followed by its href, not by a navigation here.
      expect(await page.getByTestId("play-layerlink-GoWeb").getAttribute("href")).toBe("https://example.com");
      await page.getByTestId("play-end").click();
      await undo(page);
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoWeb") === undefined, "the address link undone");
    }),
  );

  it("links a part of a text to a page while the text is being written", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const document = documentOf("Link field", [
        [frame("Home", [0, 0, 390, 600], [240, 240, 245]), layer("text", "Words", [40, 420, 260, 40], { inside: "Home", rgb: [20, 20, 20], text: { characters: "Read more", font_id: "inter-regular-4.0", font_size: 24, line_height: 32 } })],
        [frame("Second", [0, 0, 390, 600], BLUE)],
      ]);
      const id = await importFile(page, app.base, await pack(document));
      await saved(page);
      await select(page, "Words");
      await page.getByRole("application", { name: "Design canvas" }).focus();
      await page.keyboard.press("Enter");
      await until(() => page.locator("[data-inline-editor]").count(), (count) => count === 1, "the text being written");
      await page.keyboard.press("ControlOrMeta+a");
      await page.locator(".lh-text-bar").getByRole("button", { name: /^Link/ }).click();
      await page.locator(".lh-text-bar").getByRole("button", { name: "Page", exact: true }).click();
      await shot(page, "linkfield-text");
      await page.getByRole("option", { name: /Page 2/ }).click();
      // Choosing the page is no way out of the text.
      expect(await page.locator("[data-inline-editor]").count()).toBe(1);
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (nodes) => JSON.stringify((nodes as { name: string; text?: unknown }[]).find((entry) => entry.name === "Words")?.text ?? null).includes("page:page-2"), "the page link on the text");
    }),
  );

  it("leaves a link to a deleted page stored and marked broken", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(site()));
      await saved(page);
      await select(page, "GoSecond");
      await openLinkSection(page);
      await page.getByRole("button", { name: "Page", exact: true }).click();
      await page.getByRole("option", { name: /Page 2/ }).click();
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoSecond") !== undefined && JSON.stringify(linkOf(nodes as never, "GoSecond")).includes("page:page-2"), "a page link on GoSecond");
      await page.locator(".lh-page-tab", { hasText: "Page 2" }).click();
      await fromPageMenu(page, "Delete page");
      // A link leads there, so the window says so before anything goes.
      const dialog = page.getByRole("dialog", { name: "Delete pages" });
      expect(await dialog.getByTestId("pages-delete-incoming").innerText()).toBe("1 link leads to the chosen pages. After the delete it leads nowhere.");
      await dialog.getByRole("button", { name: "Delete pages (1)" }).click();
      // The link stays in the document; the field now says the page is gone.
      await storedWhen(page, id, (nodes) => linkOf(nodes as never, "GoSecond") !== undefined && JSON.stringify(linkOf(nodes as never, "GoSecond")).includes("page:page-2"), "the link kept after the delete");
      await page.locator(".lh-page-tab", { hasText: "Page 1" }).click();
      await select(page, "GoSecond");
      await openLinkSection(page);
      await until(() => page.getByText(/The page or layer is no longer in the project/).count(), (count) => count >= 1, "the broken link");
      await shot(page, "linkfield-broken");
    }),
  );

  for (const [locale, width] of [["en", 1024], ["pl", 1024], ["en", 1440]] as const) {
    it(`by keyboard, Page to Address shows no internal target, and a refused address is forgotten once the saved one is back (${locale}, ${width})`, { timeout: 120_000 }, () =>
      inContext(async (page) => {
        const words = locale === "en"
          ? { address: "Address", spaces: "An address cannot have spaces.", page: "Page: Page 2" }
          : { address: "Adres", spaces: "Adres nie może zawierać spacji.", page: "Strona: Page 2" };
        const document = site();
        const nodes = document.manifest.pages[0]!.nodes;
        nodes.find((node) => node.name === "GoSecond")!.link = { to: "page:page-2" };
        nodes.find((node) => node.name === "GoWeb")!.link = { to: "https://example.org/a" };
        const id = await importFile(page, app.base, await pack(document));
        await saved(page);
        await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.reload();
        await page.setViewportSize({ width, height: 800 });
        const field = page.getByTestId("link-address");
        const focused = () => page.evaluate(() => (window.document.activeElement as HTMLElement | null)?.textContent ?? "");

        // In either language; a layer that has a link opens its Link section by itself.
        const choose = async (name: string) => {
          await page.getByRole("treeitem", { name: new RegExp(`^${name},`) }).click();
          await until(() => page.locator('[data-testid="link-address"], [data-testid="link-choice"]').count(), (count) => count === 1, "the Link field");
        };
        await choose("GoSecond");
        await page.getByRole("button", { name: words.address, exact: true }).focus();
        await page.keyboard.press("Enter");
        expect(await field.inputValue()).toBe("");
        expect(await focused()).toBe(words.address);
        expect(await page.getByTestId("link-field").innerText()).toContain(words.page);
        await shot(page, `linkfield-switch-${locale}-${width}`);
        // Not by Tab: WebKit passes buttons by, so the way there differs between engines.
        await field.focus();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Tab");
        await storedWhen(page, id, (stored) => JSON.stringify(linkOf(stored as never, "GoSecond")).includes("page:page-2"), "the page link kept");

        await choose("GoWeb");
        await field.focus();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("example test");
        await page.keyboard.press("Enter");
        await until(() => field.getAttribute("aria-invalid"), (value) => value === "true", "refused");
        expect(await page.getByText(words.spaces).count()).toBe(1);
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("https://example.org/a");
        await page.keyboard.press("Enter");
        await until(() => field.getAttribute("aria-invalid"), (value) => value === null, "no longer refused");
        expect(await page.getByText(words.spaces).count()).toBe(0);
        await shot(page, `linkfield-restored-${locale}-${width}`);
      }),
    );
  }
});
