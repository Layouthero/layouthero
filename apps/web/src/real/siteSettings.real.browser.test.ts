// @vitest-environment node
//
// "Site settings" and "Page settings" on the built app, with real clicks and keys: an address, an SVG drawn to the icon,
// a frame as the social picture, undo and opening the project again; Escape and the focus; a phone.
// LH_SHOTS=<folder> keeps pictures of both windows at three widths, light and dark, in English and Polish.
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Locator, Page } from "playwright";
import { type Document } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, saved, startRealApp, storedJson, until, withScreen, type RealApp } from "../test/realApp.ts";
import { importDocument } from "../test/browserApp.ts";
import { fromPageMenu, fromProjectMenu, pageMenuButton, projectMenuButton } from "../test/designBarPage.ts";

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

/** Two pages; the second has a blue card to share and a private frame. */
function site(): Document {
  const document = documentOf("Garden shop", [
    [layer("frame", "Start", [0, 0, 390, 700], { rgb: [245, 245, 248] })],
    [
      layer("frame", "Cover", [0, 0, 600, 315], { rgb: [20, 70, 200] }),
      layer("text", "Words", [40, 40, 400, 60], { inside: "Cover", rgb: [255, 255, 255], ...words("Plants that stay alive", 36) }),
      layer("frame", "Price list", [700, 0, 300, 300], { rgb: [200, 40, 40], semantic_role: "private" }),
    ],
  ]);
  [document.manifest.pages[0]!.name, document.manifest.pages[1]!.name] = ["Start", "About us"];
  return document;
}

const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#d02020"/></svg>';

const open = async (page: Page) => {
  const project = await importDocument(page, app.base, site());
  await canvasOf(page).waitFor();
  return project;
};
const row = (page: Page, name: string) => page.locator(`.lh-page-tabs .lh-page-tab[title="${name}"]`);
const window_ = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });
const manifest = async (page: Page, project: string) =>
  (await storedJson(page, project)).document.manifest as unknown as { site?: Record<string, unknown>; pages: { name: string; web?: Record<string, unknown> }[] };
const webOfAbout = async (page: Page, project: string) => (await manifest(page, project)).pages[1]!.web;
const focused = (locator: Locator) => until(() => locator.evaluate((element) => element === element.ownerDocument.activeElement), Boolean, `the focus on ${locator}`);
/** The color in the middle of a picture as the page has drawn it, and its own width. */
const pictureOf = (image: Locator) =>
  image.evaluate(async (element) => {
    const picture = element as HTMLImageElement;
    await picture.decode();
    const canvas = document.createElement("canvas");
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(picture, 0, 0);
    const at = (x: number, y: number) => [...context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data];
    return { width: picture.naturalWidth, height: picture.naturalHeight, middle: at(canvas.width / 2, canvas.height * 0.75), corner: at(0, 0) };
  });

async function chooseFile(page: Page, button: Locator, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.click()]);
  await chooser.setFiles(file);
}
/** Types into a field as a person does: a click, everything marked, the keys. */
async function typed(page: Page, field: Locator, text: string): Promise<void> {
  await field.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
}

