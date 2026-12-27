/**
 * @vitest-environment node
 *
 * 0.3.6 "Size and detach": a size typed or dragged by hand becomes the instance's own, it stays
 * when the component changes and after a reload, "Reset size" follows the component again, and
 * "Detach with everything inside" asks with a number first. Runs on the built app in every engine.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, sha256Hex, type Component, type Document } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, saved, select, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
/** The engine drew the page: without this a canvas that could not be prepared would pass. */
const drawn = async (page: Page) => expect(await page.locator(".lh-canvas-alert-text").allTextContents()).toEqual([]);
async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    await drawn(page);
    expect(await page.getByText(/^Canvas warnings/).allInnerTexts()).toEqual([]);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const fit = async (page: Page) => {
  await page.locator("[data-camera]").first().focus();
  await page.keyboard.press("Shift+1");
};
const number = async (page: Page, label: string, value: number) => {
  // A phone keeps a hidden copy of the inspector: take the one that is on screen.
  const field = label === "Width" || label === "Szerokość" ? "width" : "height";
  const input = page.locator(`[data-geometry-field="${field}"]`, { visible: true }).first();
  await input.fill(String(value));
  await input.press("Enter");
};
const instanceNode = (document: StoredDocument): StoredNode => nodesOf(document).find((node) => node.kind === "instance" && node.name === "Card Instance")!;
const selectInstance = async (page: Page) => {
  await page.getByRole("tab", { name: "Layers", exact: true }).click();
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card Instance/ }).click();
};

const chip: Component = {
  id: parseId("chip"),
  name: "Chip",
  root_node_id: parseId("chip-root"),
  nodes: [
    layer("rect", "chip-root", [0, 0, 120, 40], { rgb: [210, 20, 30] }),
    layer("text", "chip-label", [10, 10, 80, 20], { inside: "chip-root", rgb: [255, 255, 255], ...words("Chip", 14) }),
  ],
  overrides_whitelist: ["chip-root.paint"],
};
chip.nodes[0]!.children.push(parseId("chip-label"));

/** A Stage holding a Card frame (200x100) with a box and a chip instance inside. */
async function open(page: Page): Promise<string> {
  const document: Document = documentOf("Size", [[
    layer("frame", "Stage", [0, 0, 390, 700], { rgb: [255, 255, 255] }),
    layer("frame", "Card", [20, 20, 200, 100], { inside: "Stage", rgb: [226, 232, 250] }),
    layer("rect", "box", [20, 20, 120, 40], { inside: "Card", rgb: [20, 40, 200] }),
    layer("instance", "inner", [20, 80, 120, 40], { inside: "Card", component_ref: parseId("chip") }),
  ]], [chip]);
  return importFile(page, app.base, await pack(document));
}

/** Make the component from the Card frame and insert one instance; returns the project id. */
async function makeCard(page: Page): Promise<string> {
  const id = await open(page);
  await fit(page);
  const skip = page.getByRole("button", { name: "Skip tutorial" });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
  await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption("components");
  await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
  await page.getByRole("button", { name: "Insert on the canvas" }).click();
  await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
  await fit(page);
  return id;
}

