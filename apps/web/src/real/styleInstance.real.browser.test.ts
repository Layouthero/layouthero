/**
 * @vitest-environment node
 *
 * "Copy style" of an instance on the real path: the built app, the real engine and real keys.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Component } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { cutOffByNextPage, canvasOf, close, coloursAt, importFile, nodesOf, pack, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;

describe("copying the style of an instance", () => {
  it("gives a rectangle what the instance shows, not its empty shell", { timeout: 180_000 }, async () => {
    const context = await app.context();
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.base });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
    try {
      const RED: [number, number, number] = [200, 0, 0];
      const card: Component = { id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), nodes: [layer("frame", "card-root", [0, 0, 100, 100], { rgb: RED })], overrides_whitelist: [] };
      const document = documentOf("Instance style", [[
        layer("frame", "Board", [0, 0, 400, 300], { rgb: [255, 255, 255] }),
        layer("instance", "Copy", [20, 20, 100, 100], { inside: "Board", component_ref: parseId("card") }),
        layer("rect", "Box", [200, 20, 100, 100], { inside: "Board", rgb: [0, 0, 200] }),
      ]], [card]);
      const id = await importFile(page, app.base, await pack(document, []));
      await select(page, "Copy");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+Alt+c");
      await page.getByText("Style copied.").first().waitFor();
      await select(page, "Box");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+Alt+v");
      await page.getByText("Style pasted.").first().waitFor();
      const after = nodesOf(await storedWhen(page, id, (all) => (byName(all, "Box").paint as { r?: number }).r === 200, "the colour of the component is stored"));
      expect(byName(after, "Box").paint).toEqual({ kind: "solid", r: 200, g: 0, b: 0, a: 255 });
      await until(() => coloursAt(page, [[250, 70]]), ([middle]) => close(middle!, RED), "the rectangle is drawn red");
      expect(nodesOf((await storedProject(page, id)).document)).toHaveLength(3);
      expect(problems).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
