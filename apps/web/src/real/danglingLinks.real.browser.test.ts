/**
 * @vitest-environment node
 *
 * 0.3.9: deleting a frame that prototype links lead to says so, and "Show" selects the layer the
 * first link starts from. Undo brings the frame and its link back.
 */
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseId } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, importFile, nodesOf, pack, select, startRealApp, storedJsonWhen, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

it("says that a link leads nowhere after its frame is deleted, and shows where it starts", { timeout: 120_000 }, async () => {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  try {
    const document = documentOf("Links", [
      [layer("frame", "First", [0, 0, 390, 400], { rgb: [255, 255, 255] }), layer("rect", "Go", [20, 20, 120, 48], { inside: "First", rgb: [20, 40, 200] }),
        layer("frame", "Second", [450, 0, 390, 400], { rgb: [255, 255, 255] })],
    ]);
    document.manifest.pages[0]!.prototype = {
      start_frame_id: parseId("First"),
      links: [{ id: parseId("link"), source_node_id: parseId("Go"), target_frame_id: parseId("Second"), trigger: "click" }],
    };
    const id = await importFile(page, app.base, await pack(document));
    await select(page, "Second");
    await canvasOf(page).focus();
    await page.keyboard.press("Delete");
    await storedJsonWhen(page, id, (all) => !all.some((node) => node.name === "Second"), "the frame deleted");
    await page.getByTestId("editor-notice").getByText("1 link leads nowhere now.").waitFor();
    if (process.env.F10_SHOTS) await page.screenshot({ path: path.join(process.env.F10_SHOTS, "dangling.png") });
    await page.getByTestId("editor-notice-action").click();
    const row = page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem", { name: /^Go/ });
    await page.waitForFunction((element) => element?.getAttribute("aria-selected") === "true", await row.elementHandle());
    expect(await page.getByTestId("editor-notice").count()).toBe(0);
    await page.keyboard.press("Control+z");
    const back = await storedJsonWhen(page, id, (all) => all.some((node) => node.name === "Second"), "the frame back");
    expect(nodesOf(back).map((node) => node.name)).toContain("Go");
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