describe("own size and deep detach", () => {
  it("a typed width stays own when the component grows, resets, then a drag owns only the width", T, () =>
    inContext(async (page) => {
      const id = await makeCard(page);
      await selectInstance(page);

      // Type a width: it becomes the instance's own.
      await number(page, "Width", 260);
      await storedJsonWhen(page, id, (_, document) => {
        const instance = instanceNode(document);
        return instance.geometry.width === 260 && (instance.own_size as boolean[] | undefined)?.[0] === true;
      }, "the typed width is own");

      // The component grows to 320x140, the instance in the same edit: its width stays 260, its height follows.
      await select(page, "Card");
      await number(page, "Width", 320);
      await number(page, "Height", 140);
      await storedJsonWhen(page, id, (all) => all.find((node) => node.name === "Card")!.geometry.width === 320, "the source grew");
      await storedJsonWhen(page, id, (_, document) => {
        const instance = instanceNode(document);
        return instance.geometry.width === 260 && instance.geometry.height === 140;
      }, "the own width kept, the height followed");

      // A reload keeps it.
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await fit(page);
      const kept = (await storedJson(page, id)).document;
      expect(instanceNode(kept)).toMatchObject({ geometry: { width: 260, height: 140 }, own_size: [true, false] });

      // Reset size: the component's size again.
      await selectInstance(page);
      await page.getByRole("button", { name: "Reset size" }).click();
      await storedJsonWhen(page, id, (_, document) => {
        const instance = instanceNode(document);
        return instance.own_size === undefined && instance.geometry.width === 320;
      }, "reset follows the component");

      // Drag the right edge: only the width becomes own.
      await selectInstance(page);
      const handle = (await page.locator('.lh-canvas-stage [data-handle="e"]').first().boundingBox())!;
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 120, y, { steps: 6 });
      await page.mouse.up();
      await storedJsonWhen(page, id, (_, document) => {
        const instance = instanceNode(document);
        return instance.geometry.width > 320 && instance.geometry.height === 140 && (instance.own_size as boolean[] | undefined)?.[0] === true && (instance.own_size as boolean[] | undefined)?.[1] === false;
      }, "only the dragged width is own");
    }));

  it("detaches with everything inside, with the number first, and undo brings the instance back", T, () =>
    inContext(async (page) => {
      const id = await makeCard(page);
      await fit(page);
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card Instance/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Detach with everything inside" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("heading", { name: "Detach from the component?" }).waitFor();
      await dialog.getByText("2 instances stop following their components.").waitFor();
      await dialog.getByRole("button", { name: "Detach" }).click();
      await storedJsonWhen(page, id, (all) => {
        const root = all.find((node) => node.name === "Card Instance")!;
        if (root.kind !== "frame") return false;
        const byId = new Map(all.map((node) => [node.id, node]));
        const stack = [...root.children];
        while (stack.length > 0) {
          const child = byId.get(stack.pop()!)!;
          if (child.kind === "instance") return false;
          stack.push(...child.children);
        }
        return true;
      }, "detached deep");
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await storedJsonWhen(page, id, (all) => all.find((node) => node.name === "Card Instance")!.kind === "instance", "undo brings the instance back");
    }));
});

