/**
 * @vitest-environment node
 *
 * 0.3.7 part 2, "Keep the set in order", on the built app: replace layers with a component, select all
 * its instances, delete a component with everything that holds it, and create several components at
 * once. With `F10D_SHOTS=<folder>` the screens of the walk are written there.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { measurePage } from "../test/pageConditions.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, select, startRealApp, storedWhen, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
async function inContext(run: (page: Page) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
  const context = await app.context(options);
  context.setDefaultTimeout(15_000);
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

/** Closes the first-start note and the storage notice, and lets the bottom message leave.
 * Plain clicks only: a force click under a dialog backdrop would close the dialog instead. */
const tidy = async (page: Page) => {
  await page.getByRole("button", { name: /Skip tutorial|Pomiń samouczek/ }).click({ timeout: 1500 }).catch(() => undefined);
  await page.getByTestId("storage-upgrade").locator(".lh-storage-notice-close").click({ timeout: 1500 }).catch(() => undefined);
  if (await page.locator('[data-testid="editor-notice"]').count()) {
    await page.locator('[data-testid="editor-notice"]').first().waitFor({ state: "detached", timeout: 8000 }).catch(() => undefined);
  }
};

const shot = async (page: Page, name: string) => {
  if (process.env.F10D_SHOTS) {
    await tidy(page);
    await page.screenshot({ path: path.join(process.env.F10D_SHOTS, `${name}.png`) });
  }
};

function component(key: string, name: string, rgb: [number, number, number]): Component {
  const root = layer("frame", `${key}-root`, [0, 0, 160, 48], { rgb });
  const text = layer("text", `${key}-label`, [16, 14, 128, 20], { inside: `${key}-root`, rgb: [255, 255, 255], ...words(name, 14) });
  root.children.push(text.id);
  return { id: parseId(key), name, root_node_id: root.id, nodes: [root, text] as Node[], overrides_whitelist: [] };
}

const badge = () => component("badge", "Badge", [20, 40, 200]);
const star = () => component("star", "Star", [200, 120, 40]);
const card = (): Component => {
  const root = layer("frame", "card-root", [0, 0, 200, 120], { rgb: [250, 250, 250] });
  const inner = layer("instance", "card-badge", [16, 16, 160, 48], { inside: "card-root", component_ref: parseId("badge") });
  root.children.push(inner.id);
  return { id: parseId("card"), name: "Card", root_node_id: root.id, nodes: [root, inner] as Node[], overrides_whitelist: [] };
};

const open = async (page: Page, nodes: Node[], components: Component[]) => importFile(page, app.base, await pack(documentOf("Keep set", [nodes], components)));
const use = (name: string, of: string, x: number, y: number) => layer("instance", name, [x, y, 160, 48], { component_ref: parseId(of) });
const plain = (name: string, x: number) => layer("frame", name, [x, 0, 160, 48], { rgb: [70, 70, 90] });

const library = async (page: Page) => {
  const tab = page.getByRole("tab", { name: "Library", exact: true });
  if (await tab.count()) await tab.click();
  else await page.getByRole("button", { name: /^Biblioteka/ }).click({ force: true });
  await page.getByTestId("library-section").selectOption("components");
};
const pick = (page: Page, name: string) => page.getByTestId("component-library-list").getByRole("button", { name: new RegExp(`^${name}\\b`) }).first().click();
const selectedCount = (page: Page) => page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').count();
const isBadge = (node: Node) => node.kind === "instance" && ((node as unknown as { component_ref?: { value?: string } }).component_ref?.value ?? (node as unknown as { component_ref?: string }).component_ref) === "badge";

