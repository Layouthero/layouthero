/**
 * @vitest-environment node
 *
 * What the twelfth assessment of the look found in the editor, in the production build in headless Chromium.
 */
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveApp } from "../test/browserApp.ts";

let app: Awaited<ReturnType<typeof serveApp>>;
let browser: Browser;

beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

async function onExample(stress: boolean, visit: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    await page.goto(`${app.base}/projects/new`);
    await page.getByTestId("starter-option-example-landing").click();
    await page.locator("form button[type=submit]").first().click();
    await page.getByRole("treeitem").first().waitFor();
    if (stress) {
      await page.evaluate(() => localStorage.setItem("layouthero:layout-stress-v1", "1"));
      await page.reload();
      await page.getByRole("treeitem").first().waitFor();
    }
    await visit(page);
  } finally {
    await context.close();
  }
}

describe("the editor after the twelfth assessment", () => {
  it("the CSS of a layer reads from left to right in an interface that goes from right to left", () =>
    onExample(true, async (page) => {
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      await page.getByRole("treeitem").first().click();
      await page.locator("aside[data-panel=inspector]").getByRole("tab").nth(2).click();
      const code = page.getByTestId("inspect-css-code");
      await code.waitFor();
      expect(await code.evaluate((pre) => getComputedStyle(pre).direction)).toBe("ltr");
      // The name of a property stands before its value.
      const name = code.locator('[data-color="name"]').getByText("width", { exact: true }).first();
      const value = name.locator("xpath=following-sibling::*[1]");
      expect((await name.boundingBox())!.x).toBeLessThan((await value.boundingBox())!.x);
    }), 60_000);

  it("a number of the inspector has no unit beside it unless it is not in points", () =>
    onExample(false, async (page) => {
      await page.getByRole("treeitem").first().click();
      const units = await page.locator("aside[data-panel=inspector] [data-unit]").evaluateAll((all) => [...new Set(all.map((one) => one.getAttribute("data-unit")))]);
      expect(units.length).toBeGreaterThan(0);
      expect(units.filter((unit) => unit !== "°" && unit !== "%")).toEqual([]);
    }), 60_000);
});
