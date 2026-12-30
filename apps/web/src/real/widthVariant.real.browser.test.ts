/**
 * @vitest-environment node
 *
 * components.width-variant.1: a set is told in its window to follow the width. The canvas draws the other variant at a
 * width of the range and not at another, the instance panel says why, one undo takes it back, it is there after a
 * reload, and the exported page shows the variant of the window. In the built app, with the engine, a real mouse and
 * keyboard.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, coloursAt, cutOffByNextPage, importFile, pack, projectIdOf, saved, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";
import { exportedPage } from "../test/textWalk.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };

const variant = (id: string, value: string, rgb: [number, number, number], width: number, label: string): Component => ({
  id: parseId(id),
  name: `Button/${value}`,
  root_node_id: parseId(`${id}-root`),
  overrides_whitelist: [],
  nodes: [
    layer("frame", `${id}-root`, [0, 0, width, 48], { rgb, children: [parseId(`${id}-label`)] }),
    { ...layer("text", `${id}-label`, [12, 12, 100, 24], { inside: `${id}-root`, rgb: [255, 255, 255], ...words(label, 16) }), name: "Label" },
  ] as Node[],
});

async function design(follows: boolean): Promise<Buffer> {
  const use = (name: string, inside: string, y: number): Node => ({
    ...layer("frame", name, [20, y, 200, 48], { inside, rgb: [0, 0, 0] }),
    kind: "instance",
    component_ref: parseId("desk"),
    paint: { kind: "none" },
  });
  const layers: Node[] = [
    // It fills the width, so a preview gives it that width and a page exports it per width.
    layer("frame", "Home", [0, 0, 900, 140], { rgb: [255, 255, 255], size_mode: ["fill", "fixed"] }),
    use("Action", "Home", 40),
    layer("frame", "Small", [0, 180, 400, 140], { rgb: [255, 255, 255] }),
    use("Narrow", "Small", 40),
  ];
  const document = documentOf("Widths", [layers]);
  document.manifest.breakpoints = [{ id: parseId("range-phone"), name: "Phone", min_width: 0, max_width: 600 }];
  document.components = [variant("desk", "Desktop", [190, 20, 30], 200, "Buy it now"), variant("phone", "Phone", [20, 40, 200], 120, "Buy")];
  document.component_sets = [
    {
      id: parseId("buttons"),
      name: "Button",
      axes: [{ name: "Size", values: ["Desktop", "Phone"] }],
      members: [{ component_id: parseId("desk"), values: ["Desktop"] }, { component_id: parseId("phone"), values: ["Phone"] }],
      ...(follows ? { width_axis: "Size" } : {}),
    },
  ];
  return pack(document);
}

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page) => Promise<void>): Promise<void> {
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

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${app.engine}-width-variant-${name}.png`) });
};

type Rgb = [number, number, number];
const RED: Rgb = [190, 20, 30];
const BLUE: Rgb = [20, 40, 200];
/** A point of the instance's background in the first frame, in document px: above its words. */
const drawn = (page: Page, colour: Rgb, what: string) =>
  until(() => coloursAt(page, [[24, 44]]), ([seen]) => seen!.every((value, at) => Math.abs(value - colour[at]!) <= 8), what);

const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");
const previewAt = (page: Page, name: "Frames" | "390") => page.getByRole("group", { name: /width/i }).getByRole("button", { name, exact: true }).click();
const press = async (page: Page, keys: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(keys);
};
const setOf = (document: StoredDocument) => (document as unknown as { component_sets: { width_axis?: string }[] }).component_sets[0]!;
const openSet = async (page: Page, tab: "Library" | "Biblioteka") => {
  await page.getByRole("tab", { name: tab, exact: true }).filter({ visible: true }).click();
  await page.getByTestId("library-section").filter({ visible: true }).selectOption("components");
  await page.getByTestId("component-library-list").filter({ visible: true }).getByRole("button", { name: /^Button\/Desktop\b/ }).first().click();
};

/** The words the first and the second frame show in a window of this width on the exported page. */
const shownWords = (page: Page, id: string, width: number) =>
  exportedPage(app, page, id, { width, height: 700 }, async (site) => [await site.locator(".lh-id-Home").innerText(), await site.locator(".lh-id-Small").innerText()]);

