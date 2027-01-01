// @vitest-environment node
//
// Custom site files (`site.files.1`) on the built app, with real clicks and keys:
// add by typing, read from a file, rename (case-only), refusal naming a page, undo,
// reload, Deliver link and byte-for-byte ZIP check; 200-char paths, Escape/focus, phone targets.
// LH_SHOTS=<folder> keeps pictures at 1440, 1024 and 390, light and dark, in EN and PL.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Locator, Page } from "playwright";
import { MAX_SITE_FILES, MAX_SITE_FILE_PATH_CHARS, type Document } from "@layouthero/core";
import { readZip } from "../export/zip.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, downloadOf, saved, startRealApp, storedJson, until, withScreen, type RealApp } from "../test/realApp.ts";
import { importDocument } from "../test/browserApp.ts";
import { fromProjectMenu, projectMenuButton } from "../test/designBarPage.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
const shot = async (page: Page, name: string) => {
  if (!process.env.LH_SHOTS) return;
  fs.mkdirSync(process.env.LH_SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(process.env.LH_SHOTS, `${app.engine}-${name}.png`) });
};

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

function siteDoc(files?: Array<{ path: string; text: string }>): Document {
  const document = documentOf("Garden shop", [
    [layer("frame", "Start", [0, 0, 390, 700], { rgb: [245, 245, 248] })],
    [layer("frame", "Cover", [0, 0, 600, 315], { rgb: [20, 70, 200] })],
  ]);
  [document.manifest.pages[0]!.name, document.manifest.pages[1]!.name] = ["Start", "About us"];
  if (files) document.manifest.site = { files };
  return document;
}

const longPath = (index: number): string => {
  const suffix = `/file-${String(index + 1).padStart(2, "0")}.txt`;
  return `${"a".repeat(MAX_SITE_FILE_PATH_CHARS - suffix.length)}${suffix}`;
};

const dialogNamed = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });
const storedFiles = async (page: Page, project: string) =>
  ((await storedJson(page, project)).document.manifest as { site?: { files?: Array<{ path: string; text: string }> } }).site?.files ?? [];
const focused = (locator: Locator) =>
  until(() => locator.evaluate((element) => element === element.ownerDocument.activeElement), Boolean, `the focus on ${locator}`);

async function setFileInput(dialog: Locator, label: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  const [chooser] = await Promise.all([
    dialog.page().waitForEvent("filechooser"),
    dialog.getByRole("button", { name: label }).click(),
  ]);
  await chooser.setFiles(file);
}

