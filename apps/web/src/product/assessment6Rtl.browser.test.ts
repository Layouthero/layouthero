/**
 * @vitest-environment node
 *
 * Right to left on the pages outside the editor, in the production build in headless Chromium: a name and a number with
 * its unit are read as one piece, an arrow points the way of the page, and a notice is closed at the end of its bar.
 */
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, NAME, PHONE, turned, useApp } from "./assessment6.shared.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

const { on, base } = useApp();

function named(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  document.manifest.title = NAME;
  page.name = NAME;
  page.nodes[0]!.name = NAME;
  Object.assign(page.nodes[0]!.geometry, { width: 1440, height: 900 });
  return document;
}

describe.each([["computer", {}], ["phone", PHONE]] as const)("right to left on a %s", (_, options) => {
  it("names, numbers with a unit and arrows keep their sense on every page outside the editor", async () => {
    await on(options, { rtl: true }, async (page) => {
      const id = await importDocument(page, base(), named());
      const faults: string[] = [];
      const look = async (where: string) => {
        await page.waitForTimeout(250);
        faults.push(...(await turned(page, [NAME, "LayoutHero."])).map((fault) => `${where}: ${fault}`));
      };
      for (const address of ["projects", "projects?layout=rows", "projects/new", "settings/connections", "settings/preferences", "product", "starter-materials", `p/${id}/explore`, `p/${id}/review`]) {
        await page.goto(`${base()}/${address}`);
        await page.getByRole("heading", { level: 1 }).waitFor();
        await look(address);
      }
      await page.goto(`${base()}/p/${id}/deliver`);
      await page.getByTestId("export-files").waitFor();
      for (const part of ["export", "diagnostics", "preview", "code", "export-areas"] as const) {
        await openDeliverPart(page, part);
        await look(`deliver ${part}`);
      }
      expect(faults).toEqual([]);
    });
  });

  it("the button that closes a notice stands at the end of its bar, clear of the words", async () => {
    await on(options, { rtl: true }, async (page) => {
      await page.goto(`${base()}/projects`);
      const notice = page.getByTestId("storage-warning");
      const bar = await box(notice);
      const close = await box(notice.locator(".lh-storage-notice-close"));
      const left = await notice.locator(".lh-storage-notice-text").evaluate((text) => {
        const range = document.createRange();
        range.selectNodeContents(text);
        return Math.min(...[...range.getClientRects()].map((line) => line.left));
      });
      expect(close.x - bar.x).toBeLessThan(16);
      expect(left).toBeGreaterThanOrEqual(close.x + close.width);
    });
  });
});