describe("a set that follows the width", () => {
  it("is chosen in the set's window, drawn at that width only, undone in one step, kept and exported", T, () =>
    inContext({ viewport: { width: 1440, height: 900 } }, async (page) => {
      const id = await importFile(page, app.base, await design(false));
      const stored = async () => setOf((await storedProject(page, id)).document);
      await previewAt(page, "390");
      await drawn(page, RED, "the usual variant at 390 px before the choice");
      await previewAt(page, "Frames");

      await openSet(page, "Library");
      const window = page.getByTestId("component-set");
      await window.getByRole("combobox", { name: "Follows the width", exact: true }).selectOption("Size");
      await storedWhen(page, id, (_, document) => setOf(document).width_axis === "Size", "the axis");
      const sentence = window.getByTestId("set-width");
      await expect.poll(() => sentence.textContent()).toContain("Ranges with a value of this name: Phone.");
      await sentence.scrollIntoViewIfNeeded();
      await shot(page, "set-window");
      await drawn(page, RED, "the frame is 900 px wide: outside the range");
      await previewAt(page, "390");
      await drawn(page, BLUE, "the variant of the range at 390 px");
      await shot(page, "at-390");

      await press(page, "ControlOrMeta+z");
      await storedWhen(page, id, (_, document) => setOf(document).width_axis === undefined, "one undo");
      await drawn(page, RED, "undone");
      await press(page, "ControlOrMeta+Shift+z");
      await storedWhen(page, id, (_, document) => setOf(document).width_axis === "Size", "redone");
      await drawn(page, BLUE, "redone");

      await page.waitForTimeout(700); // an edit is saved after 500 ms of rest
      await saved(page);
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await previewAt(page, "390");
      await drawn(page, BLUE, "after a reload");
      await previewAt(page, "Frames");
      await drawn(page, RED, "and in the frame as drawn");
      expect((await stored()).width_axis).toBe("Size");

      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Narrow");
      await expect.poll(() => inspector(page).getByTestId("instance-width").textContent()).toBe("The width of its frame (Phone) draws it with Phone.");
      await inspector(page).getByTestId("instance-width").scrollIntoViewIfNeeded();
      await shot(page, "instance-panel");

      // The first frame fills the width and follows the window. The second is 400 px wide: a media query cannot follow
      // it, so the page keeps its usual variant and Deliver warns, as it does for every value of a range.
      expect(await shownWords(page, id, 390)).toEqual(["Buy", "Buy it now"]);
      expect(await shownWords(page, id, 900)).toEqual(["Buy it now", "Buy it now"]);
    }));

  it("shows the choice, the instance's line and the question before it stops, at 1440 and 390 px, English light and Polish dark", T, async () => {
    for (const [width, height, colorScheme, locale] of [[1440, 900, "light", "en"], [1440, 900, "dark", "pl"], [390, 844, "light", "en"], [390, 844, "dark", "pl"]] as const) {
      const phone = width < 1000;
      const pl = locale === "pl";
      await inContext({ viewport: { width, height }, colorScheme, ...(phone && app.engine !== "firefox" ? { hasTouch: true } : {}) }, async (page) => {
        await page.goto(`${app.base}/projects`);
        await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await design(true) });
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        const id = projectIdOf(page);
        await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.goto(`${app.base}/p/${id}/design`);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        const name = `${width}-${locale}-${colorScheme}`;
        const open = async (at: 0 | 1 | 2) => {
          if (phone) await page.locator(".lh-design-panel-controls button").nth(at).click();
        };
        const close = async () => {
          if (phone) await page.keyboard.press("Escape");
        };
        const panel = () => (phone ? page.getByRole("dialog").first() : inspector(page));

        await open(0);
        await page.getByRole("tree").getByRole("treeitem", { name: /^Narrow,/ }).click();
        await close();
        await open(2);
        const line = panel().getByTestId("instance-width");
        await line.scrollIntoViewIfNeeded();
        expect(await line.textContent()).toContain("Phone");
        await page.waitForTimeout(500);
        await shot(page, `instance-${name}`);
        await close();

        if (phone) {
          await open(1);
          await page.getByTestId("library-section").filter({ visible: true }).selectOption("components");
          await page.getByTestId("component-library-list").filter({ visible: true }).getByRole("button", { name: /^Button\/Desktop\b/ }).first().click();
        } else await openSet(page, pl ? "Biblioteka" : "Library");
        const choice = page.getByRole("combobox", { name: pl ? "Zmienia się z szerokością" : "Follows the width", exact: true });
        await choice.scrollIntoViewIfNeeded();
        expect(await choice.inputValue()).toBe("Size");
        await page.getByTestId("set-width").scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        await shot(page, `set-${name}`);

        // A new name of the value would stop the set: asked first.
        const value = page.getByRole("textbox", { name: pl ? /Size.*Phone/ : "Size: value Phone" });
        await value.fill("Small");
        await value.press("Enter");
        const asked = page.getByRole("dialog", { name: pl ? "Przestać zmieniać z szerokością?" : "Stop following the width?" });
        await asked.waitFor();
        await page.waitForTimeout(400);
        await shot(page, `asked-${name}`);
        await asked.getByRole("button", { name: pl ? "Anuluj" : "Cancel", exact: true }).click();
        expect(setOf((await storedProject(page, id)).document).width_axis).toBe("Size");
        if (phone) {
          await page.getByRole("dialog").first().getByRole("button", { name: pl ? "Zamknij" : "Close", exact: false }).first().click();
          // The narrowest layout has the widths in a menu; the picture then shows the frames.
          const preview = page.getByRole("button", { name: /^390( px)?$/ }).filter({ visible: true });
          if ((await preview.count()) > 0) await preview.first().click();
          await page.waitForTimeout(1_000);
          await shot(page, `canvas-${name}`);
        }
      });
    }
  });
});