describe("custom site files walkthrough", () => {
  it("adds, reads from file, renames, refuses page clash, undoes, reloads, opens from Deliver and exports byte-for-byte in ZIP", T, () =>
    inContext({}, async (page) => {
      const project = await importDocument(page, app.base, siteDoc());
      await canvasOf(page).waitFor();

      await fromProjectMenu(page, "Site settings");
      const siteDialog = dialogNamed(page, "Site settings");
      await siteDialog.getByRole("button", { name: "Add a file…" }).click();

      // 1. Add llms.txt by typing.
      let fileDialog = dialogNamed(page, "Site file");
      // The window gives the focus to its first field one frame after it opens; typing in that frame lands there.
      await focused(fileDialog.getByRole("textbox", { name: "Path" }));
      await fileDialog.getByRole("textbox", { name: "Path" }).fill("llms.txt");
      const llmsText = "# Garden shop\nWelcome to our shop!\n";
      await fileDialog.getByRole("textbox", { name: "Contents" }).fill(llmsText);
      await fileDialog.getByText(/\b35 B\b/).waitFor();
      await fileDialog.getByRole("button", { name: "Save" }).click();
      await fileDialog.waitFor({ state: "detached" });
      await until(() => storedFiles(page, project), (files) => files.length === 1, "llms.txt stored");

      // 2. Read robots.txt from a file.
      await siteDialog.getByRole("button", { name: "Add a file…" }).click();
      fileDialog = dialogNamed(page, "Site file");
      const robotsText = "User-agent: *\nDisallow: /private\n";
      await setFileInput(fileDialog, "Read from a file…", {
        name: "robots.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(robotsText, "utf8"),
      });
      await fileDialog.getByText("Your own robots.txt replaces the generated one.").waitFor();
      expect(await fileDialog.getByRole("textbox", { name: "Path" }).inputValue()).toBe("robots.txt");
      expect(await fileDialog.getByRole("textbox", { name: "Contents" }).inputValue()).toBe(robotsText);
      await fileDialog.getByRole("button", { name: "Save" }).click();
      await fileDialog.waitFor({ state: "detached" });
      await until(() => storedFiles(page, project), (files) => files.length === 2, "robots.txt stored");

      // 3. Change the path of llms.txt (including case-only).
      await siteDialog.getByRole("button", { name: "Edit llms.txt" }).click();
      fileDialog = dialogNamed(page, "Site file");
      await fileDialog.getByRole("textbox", { name: "Path" }).fill("LLMS.txt");
      await fileDialog.getByRole("button", { name: "Save" }).click();
      await fileDialog.waitFor({ state: "detached" });
      await until(
        () => storedFiles(page, project),
        (files) => files.some((f) => f.path === "LLMS.txt") && !files.some((f) => f.path === "llms.txt"),
        "LLMS.txt renamed",
      );

      // 4. A refused path (page collision) shows friendly message naming the page.
      await siteDialog.getByRole("button", { name: "Add a file…" }).click();
      fileDialog = dialogNamed(page, "Site file");
      await fileDialog.getByRole("textbox", { name: "Path" }).fill("about-us.html");
      await fileDialog.getByText("This file is code that runs on your site. LayoutHero never runs it.").waitFor();
      await fileDialog.getByRole("button", { name: "Save" }).click();
      await fileDialog.getByRole("alert").filter({ hasText: "About us" }).waitFor();
      await fileDialog.getByRole("button", { name: "Cancel" }).click();
      const discardDialog = dialogNamed(page, "Discard changes?");
      await discardDialog.getByRole("button", { name: "Discard" }).click();
      await fileDialog.waitFor({ state: "detached" });

      // Close Site settings, undo once in Design -> LLMS.txt reverts to llms.txt in one step.
      await siteDialog.getByRole("button", { name: "Cancel" }).click();
      await siteDialog.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await until(
        () => storedFiles(page, project),
        (files) => files.some((f) => f.path === "llms.txt") && !files.some((f) => f.path === "LLMS.txt"),
        "undo restored llms.txt",
      );

      // 5. Reload and verify persistence.
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      expect(await storedFiles(page, project)).toEqual([
        { path: "llms.txt", text: llmsText },
        { path: "robots.txt", text: robotsText },
      ]);

      // 6. Deliver: see "With 2 files of your own", click it to open Site settings, download website ZIP.
      await page.goto(`${app.base}/p/${project}/deliver`);
      const filesBtn = page.getByRole("button", { name: "With 2 files of your own" });
      await filesBtn.waitFor({ timeout: 60_000 });
      await filesBtn.click();
      const deliverSiteDialog = dialogNamed(page, "Site settings");
      await deliverSiteDialog.getByRole("button", { name: "Edit llms.txt" }).waitFor();
      await deliverSiteDialog.getByRole("button", { name: "Cancel" }).click();
      await deliverSiteDialog.waitFor({ state: "detached" });

      const zip = await downloadOf(page, () =>
        page.locator('button[data-download$="-web-fit-bundle.zip"], button[data-download$="-web-bundle.zip"]').first().click(),
      );
      const entries = readZip(new Uint8Array(zip.bytes));
      const zipLlms = entries.find((entry) => entry.path === "llms.txt");
      const zipRobots = entries.find((entry) => entry.path === "robots.txt");
      expect(zipLlms).toBeDefined();
      expect(zipRobots).toBeDefined();
      expect(Buffer.from(zipLlms!.bytes).equals(Buffer.from(llmsText, "utf8"))).toBe(true);
      expect(Buffer.from(zipRobots!.bytes).equals(Buffer.from(robotsText, "utf8"))).toBe(true);
    }));

  it("closes front window only on Escape, returns focus, and fits 20 long paths on desktop and phone", T, () =>
    inContext({}, async (page) => {
      const twenty = Array.from({ length: MAX_SITE_FILES }, (_, i) => ({ path: longPath(i), text: `file ${i}` }));
      await importDocument(page, app.base, siteDoc(twenty));
      await canvasOf(page).waitFor();

      await fromProjectMenu(page, "Site settings");
      const siteDialog = dialogNamed(page, "Site settings");
      const addButton = siteDialog.getByRole("button", { name: "Add a file…" });
      expect(await addButton.isDisabled()).toBe(true);

      // Desktop: textarea font-size is 12px (not 16px).
      const firstEdit = siteDialog.getByRole("button", { name: `Edit ${twenty[0]!.path}` });
      await firstEdit.focus();
      await firstEdit.click();
      const fileDialog = dialogNamed(page, "Site file");
      expect(await fileDialog.getByRole("textbox", { name: "Contents" }).evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");

      // Escape closes Discard? -> Site file -> Site settings, returning focus step by step.
      await focused(fileDialog.getByRole("textbox", { name: "Path" }));
      await fileDialog.getByRole("textbox", { name: "Contents" }).fill("edited");
      await page.keyboard.press("Escape");
      const discard = dialogNamed(page, "Discard changes?");
      await discard.waitFor();
      await page.keyboard.press("Escape");
      await discard.waitFor({ state: "detached" });
      await fileDialog.waitFor();

      await page.keyboard.press("Escape");
      await dialogNamed(page, "Discard changes?").getByRole("button", { name: "Discard" }).click();
      await fileDialog.waitFor({ state: "detached" });
      await focused(firstEdit);

      await page.keyboard.press("Escape");
      await siteDialog.waitFor({ state: "detached" });
      await focused(projectMenuButton(page));
    }));

  it("on a phone with coarse pointer, targets are >= 44 px, field text is 16 px, and long paths push nothing out", T, () =>
    inContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) }, async (page) => {
      const twenty = Array.from({ length: MAX_SITE_FILES }, (_, i) => ({ path: longPath(i), text: `file ${i}` }));
      await importDocument(page, app.base, siteDoc(twenty));
      await canvasOf(page).waitFor();

      await fromProjectMenu(page, "Site settings");
      const siteDialog = dialogNamed(page, "Site settings");
      await siteDialog.waitFor();

      // Nothing overflows sideways, and Edit/Delete buttons fit inside the dialog.
      const sideways = await siteDialog.evaluate((element) =>
        [element, ...element.querySelectorAll<HTMLElement>("*")]
          .filter((item) => !["INPUT", "SELECT", "TEXTAREA"].includes(item.tagName) && item.clientWidth > 0 && item.scrollWidth > item.clientWidth + 1)
          .map((item) => item.className || item.tagName),
      );
      expect(sideways).toEqual([]);

      const dialogBox = (await siteDialog.boundingBox())!;
      const editBox = (await siteDialog.getByRole("button", { name: `Edit ${twenty[0]!.path}` }).boundingBox())!;
      const deleteBox = (await siteDialog.getByRole("button", { name: `Delete ${twenty[0]!.path}` }).boundingBox())!;
      expect(editBox.x + editBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1);
      expect(deleteBox.x + deleteBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1);

      // Coarse pointer targets & 16px field text (Chromium headless honours hasTouch/isMobile for pointer: coarse).
      const isCoarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
      if (isCoarse) {
        const small = await siteDialog.evaluate((element) =>
          [...element.querySelectorAll<HTMLElement>("button, input:not([type=checkbox], [type=file]), select, textarea, .lh-site-check")]
            .filter((item) => item.offsetParent !== null)
            .map((item) => ({ name: item.getAttribute("aria-label") || item.textContent?.trim() || item.tagName, height: Math.round(item.getBoundingClientRect().height) }))
            .filter((item) => item.height < 44),
        );
        expect(small).toEqual([]);
      }

      // Open a file on the phone with 440px height (virtual keyboard): textarea and Save stay reachable.
      await siteDialog.getByRole("button", { name: `Edit ${twenty[0]!.path}` }).click();
      const fileDialog = dialogNamed(page, "Site file");
      if (isCoarse) {
        expect(await fileDialog.getByRole("textbox", { name: "Path" }).evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
        expect(await fileDialog.getByRole("textbox", { name: "Contents" }).evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
      }
      await page.setViewportSize({ width: 390, height: 440 });
      const textArea = fileDialog.getByRole("textbox", { name: "Contents" });
      await textArea.focus();
      await textArea.scrollIntoViewIfNeeded();
      const [bodyBox, textBox, saveBox] = await Promise.all([
        fileDialog.locator(".lh-modal-body").boundingBox(),
        textArea.boundingBox(),
        fileDialog.getByRole("button", { name: "Save" }).boundingBox(),
      ]);
      expect(textBox!.y + textBox!.height).toBeGreaterThanOrEqual(bodyBox!.y);
      expect(textBox!.y).toBeLessThanOrEqual(bodyBox!.y + bodyBox!.height);
      expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(440);
    }));
});

