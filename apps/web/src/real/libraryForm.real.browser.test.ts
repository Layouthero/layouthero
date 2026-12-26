/**
 * @vitest-environment node
 *
 * The form of a library item takes the panel of the inspector, or the place of the list when that panel is away.
 * When the form goes, what was under it is there again at once, in every engine: WebKit once left it hidden.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseId, type Token } from "@layouthero/core";
import { cutOffByNextPage, importFile, pack, select, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const ink = { id: parseId("ink"), name: "line/ink", kind: { kind: "color" }, value: { r: 200, g: 40, b: 60, a: 255 }, alias: null } as Token;

it("the properties of a layer and the list are back when the form of a token goes", { timeout: 120_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
  const form = page.getByTestId("library-aside");
  const row = page.locator(".lh-library-token-item:visible .lh-library-row").first();
  const fill = page.getByRole("button", { name: "Fill: choose a color" });
  const openToken = async (): Promise<void> => {
    await page.getByRole("tab", { name: "Library", exact: true }).click();
    await page.locator('[data-testid="library-section"]:visible').selectOption("colors");
    await row.click();
    await form.waitFor();
  };
  try {
    await importFile(page, app.base, await pack(documentOf("Forms", [[
      layer("frame", "Home", [0, 0, 320, 240], { rgb: [255, 255, 255] }),
      layer("rect", "Card", [20, 20, 120, 80], { inside: "Home", rgb: [30, 90, 200] }),
    ]], [], [ink])));
    // Five times each: one good draw is no proof.
    for (let round = 1; round <= 5; round += 1) {
      await openToken();
      expect(await fill.count(), "the form covers the properties").toBe(0);
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Card");
      await fill.click();
      await page.keyboard.press("Escape");

      await openToken();
      await form.getByRole("button", { name: "Close the form" }).click();
      await fill.waitFor();
    }
    // Without the inspector the form lies over the list.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".lh-design-panel-controls button").nth(1).click();
    await page.locator('[data-testid="library-section"]:visible').selectOption("colors");
    for (let round = 1; round <= 5; round += 1) {
      await row.click();
      await form.waitFor();
      expect(await row.count(), "the form covers the list").toBe(0);
      await form.getByRole("button", { name: "Back to the list" }).click();
      await row.waitFor();
    }
    expect(errors).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
