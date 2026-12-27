/**
 * @vitest-environment node
 *
 * The label field under a swapped icon in an instance: present, reachable and nothing cut off, at
 * 800 and 1440 px, light and dark, in English and Polish.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { defaultOverrideKeys, iconDrawingOf, iconLayer, lucideSet, parseId, phosphorSet, type Component, type Document, type IconDrawing, type IconSet, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, importFile, pack, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.LH_ICON_LABEL_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/030-icon-name") : null;

const data = (name: string): unknown => JSON.parse(fs.readFileSync(path.resolve("../../packages/core/data/icons", name), "utf8"));
const lucide = lucideSet(data("lucide.json"));
const phosphor = phosphorSet(data("phosphor.json"), { regular: data("phosphor-regular.json"), fill: data("phosphor-fill.json") });
const drawing = (set: IconSet, name: string, weight?: string): IconDrawing => {
  const made = iconDrawingOf(set, name, weight);
  if (typeof made === "string") throw new Error(made);
  return made;
};
const icon = (name: string, made: IconDrawing, inside: string, x: number, y: number, size = 48, over: Partial<Node> = {}): Node => ({
  ...iconLayer({ drawing: made, x, y, size, id: parseId(name), parent_id: parseId(inside) }),
  name,
  ...over,
});

function design(): Document {
  const inside = [
    layer("frame", "ButtonRoot", [0, 0, 80, 48], { rgb: [230, 232, 240] }),
    icon("mark", drawing(lucide, "house"), "ButtonRoot", 16, 12, 24),
  ];
  inside[0]!.children = [inside[1]!.id];
  const component: Component = { id: parseId("button"), name: "Button", root_node_id: parseId("ButtonRoot"), nodes: inside, overrides_whitelist: defaultOverrideKeys(inside, "ButtonRoot") };
  const use = layer("instance", "Use", [440, 40, 80, 48], { inside: "Board", component_ref: parseId("button") });
  return documentOf("Icons", [[layer("frame", "Board", [0, 0, 600, 400], { rgb: [255, 255, 255] }), use]], [component]);
}

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const cell = (page: Page, key: string) => page.locator(`[data-testid="icon-panel"] [data-icon="${key}"]`).first();

describe("the label of a swapped icon in an instance", () => {
  it.each([{ width: 390 }, { width: 800 }, { width: 1440 }])("shows the field without cutting it off at $width px, light and dark, English and Polish", { timeout: 180_000 }, async ({ width }) => {
    for (const locale of ["en", "pl"] as const) {
      for (const dark of [false, true]) {
        const context: BrowserContext = await app.context();
        const page = await context.newPage();
        try {
          await page.goto(app.base);
          await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "en"));
          const id = await importFile(page, app.base, await pack(design()));
          await page.evaluate((loc) => localStorage.setItem("layouthero:locale-v1", loc), locale);
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (dark) await page.locator('button:has-text("Switch to dark theme"), button:has-text("Przełącz na ciemny motyw")').first().click();
          await page.locator(`button:has-text("${locale === "pl" ? "Warstwy" : "Layers"}"), [role="tab"]:has-text("${locale === "pl" ? "Warstwy" : "Layers"}")`).first().click();
          await page.getByRole("tree", { name: locale === "pl" ? "Warstwy" : "Layers" }).getByRole("treeitem", { name: /^Use,/ }).first().click();
          await page.keyboard.press("Escape");
          if (!(await page.getByTestId("instance-look-tree").filter({ visible: true }).count())) {
            await page.locator(`button:has-text("${locale === "pl" ? "Inspektor" : "Inspector"}"), [role="tab"]:has-text("${locale === "pl" ? "Inspektor" : "Inspector"}")`).first().click();
            await page.getByTestId("instance-look-tree").filter({ visible: true }).first().waitFor();
          }
          await page.getByTestId("instance-look-tree").filter({ visible: true }).first().getByRole("treeitem", { name: /^mark/ }).first().click();
          const row = page.locator('[data-override-key="mark.icon"]').last();
          await row.getByRole("button", { name: locale === "pl" ? "Zamień ikonę" : "Swap icon" }).click();
          await page.locator("[data-testid='icon-panel']").waitFor();
          await page.getByLabel(locale === "pl" ? "Szukaj ikon" : "Search icons").fill("bell");
          await cell(page, "lucide:bell").click();
          await page.waitForTimeout(800);
          if (!(await page.getByTestId("instance-icon-label").filter({ visible: true }).count())) {
            await page.locator(`button:has-text("${locale === "pl" ? "Inspektor" : "Inspector"}"), [role="tab"]:has-text("${locale === "pl" ? "Inspektor" : "Inspector"}")`).first().click();
            await page.getByTestId("instance-look-tree").filter({ visible: true }).first().waitFor();
            await page.getByTestId("instance-look-tree").filter({ visible: true }).first().getByRole("treeitem", { name: /^mark/ }).first().click();
          }
          await page.getByTestId("instance-icon-label").first().waitFor({ state: "attached" });
          if (!(await page.getByTestId("instance-icon-label").filter({ visible: true }).count())) {
            await page.locator(`button:has-text("${locale === "pl" ? "Inspektor" : "Inspector"}"), [role="tab"]:has-text("${locale === "pl" ? "Inspektor" : "Inspector"}")`).first().click();
          }
          const field = page.getByTestId("instance-icon-label").filter({ visible: true }).first();
          await field.waitFor();
          // The icon row keeps its shape: the name on one line, the swap button whole.
          const labelRow = field.locator("xpath=..");
          const iconRow = labelRow.locator("xpath=preceding-sibling::div[@data-override-key='mark.icon'][1]");
          const nameBox = (await iconRow.locator(".lh-icons-name").boundingBox())!;
          expect(nameBox.height).toBeLessThanOrEqual(20);
          const swapBox = (await iconRow.getByRole("button", { name: locale === "pl" ? "Zamień ikonę" : "Swap icon" }).boundingBox())!;
          expect(swapBox.height).toBeLessThanOrEqual(32);
          // The label is a row of its own below the icon row, with the same two edges.
          const rowBox = (await iconRow.boundingBox())!;
          const labelBox = (await labelRow.boundingBox())!;
          expect(labelBox.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height - 1);
          expect(Math.abs(labelBox.x - rowBox.x)).toBeLessThanOrEqual(1);
          // The input fills its own column, to the row's right edge like every other field.
          const box = (await field.boundingBox())!;
          expect(Math.abs(box.x + box.width - (labelBox.x + labelBox.width))).toBeLessThanOrEqual(2);
          // Nothing of the row sticks out past the viewport.
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
          const overflow = await row.evaluate((element) => element.scrollWidth - element.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
          await field.fill(locale === "pl" ? "Zadzwoń" : "Ring");
          await field.blur();
          await expect.poll(async () => field.evaluate((element) => (element as HTMLInputElement).value)).toBe(locale === "pl" ? "Zadzwoń" : "Ring");
          if (OUT) await page.screenshot({ path: path.join(OUT, `${width}-${locale}-${dark ? "dark" : "light"}.png`) });
          await page.keyboard.press("Escape");
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
  });
});
