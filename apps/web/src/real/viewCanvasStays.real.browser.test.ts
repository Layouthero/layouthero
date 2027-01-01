/**
 * @vitest-environment node
 *
 * 0.3.7 part 4, step 1: the canvas stays mounted behind the components view. Camera, selection
 * and focus come back as they were; keys cannot reach layers a person cannot see; an insert from
 * the view lands in the middle of the camera of before, with a notice in words.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { cutOffByNextPage, importFile, layerNames, pack, select, settledProject, startRealApp, storedProject, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
async function inContext(run: (page: Page) => Promise<void>, options: BrowserContextOptions = {}, setup?: (context: Awaited<ReturnType<typeof app.context>>) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  if (setup) await setup(context);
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

const tidy = async (page: Page) => {
  await page.getByRole("button", { name: /Skip tutorial|Pomiń samouczek/ }).click({ timeout: 1500 }).catch(() => undefined);
  await page.getByTestId("storage-upgrade").locator(".lh-storage-notice-close").click({ timeout: 1500 }).catch(() => undefined);
};

function component(key: string, name: string, rgb: [number, number, number], group?: string): Component {
  const root = layer("frame", `${key}-root`, [0, 0, 160, 48], { rgb });
  const text = layer("text", `${key}-label`, [16, 14, 128, 20], { inside: `${key}-root`, rgb: [255, 255, 255], ...words(name, 14) });
  root.children.push(text.id);
  return { id: parseId(key), name, root_node_id: root.id, nodes: [root, text] as Node[], overrides_whitelist: [], ...(group ? { group } : {}) };
}
const badge = () => component("badge", "Badge", [20, 40, 200], "Overlays");
const plain = (name: string, x: number) => layer("frame", name, [x, 0, 160, 48], { rgb: [70, 70, 90] });

const library = async (page: Page) => {
  const tab = page.getByRole("tab", { name: "Library", exact: true });
  if (await tab.count()) await tab.click();
  else await page.getByRole("button", { name: /^Biblioteka/ }).click({ force: true });
  await page.getByTestId("library-section").selectOption("components");
};

const openView = async (page: Page) => {
  await library(page);
  await page.getByTestId("see-all-components").click();
  await page.getByTestId("components-view").waitFor();
};

const cameraOf = async (page: Page) =>
  page.evaluate(() => document.querySelector("[data-camera]")?.getAttribute("data-camera") ?? null);

describe("the canvas stays behind the view", () => {
  it("keeps the same canvas, camera and selection when the view opens and closes", T, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(documentOf("Canvas stays", [[plain("Anchor", 40)]], [badge()])));
      await tidy(page);
      await page.locator(".lh-canvas-root").first().waitFor();
      await select(page, "Anchor");
      const before = await cameraOf(page);
      expect(before).toBeTruthy();
      await page.evaluate(() => {
        (window as unknown as Record<string, unknown>).__canvasRoot = document.querySelector(".lh-canvas-root");
      });
      await openView(page);
      // The canvas is still in the page, hidden, not taken out.
      expect(await page.locator(".lh-canvas-root").count()).toBe(1);
      const hidden = await page.evaluate(() => {
        const root = document.querySelector(".lh-canvas-root") as HTMLElement | null;
        return root ? getComputedStyle(root).visibility : null;
      });
      expect(hidden).toBe("hidden");
      await page.getByTestId("components-view-back").click();
      expect(await page.locator(".lh-canvas-root").count()).toBe(1);
      const sameNode = await page.evaluate(() => document.querySelector(".lh-canvas-root") === (window as unknown as Record<string, unknown>).__canvasRoot);
      expect(sameNode).toBe(true);
      expect(await cameraOf(page)).toBe(before);
      // The selection is still there: the inspector still names it.
      await expect.poll(async () => page.getByText("Selected Anchor", { exact: false }).count()).toBeGreaterThan(0);
    }));

  it("does not let Delete, Backspace or Mod+D reach a layer while the view is open", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("Keys stay put", [[plain("Keep me", 40)]], [badge()])));
      await tidy(page);
      await page.locator(".lh-canvas-root").first().waitFor();
      await select(page, "Keep me");
      await openView(page);
      const twice = `${process.platform === "darwin" ? "Meta" : "Control"}+d`;
      // The view gives the focus to its search field; the same keys are tried on one of its buttons too.
      await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("INPUT");
      for (const key of ["Delete", "Backspace", twice]) await page.keyboard.press(key);
      await page.getByTestId("components-view-back").focus();
      // The WebKit of the tests goes one page back on Backspace outside a field, on any page, so it is left out there.
      for (const key of app.engine === "webkit" ? ["Delete", twice] : ["Delete", "Backspace", twice]) await page.keyboard.press(key);
      expect(await page.getByTestId("components-view").isVisible()).toBe(true);
      const stored = await settledProject(page, id);
      const nodes = stored.document.manifest.pages.flatMap((item) => item.nodes);
      expect(nodes.map((node) => node.name)).toEqual(["Keep me"]);
    }));

  it("pastes nothing behind the view, and pastes once it is closed", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("Paste stays put", [[plain("Pasted once", 40)]], [badge()])));
      await tidy(page);
      await page.locator(".lh-canvas-root").first().waitFor();
      await select(page, "Pasted once");
      await page.locator(".lh-canvas-root").first().click();
      await page.keyboard.press("ControlOrMeta+c");
      await page.getByText("Copied to the clipboard.").first().waitFor();
      await openView(page);
      await page.getByTestId("component-card-badge").click();
      await page.keyboard.press("ControlOrMeta+v");
      await page.waitForTimeout(500);
      const behind = await settledProject(page, id);
      expect(behind.document.manifest.pages.flatMap((item) => item.nodes).map((node) => node.name)).toEqual(["Pasted once"]);
      await page.getByTestId("components-view-back").click();
      await page.locator(".lh-canvas-root").first().waitFor();
      await page.keyboard.press("ControlOrMeta+v");
      await storedWhen(page, id, (nodes) => nodes.length === 2, "the paste after the view lands");
    }, {}, async (context) => {
      // Only Chromium names these permissions; the others paste without asking.
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.base }).catch(() => undefined);
    }));

  it("inserts in the middle of the camera of before, and says so in words", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("Insert from the view", [[]], [badge()])));
      await tidy(page);
      await page.locator(".lh-canvas-root").first().waitFor();
      const before = await cameraOf(page);
      expect(before).toBeTruthy();
      const [cx, cy, zoom] = before!.split(",").map(Number) as [number, number, number];
      const rect = await page.locator("[data-camera]").first().boundingBox();
      expect(rect).toBeTruthy();
      await openView(page);
      await page.getByTestId("component-card-badge").click();
      await page.getByTestId("playground-insert").click();
      await expect.poll(async () => (await page.getByTestId("editor-notice").first().textContent().catch(() => null)) ?? "").toContain("Inserted Badge.");
      // The view stays open.
      expect(await page.locator('[data-testid="components-view"]').count()).toBe(1);
      const isBadgeInstance = (node: { kind: string; component_ref?: unknown }) =>
        node.kind === "instance" && (node.component_ref as { value?: string } | undefined)?.value === "badge";
      await storedWhen(page, id, (nodes) => nodes.some(isBadgeInstance), "the inserted instance is stored");
      const stored = await storedProject(page, id);
      const node = stored.document.manifest.pages.flatMap((item) => item.nodes).find(isBadgeInstance)!;
      const centerX = node.geometry.x + node.geometry.width / 2;
      const centerY = node.geometry.y + node.geometry.height / 2;
      expect(centerX).toBeGreaterThan(cx - 1);
      expect(centerY).toBeGreaterThan(cy - 1);
      expect(centerX).toBeLessThan(cx + rect!.width / zoom + 1);
      expect(centerY).toBeLessThan(cy + rect!.height / zoom + 1);
      expect(node.geometry.x).not.toBe(0);
    }));
});
