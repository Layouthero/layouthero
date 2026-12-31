/**
 * @vitest-environment node
 *
 * Deleting a frame that prototype links lead to removes the links and says so, and "Show" selects the
 * layer the first one starts from. Undo brings the frame and its link back.
 *
 * A file made earlier may hold links with a gone end: the preview removes them one press at a time, and the
 * editor's undo brings the removed one back.
 */
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseId } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, importFile, nodesOf, pack, select, startRealApp, storedJsonWhen, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

it("removes a link with the frame it opens, says so and shows where it started", { timeout: 120_000 }, async () => {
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
    await page.getByTestId("editor-notice").getByText("1 link removed with it.").waitFor();
    if (process.env.F10_SHOTS) await page.screenshot({ path: path.join(process.env.F10_SHOTS, "removed-links.png") });
    await page.getByTestId("editor-notice-action").click();
    const row = page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem", { name: /^Go/ });
    await page.waitForFunction((element) => element?.getAttribute("aria-selected") === "true", await row.elementHandle());
    expect(await page.getByTestId("editor-notice").count()).toBe(0);
    await page.keyboard.press("Control+z");
    const back = await storedJsonWhen(page, id, (all) => all.some((node) => node.name === "Second"), "the frame back");
    expect(nodesOf(back).map((node) => node.name)).toContain("Go");
    const links = (await storedProject(page, id)).document.manifest.pages[0] as unknown as { prototype?: { links: unknown[] } };
    expect(links.prototype?.links).toHaveLength(1);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("removes one broken link with a double click in the preview, and the editor undoes it", { timeout: 120_000 }, async () => {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  try {
    const document = documentOf("Broken links", [
      [layer("frame", "First", [0, 0, 390, 400], { rgb: [255, 255, 255] }), layer("rect", "Go", [20, 20, 120, 48], { inside: "First", rgb: [20, 40, 200] }),
        layer("frame", "Second", [450, 0, 390, 400], { rgb: [255, 255, 255] })],
    ]);
    const link = (id: string, source: string, target: string) => ({ id: parseId(id), source_node_id: parseId(source), target_frame_id: parseId(target), trigger: "click" as const });
    document.manifest.pages[0]!.prototype = {
      start_frame_id: parseId("First"),
      links: [link("one", "gone-layer", "Second"), link("two", "lost-layer", "Second")],
    };
    const id = await importFile(page, app.base, await pack(document));
    const links = async () => ((await storedProject(page, id)).document.manifest.pages[0] as unknown as { prototype?: { links: { id: { value: string } }[] } }).prototype?.links.map((item) => item.id.value);
    await page.getByTestId("open-prototype-preview").click();
    await page.getByTestId("play-list-toggle").click();
    const first = (await page.getByTestId("play-diag-remove-one").boundingBox())!;
    await page.mouse.dblclick(first.x + first.width / 2, first.y + first.height / 2);
    await page.getByTestId("play-diag-remove-one").waitFor({ state: "detached" });
    await until(links, (now) => now?.length === 1, "one link left");
    await page.waitForTimeout(500);
    expect(await links()).toEqual(["two"]);
    await page.goBack();
    await canvasOf(page).focus();
    await page.keyboard.press("Control+z");
    await until(links, (now) => now?.length === 2, "the link back");
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
