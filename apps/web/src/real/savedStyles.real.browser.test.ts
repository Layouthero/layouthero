/**
 * @vitest-environment node
 *
 * 0.4.10 "Saved styles complete", in the built app with real clicks: three styles, two in a folder, a rename of
 * the folder, a move, a duplicate, one saved with corners and applied, a folder deleted with a style in use and
 * undone, and a reset to a text style on a text with a bold and a coloured part. At 1440 x 900 and at 390 x 844
 * in the dark theme. SHOTS=<folder> keeps a picture of every state.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { PINNED_FONT_ID, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, importFile, nodesOf, pack, projectIdOf, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 300_000 };
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${app.engine}-${name}.png`) });
};
interface StoredStyle { id: string | { value: string }; name: string; kind: string; corners?: { radii: number[] }; fills?: unknown[] }
const idOf = (value: string | { value: string } | undefined): string | undefined => (typeof value === "string" ? value : value?.value);
const stylesOf = (document: StoredDocument): StoredStyle[] => (document as { styles?: StoredStyle[] }).styles ?? [];
const nodeOf = (document: StoredDocument, name: string) => nodesOf(document).find((node) => node.name === name)!;

const shadow = { id: "sh", visible: true, kind: "outer" as const, blur: 12, spread: 0, offset_x: 0, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 80 } };

function designBothKinds(): Document {
  return documentOf("Saved styles both kinds", [[
    layer("frame", "Home", [0, 0, 720, 480], { rgb: [255, 255, 255] }),
    layer("rect", "Red", [40, 40, 160, 100], { inside: "Home", rgb: [220, 30, 30] }),
    layer("rect", "Shadowy", [260, 40, 160, 100], { inside: "Home", rgb: [30, 60, 220], surface: { shadows: [shadow] } }),
    layer("rect", "Round", [480, 40, 160, 100], { inside: "Home", rgb: [20, 180, 80], surface: { corners } }),
    layer("rect", "Green", [40, 200, 160, 100], { inside: "Home", rgb: [30, 160, 30] }),
  ]], [], []);
}

const WORDS = {
  en: { tree: "Layers", inspector: "Inspector", library: "Library", saveAppearance: "Save appearance as style", saveEffects: "Save effects as style", styleName: "Name of the style" },
  pl: { tree: "Warstwy", inspector: "Inspektor", library: "Biblioteka", saveAppearance: "Zapisz wygląd jako styl", saveEffects: "Zapisz efekty jako styl", styleName: "Nazwa stylu" },
} as const;
type Words = (typeof WORDS)["en"];

async function selectLocalized(page: Page, words: Words, name: string) {
  const tree = page.getByRole("tree", { name: words.tree, exact: true });
  if (!(await tree.isVisible().catch(() => false))) {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: words.tree, exact: true }).click();
    await tree.waitFor();
  }
  await tree.getByRole("treeitem", { name: new RegExp(`^${name},`) }).click();
}

async function openInspectorLocalized(page: Page, words: Words) {
  await page.keyboard.press("Escape");
  const button = page.getByRole("button", { name: words.inspector, exact: true });
  if (await button.isVisible().catch(() => false)) await button.click();
  const styles = page.locator('[data-section="styles"]').last();
  await styles.waitFor();
  if (!(await styles.evaluate((element) => (element as HTMLDetailsElement).open))) await styles.locator("summary").click();
}

async function saveAsLocalized(page: Page, id: string, words: Words, layerName: string, styleName: string, kind: "appearance" | "effects") {
  await selectLocalized(page, words, layerName);
  await openInspectorLocalized(page, words);
  await page.getByRole("button", { name: kind === "appearance" ? words.saveAppearance : words.saveEffects }).click();
  const input = page.getByRole("textbox", { name: words.styleName });
  await input.waitFor();
  await input.fill(styleName);
  await input.press("Enter");
  await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === styleName), `style ${styleName} stored`);
}

async function openStylesLocalized(page: Page, words: Words) {
  const tab = page.getByRole("tab", { name: words.library, exact: true });
  if (await tab.isVisible().catch(() => false)) await tab.click();
  else { await page.keyboard.press("Escape"); await page.getByRole("button", { name: words.library, exact: true }).click(); }
  await page.getByTestId("library-section").waitFor();
  await page.getByTestId("library-section").selectOption("styles");
  await page.getByTestId("library-panel").getByText("Primary").waitFor();
}

const headingToken = (): Token =>
  ({ id: parseId("heading"), name: "Heading", kind: { kind: "typography" }, alias: null,
     value: { font_family: "Inter", font_size: 20, line_height: 24, font_weight: 700, letter_spacing: 0 } }) as Token;

const corners = { radii: [24, 24, 24, 24] as [number, number, number, number], smooth: 0, proportion_lock: true };

function design(): Document {
  return documentOf("Saved styles", [[
    layer("frame", "Home", [0, 0, 720, 480], { rgb: [255, 255, 255] }),
    layer("rect", "Red", [40, 40, 160, 100], { inside: "Home", rgb: [220, 30, 30] }),
    layer("rect", "Blue", [260, 40, 160, 100], { inside: "Home", rgb: [30, 60, 220] }),
    layer("rect", "Round", [480, 40, 160, 100], { inside: "Home", rgb: [20, 180, 80], surface: { corners } }),
    layer("text", "Hello", [40, 200, 400, 40], {
      inside: "Home", rgb: [10, 10, 10],
      ...words("Hello world", 20),
      text: {
        characters: "Hello world", font_size: 20, font_id: PINNED_FONT_ID,
        runs: [
          { start: 0, end: 5, font_weight: 400, color: { r: 220, g: 30, b: 30, a: 255 } },
          { start: 5, end: 11, color: { r: 30, g: 60, b: 220, a: 255 } },
        ],
      },
      token_bindings: { typography: parseId("heading") },
    }),
  ]], [], [headingToken()]);
}

/** Import on a touch context: the project list waits on an attached, not a visible, sidebar item. */
async function importPhone(page: Page, base: string, file: Buffer): Promise<string> {
  await page.goto(`${base}/projects`);
  await page.getByTestId("library-trash").waitFor({ state: "attached" });
  const dismiss = page.getByRole("button", { name: "Do not show again" });
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await canvasOf(page).waitFor();
  return projectIdOf(page);
}