describe("keep the set in order, by hand", () => {
  it("replaces a layer, selects all instances, deletes the component and creates several", T, () =>
    inContext(async (page) => {
      const id = await open(page, [plain("Plain", 0), use("First", "badge", 0, 80), use("Second", "badge", 0, 160)], [badge(), star()]);
      await select(page, "Plain");
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+I");
      await page.getByRole("dialog", { name: "Insert component" }).waitFor();
      await page.getByRole("option", { name: /^Badge\b/ }).click({ modifiers: ["Alt"] });
      await storedWhen(page, id, (nodes) => nodes.filter(isBadge).length === 3 && !nodes.some((node) => node.name === "Plain"), "Plain replaced by a Badge instance");
      await shot(page, "1-replaced");

      // From the list of layers the dialog is opened to replace: a plain choice replaces, and nothing is added.
      await page.getByRole("treeitem", { name: /^First\b/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: /Replace with component/ }).click();
      await page.getByRole("dialog", { name: "Replace with component" }).waitFor();
      await shot(page, "1-replace-dialog");
      await page.getByRole("dialog", { name: "Replace with component" }).locator('[data-component="star"]').click();
      const isStar = (node: Node) => node.kind === "instance" && !isBadge(node);
      await storedWhen(page, id, (nodes) => nodes.filter(isStar).length === 1 && nodes.filter(isBadge).length === 2 && nodes.length === 3, "First replaced by Star, nothing added");
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.filter(isBadge).length === 3, "undone");

      // Select all instances of Badge on this page.
      await library(page);
      await pick(page, "Badge");
      await page.getByTestId("component-detail-panel").getByTestId("select-all-here").click();
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await until(() => selectedCount(page), (count) => count === 3, "three instances selected");
      await shot(page, "2-selected-all");

      // Delete Badge with Star as the choice: the dialog lists what holds it, then detach and delete.
      await library(page);
      await pick(page, "Badge");
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Delete Badge?" });
      await dialog.waitFor();
      await shot(page, "3-delete-dialog");
      await dialog.locator(".lh-inspector-button--danger").click();
      await storedWhen(page, id, (nodes, document) => !document.components.some((item) => item.id.value === "badge") && !nodes.some(isBadge), "Badge deleted, instances are layers");

      // Create several components from two plain layers at once.
      const id2 = await open(page, [plain("One", 0), plain("Two", 200)], []);
      await select(page, "One", "Two");
      await library(page);
      await page.getByTestId("create-several").click();
      await storedWhen(page, id2, (_nodes, document) => document.components.length === 2, "two components created at once");
      await shot(page, "4-created-several");
    }));

  it("shows the delete dialog without a choice when there is no second component", T, () =>
    inContext(async (page) => {
      await open(page, [use("First", "badge", 0, 80)], [badge()]);
      await tidy(page);
      await library(page);
      await pick(page, "Badge");
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Delete Badge?" });
      await dialog.waitFor();
      expect(await dialog.locator("select").count()).toBe(0);
      await shot(page, "3-delete-dialog-no-choice");
    }));

  it("refuses to delete a component another component contains, at 800 in the dark", T, () =>
    inContext(async (page) => {
      // The theme comes from preferences, not from the media query.
      await page.goto(app.base);
      await page.evaluate(() => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "dark", density: "comfortable" })));
      await page.reload();
      const id = await open(page, [use("Card", "card", 0, 0)], [badge(), card()]);
      await tidy(page);
      await library(page);
      await pick(page, "Badge");
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Delete Badge?" });
      await dialog.waitFor();
      expect(await dialog.getByRole("alert").innerText()).toContain("Card");
      await shot(page, "5-refused");
      await page.keyboard.press("Escape");
      // The panels collapse below 1024px, so open the dialog again after resizing.
      await page.setViewportSize({ width: 800, height: 1000 });
      await page.getByRole("button", { name: "Library" }).click();
      await page.getByRole("dialog", { name: "Library" }).getByTestId("library-section").selectOption("components");
      await pick(page, "Badge");
      await tidy(page);
      await page.getByRole("dialog", { name: "Library" }).getByTestId("delete-component").click();
      await dialog.waitFor();
      await shot(page, "5-refused-dark");
      expect((await measurePage(page)).faults).toEqual([]);
      void id;
    }));

  it("shows the insert list and the delete dialog at 390 in Polish", T, () =>
    inContext(async (page) => {
      const id = await open(page, [plain("Plain", 0), use("First", "badge", 0, 80)], [badge()]);
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: /^Warstwy/ }).click({ force: true });
      await page.getByRole("tree", { name: /Warstwy|Layers/ }).getByRole("treeitem", { name: /^Plain,/ }).click({ force: true });
      await page.getByRole("button", { name: "Pomiń samouczek" }).click({ force: true });
      await page.locator("[data-camera]").first().focus();
      await page.keyboard.press("Shift+I");
      await page.getByRole("dialog", { name: "Wstaw komponent" }).waitFor();
      await shot(page, "6-insert-phone-pl");
      await page.keyboard.press("Escape");
      await library(page);
      await pick(page, "Badge");
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Usunąć Badge?" });
      await dialog.waitFor();
      await shot(page, "7-delete-phone-pl");
      expect((await measurePage(page)).faults).toEqual([]);
      void id;

      // The same dialog with a second component: the choice is open to use.
      // The import helper speaks English, so switch back for the import and to Polish after.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "en"));
      await open(page, [use("First", "badge", 0, 80)], [badge(), star()]);
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await library(page);
      await pick(page, "Badge");
      await page.getByTestId("delete-component").click();
      await dialog.waitFor();
      await shot(page, "7-delete-phone-pl-choice");
      expect((await measurePage(page)).faults).toEqual([]);
    }));
});
