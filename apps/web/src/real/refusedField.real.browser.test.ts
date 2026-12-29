/**
 * @vitest-environment node
 *
 * A field of the inspector refuses its value because the person pressed something else. The message stands above the
 * fields; it must not push what is pressed away from under the pointer, or the click is lost.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentOf, layer } from "../test/realDoc.ts";
import { importFile, pack, select, startRealApp, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

describe("a value that is refused by a press beside its field", () => {
  it("is named, and the press does what it was meant for", { timeout: 120_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();
      await importFile(page, app.base, await pack(documentOf("Refused field", [[layer("rect", "Card", [0, 0, 100, 60], { rgb: [40, 90, 200] })]])));
      await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
      await select(page, "Card");
      const panel = page.locator('aside[data-panel="inspector"]');
      const part = panel.locator("details.lh-inspector-section").filter({ has: page.locator("summary", { hasText: /^Appearance/ }) }).first();
      const open = await part.evaluate((element) => (element as HTMLDetailsElement).open);
      await panel.getByLabel("Width", { exact: true }).fill("abc");
      const place = (await part.locator("summary").first().boundingBox())!;
      await page.mouse.move(place.x + 40, place.y + place.height / 2);
      await page.mouse.down();
      // A hand holds the button for a while: long enough for the message to be drawn.
      await page.waitForTimeout(120);
      expect((await part.locator("summary").first().boundingBox())!.y).toBe(place.y);
      await page.mouse.up();
      await panel.getByRole("alert").waitFor();
      expect(await part.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(!open);
    } finally {
      await context.close();
    }
  });
});
