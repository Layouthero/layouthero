/**
 * @vitest-environment node
 *
 * 0.5.3 part B in the built app: the Site checks card in Deliver, one fix of every kind,
 * dismiss and bring back, Show and back with the keyboard only, and an export after the fixes
 * that really carries the alt text, the name and `lang`. Pictures at 1440 and 390, light and
 * dark, EN and PL.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { downloadOf, importFile, pack, startRealApp, withScreen, type RealApp, saved } from "../test/realApp.ts";
import { readZip } from "../export/zip.ts";
import type { Page } from "playwright";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const black: [number, number, number] = [20, 20, 20];

function faultyDocument() {
  return documentOf("Faults", [[
    layer("text", "Title", [20, 20, 240, 30], { ...words("Hello", 24), element: { tag: "h1" } }),
    layer("image", "Hero picture", [20, 70, 200, 120], { rgb: [200, 210, 220] }),
    layer("image", "Decor picture", [240, 70, 120, 120], { rgb: [220, 210, 200] }),
    layer("frame", "Send button", [20, 220, 160, 44], { element: { tag: "button" } }),
    layer("text", "Deep heading", [20, 290, 240, 24], { ...words("Deep"), element: { tag: "h4" } }),
    layer("text", "Read more", [20, 340, 160, 24], { ...words("Read more"), element: { tag: "a" } }),
  ]]);
}

async function openDeliver(page: Page, id: string) {
  await page.goto(`${app.base}/p/${id}/deliver`);
  await page.getByTestId("site-checks-summary").waitFor();
  // The list is closed at first; the counts are in sight.
  const toggle = page.getByTestId("site-checks-toggle");
  if (await toggle.count()) await toggle.click();
}

it("shows every fault, fixes each kind, dismisses and brings back, shows and returns by keyboard, and exports the fixes", { timeout: 180_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(faultyDocument()));
    await openDeliver(page, id);
    const summary = (await page.getByTestId("site-checks-summary").innerText()).toLowerCase();
    expect(summary).toContain("error");
    expect(await page.getByTestId("site-check-row").count()).toBeGreaterThanOrEqual(6);

    // One fix of every kind, opening the Fix form of the row first.
    const openFix = async (row: ReturnType<Page["locator"]>) => row.getByTestId("site-check-fix-toggle").click();
    const altRow = page.locator('[data-testid="site-check-row"][data-rule="IMAGE_MISSING_ALT"]').first();
    await openFix(altRow);
    await altRow.getByTestId("site-check-fix-alt").fill("A lake at dawn");
    await altRow.getByTestId("site-check-fix-apply").click();
    const decorRow = page.locator('[data-testid="site-check-row"][data-rule="IMAGE_MISSING_ALT"]').first();
    await openFix(decorRow);
    await decorRow.getByTestId("site-check-fix-decorative").check();
    await decorRow.getByTestId("site-check-fix-apply").click();
    const buttonRow = page.locator('[data-testid="site-check-row"][data-rule="CONTROL_MISSING_NAME"]');
    await openFix(buttonRow);
    await buttonRow.getByTestId("site-check-fix-name").fill("Send");
    await buttonRow.getByTestId("site-check-fix-apply").click();
    const headingRow = page.locator('[data-testid="site-check-row"][data-rule="HEADING_SKIPPED_LEVEL"]');
    await openFix(headingRow);
    await headingRow.getByTestId("site-check-fix-level").selectOption("h2");
    await headingRow.getByTestId("site-check-fix-apply").click();
    const languageRow = page.locator('[data-testid="site-check-row"][data-rule="LANGUAGE_NOT_CHOSEN"]');
    await openFix(languageRow);
    await languageRow.getByTestId("site-check-fix-language").selectOption("pl");
    await languageRow.getByTestId("site-check-fix-apply").click();
    await page.waitForFunction(() => !document.querySelector('[data-rule="IMAGE_MISSING_ALT"], [data-rule="CONTROL_MISSING_NAME"], [data-rule="HEADING_SKIPPED_LEVEL"], [data-rule="LANGUAGE_NOT_CHOSEN"]'));

    // Dismiss the link note with a reason, then bring it back.
    const linkRow = page.locator('[data-testid="site-check-row"][data-rule="LINK_NO_ADDRESS"]');
    await linkRow.getByTestId("site-check-dismiss").click();
    await linkRow.getByTestId("site-check-dismiss-confirm").click();
    await page.getByTestId("site-checks-dismissed").waitFor();
    await page.getByTestId("site-check-restore").click();
    await page.locator('[data-testid="site-check-row"][data-rule="LINK_NO_ADDRESS"]').waitFor();

    // Show and back, keyboard only: focus the Show button, press Enter, then the same for Back.
    const target = page.locator('[data-testid="site-check-row"][data-rule="LINK_NO_ADDRESS"]');
    const key = await target.getAttribute("data-check-key");
    await target.getByTestId("site-check-show").focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/design\//);
    await page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').filter({ hasText: "Read more" }).waitFor();
    await page.getByTestId("back-to-checks").focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/deliver/);
    await page.getByTestId("site-checks-summary").waitFor();
    // The list opens and takes the focus right after the counts are there.
    await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.checkKey)).toBe(key);

    // The export after the fixes really carries the alt text, the name and lang.
    await page.getByTestId("deliver-status").waitFor();
    const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
    const entry = readZip(new Uint8Array(zip.bytes)).find((item) => item.path === "index.html");
    const html = entry ? new TextDecoder().decode(entry.bytes) : "";
    expect(html).toContain('role="img" aria-label="A lake at dawn"');
    expect(html).toContain('aria-label="Send"');
    expect(html).toContain('<html lang="pl">');
    if (process.env.SHOTS) {
      fs.mkdirSync(process.env.SHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.SHOTS, "site-checks.png"), fullPage: true });
    }
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("hands out the repaired page without a visit elsewhere or a press on Refresh", { timeout: 180_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(faultyDocument()));
    await openDeliver(page, id);
    const download = page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ });
    await download.waitFor();
    const row = page.locator('[data-testid="site-check-row"][data-rule="IMAGE_MISSING_ALT"]').first();
    await row.getByTestId("site-check-fix-toggle").click();
    await row.getByTestId("site-check-fix-alt").fill("A lake at dawn");
    await row.getByTestId("site-check-fix-apply").click();
    await expect.poll(() => page.locator('[data-testid="site-check-row"][data-rule="IMAGE_MISSING_ALT"]').count(), { timeout: 10_000 }).toBe(1);
    // The button waits for the new files, so this press can only bring those.
    const zip = await downloadOf(page, () => download.click());
    const entry = readZip(new Uint8Array(zip.bytes)).find((item) => item.path === "index.html");
    expect(entry ? new TextDecoder().decode(entry.bytes) : "").toContain('aria-label="A lake at dawn"');
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("opens Fix, types, applies and the finding goes; undo in Design brings it back", { timeout: 180_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(faultyDocument()));
    await openDeliver(page, id);
    const pictureRows = page.locator('[data-testid="site-check-row"][data-rule="IMAGE_MISSING_ALT"]');
    expect(await pictureRows.count()).toBe(2);
    const first = pictureRows.first();
    await first.getByTestId("site-check-fix-toggle").click();
    await first.getByTestId("site-check-fix-alt").fill("A lake at dawn");
    await first.getByTestId("site-check-fix-apply").click();
    await expect.poll(() => pictureRows.count(), { timeout: 10_000 }).toBe(1);
    // Undo lives in Design: go there, undo once, come back — the finding is listed again.
    await page.locator('[data-testid="site-check-row"][data-rule="LINK_NO_ADDRESS"]').getByTestId("site-check-show").click();
    await page.waitForURL(/\/design\//);
    await page.getByRole("tree", { name: "Layers" }).waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(500);
    // The page is loaded anew below: what was undone has to be stored by then.
    await saved(page);
    // A repair takes longer than a message stays: the way back is still there, lies under nothing and takes the mouse.
    await page.waitForTimeout(8_000);
    const back = (await page.getByTestId("back-to-checks").boundingBox())!;
    await page.mouse.click(back.x + back.width / 2, back.y + back.height / 2);
    await page.waitForURL(/\/deliver/);
    await openDeliver(page, id);
    expect(await pictureRows.count()).toBe(2);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("opens the card at 1440 and 390, light and dark, in EN and PL, with 44 px rows on touch", { timeout: 180_000 }, async () => {
  const combos: Array<{ name: string; viewport: { width: number; height: number }; colorScheme?: "light" | "dark"; locale?: string }> = [
    { name: "1440 light EN", viewport: { width: 1440, height: 1000 } },
    { name: "1440 dark EN", viewport: { width: 1440, height: 1000 }, colorScheme: "dark" },
    { name: "390 light EN", viewport: { width: 390, height: 844 } },
    { name: "390 dark PL", viewport: { width: 390, height: 844 }, colorScheme: "dark", locale: "pl" },
    { name: "1440 light PL", viewport: { width: 1440, height: 1000 }, locale: "pl" },
    { name: "390 dark EN", viewport: { width: 390, height: 844 }, colorScheme: "dark" },
    { name: "390 light PL", viewport: { width: 390, height: 844 }, locale: "pl" },
    { name: "1440 dark PL", viewport: { width: 1440, height: 1000 }, colorScheme: "dark", locale: "pl" },
  ];
  for (const combo of combos) {
    const context = await app.context({ viewport: { width: 1440, height: 1000 }, colorScheme: combo.colorScheme, hasTouch: combo.viewport.width <= 390 });
    const page = await context.newPage();
    try {
      // Import at a wide viewport in EN (the import label is English), then narrow and switch language.
      const id = await importFile(page, app.base, await pack(faultyDocument()));
      await page.setViewportSize(combo.viewport);
      if (combo.locale === "pl") {
        await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "pl"));
        await page.goto(`${app.base}/p/${id}/deliver`);
        await page.reload();
      }
      await openDeliver(page, id);
      const heading = await page.locator("#site-checks-heading").innerText();
      expect(heading, combo.name).toBe(combo.locale === "pl" ? "Sprawdzanie strony" : "Site checks");
      const rowHeight = await page.locator('[data-testid="site-check-row"]').first().evaluate((el) => el.getBoundingClientRect().height);
      if (combo.viewport.width <= 390) expect(rowHeight, `${combo.name} row height`).toBeGreaterThanOrEqual(44);
      // One Fix form open, as in use: the picture row, with a description typed.
      const pictureRow = page.locator('[data-testid="site-check-row"][data-rule="IMAGE_MISSING_ALT"]').first();
      await pictureRow.getByTestId("site-check-fix-toggle").click();
      await pictureRow.getByTestId("site-check-fix-alt").fill("A lake at dawn");
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }));
      await page.waitForTimeout(150);
      // Let the enabled background finish its transition before the picture is taken.
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="site-check-fix-apply"]');
        return el !== null && !el.hasAttribute("disabled") && getComputedStyle(el).backgroundColor === "rgb(99, 68, 233)";
      });
      if (process.env.SHOTS) {
        fs.mkdirSync(process.env.SHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.SHOTS, `site-checks-${combo.name.replace(/\s+/g, "-")}.png`), fullPage: true });
      }
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }
});

it("shows the way back above the work at every size of the window, and it can be closed", { timeout: 180_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(faultyDocument()));
    for (const [width, height] of [[1440, 900], [1024, 768], [700, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${app.base}/p/${id}/deliver`);
      // The list is open already for a person who comes back to it.
      const toggle = page.getByTestId("site-checks-toggle");
      await toggle.waitFor();
      await page.waitForTimeout(300);
      if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
      await page.locator('[data-testid="site-check-row"][data-rule="LINK_NO_ADDRESS"]').getByTestId("site-check-show").click();
      await page.waitForURL(/\/design\//);
      await page.locator("[data-testid=canvas-loading]").waitFor({ state: "detached" });
      const bar = page.getByTestId("back-to-checks-bar");
      const lies = await bar.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const design = document.querySelector(".lh-design")!.getBoundingClientRect();
        const buttons = [...element.querySelectorAll("button")].map((button) => {
          const at = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2));
        });
        return { above: box.bottom <= design.top + 0.5, wide: Math.round(box.width) === window.innerWidth, buttons };
      });
      if (process.env.SHOTS) {
        fs.mkdirSync(process.env.SHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.SHOTS, `back-${width}-${app.engine}.png`) });
      }
      expect({ width, ...lies }).toEqual({ width, above: true, wide: true, buttons: [true, true] });
    }
    await page.getByTestId("back-to-checks-bar").getByRole("button", { name: "Close the message" }).click();
    await page.getByTestId("back-to-checks-bar").waitFor({ state: "detached" });
    expect(page.url()).not.toContain("from=checks");
    expect(page.url()).toContain("node=");
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
