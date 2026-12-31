/**
 * @vitest-environment node
 *
 * The edit view of the plan on a phone with a long name in its lists: the page does not become wider than the screen,
 * and what is still being typed is there after the browser's "back" and "forward".
 * LH_ENGINE=firefox|webkit runs it in another engine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { createBlank, ENGINE, startRealApp, type RealApp } from "../test/realApp.ts";

const LONG = "Order a spare part for the pump without a phone call, with its price, its delivery date and an invoice for a company abroad";
let app: RealApp;

beforeAll(async () => {
  app = await startRealApp();
}, 300_000);

afterAll(async () => {
  await app?.close();
});

/** What can be scrolled sideways: the page itself and its main part. */
const wider = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll<HTMLElement>("main")]
      .filter((it) => it.scrollWidth > it.clientWidth + 1)
      .map((it) => `${it.tagName}.${it.className} ${it.scrollWidth} > ${it.clientWidth}`),
  );

describe(`the plan on a phone (${ENGINE})`, () => {
  it("stays as wide as the screen with a long name, and keeps the words that are being typed", async () => {
    const context = await app.context({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    const id = await createBlank(page, app.base, "Shop");
    await page.goto(`${app.base}/p/${id}/plan`);
    await page.getByTestId("plan-first-title").fill(LONG);
    await page.getByTestId("plan-first-add").click();
    await page.getByTestId("create-frame-req-1").click();
    await page.getByTestId("create-frame-notice").waitFor();
    await page.locator(".lh-plan-add").evaluateAll((all) => all.forEach((it) => it.setAttribute("open", "")));
    expect(await page.locator(".lh-plan select").count()).toBeGreaterThan(1);
    expect(await wider(page)).toEqual([]);

    // Leave inside the app, so that "back" is a step of the app and not a new page.
    await page.getByRole("link", { name: /^Design$/ }).first().click();
    await page.waitForURL(/\/design/);
    await page.goBack();
    await page.waitForURL(/\/plan/);
    await page.waitForTimeout(300);
    const edit = page.getByTestId("plan-mode-edit");
    if (await edit.isVisible()) await edit.click();
    const title = page.getByTestId("requirement-title-req-1");
    await title.fill("Order a spare part");
    await page.goForward();
    await page.waitForURL(/\/design/);
    await page.waitForTimeout(300);
    await page.goBack();
    await page.waitForURL(/\/plan/);
    await page.locator(".lh-plan-card").first().waitFor();
    if (await edit.isVisible()) await edit.click();
    await expect.poll(() => title.inputValue(), { timeout: 5_000 }).toBe("Order a spare part");
    await context.close();
  }, 200_000);
});
