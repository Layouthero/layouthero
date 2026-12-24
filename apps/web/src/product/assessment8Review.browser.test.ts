/** @vitest-environment node */
// The eighth assessment, Review: the repair of a finding stands beside the way to its layer.
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { faulty } from "./assessment7.shared.ts";

const { on, base } = useApp();

describe("the buttons of a finding", () => {
  it.each([["1440", {}, {}], ["1024", { viewport: { width: 1024, height: 768 } }, { theme: "dark", locale: "en" }], ["390", PHONE, {}]] as [string, object, Look][])("stand in one place at %s px", async (_, options, look) => {
    await on(options, look, async (page) => {
      const id = await importDocument(page, base(), faulty(1));
      await page.goto(`${base()}/p/${id}/review`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt|Run audit|Run the audit/ }).first().click();
      const fix = page.getByTestId("finding-fix").first();
      await fix.waitFor();
      const row = page.getByTestId("finding").filter({ has: fix });
      const show = row.getByRole("button", { name: /^(Pokaż w Design|Show in Design): / });
      const [repair, way] = [await box(fix), await box(show)];
      // One line, or one under the other where the column is narrow: never one in the column of the finding and one
      // in the column of the layer.
      const between = Math.max(repair.x - way.x - way.width, way.x - repair.x - repair.width, repair.y - way.y - way.height, way.y - repair.y - repair.height);
      expect(between).toBeLessThanOrEqual(16);
      expect(Math.min(Math.abs(repair.y - way.y), Math.abs(repair.x - way.x))).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await fix.focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("fix-preview").waitFor();
    });
  }, 90_000);
});