async function selectAt(page: Page, name: string) {
  const tree = page.getByRole("tree", { name: "Layers", exact: true });
  if (!(await tree.isVisible().catch(() => false))) {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Layers", exact: true }).click();
    await tree.waitFor();
  }
  await select(page, name);
}

async function openInspector(page: Page) {
  await page.keyboard.press("Escape");
  const button = page.getByRole("button", { name: "Inspector", exact: true });
  if (await button.isVisible().catch(() => false)) await button.click();
  const styles = page.locator('[data-section="styles"]').last();
  await styles.waitFor();
  if (!(await styles.evaluate((element) => (element as HTMLDetailsElement).open))) await styles.locator("summary").click();
}

/** Saves the look of the selected layer under `name` from the inspector, waiting for the stored style. */
async function saveAs(page: Page, id: string, name: string) {
  await openInspector(page);
  await page.getByRole("button", { name: "Save appearance as style" }).click();
  const input = page.getByRole("textbox", { name: "Name of the style" });
  await input.waitFor();
  await input.fill(name);
  await input.press("Enter");
  await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === name), `style ${name} stored`);
}

async function openStyles(page: Page) {
  const tab = page.getByRole("tab", { name: "Library", exact: true });
  if (await tab.isVisible().catch(() => false)) await tab.click();
  else { await page.keyboard.press("Escape"); await page.getByRole("button", { name: "Library", exact: true }).click(); }
  await page.getByTestId("library-section").waitFor();
  await page.getByTestId("library-section").selectOption("styles");
  await page.getByTestId("library-panel").getByText("Primary").waitFor();
}