/** Evidence pictures, only when OWN_SIZE_EVIDENCE=1: 1440 EN light, 1440 PL dark, 390 EN light. */
describe("own size evidence pictures", () => {
  it("takes the own size, menu and question pictures", { timeout: 1_800_000 }, async () => {
    if (process.env.OWN_SIZE_EVIDENCE !== "1") return;
    const out = path.resolve(process.cwd(), "../../docs/production-plan/evidence/V5-F10/0.3.6");
    fs.mkdirSync(out, { recursive: true });
    const combos: Array<[number, string, string]> = [
      [1440, "en", "light"], [1440, "pl", "dark"], [390, "en", "light"],
    ];
    for (const [width, locale, theme] of combos) {
      const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 900 } });
      context.setDefaultTimeout(20_000);
      const page = await context.newPage();
      try {
        await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
        // importFile waits for a visible sidebar link, which a phone does not show.
        const id = await (async () => {
          const file = await pack(documentOf("Size", [[
            layer("frame", "Stage", [0, 0, 390, 700], { rgb: [255, 255, 255] }),
            layer("frame", "Card", [20, 20, 200, 100], { inside: "Stage", rgb: [226, 232, 250] }),
            layer("rect", "box", [20, 20, 120, 40], { inside: "Card", rgb: [20, 40, 200] }),
            layer("instance", "inner", [20, 80, 120, 40], { inside: "Card", component_ref: parseId("chip") }),
          ]], [chip]));
          await page.goto(`${app.base}/projects`);
          await page.getByTestId("library-trash").waitFor({ state: "attached" });
          await page.getByLabel(locale === "pl" ? "Plik archiwum .lhproj" : ".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"]), [data-testid="empty-canvas"]').first().waitFor();
          return page.url().match(/\/p\/([^/]+)\//)![1]!;
        })();
        const skip = page.getByRole("button", { name: locale === "pl" ? "Pomiń samouczek" : "Skip tutorial" });
        if (await skip.isVisible().catch(() => false)) await skip.click();
        await fit(page);
        const treeName = locale === "pl" ? "Warstwy" : "Layers";
        if (await page.getByRole("tree", { name: treeName }).count() === 0) {
          await page.locator(".lh-design-panel-controls button").first().evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        }
        await page.getByRole("tree", { name: treeName }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
        await page.evaluate(() => document.querySelector('[data-testid="layer-menu-create-component"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
        const libraryTab = page.getByRole("tab", { name: locale === "pl" ? "Biblioteka" : "Library", exact: true });
        if (await libraryTab.isVisible().catch(() => false)) await libraryTab.click();
        else await page.locator(".lh-design-panel-controls button").nth(1).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        await page.getByTestId("library-section").selectOption("components");
        await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
        await page.getByRole("button", { name: locale === "pl" ? "Wstaw na płótno" : "Insert on the canvas" }).click();
        await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
        await fit(page);
        const layersTab = page.getByRole("tab", { name: treeName, exact: true });
        if (await layersTab.isVisible().catch(() => false)) await layersTab.click();
        else await page.locator(".lh-design-panel-controls button").first().evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        await page.getByRole("tree", { name: treeName }).getByRole("treeitem", { name: /^Card Instance/ }).click();
        const widthInput = page.locator('[data-geometry-field="width"]', { visible: true });
        if ((await widthInput.count()) === 0) {
          await page.locator(".lh-design-panel-controls button").nth(2).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        }
        await number(page, locale === "pl" ? "Szerokość" : "Width", 260);
        await storedJsonWhen(page, id, (_, document) => instanceNode(document).geometry.width === 260, "the typed width");
        await page.locator(".lh-inspector-reset-size", { visible: true }).first().evaluate((element) => element.scrollIntoView({ block: "nearest" }));
        await page.waitForTimeout(400);
        await drawn(page);
        await page.screenshot({ path: path.join(out, `14-own-size-${width}-${locale}-${theme}.png`) });
        if (width === 390) {
          // On a phone the panel holds one thing at a time: open the Layers sheet, then ask its tree.
          await page.locator(".lh-design-panel-controls button").first().evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
          const visibleTree = page.locator('[role="tree"]', { visible: true }).first();
          const instanceRow = visibleTree.getByRole("treeitem", { name: /^Card Instance/ }).first();
          await instanceRow.evaluate((element) => element.scrollIntoView({ block: "start" }));
          await instanceRow.click({ button: "right", force: true });
        } else {
          const instanceRow = page.getByRole("tree", { name: treeName }).getByRole("treeitem", { name: /^Card Instance/ }).first();
          await instanceRow.scrollIntoViewIfNeeded().catch(() => undefined);
          await instanceRow.click({ button: "right", force: true });
        }
        await page.waitForTimeout(300);
        await page.waitForTimeout(200);
        await page.screenshot({ path: path.join(out, `15-detach-menu-${width}-${locale}-${theme}.png`) });
        await page.evaluate(() => document.querySelector('[data-testid="layer-menu-detach-deep"], [data-testid="canvas-menu-detach-deep"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        await page.getByRole("dialog", { name: locale === "pl" ? "Odłączyć od komponentu?" : "Detach from the component?" }).waitFor();
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(out, `16-detach-question-${width}-${locale}-${theme}.png`) });
      } finally {
        await context.close();
      }
    }
  });
});
