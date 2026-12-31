/**
 * @vitest-environment node
 *
 * A press on Deliver while the files are being made again. The line that says so stood above the cards and left when
 * they were ready: everything below moved up, and a button pressed at that moment got the press and not the release.
 * Nothing was downloaded and nothing was said.
 */
import { openDeliverPart } from "../test/browserApp.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Document } from "@layouthero/core";
import { decodeArchiveBytes, parseId } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { downloadOf, importFile, pack, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const banner = (): Document => {
  const document = documentOf("Press", [[layer("rect", "Banner", [0, 0, 200, 100])]]);
  document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Banner", rect: { x: 0, y: 0, width: 200, height: 100 } }];
  return document;
};

describe("a press on Deliver while the files are made", () => {
  it.each([
    ["on a desktop", null],
    ["on a phone", { width: 390, height: 844 }],
  ] as const)("that spans the moment they are ready still takes the picture, %s", { timeout: 180_000 }, async (_where, phone) => {
    // Without a service worker the engine file goes over the network, so it can be held back.
    const context = await app.context({ serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(banner()));
      // After the import: the list it goes through is another layout on a phone.
      if (phone) await page.setViewportSize(phone);
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/*.wasm*", async (route) => {
        await held;
        await route.fallback();
      });
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      const button = page.getByTestId("export-areas-card").getByRole("button", { name: "Download 1 PNG file" });
      const line = page.getByTestId("deliver-loading");
      await line.waitFor();
      await button.evaluate((node) => node.scrollIntoView({ block: "center" }));
      // On a phone the line takes no room on the screen, so it lies on nothing.
      if (phone) expect((await line.boundingBox())!.width).toBeLessThanOrEqual(1);
      else expect((await line.boundingBox())!.width).toBeGreaterThan(100);
      const while_ = (await button.boundingBox())!;
      // Near the top edge: a button that moves up by a line is no longer under it.
      await page.mouse.move(while_.x + while_.width / 2, while_.y + while_.height - 4);
      await page.mouse.down();
      release();
      await page.getByTestId("deliver-loading").waitFor({ state: "detached" });
      const ready = (await button.boundingBox())!;
      const file = page.waitForEvent("download", { timeout: 20_000 });
      await page.mouse.up();
      expect({ x: ready.x, y: ready.y }).toEqual({ x: while_.x, y: while_.y });
      expect((await file).suggestedFilename()).toMatch(/\.png$/);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});

describe("the project changes while Deliver is open", () => {
  it("the project file taken right after a new export area holds it, and after its removal does not", { timeout: 180_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(banner()));
      await page.goto(`${app.base}/p/${id}/deliver`);
      const button = page.locator('button[data-download$=".lhproj"]').first();
      await button.waitFor({ state: "attached" });
      const areasIn = async (): Promise<string[]> => {
        await openDeliverPart(page, "export");
        for (const closed of await page.locator("details:not([open]) > summary").all()) if (await closed.isVisible()) await closed.click();
        // The button waits for the new files, so this press can only bring those.
        const file = await downloadOf(page, () => button.click());
        const read = decodeArchiveBytes(new Uint8Array(file.bytes));
        if (!read.ok) throw new Error(read.errors.join("; "));
        const stored = JSON.parse(new TextDecoder().decode(read.entries.find((entry) => entry.name === "document.json")!.data)) as Document;
        return (stored.manifest.pages[0]!.export_areas ?? []).map((area) => area.name);
      };
      const card = page.getByTestId("export-areas-card");
      expect(await areasIn()).toEqual(["Banner"]);

      await openDeliverPart(page, "export-areas");
      const own = card.locator("details:not([open]) > summary", { hasText: "Your own part of the page" });
      if (await own.count()) await own.click();
      await page.locator("#export-area-name").fill("Header");
      await card.getByRole("button", { name: "Add area" }).click();
      await card.getByRole("button", { name: "Remove area: Header" }).waitFor();
      expect(await areasIn()).toEqual(["Banner", "Header"]);

      await openDeliverPart(page, "export-areas");
      await card.getByRole("button", { name: "Remove area: Banner" }).click();
      await card.getByRole("button", { name: "Remove area: Banner" }).waitFor({ state: "detached" });
      expect(await areasIn()).toEqual(["Header"]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