describe("site and page settings", () => {
  it("sets the address, the icon, title, description and a frame as the picture; undo; the project opened again", T, () =>
    inContext({}, async (page) => {
      const project = await open(page);
      await saved(page);

      await fromProjectMenu(page, "Site settings");
      const siteWindow = window_(page, "Site settings");
      await typed(page, siteWindow.getByRole("textbox", { name: "Address" }), "https://garden.example/shop/");
      await siteWindow.getByText(/writes the current file name of every page/).waitFor();
      await siteWindow.getByText(/search engines will not read robots\.txt/).waitFor();
      await chooseFile(page, siteWindow.getByRole("button", { name: "Choose an icon…" }), { name: "mark.svg", mimeType: "image/svg+xml", buffer: Buffer.from(MARK) });
      const icons = siteWindow.getByRole("img", { name: /Site icon at/ });
      await until(() => icons.count(), (count) => count === 2, "both sizes of the icon");
      // The SVG was drawn: a red disc on nothing, shown at 16 and 32 px.
      expect(await pictureOf(icons.first())).toMatchObject({ width: 512, height: 512, corner: [0, 0, 0, 0] });
      expect((await pictureOf(icons.first())).middle[0]).toBeGreaterThan(150);
      expect(await icons.evaluateAll((images) => images.map((image) => Math.round(image.getBoundingClientRect().width)))).toEqual([16, 32]);
      await shot(page, "site-filled");
      await siteWindow.getByRole("button", { name: "Save" }).click();
      await siteWindow.waitFor({ state: "detached" });
      await saved(page);
      const written = await until(() => manifest(page, project), (value) => value.site !== undefined, "the site saved");
      expect(written.site).toMatchObject({ url: "https://garden.example/shop", icon: { asset_ref: expect.stringMatching(/^[0-9a-f]{64}$/) } });
      expect(written.pages.map((entry) => entry.web?.path)).toEqual(["index", "about-us"]);

      await row(page, "About us").click();
      await fromPageMenu(page, "Page settings");
      const pageWindow = window_(page, "Page settings");
      expect(await pageWindow.getByRole("textbox", { name: "Title" }).getAttribute("placeholder")).toBe("About us – Garden shop");
      await typed(page, pageWindow.getByRole("textbox", { name: "Title" }), "Who grows your plants");
      await typed(page, pageWindow.getByRole("textbox", { name: "Description" }), "Two people and a greenhouse.");
      await pageWindow.getByText("28 / 320").waitFor();
      const picture = pageWindow.getByRole("combobox", { name: "Social picture" });
      expect(await picture.locator("option:not([disabled])").allInnerTexts()).not.toContain("Price list");
      await picture.selectOption({ label: "Cover" });
      // The engine drew the frame: 960 px wide, in the frame's proportions, blue below the words.
      const preview = pageWindow.getByRole("img", { name: "Preview of the social picture" });
      await preview.waitFor();
      const drawn = await pictureOf(preview);
      expect([drawn.width, drawn.height]).toEqual([960, 504]);
      expect(drawn.middle).toEqual([20, 70, 200, 255]);
      await shot(page, "page-filled");
      await pageWindow.getByRole("button", { name: "Save" }).click();
      await pageWindow.waitFor({ state: "detached" });
      // The focus is back at the menu the window was opened from.
      await focused(pageMenuButton(page));
      const full = { path: "about-us", title: "Who grows your plants", description: "Two people and a greenhouse.", image: { node_id: "Cover" } };
      await until(() => webOfAbout(page, project), (web) => web?.title !== undefined, "the page saved");
      expect(await webOfAbout(page, project)).toEqual(full);

      // Opened again, the window shows what was saved.
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await fromPageMenu(page, "Page settings");
      expect(await pageWindow.getByRole("textbox", { name: "Title" }).inputValue()).toBe(full.title);
      expect(await picture.inputValue()).toBe("frame:Cover");
      await preview.waitFor();
      await page.keyboard.press("Escape");
      await pageWindow.waitFor({ state: "detached" });

      // One undo takes the whole save back.
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await until(() => webOfAbout(page, project), (web) => web?.title === undefined, "the page undone");
      expect(await webOfAbout(page, project)).toEqual({ path: "about-us" });
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      expect(await webOfAbout(page, project)).toEqual({ path: "about-us" });
      await fromPageMenu(page, "Page settings");
      expect(await pageWindow.getByRole("textbox", { name: "Title" }).inputValue()).toBe("");
      expect(await picture.inputValue()).toBe("none");
      await page.keyboard.press("Escape");
      await fromProjectMenu(page, "Site settings");
      expect(await siteWindow.getByRole("textbox", { name: "Address" }).inputValue()).toBe("https://garden.example/shop");
      await until(() => siteWindow.getByRole("img", { name: /Site icon at/ }).count(), (count) => count === 2, "the stored icon");
    }));

  it("Escape closes the window in front only, and the focus goes back where it came from", T, () =>
    inContext({}, async (page) => {
      await open(page);
      await saved(page);
      await fromProjectMenu(page, "Site settings");
      await page.keyboard.press("Escape");
      await window_(page, "Site settings").waitFor({ state: "detached" });
      await focused(projectMenuButton(page));

      await fromPageMenu(page, "Page settings");
      const pageWindow = window_(page, "Page settings");
      await typed(page, pageWindow.getByRole("textbox", { name: "Title" }), "kept");
      const button = pageWindow.getByRole("button", { name: "Open Site settings" });
      await button.click();
      await window_(page, "Site settings").waitFor();
      await page.keyboard.press("Escape");
      await window_(page, "Site settings").waitFor({ state: "detached" });
      await focused(button);
      expect(await pageWindow.getByRole("textbox", { name: "Title" }).inputValue()).toBe("kept");
      await page.keyboard.press("Escape");
      await pageWindow.waitFor({ state: "detached" });
      await focused(pageMenuButton(page));
    }));

  it("on a phone the targets are 44 px, nothing is cut and the focused field stays above the keyboard", T, () =>
    inContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) }, async (page) => {
      await open(page);
      await page.getByRole("button", { name: "Layers" }).first().click();
      await fromPageMenu(page, "Page settings");
      await measured(page, window_(page, "Page settings"), "Description");
      await window_(page, "Page settings").getByRole("button", { name: "Cancel" }).click();
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 390, height: 844 });
      await fromProjectMenu(page, "Site settings");
      await measured(page, window_(page, "Site settings"), "Address");
    }));
});