describe.runIf(process.env.LH_SHOTS)("pictures of Site settings files and Site file window", () => {
  const WIDTHS = [1440, 1024, 390] as const;
  const LOOKS = [["light", "en"], ["dark", "en"], ["light", "pl"], ["dark", "pl"]] as const;

  for (const width of WIDTHS) {
    for (const [theme, language] of LOOKS) {
      it(`${width} ${theme} ${language}`, T, async () => {
        const pl = language === "pl";
        const names = pl
          ? { site: "Ustawienia witryny", add: "Dodaj plik…", file: "Plik witryny", path: "Ścieżka", save: "Zapisz", cancel: "Anuluj", discardTitle: "Odrzucić zmiany?", discard: "Odrzuć" }
          : { site: "Site settings", add: "Add a file…", file: "Site file", path: "Path", save: "Save", cancel: "Cancel", discardTitle: "Discard changes?", discard: "Discard" };
        const ctxOptions: BrowserContextOptions = {
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: theme,
          ...(width === 390 ? { hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) } : {}),
        };
        const prefix = `${width}-${theme}-${language}`;

        // 1. Empty list + Site file window (new, info lines, refusal)
        await inContext(ctxOptions, async (page) => {
          await page.context().addInitScript((value) => window.localStorage.setItem("layouthero:locale-v1", value), language);
          await importDocument(page, app.base, siteDoc());
          await page.locator('[role="application"]:not([aria-busy])').waitFor();

          await fromProjectMenu(page, names.site);
          const siteDialog = dialogNamed(page, names.site);
          await shot(page, `${prefix}-list-empty`);

          await siteDialog.getByRole("button", { name: names.add }).click();
          const fileDialog = dialogNamed(page, names.file);
          await shot(page, `${prefix}-window-new`);

          await fileDialog.getByRole("textbox", { name: names.path }).fill(".well-known/widget.js");
          await shot(page, `${prefix}-window-info`);

          await fileDialog.getByRole("textbox", { name: names.path }).fill("about-us.html");
          await fileDialog.getByRole("button", { name: names.save }).click();
          await fileDialog.getByRole("alert").waitFor();
          await shot(page, `${prefix}-window-refusal`);
        });

        // 2. Three files list
        await inContext(ctxOptions, async (page) => {
          await page.context().addInitScript((value) => window.localStorage.setItem("layouthero:locale-v1", value), language);
          await importDocument(page, app.base, siteDoc([
            { path: ".well-known/security.txt", text: "Contact: mailto:sec@example.com\n" },
            { path: "llms.txt", text: "# Garden shop\nFresh plants.\n" },
            { path: "robots.txt", text: "User-agent: *\nAllow: /\n" },
          ]));
          await page.locator('[role="application"]:not([aria-busy])').waitFor();
          await fromProjectMenu(page, names.site);
          await shot(page, `${prefix}-list-three`);
        });

        // 3. Twenty files with long paths (top and scrolled end)
        await inContext(ctxOptions, async (page) => {
          await page.context().addInitScript((value) => window.localStorage.setItem("layouthero:locale-v1", value), language);
          const twenty = Array.from({ length: MAX_SITE_FILES }, (_, i) => ({ path: longPath(i), text: `content ${i}` }));
          await importDocument(page, app.base, siteDoc(twenty));
          await page.locator('[role="application"]:not([aria-busy])').waitFor();
          await fromProjectMenu(page, names.site);
          await shot(page, `${prefix}-list-twenty`);
          const body = page.locator(".lh-modal-body").last();
          await body.evaluate((el) => void (el.scrollTop = el.scrollHeight));
          await shot(page, `${prefix}-list-twenty-end`);
        });
      });
    }
  }
});
