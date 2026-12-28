/**
 * @vitest-environment node
 *
 * 0.3.14 in the built app: an icon font is added, its symbols are picked and inserted into a text and as a
 * layer of their own, one undo takes one back, the project saves and opens again, and Play and the HTML
 * export show the same symbol. The icon font is built here, so no third-party font is downloaded.
 * `LH_SHOTS=<folder>` keeps pictures; the run covers Chromium, Firefox and WebKit via `LH_ENGINE`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { sha256HexSync, type Document } from "@layouthero/core";
import { trueTypeFont } from "../../../../scripts/fonts/make-test-fonts.mjs";
import { readZip } from "../export/zip.ts";
import { downloadOf, importFile, nodesOf, pack, saved, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { openDeliverPart } from "../test/browserApp.ts";

const SHOTS = process.env.LH_SHOTS;

const pua = (start: number, count: number): string => [...Array(count)].map((_, i) => String.fromCodePoint(start + i)).join("");
// `AB` plus 24 private-use letters, named home, search and star from `post` format 2.
const ICON_FONT = trueTypeFont({
  family: "Test Icons",
  chars: "AB" + pua(0xe000, 24),
  glyphNames: [undefined, undefined, undefined, "home", "search", "star"],
  // As the icon fonts of the web have it; the engine reads it with a reader of its own.
  cmapFormat: 12,
}) as Uint8Array;
const HOME = String.fromCodePoint(0xe000);
const SEARCH = String.fromCodePoint(0xe001);
const FONT_SHA = sha256HexSync(ICON_FONT);

const design = (): Document =>
  documentOf("Symbols", [
    [
      layer("frame", "Board", [0, 0, 480, 180], { rgb: [255, 255, 255] }),
      layer("text", "Title", [24, 24, 432, 48], { inside: "Board", rgb: [20, 24, 40], ...words("Home", 26) }),
    ],
  ]);

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const dialog = (page: Page) => page.getByRole("dialog");
const addFile = (page: Page) =>
  page.getByTestId("project-font-input").setInputFiles({ name: "icons.ttf", mimeType: "font/ttf", buffer: Buffer.from(ICON_FONT) });

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page, context: BrowserContext) => Promise<void>) {
  const context = await app.context(options);
  const page = await context.newPage();
  try {
    await run(page, context);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** The picture Play shows, drawn by the engine. */
async function playPicture(page: Page, id: string): Promise<Buffer> {
  await page.goto(`${app.base}/p/${id}/play`);
  const picture = page.getByTestId("play-frame-img").first();
  await picture.waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector<HTMLImageElement>('[data-testid="play-frame-img"]');
    return image?.complete === true && Math.abs(image.naturalWidth - image.getBoundingClientRect().width * devicePixelRatio) < 1;
  });
  const png = await picture.evaluate((element) => {
    const image = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(png.slice(png.indexOf(",") + 1), "base64");
}

/** How many pixels of a picture are dark: the letters, on a white board. */
async function darkPixels(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data: rgba } = context.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let at = 0; at < rgba.length; at += 4) if (rgba[at]! < 90 && rgba[at + 3]! > 200) count += 1;
    return count;
  }, png.toString("base64"));
}

/** The project file from the export menu, clicked by hand: the canvas keeps the button moving, so Playwright's
 * stability check never passes while it draws. */
async function exportProjectFile(page: Page): Promise<{ name: string; bytes: Buffer }> {
  return downloadOf(page, async () => {
    await page.locator(".lh-bar-export").evaluate((element) => (element as HTMLElement).click());
    await page.getByRole("menuitem", { name: /\(\.lhproj\)$/ }).evaluate((element) => (element as HTMLElement).click());
  });
}

/** Ends the first steps, as a person does on the first day; the tutorial covers the header. */
async function settle(page: Page): Promise<void> {
  const skip = page.getByRole("button", { name: "Skip tutorial" }).or(page.getByRole("button", { name: "Pomiń samouczek" }));
  await skip.waitFor({ timeout: 5_000 }).catch(() => undefined);
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await page.waitForTimeout(200);
}