async function measured(page: Page, dialog: Locator, field: string): Promise<void> {
  await dialog.waitFor();
  const small = await dialog.evaluate((element) =>
    [...element.querySelectorAll<HTMLElement>("button, input:not([type=checkbox], [type=file]), select, textarea, .lh-site-check")]
      .filter((item) => item.offsetParent !== null)
      .map((item) => ({ name: item.textContent?.trim() || item.getAttribute("type") || item.tagName, height: Math.round(item.getBoundingClientRect().height) }))
      .filter((item) => item.height < 44),
  );
  expect(small).toEqual([]);
  const sideways = () => dialog.evaluate((element) => [element, ...element.querySelectorAll<HTMLElement>("*")].filter((item) => !["INPUT", "SELECT", "TEXTAREA"].includes(item.tagName) && item.clientWidth > 0 && item.scrollWidth > item.clientWidth + 1).map((item) => item.className || item.tagName));
  expect(await sideways()).toEqual([]);
  // A keyboard that takes the lower half of the screen: the field with the focus and the buttons stay in sight.
  await page.setViewportSize({ width: 390, height: 440 });
  await dialog.getByRole("textbox", { name: field }).focus();
  await dialog.getByRole("textbox", { name: field }).scrollIntoViewIfNeeded();
  const [body, input, save] = await Promise.all([dialog.locator(".lh-modal-body").boundingBox(), dialog.getByRole("textbox", { name: field }).boundingBox(), dialog.getByRole("button", { name: "Save" }).boundingBox()]);
  expect(input!.y).toBeGreaterThanOrEqual(body!.y - 1);
  expect(input!.y + input!.height).toBeLessThanOrEqual(body!.y + body!.height + 1);
  expect(save!.y + save!.height).toBeLessThanOrEqual(440);
}

describe.runIf(process.env.LH_SHOTS)("pictures of both windows", () => {
  const WIDTHS = [1440, 1024, 390] as const;
  const LOOKS = [["light", "en"], ["dark", "en"], ["light", "pl"], ["dark", "pl"]] as const;
  for (const width of WIDTHS) {
    for (const [theme, language] of LOOKS) {
      it(`${width} ${theme} ${language}`, T, () =>
        inContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: theme, ...(width === 390 ? { hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) } : {}) }, async (page) => {
          await page.context().addInitScript((value) => window.localStorage.setItem("layouthero:locale-v1", value), language);
          await importDocument(page, app.base, site());
          // The canvas is named in the chosen language.
          await page.locator('[role="application"]:not([aria-busy])').waitFor();
          const pl = language === "pl";
          const names = pl
            ? { site: "Ustawienia witryny", page: "Ustawienia strony", address: "Adres", icon: "Wybierz ikonę…", save: "Zapisz", layers: "Warstwy", picture: "Obraz do udostępniania", preview: "Podgląd obrazu do udostępniania", title: "Tytuł", description: "Opis" }
            : { site: "Site settings", page: "Page settings", address: "Address", icon: "Choose an icon…", save: "Save", layers: "Layers", picture: "Social picture", preview: "Preview of the social picture", title: "Title", description: "Description" };
          const name = (what: string) => `${width}-${theme}-${language}-${what}`;
          /** The window as it opens and, where it scrolls, its end. */
          const pictures = async (what: string) => {
            await shot(page, name(what));
            const body = page.locator(".lh-modal-body").last();
            if (await body.evaluate((element) => element.scrollHeight > element.clientHeight + 1)) {
              await body.evaluate((element) => void (element.scrollTop = element.scrollHeight));
              await shot(page, name(`${what}-end`));
              await body.evaluate((element) => void (element.scrollTop = 0));
            }
          };
          const siteSettings = async () => {
            await fromProjectMenu(page, names.site);
            return window_(page, names.site);
          };
          const pageSettings = async () => {
            const menu = pageMenuButton(page);
            if (!(await menu.isVisible())) await page.getByRole("button", { name: names.layers }).first().click();
            await row(page, "About us").click();
            if (width < 1000) {
              // Choosing a page closes the drawer; it is opened again once it has gone.
              await row(page, "About us").waitFor({ state: "hidden" });
              await page.getByRole("button", { name: names.layers }).first().click();
            }
            await fromPageMenu(page, names.page);
            return window_(page, names.page);
          };
          // Before there is an address: the page window says so and offers the way to it.
          const first = await pageSettings();
          await first.getByRole("combobox", { name: names.picture }).selectOption({ label: "Cover" });
          await first.getByRole("img", { name: names.preview }).waitFor();
          await pictures("page");
          await first.getByRole("button", { name: names.save }).click();
          await first.waitFor({ state: "detached" });
          await page.keyboard.press("Escape");
          const second = await siteSettings();
          await second.getByRole("textbox", { name: names.address }).fill("https://garden.example/shop");
          await chooseFile(page, second.getByRole("button", { name: names.icon }), { name: "mark.svg", mimeType: "image/svg+xml", buffer: Buffer.from(MARK) });
          await until(() => second.locator(".lh-site-icon").count(), (count) => count === 2, "the icon");
          await pictures("site");
        }),
      );
    }
  }
});
