/**
 * @vitest-environment node
 *
 * While a number is held in the panel, the canvas shows the result before anything is stored. The outline of the
 * chosen layer, its size and W belong to that picture: a layer that hugs its content changes with a gap or a font size.
 * Runs on the built app in every engine.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";
import { words } from "../test/realDoc.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const solid = (r: number, g: number, b: number) => ({ kind: "solid", r, g, b, a: 255 }) as const;
const card = (name: string, x: number): Node =>
  boxNode(name, "bar", [], { kind: "rect", geometry: { x, y: 20, width: 80, height: 80, rotation: 0 }, paint: solid(60, 90, 200) });

/** A row that hugs three cards, and a text that is as large as its words. */
function project() {
  const nodes = [
    boxNode("bar", null, ["one", "two", "three"], {
      geometry: { x: 100, y: 80, width: 320, height: 120, rotation: 0 },
      layout: { kind: "row", gap: 20, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" },
      size_mode: ["hug", "hug"],
      paint: solid(226, 232, 244),
    }),
    card("one", 20),
    card("two", 120),
    card("three", 220),
    boxNode("title", null, [], { kind: "text", geometry: { x: 100, y: 280, width: 200, height: 40, rotation: 0 }, size_mode: ["hug", "hug"], paint: solid(20, 20, 30), ...words("A title", 24) }),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId("doc-held");
  document.manifest.project_id = parseId("proj-held");
  document.manifest.pages[0]!.ordered_root_ids = [parseId("bar"), parseId("title")];
  return pack(document);
}

it("takes the outline, the size and W of a layer that hugs along while a number is held", { timeout: 120_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
  const bounds = async (name: string) =>
    (await page.locator(`[data-selection-id="${name}"][data-selection-bounds].lh-canvas-selection`).getAttribute("data-selection-bounds"))!.split(",").map(Number);
  const inspector = (scope: Page) => scope.locator(".lh-inspector").first();
  const width = () => inspector(page).locator('[data-geometry-field="width"]').first().inputValue();
  const hold = async (label: string, presses: number) => {
    await inspector(page).getByLabel(label, { exact: true }).first().focus();
    for (let press = 0; press < presses; press += 1) await page.keyboard.down("ArrowUp");
  };
  const stored = (name: string, id: string, ok: (node: never) => boolean, what: string) =>
    storedWhen(page, id, (_, document) => ok(nodesOf(document).find((node) => node.name === name) as never), what);
  try {
    const id = await importFile(page, app.base, await project());
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();

    await select(page, "bar");
    expect(await bounds("bar")).toEqual([100, 80, 320, 120]);
    await hold("Gap", 4);
    await expect.poll(() => bounds("bar")).toEqual([100, 80, 328, 120]);
    expect(await page.getByTestId("selection-chip").textContent()).toBe("328 × 120");
    await expect.poll(width).toBe("328");
    // Escape drops what was held.
    await page.keyboard.press("Escape");
    await page.keyboard.up("ArrowUp");
    await expect.poll(() => bounds("bar")).toEqual([100, 80, 320, 120]);
    await expect.poll(width).toBe("320");
    await select(page, "bar");
    await hold("Gap", 4);
    await expect.poll(() => bounds("bar")).toEqual([100, 80, 328, 120]);
    await page.keyboard.up("ArrowUp");
    await stored("bar", id, (node: { layout: { gap: number } }) => node.layout.gap === 24, "the gap is stored");
    expect(await bounds("bar")).toEqual([100, 80, 328, 120]);

    await select(page, "title");
    const before = await bounds("title");
    await hold("Font size", 6);
    // Close enough to tell 30 from the 29 that is drawn on the way.
    await expect.poll(async () => (await bounds("title"))[2]! / before[2]!).toBeCloseTo(30 / 24, 2);
    const held = await bounds("title");
    await page.keyboard.up("ArrowUp");
    await stored("title", id, (node: { text: { font_size: number } }) => node.text.font_size === 30, "the font size is stored");
    await expect.poll(() => bounds("title")).toEqual(held);
    expect(errors).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("keeps what every number field of the panel says when its arrow key is let go", { timeout: 180_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
  try {
    await importFile(page, app.base, await project());
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
    const fields = page.locator('.lh-inspector [role="spinbutton"]:visible:not([disabled]):not([readonly])');
    const revision = () => page.locator("[data-scene-revision]").first().getAttribute("data-scene-revision");
    const lost: string[] = [];
    const tried: string[] = [];
    for (const name of ["bar", "title", "one"]) {
      await select(page, name);
      for (let at = 0; at < 60; at += 1) {
        // Every part of the panel is open; an edit can close or draw one again.
        await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>(".lh-inspector details").forEach((part) => (part.open = true)));
        if (at >= (await fields.count())) break;
        const field = fields.nth(at);
        const [label, before, max] = await field.evaluate((element: HTMLInputElement) => [
          element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent ?? element.id,
          element.value,
          element.getAttribute("aria-valuemax"),
        ]);
        if (before === "") continue;
        const was = await revision();
        await field.focus();
        const key = before === max ? "ArrowDown" : "ArrowUp";
        await page.keyboard.down(key);
        await page.waitForTimeout(40);
        const held = await field.inputValue();
        await page.keyboard.up(key);
        await page.waitForTimeout(120);
        const after = await field.inputValue().catch(() => "gone");
        tried.push(`${name}: ${label}`);
        if (held === before || after !== held) lost.push(`${name}: ${label} was ${before}, held ${held}, then ${after}`);
        else if ((await revision()) === was) lost.push(`${name}: ${label} shows ${after}, nothing is stored`);
        if ((await revision()) !== was) await page.getByRole("button", { name: "Undo", exact: true }).click();
        await page.waitForTimeout(40);
      }
    }
    expect(lost).toEqual([]);
    expect(tried.length, tried.join(", ")).toBeGreaterThan(20);
    expect(errors).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