describe("saved styles, complete", () => {
  it("folders, rename, move, duplicate, corners, delete and undo at 1440 x 900", T, () =>
    (async () => {
      let page: Page | undefined;
      try {
        const context = await app.context();
        page = await context.newPage();
        const id = await importFile(page, app.base, await pack(design()));
        await select(page, "Red");
        await saveAs(page, id, "Brand/Primary");
        await select(page, "Blue");
        await saveAs(page, id, "Brand/Secondary");
        await select(page, "Round");
        await openInspector(page);
        await page.getByRole("button", { name: "Save appearance as style" }).click();
        const cornersBox = page.getByRole("checkbox", { name: "Include corners" });
        expect(await cornersBox.isChecked()).toBe(true);
        const nameInput = page.getByRole("textbox", { name: "Name of the style" });
        await nameInput.fill("Rounded");
        await nameInput.press("Enter");
        await storedWhen(page, id, (_, document) => stylesOf(document).find((style) => style.name === "Rounded")?.corners !== undefined, "corners saved");

        await openStyles(page);
        await shot(page, "desktop-styles-folders");
        expect(await page.getByRole("button", { name: "Brand", exact: true }).getAttribute("aria-expanded")).toBe("true");
        expect(await page.getByTestId("library-panel").getByText("Primary").getAttribute("title")).toBe("Brand/Primary");

        // Rename the folder by its whole path.
        await page.getByRole("button", { name: "Folder Brand", exact: true }).click();
        await page.getByRole("menuitem", { name: "Rename folder" }).click();
        const folderInput = page.getByRole("textbox", { name: "Name of the folder" });
        await folderInput.fill("Actions");
        await folderInput.press("Enter");
        await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === "Actions/Primary"), "folder renamed");

        // Move Secondary past Primary, inside the folder.
        await page.getByRole("button", { name: "Style Actions/Secondary", exact: true }).click();
        await page.getByRole("menuitem", { name: "Move up" }).click();
        await storedWhen(page, id, (_, document) => stylesOf(document).slice(0, 2).map((style) => style.name).join(",") === "Actions/Secondary,Actions/Primary", "style moved");
        await shot(page, "desktop-styles-moved");

        // Duplicate the corner style: a copy right after it, focused.
        await page.getByRole("button", { name: "Style Rounded", exact: true }).click();
        await page.getByRole("menuitem", { name: "Duplicate" }).click();
        await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === "Rounded copy"), "style duplicated");
        await until(async () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), (value) => value === "Style Rounded copy", "the new row has the focus");

        // Apply the duplicate to Blue: it takes the style, corners and all.
        await page.getByRole("tab", { name: "Layers", exact: true }).click();
        await select(page, "Blue");
        const kind = page.locator('[data-style-kind="appearance"]').last();
        await kind.waitFor();
        await kind.selectOption(stylesOf((await storedProject(page, id)).document).find((style) => style.name === "Rounded copy")!.id);
        const copyId = idOf(stylesOf((await storedProject(page, id)).document).find((style) => style.name === "Rounded copy")!.id);
        await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Blue")!.style === copyId, "style applied");

        // Delete the folder with both of its styles in use: one question, then one undo step back.
        await openStyles(page);
        await page.getByRole("button", { name: "Folder Actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Delete folder" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        const dialogText = await dialog.innerText();
        expect(dialogText).toContain("2 styles");
        expect(dialogText).toContain("Red");
        await shot(page, "desktop-delete-folder");
        await dialog.getByRole("button", { name: "Delete folder" }).click();
        await storedWhen(page, id, (_, document) => stylesOf(document).every((style) => !style.name.startsWith("Actions/")), "folder deleted");
        await expect(nodeOf((await storedProject(page, id)).document, "Red").style).toBeUndefined();
        await expect((nodeOf((await storedProject(page, id)).document, "Red").surface as { fills?: unknown[] } | undefined)?.fills?.length).toBeGreaterThan(0);
        await page.keyboard.press("ControlOrMeta+Z");
        await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === "Actions/Primary"), "folder back after undo");

        // Reset the text: the bold part goes, the coloured parts stay.
        await page.getByRole("tab", { name: "Layers", exact: true }).click();
        await select(page, "Hello");
        const line = page.getByRole("button", { name: /1 difference over the text style/ });
        await line.waitFor();
        await line.click();
        await shot(page, "desktop-reset-list");
        await page.getByRole("button", { name: "Reset to text style" }).focus();
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (nodes) => {
          const hello = nodes.find((node) => node.name === "Hello")!;
          const runs = (hello.text as { runs?: Array<Record<string, unknown>> } | undefined)?.runs ?? [];
          return runs.every((run) => run.font_weight === undefined) && runs.some((run) => run.color !== undefined);
        }, "text reset");
        // The button is gone with the difference: the focus stays in the panel, on a button above it.
        expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-panel=inspector]")) && document.activeElement?.tagName)).toBe("BUTTON");
        await shot(page, "desktop-reset-done");
        await context.close();
      } catch (error) {
        throw await withScreen(page!, error);
      }
    })());

  it("three styles and a long name at 390 x 844 in the dark theme", T, () =>
    (async () => {
      let page: Page | undefined;
      try {
        const context = await app.context({ colorScheme: "dark", hasTouch: true });
        page = await context.newPage();
        const id = await importPhone(page, app.base, await pack(design()));
        await page.setViewportSize({ width: 390, height: 844 });
        await selectAt(page, "Red");
        await saveAs(page, id, "Brand/Primary");
        await selectAt(page, "Blue");
        await saveAs(page, id, "Brand/Secondary");
        await selectAt(page, "Round");
        await openInspector(page);
        const longName = `Folder/${"A".repeat(60)}`;
        await page.getByRole("button", { name: "Save appearance as style" }).click();
        const nameInput = page.getByRole("textbox", { name: "Name of the style" });
        await nameInput.fill(longName);
        await nameInput.press("Enter");
        await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === longName), "long-named style stored");

        await openStyles(page);
        await shot(page, "phone-styles");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        const toggleHeight = await page.getByRole("button", { name: "Brand", exact: true }).evaluate((el) => el.getBoundingClientRect().height);
        expect(toggleHeight).toBeGreaterThanOrEqual(44);

        // Rename the folder on a phone too.
        await page.getByRole("button", { name: "Folder Brand", exact: true }).click();
        await page.getByRole("menuitem", { name: "Rename folder" }).click();
        const folderInput = page.getByRole("textbox", { name: "Name of the folder" });
        await folderInput.fill("Actions");
        await folderInput.press("Enter");
        await storedWhen(page, id, (_, document) => stylesOf(document).some((style) => style.name === "Actions/Primary"), "folder renamed on a phone");
        expect(await page.getByText("Renamed the folder Brand to Actions.").filter({ visible: true }).count()).toBe(1);
        await shot(page, "phone-styles-renamed");
        await context.close();
      } catch (error) {
        throw await withScreen(page!, error);
      }
    })());

  it("Brand in both kinds, nested, and a 60-letter name, at 1440 and 390, light and dark, in English and Polish", { timeout: 900_000 }, () =>
    (async () => {
      const longName = `Long/${"A".repeat(60)}`;
      for (const width of [1440, 390]) {
        for (const locale of ["en", "pl"] as const) {
          for (const theme of ["light", "dark"] as const) {
            let page: Page | undefined;
            let context: Awaited<ReturnType<typeof app.context>> | undefined;
            try {
              context = await app.context({ colorScheme: theme, hasTouch: width === 390 });
              page = await context.newPage();
              await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
              const id = width === 390 ? await importPhone(page, app.base, await pack(designBothKinds())) : await importFile(page, app.base, await pack(designBothKinds()));
              await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
              await page.goto(`${app.base}/p/${id}/design/page-1`);
              await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
              const words = WORDS[locale];
              await saveAsLocalized(page, id, words, "Red", "Brand/Primary", "appearance");
              await saveAsLocalized(page, id, words, "Round", "Brand/Deep/Leaf", "appearance");
              await saveAsLocalized(page, id, words, "Shadowy", "Brand/Soft", "effects");
              await saveAsLocalized(page, id, words, "Green", longName, "appearance");
              await openStylesLocalized(page, words);
              // Brand stands open under both kinds, with Deep nested inside the appearance one.
              const brands = page.getByRole("button", { name: "Brand", exact: true });
              expect(await brands.count()).toBe(2);
              for (const brand of await brands.all()) expect(await brand.getAttribute("aria-expanded")).toBe("true");
              expect(await page.getByRole("button", { name: "Deep", exact: true }).getAttribute("aria-expanded")).toBe("true");
              expect(await page.getByText("Leaf", { exact: true }).getAttribute("title")).toBe("Brand/Deep/Leaf");
              expect(await page.getByText("Soft", { exact: true }).getAttribute("title")).toBe("Brand/Soft");
              expect(await page.getByText("A".repeat(60), { exact: true }).getAttribute("title")).toBe(longName);
              // What is in a folder starts 12 px further in than the name of the folder, however deep, and the rows stand evenly.
              const placeOf = (text: string) => page!.getByText(text, { exact: true }).first().evaluate((item) => {
                const words = document.createRange();
                words.selectNodeContents(item);
                const { left, top, height } = words.getBoundingClientRect();
                return { x: left, y: top + height / 2 };
              });
              const [brand, primary, deep, leaf] = [await placeOf("Brand"), await placeOf("Primary"), await placeOf("Deep"), await placeOf("Leaf")];
              expect([primary.x - brand.x, deep.x - brand.x, leaf.x - brand.x].map(Math.round)).toEqual([12, 12, 24]);
              const steps = [primary.y - brand.y, deep.y - primary.y, leaf.y - deep.y];
              expect(Math.max(...steps) - Math.min(...steps), `rows ${steps.join(", ")}`).toBeLessThanOrEqual(1.5);
              if (width === 390) {
                expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
              }
              await shot(page, `048b-${width}-${locale}-${theme}-styles`);
              await context.close();
              context = undefined;
            } catch (error) {
              throw await withScreen(page!, error);
            } finally {
              await context?.close();
            }
          }
        }
      }
    })());
});
