/**
 * @vitest-environment node
 *
 * P2-B-13 in the built app: the counter of colours without a token opens a list; the list selects the layers
 * and links them to a token in one step, and one undo brings the colours back.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { documentOf, layer } from "../test/realDoc.ts";
import { importFile, nodesOf, pack, startRealApp, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

it("the counter opens a list, selects the layers and links them; undo brings all back", { timeout: 120_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const red: [number, number, number] = [200, 40, 40];
    const id = await importFile(page, app.base, await pack(documentOf("Colors", [[
      layer("frame", "Home", [0, 0, 320, 400], { rgb: [255, 255, 255] }),
      layer("rect", "One", [20, 20, 80, 40], { inside: "Home", rgb: red }),
      layer("rect", "Two", [20, 80, 80, 40], { inside: "Home", rgb: red }),
    ]])));
    await page.getByRole("tab", { name: "Library", exact: true }).click();
    const counter = page.getByTestId("library-overview-counts").getByRole("button", { name: /Colors without a token/ });
    expect((await counter.innerText()).trim()).toMatch(/3$/);
    await counter.click();
    const entry = page.locator('[data-testid="unlinked-color"][data-hex="#C82828"]');
    expect(await entry.innerText()).toContain("layers: 2");
    // The list opens in sight, not below the edge of the panel.
    await expect.poll(async () => { const box = (await page.getByTestId("unlinked-colors").boundingBox())!; return box.y > 90 && box.y < 700; }).toBe(true);
    if (process.env.SHOTS) {
      fs.mkdirSync(process.env.SHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.SHOTS, "list.png") });
    }

    await entry.getByRole("button", { name: /Create a token from #C82828/ }).click();
    const linked = await storedWhen(page, id, (nodes) => nodes.filter((node) => (node as { token_bindings?: { fill?: unknown } }).token_bindings?.fill).length === 2, "both layers are linked");
    expect((linked as unknown as { tokens: Array<{ name: string }> }).tokens.map((token) => token.name)).toEqual(["color.c82828"]);
    await expect.poll(async () => (await counter.innerText()).trim()).toMatch(/1$/);

    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    const back = await storedWhen(page, id, (_nodes, document) => (document as unknown as { tokens: unknown[] }).tokens.length === 0, "one undo takes the token and both links away");
    expect(nodesOf(back).some((node) => (node as { token_bindings?: { fill?: unknown } }).token_bindings?.fill)).toBe(false);

    await entry.getByRole("button", { name: "Select the layers in #C82828 on this page" }).click();
    await page.getByText("Selected layers: 2").first().waitFor();
    await page.getByRole("tab", { name: "Layers", exact: true }).click();
    const selected = page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]');
    await expect.poll(async () => (await selected.allInnerTexts()).map((text) => /One|Two/.exec(text)?.[0]).sort()).toEqual(["One", "Two"]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
