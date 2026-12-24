/**
 * @vitest-environment node
 *
 * P2-B-15 in the built app: Review names a text that does not fit, letters outside the frame and a target of
 * 16 by 16 px, and the way from the finding leads to the layer.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { importFile, pack, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

it("Review finds the three faults, leaves the correct layers alone and leads to the layer", { timeout: 120_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const black: [number, number, number] = [20, 20, 20];
    const inside = { inside: "Form", rgb: black };
    const id = await importFile(page, app.base, await pack(documentOf("Faults", [[
      layer("frame", "Form", [0, 0, 390, 700], { rgb: [255, 255, 255] }),
      layer("text", "Terms", [20, 20, 120, 22], { ...inside, ...words("These terms are much longer than the box they were given") }),
      layer("text", "Price", [350, 80, 160, 24], { ...inside, ...words("1 240 euros") }),
      layer("rect", "Close", [20, 140, 16, 16], { ...inside, semantic_role: "button" }),
      layer("text", "Heading", [20, 200, 200, 24], { ...inside, ...words("It fits") }),
      layer("rect", "Send", [20, 260, 120, 44], { ...inside, semantic_role: "button" }),
    ]])));
    await page.goto(`${app.base}/p/${id}/review`);
    const main = page.getByRole("main");
    await main.getByText(/The text “Terms” needs \d+ px of height and has 22 px/).first().waitFor();
    await main.getByText(/Layer “Price” extends beyond “Form”/).first().waitFor();
    await main.getByText(/“Close” is 16 × 16 px\. A target of at least 24 × 24 px is easier to press\./).first().waitFor();
    const text = await main.innerText();
    expect(await main.getByTestId("finding").count()).toBe(3);
    expect(text).not.toMatch(/“Heading”|“Send”/);
    if (process.env.SHOTS) {
      fs.mkdirSync(process.env.SHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.SHOTS, "review.png"), fullPage: true });
    }
    await main.getByRole("button", { name: /Show in Design.*Close/ }).or(main.getByRole("link", { name: /Show in Design.*Close/ })).first().click();
    await page.waitForURL(/\/design\//);
    await page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').filter({ hasText: "Close" }).waitFor();
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
