/**
 * @vitest-environment node
 *
 * V5-F08, 0.4.8, precise moves, in the built app: the person sets the two steps of the arrow keys, moves and
 * resizes by them, and a held key and a text field behave. Then the two fields at 1440, 1100 and 390 px,
 * light and dark. `V5F08_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, pointAt, settledProject, startRealApp, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.SHOTS ?? (process.env.V5F08_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F08") : null);

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const rect = (name: string, parent: string | null, x: number, y: number, width: number, height: number, over: Partial<Node> = {}): Node =>
  boxNode(name, parent, [], { kind: "rect", geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: 60, g: 90, b: 180, a: 255 }, ...over });
const frame = (name: string, x: number, children: string[], over: Partial<Node> = {}): Node =>
  boxNode(name, null, children, { geometry: { x, y: 0, width: 360, height: 640, rotation: 0 }, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 }, ...over });

/** A free layer on a screen, and a row that places two layers itself. */
async function screens(id: string): Promise<Buffer> {
  const nodes = [
    frame("Home", 0, ["card"]),
    rect("card", "Home", 40, 80, 200, 120),
    frame("List", 420, ["item", "other"], { layout: { kind: "row", gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" } }),
    rect("item", "List", 0, 0, 120, 80),
    rect("other", "List", 0, 0, 120, 80),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = [parseId("Home"), parseId("List")];
  return pack(document);
}

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first().waitFor();
/** Opens the group of the keyboard settings that holds the arrow keys and their steps. */
const arrows = (page: Page) => page.locator(".lh-keymap-groups summary", { hasText: "Arrow keys" }).click();
const chip = (page: Page) => page.getByTestId("selection-chip");
const stored = async (page: Page, id: string, name: string) => (await storedProject(page, id)).document.manifest.pages[0]!.nodes.find((node) => node.id.value === name)!;
const geometryIs = (page: Page, id: string, name: string, want: Partial<Node["geometry"]>) =>
  until(
    async () => (await stored(page, id, name)).geometry,
    (geometry) => Object.entries(want).every(([key, value]) => geometry[key as keyof Node["geometry"]] === value),
    `${name} ${JSON.stringify(want)}`,
  );
const pick = async (page: Page, x: number, y: number) => {
  await page.mouse.click(...(await pointAt(page, x, y)));
  await chip(page).waitFor();
};

describe("the card: precise moves", () => {
  it("moves and resizes by the person's own steps", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await screens("moves"));
      const design = page.url();

      // The two steps, in the keyboard settings.
      await page.goto(`${app.base}/settings/preferences`);
      await arrows(page);
      await page.getByTestId("nudge-small-step").fill("0.5");
      await page.keyboard.press("Enter");
      await page.getByTestId("nudge-big-step").fill("25");
      await page.keyboard.press("Enter");
      await page.goto(design);
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();

      await pick(page, 140, 140);
      expect(await chip(page).innerText()).toBe("200 × 120");
      await page.keyboard.press("ArrowRight");
      await geometryIs(page, id, "card", { x: 40.5 });
      await page.keyboard.press("Shift+ArrowDown");
      await geometryIs(page, id, "card", { y: 105 });

      await page.keyboard.press("ControlOrMeta+ArrowRight");
      await geometryIs(page, id, "card", { width: 200.5 });
      await page.keyboard.press("ControlOrMeta+Shift+ArrowDown");
      await geometryIs(page, id, "card", { height: 145, x: 40.5, y: 105 });
      await until(() => chip(page).innerText(), (text) => text === "200.5 × 145", "the chip shows the half pixel");
      if (OUT) await page.screenshot({ path: path.join(OUT, `resize-keys-${app.engine}.png`) });
      // Cmd or Ctrl with Left is also the browser's way back: the editor takes it.
      await page.keyboard.press("ControlOrMeta+ArrowLeft");
      await geometryIs(page, id, "card", { width: 200 });
      expect(page.url()).toBe(design);

      // A held key is one step of undo, the first press and all the repeats.
      const before = (await storedProject(page, id)).document.manifest.revision;
      await page.keyboard.down("ControlOrMeta");
      for (let press = 0; press < 5; press += 1) await page.keyboard.down("ArrowRight");
      await page.keyboard.up("ArrowRight");
      await page.keyboard.up("ControlOrMeta");
      await geometryIs(page, id, "card", { width: 202.5 });
      expect((await settledProject(page, id)).document.manifest.revision).toBe(before + 2);
      await page.keyboard.press("ControlOrMeta+z");
      await geometryIs(page, id, "card", { width: 200 });

      // In a text field the keys are the caret's.
      const name = page.getByRole("textbox", { name: "Name" }).first();
      await name.click();
      const still = (await storedProject(page, id)).document.manifest.revision;
      await page.keyboard.press("ControlOrMeta+ArrowLeft");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ControlOrMeta+ArrowRight");
      expect((await storedProject(page, id)).document.manifest.revision).toBe(still);
      expect(page.url()).toBe(design);
      await name.blur();

      // A layer that a row places: the arrows say so, a resize still works and the row moves its neighbour.
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      await pick(page, 420 + 24 + 60, 24 + 40);
      await page.keyboard.press("ArrowRight");
      await said(page, "item is held by its parent's layout, so it was not moved.");
      await page.keyboard.press("ControlOrMeta+Shift+ArrowRight");
      await said(page, "item is now 145 × 80 px.");
      await geometryIs(page, id, "item", { width: 145 });

      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows the two fields at 1440, 1100 and 390 px, light and dark, whole and large enough for a finger", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const errors = errorsOf(page);
        try {
          await page.goto(`${app.base}/settings/preferences`);
          await arrows(page);
          await page.getByTestId("nudge-big-step").scrollIntoViewIfNeeded();
          for (const size of ["small", "big"]) {
            const rect = (await page.getByTestId(`nudge-${size}-step`).boundingBox())!;
            if (rect.x < 0 || rect.x + rect.width > width) problems.push(`${width} ${theme}: ${size} is off the screen`);
            if (touch && rect.height < 43.5) problems.push(`${width} ${theme}: ${size} is ${rect.height} px high`);
          }
          if (OUT) await page.screenshot({ path: path.join(OUT, `nudge-settings-${width}-${theme}.png`) });
          expect(errors).toEqual([]);
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
