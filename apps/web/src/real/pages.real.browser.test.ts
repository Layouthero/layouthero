/**
 * @vitest-environment node
 *
 * V5-F11, release 0.4.11: a page is duplicated and exported, a screen is moved to another page and back, and three of
 * four pages are deleted and brought back, all in the built app with its own storage, engine and export.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { parseId, type Component, type Document } from "@layouthero/core";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { fromPageMenu, fromPalette, pageMenuButton } from "../test/designBarPage.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, downloadOf, importFile, pack, saved, select, startRealApp, storedJson, takePictures, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, ...(process.env.LH_ENGINE === "firefox" ? {} : { isMobile: true }) };

/** Set LH_SHOTS=<folder> to keep pictures of the steps. */
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.LH_SHOTS) await page.screenshot({ path: path.join(process.env.LH_SHOTS, `${name}.png`) });
};

async function inContext(options: BrowserContextOptions, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/**
 * Home holds two linked screens, the source of a component, a guide, a section and an export area over all of it, and
 * one screen of its own that nothing refers to. Three more pages hold a screen each.
 */
function shop(): Document {
  const id = parseId;
  const button = layer("rect", "tpl-button-Button", [0, 0, 120, 40], { rgb: [30, 60, 200] });
  const component: Component = { id: id("button"), name: "Button", root_node_id: button.id, nodes: [button], overrides_whitelist: [] };
  const document = documentOf("Pages walkthrough", [
    [
      layer("frame", "Welcome", [0, 0, 300, 200], { rgb: [250, 250, 250] }),
      layer("text", "Title", [20, 20, 200, 30], { inside: "Welcome", rgb: [20, 20, 30], ...words("Welcome to the shop", 20) }),
      layer("rect", "Button", [20, 120, 120, 40], { inside: "Welcome", rgb: [30, 60, 200] }),
      layer("frame", "Details", [340, 0, 300, 200], { rgb: [255, 236, 200] }),
      layer("rect", "Photo", [20, 20, 260, 120], { inside: "Details", rgb: [200, 80, 40] }),
      layer("frame", "Extra", [0, 260, 300, 120], { rgb: [200, 240, 210] }),
    ],
    [layer("frame", "Cart", [0, 0, 300, 200], { rgb: [255, 255, 255] })],
    [layer("frame", "About", [0, 0, 300, 200], { rgb: [255, 255, 255] })],
    [layer("frame", "Blog", [0, 0, 300, 200], { rgb: [255, 255, 255] })],
  ], [component]);
  const [home, cart, about, blog] = document.manifest.pages as [Document["manifest"]["pages"][number], ...Document["manifest"]["pages"]];
  [home.name, cart!.name, about!.name, blog!.name] = ["Home", "Cart", "About", "Blog"];
  home.guides = [{ id: id("guide"), axis: "x", position: 150 }];
  home.sections = [{ id: id("section"), name: "Buying", frame_ids: [id("Welcome"), id("Details")] }];
  home.export_areas = [{ id: id("area"), name: "Screens", rect: { x: 0, y: 0, width: 640, height: 380 } }];
  home.prototype = {
    start_frame_id: id("Welcome"),
    links: [
      { id: id("to-details"), source_node_id: id("Button"), trigger: "click", target_frame_id: id("Details") },
      { id: id("back"), source_node_id: id("Photo"), trigger: "click", target_frame_id: id("Welcome") },
    ],
  };
  return document;
}

type Stored = Awaited<ReturnType<typeof storedJson>>["document"]["manifest"]["pages"][number] & Record<string, unknown>;
const storedPages = async (page: Page, project: string) => (await storedJson(page, project)).document.manifest.pages as Stored[];
const pagesWhen = async (page: Page, project: string, ok: (pages: Stored[]) => boolean, what: string) => until(() => storedPages(page, project), ok, what);
const pageNames = (pages: Stored[]) => pages.map((item) => item.name);
const pageRow = (page: Page, name: string) => page.getByRole("group", { name: "Switch pages" }).getByRole("button", { name: new RegExp(`^${name}(, chosen)?$`) });
const openPage = async (page: Page, name: string) => {
  await pageRow(page, name).click();
  await until(() => pageRow(page, name).getAttribute("aria-current"), (current) => current === "page", `${name} is open`);
  await canvasOf(page).waitFor();
};

/** The commands of the open menu that cannot be pressed: what lies at the middle of one is not that command. */
const covered = (page: Page) =>
  page.getByRole("menu").getByRole("menuitem").evaluateAll((all) =>
    all.filter((item) => {
      const box = item.getBoundingClientRect();
      return !item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }).map((item) => item.textContent),
  );

describe("pages in the built app", () => {
  it("the commands of the open page are one button that stays in sight, and the keyboard keeps its place", T, () =>
    inContext({}, async (page) => {
      const long = documentOf("Long names", [[layer("rect", "Kept", [0, 0, 50, 50], { rgb: [1, 1, 1] })], []]);
      const names = ["Checkout for returning customers, the version after the second review of the whole team", "Second"];
      long.manifest.pages.forEach((item, index) => (item.name = names[index]!));
      const project = await importFile(page, app.base, await pack(long));
      const list = page.getByRole("group", { name: "Switch pages" });
      const more = pageMenuButton(page);
      const row = pageRow(page, names[0]!);
      await page.mouse.move(900, 500);
      await shot(page, "page-list-1440");
      // In sight without the pointer on the list, beside the name and inside the panel.
      expect(await more.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
      const [button, name, frame] = [(await more.boundingBox())!, (await row.boundingBox())!, (await list.boundingBox())!];
      expect(button.x).toBeGreaterThanOrEqual(name.x + name.width - 1);
      expect(button.x + button.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
      expect(await list.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
      expect(await row.getAttribute("title")).toBe(names[0]);
      expect(await row.locator(".lh-page-tab-name").evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.getAttribute("title"));
      // Tab goes from the row to its menu; Enter opens it on the first command. Safari on a Mac needs Option for it.
      await row.focus();
      await page.keyboard.press(app.engine === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
      expect(await focused()).toBe("Page actions");
      await page.keyboard.press("Enter");
      await shot(page, "page-menu-1440");
      expect(await covered(page)).toEqual([]);
      await page.getByRole("menuitem", { name: /^Move page down/ }).press("Enter");
      await pagesWhen(page, project, (pages) => pages[0]!.name === "Second", "moved down");
      await until(focused, (label) => label === "Page actions", "the focus is on the menu again");
      // The keys of the menu work on the row, and the focus stays on it.
      await row.focus();
      await page.keyboard.press("Alt+ArrowUp");
      await pagesWhen(page, project, (pages) => pages[1]!.name === "Second", "moved up");
      await until(focused, (label) => label === names[0], "the focus is on the row again");
      await page.keyboard.press("F2");
      await page.getByLabel("Page name").fill("Start");
      await page.keyboard.press("Enter");
      await pagesWhen(page, project, (pages) => pages[0]!.name === "Start", "renamed");
      // Another page opened from the keyboard keeps the focus, and Delete removes that page, not a layer.
      await pageRow(page, "Second").focus();
      await page.keyboard.press("Enter");
      await until(() => pageRow(page, "Second").getAttribute("aria-current"), (current) => current === "page", "Second is open");
      await until(focused, (label) => label === "Second", "the focus stays on the row");
      await page.keyboard.press("Delete");
      const left = await pagesWhen(page, project, (pages) => pages.length === 1, "one page");
      expect(left[0]!.nodes.map((node) => node.name)).toEqual(["Kept"]);
      await until(focused, (label) => label === "Start", "the focus is on the page that is left");
    }));

  it("a duplicated page exports the same picture as the original", T, () =>
    inContext({}, async (page) => {
      const project = await importFile(page, app.base, await pack(shop()));
      await fromPageMenu(page, "Duplicate page");
      const pages = await pagesWhen(page, project, (list) => list.length === 5, "a fifth page");
      expect(pageNames(pages)).toEqual(["Home", "Home copy", "Cart", "About", "Blog"]);
      const [home, copy] = pages as [Stored, Stored];
      await until(() => pageRow(page, "Home copy").getAttribute("aria-current"), (current) => current === "page", "the copy is open");
      // The same layers, names, places and paints, under other ids.
      const shape = (item: Stored) => item.nodes.map((node) => [node.name, node.kind, node.geometry, node.paint]);
      expect(shape(copy)).toEqual(shape(home));
      const ids = (item: Stored) => [...item.nodes.map((node) => node.id), ...(item.prototype as { links: Array<{ id: string }> }).links.map((link) => link.id)];
      expect(ids(copy).filter((value) => ids(home).includes(value))).toEqual([]);
      for (const key of ["guides", "sections", "export_areas"]) expect((copy[key] as unknown[]).length).toBe(1);
      const links = (copy.prototype as { links: Array<{ source_node_id: string; target_frame_id: string }> }).links;
      const named = (value: string) => copy.nodes.find((node) => node.id === value)?.name;
      expect(links.map((link) => [named(link.source_node_id), named(link.target_frame_id)])).toEqual([["Button", "Details"], ["Photo", "Welcome"]]);
      await shot(page, "duplicated-1440");

      await saved(page);
      await page.goto(`${app.base}/p/${project}/deliver`);
      await openDeliverPart(page, "export-areas");
      const card = page.getByTestId("export-areas-card");
      await card.waitFor();
      const picture = async (name: string) => {
        await card.locator("#export-area-page").selectOption({ label: name });
        await takePictures(page, card, 1);
        const file = card.getByRole("button", { name: /^Download .*\.png$/ });
        await until(() => file.count(), (count) => count === 1, `the file of ${name}`);
        return downloadOf(page, () => file.click());
      };
      const original = await picture("Home");
      const copied = await picture("Home copy");
      expect(original.bytes.length).toBeGreaterThan(1000);
      expect(copied.bytes.equals(original.bytes)).toBe(true);
    }));

  it("a screen moves to another page and back, and the file is as it was", T, () =>
    inContext({}, async (page) => {
      const project = await importFile(page, app.base, await pack(shop()));
      const before = await storedPages(page, project);

      // A linked screen: the window names the link and the section before anything happens.
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Details,/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Move to page…" }).click();
      const dialog = page.getByRole("dialog", { name: "Move to page" });
      expect(await dialog.getByRole("listitem").allInnerTexts()).toEqual(["“Button” → “Details”", "“Photo” → “Welcome”"]);
      expect(await dialog.innerText()).toContain("Leaves the section: Buying");
      await shot(page, "move-dialog-1440");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect(await storedPages(page, project)).toEqual(before);

      // The screen that nothing refers to goes to Cart from the menu of its row ...
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Extra,/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Move to page…" }).click();
      await dialog.getByLabel("Page").selectOption({ label: "Cart" });
      await dialog.getByRole("button", { name: "Move", exact: true }).click();
      const moved = await pagesWhen(page, project, (list) => list[1]!.nodes.length === 2, "Extra on Cart");
      expect(moved[0]!.nodes.map((node) => node.name)).not.toContain("Extra");

      // ... and comes back from the palette.
      await openPage(page, "Cart");
      await select(page, "Extra");
      await fromPalette(page, "Move to page…");
      await dialog.getByLabel("Page").selectOption({ label: "Home" });
      await dialog.getByRole("button", { name: "Move", exact: true }).click();
      await pagesWhen(page, project, (list) => list[1]!.nodes.length === 1, "Extra is back");
      expect(await storedPages(page, project)).toEqual(before);
    }));

  it("three of four pages are deleted in one step and come back with one undo", T, () =>
    inContext({}, async (page) => {
      const project = await importFile(page, app.base, await pack(shop()));
      const before = await storedPages(page, project);
      await pageRow(page, "Cart").click({ modifiers: ["ControlOrMeta"] });
      await pageRow(page, "About").click({ modifiers: ["ControlOrMeta"] });
      expect(await page.locator(".lh-page-chosen [role=status]").innerText()).toBe("Chosen pages: 3");
      await shot(page, "chosen-1440");
      await page.locator(".lh-page-chosen").getByRole("button", { name: "Delete pages…" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete pages" });
      expect(await dialog.getByRole("checkbox").evaluateAll((all) => all.map((box) => (box as HTMLInputElement).checked))).toEqual([true, true, true, false]);
      expect(await dialog.innerText()).toContain("Components that keep no source: Button");
      await shot(page, "delete-dialog-1440");
      await dialog.getByRole("button", { name: "Delete pages (3)" }).click();
      await pagesWhen(page, project, (list) => list.length === 1, "one page");
      expect(pageNames(await storedPages(page, project))).toEqual(["Blog"]);
      // The open page was one of them: the page that is left opens, and the message is the one of the deletion.
      await page.getByText("Deleted pages: 3. Undo brings them back.", { exact: true }).first().waitFor();
      const left = (await storedPages(page, project))[0] as unknown as { id: string };
      await until(async () => page.url(), (url) => url.endsWith(`/design/${left.id}`), "the address of the page that is left");
      expect(await page.getByText("This page is not in the project", { exact: false }).count()).toBe(0);
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await pagesWhen(page, project, (list) => list.length === 4, "four pages again");
      expect(await storedPages(page, project)).toEqual(before);
    }));

  it("a page chosen in the panel of a phone leaves the keyboard on the canvas", T, () =>
    inContext(PHONE, async (page) => {
      await importDocument(page, app.base, shop());
      await canvasOf(page).waitFor();
      const from = page.url();
      await page.getByRole("button", { name: "Layers", exact: true }).click();
      await pageRow(page, "Cart").click();
      await until(async () => page.url() !== from, (moved) => moved, "the other page");
      await until(() => page.evaluate(() => document.activeElement?.getAttribute("role")), (role) => role === "application", "the canvas has the focus");
    }));

  it("on a phone the pages are chosen with checkboxes and every control is 44 px", T, () =>
    inContext(PHONE, async (page) => {
      // The project list of a phone has no visible sidebar, which `importFile` waits for.
      const project = await importDocument(page, app.base, shop());
      await canvasOf(page).waitFor();
      await page.getByRole("button", { name: "Layers", exact: true }).click();
      await pageMenuButton(page).click();
      await shot(page, "menu-390");
      expect(await page.getByRole("menu").getByRole("menuitem").count()).toBe(7);
      expect(await covered(page)).toEqual([]);
      await page.getByRole("menuitem", { name: "Delete pages…" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete pages" });
      const rows = dialog.locator("label.lh-page-choice");
      await rows.nth(1).click();
      await rows.nth(2).click();
      const heights = await dialog.locator("label.lh-page-choice, button").evaluateAll((all) => all.map((it) => it.getBoundingClientRect().height));
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
      const frame = (await dialog.boundingBox())!;
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(390);
      await shot(page, "delete-dialog-390");
      await dialog.getByRole("button", { name: "Delete pages (3)" }).click();
      await pagesWhen(page, project, (list) => list.length === 1, "one page");
      expect(pageNames(await storedPages(page, project))).toEqual(["Blog"]);
    }));
});