async function openFonts(page: Page): Promise<void> {
  await select(page, "Title");
  await page.getByRole("button", { name: "Project fonts…" }).click();
  await dialog(page).waitFor();
}

describe("a symbol from an icon font", () => {
  it("is picked, inserted, undone, saved and exported", { timeout: 300_000 }, async () => {
    let project: Buffer;
    let drawn: Buffer;
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design()));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await settle(page);
      await openFonts(page);
      await addFile(page);
      await dialog(page).getByLabel("License").fill("Test license");
      await shot(page, "1440-en-light-dialog-add");
      await dialog(page).getByRole("button", { name: "Add to project" }).click();
      await expect.poll(() => dialog(page).getByRole("list", { name: "Project fonts" }).innerText()).toContain("Test Icons");
      await dialog(page).getByRole("button", { name: "Close" }).click();

      // The font of the selected text: its symbols stand beside it.
      await select(page, "Title");
      await page.getByLabel("Font family").selectOption("Test Icons");
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as { text?: { font_id?: string } } | undefined)?.text?.font_id === `font:${FONT_SHA}@400`, "the layer has the icon font");
      await page.getByRole("button", { name: "Symbols", exact: true }).click();
      await dialog(page).waitFor();
      await shot(page, "1440-en-light-symbols");
      // Each symbol is drawn with the file, not with the empty box of a font that lacks it: the test font has
      // boxes of nine widths, 58, 62 and 66 hundredths of the size for the first three.
      const drawnWidths = () =>
        dialog(page)
          .locator(".lh-symbols-glyph")
          .evaluateAll((all) =>
            all.slice(0, 3).map((element) => {
              const range = document.createRange();
              range.selectNodeContents(element);
              return Math.round((range.getBoundingClientRect().width / parseFloat(getComputedStyle(element).fontSize)) * 100);
            }),
          );
      await expect.poll(drawnWidths).toEqual([58, 62, 66]);
      await dialog(page).getByLabel("Search symbols by name or code point").fill("home");
      expect(await dialog(page).getByTestId("symbol-count").innerText()).toBe("Symbols: 1");
      await dialog(page).getByRole("button", { name: "home" }).click();
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as { text?: { characters?: string } } | undefined)?.text?.characters === `Home${HOME}`, "the symbol went into the text");
      await shot(page, "1440-en-light-inserted");

      // One undo takes the symbol back.
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as { text?: { characters?: string } } | undefined)?.text?.characters === "Home", "one undo takes the symbol back");

      // With a frame chosen, a symbol makes a layer of its own, 24 px, named by the symbol.
      // The fonts dialog is opened from Assets here, so the selection stays on the frame.
      await select(page, "Board");
      await page.getByRole("button", { name: /^Project: / }).click();
      await page.getByRole("menuitem", { name: "Assets…" }).click();
      await page.getByRole("button", { name: "Project fonts…" }).click();
      await dialog(page).waitFor();
      await dialog(page).getByRole("button", { name: "Show symbols" }).click();
      await dialog(page).getByLabel("Search symbols by name or code point").fill("search");
      await dialog(page).getByRole("button", { name: "search" }).click();
      const document = await storedWhen(page, id, (nodes) => nodes.some((node) => node.name === "search"), "a layer of its own");
      expect((document.manifest.pages[0]!.nodes.find((node) => node.name === "search") as { text?: { characters?: string; font_size?: number; font_id?: string } }).text).toMatchObject({
        characters: SEARCH,
        font_size: 24,
        font_id: `font:${FONT_SHA}@400`,
      });

      await saved(page);
      project = (await exportProjectFile(page)).bytes;
      drawn = await playPicture(page, id);
      expect(await darkPixels(page, drawn), "the symbol is drawn").toBeGreaterThan(100);
      await shot(page, "1440-en-light-play");

      // The HTML export keeps the symbol as a letter, hidden from screen readers as a text of only one.
      await page.goto(`${app.base}/p/${id}/deliver`);
      const filesView = page.getByTestId("export-files");
      await filesView.waitFor();
      const zip = await downloadOf(page, () => filesView.locator('button[data-download$="-web-bundle.zip"]').first().click());
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-symbols-"));
      try {
        for (const entry of readZip(new Uint8Array(zip.bytes))) {
          fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
          fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
        }
        const html = fs.readdirSync(folder).find((name) => name.endsWith(".html"))!;
        const written = fs.readFileSync(path.join(folder, html), "utf8");
        expect(written).toContain(SEARCH);
        expect(written).toContain('aria-hidden="true"');
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    });

    // Another browser with nothing stored: the project file is all it has.
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, project!);
      expect((await playPicture(page, id)).equals(drawn!)).toBe(true);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await settle(page);
      const document = await storedProject(page, id).then((stored) => stored.document);
      expect(nodesOf(document).find((node) => node.name === "search")).toMatchObject({ text: { characters: SEARCH } });
      expect(nodesOf(document).find((node) => node.name === "Title")).toMatchObject({ text: { characters: "Home" } });
      await shot(page, "1440-en-light-reopened");
    });
  });

  it("shows the picker at 1440 and 390 px, light and dark, in English and Polish", { timeout: 600_000 }, async () => {
    // A project that already has the font, made once and reopened for every picture.
    let fixture: Buffer;
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design()));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await settle(page);
      await openFonts(page);
      await addFile(page);
      await dialog(page).getByLabel("License").fill("Test license");
      await dialog(page).getByRole("button", { name: "Add to project" }).click();
      await expect.poll(() => dialog(page).getByRole("list", { name: "Project fonts" }).innerText()).toContain("Test Icons");
      await dialog(page).getByRole("button", { name: "Close" }).click();
      await select(page, "Title");
      await page.getByLabel("Font family").selectOption("Test Icons");
      await saved(page);
      fixture = (await exportProjectFile(page)).bytes;
    });

    for (const width of [1440, 390]) {
      for (const locale of ["en", "pl"] as const) {
        for (const dark of [false, true]) {
          await inContext({ viewport: { width: 1440, height: 1000 }, colorScheme: dark ? "dark" : "light" }, async (page) => {
            await page.goto(app.base);
            await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "en"));
            const id = await importFile(page, app.base, fixture!);
            await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
            await page.goto(`${app.base}/p/${id}/design/page-1`);
            // Imported wide, then made narrow: the project list hides its sidebar on a phone.
            await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
            await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
            await settle(page);
            // The context's colorScheme already starts the app in the wanted theme.
            const familyLabel = locale === "pl" ? "Krój pisma" : "Font family";
            // The tree is named in the page's language. On a phone the panels are drawers behind bar buttons.
            if (width === 390) {
              await page.getByRole("button", { name: locale === "pl" ? "Warstwy" : "Layers", exact: true }).click();
            } else {
              await page.getByRole("tab", { name: locale === "pl" ? "Warstwy" : "Layers", exact: true }).click();
            }
            await page
              .getByRole("tree", { name: locale === "pl" ? "Warstwy" : "Layers" })
              .getByRole("treeitem", { name: /^Title,/ })
              .click();
            if (width === 390) {
              await page.keyboard.press("Escape");
              await page.getByRole("button", { name: locale === "pl" ? "Inspektor" : "Inspector", exact: true }).click();
            }
            // Two inspector copies stand in the tree on a phone; the visible one is the last.
            await page.getByLabel(familyLabel).last().selectOption("Test Icons");
            await page.getByRole("button", { name: locale === "pl" ? "Znaki" : "Symbols", exact: true }).click();
            // On a phone the Inspector drawer is a dialog too; the picker is the one with the font's name.
            await page.getByRole("dialog", { name: locale === "pl" ? "Znaki czcionki Test Icons" : "Symbols of Test Icons" }).waitFor();
            await shot(page, `${width}-${locale}-${dark ? "dark" : "light"}-symbols`);
          });
        }
      }
    }
  });
});
