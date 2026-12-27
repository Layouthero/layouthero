/**
 * @vitest-environment node
 *
 * V5-F10, release 0.3.5: slots in the built app. A card with a header and an empty row of actions becomes a
 * component; its row becomes a slot; an instance is filled from the outline on the canvas, reordered in the
 * inspector, and keeps its content when the slot is removed. LH_SHOTS names a folder for pictures of the screens.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { DocumentStore, type Component, type Document, type Node } from "@layouthero/core";
import { createComponentFromNodeCommand, createInstanceCommand } from "../canvas/componentCommand.ts";
import { makeDsDoc, makeNode } from "../canvas/dsUi.fixture.tsx";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedWhen, until, type RealApp, type StoredDocument } from "../test/realApp.ts";

const solid = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });
const BUTTON = [20, 120, 80];

function cardDocument(): { document: Document; instances: string[] } {
  const card = makeNode("card", "frame", null, { name: "Card", paint: solid(255, 255, 255), geometry: at(0, 0, 240, 160), children: [{ value: "header" }, { value: "actions" }] });
  const header = makeNode("header", "frame", "card", { name: "Header", paint: solid(40, 50, 90), geometry: at(12, 12, 216, 40), children: [{ value: "title" }] });
  const title = makeNode("title", "rect", "header", { name: "Title", paint: solid(240, 240, 250), geometry: at(12, 14, 120, 12) });
  const actions = makeNode("actions", "frame", "card", { name: "Actions", paint: solid(232, 234, 242), geometry: at(12, 96, 216, 48) });
  actions.layout = { kind: "row", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" };
  const button = makeNode("button", "rect", null, { name: "Button", paint: solid(20, 120, 80), geometry: at(0, 240, 56, 32) });
  const store = new DocumentStore({ document: makeDsDoc({ components: [], nodes: [card, header, title, actions, button] }) });
  const make = (sourceNodeId: string, name: string): Component => {
    const made = createComponentFromNodeCommand({ document: store.getDocument() as Document, pageId: "page-1", sourceNodeId, name });
    if (!made.ok) throw new Error(made.message);
    expect(store.applyBatch(made.batch)).toMatchObject({ ok: true });
    return (store.getDocument() as Document).components.find((item) => item.name === name)!;
  };
  make("button", "Button");
  const component = make("card", "Card");
  const instances = [at(320, 0, 240, 160), at(320, 200, 240, 160)].map((geometry) => {
    const placed = createInstanceCommand({ document: store.getDocument() as Document, pageId: "page-1", componentId: component.id.value, geometry });
    if (!placed.ok || !placed.instanceId) throw new Error("no instance");
    expect(store.applyBatch(placed.batch)).toMatchObject({ ok: true });
    return placed.instanceId;
  });
  return { document: store.getDocument() as Document, instances };
}

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 600_000);
afterAll(async () => {
  await app?.close();
});

const SHOTS = process.env.LH_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${app.engine}-${name}.png`) });
}

/** Opens a row of the layer list, if it is not open. */
async function open(page: Page, layer: string): Promise<void> {
  const row = page.getByRole("tree", { name: "Layers" }).locator(`[data-node-id="${layer}"]`);
  await row.waitFor();
  await until(
    async () => {
      if ((await row.getAttribute("aria-expanded")) === "true") return true;
      await row.getByTestId(`layer-toggle-${layer}`).click();
      return false;
    },
    Boolean,
    `the row of ${layer} open`,
  );
}

const slotsOf = (document: StoredDocument) => (document as unknown as Document).components.find((component) => component.name === "Card")!.slots ?? [];
const layerOf = (document: StoredDocument, id: string) => (nodesOf(document) as unknown as Node[]).find((node) => node.id.value === id)!;

/** A narrower window shows less of the page: all of it again. */
async function fit(page: Page): Promise<void> {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+1");
}

/** The theme is a setting of the app, not only of the system: it is set and the page read again. */
async function dark(page: Page): Promise<void> {
  await page.evaluate(() => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "dark", density: "comfortable" })));
  await page.reload();
  // A phone reads the page at its own zoom, so the slot is looked for after all of the page is on screen.
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor({ state: "attached" });
  await fit(page);
  await page.locator("[data-slot-outline]").first().waitFor();
}

const contentOf = (document: StoredDocument, instance: string): string[] =>
  (nodesOf(document) as unknown as Node[]).find((node) => node.id.value === instance)!.children.map((child) => child.value);

describe("0.3.5: slots", () => {
  it("makes a slot, fills it from the canvas, keeps its limits and order, and loses nothing when it goes", async () => {
    const { document, instances } = cardDocument();
    const [first] = instances as [string, string];
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));
    const id = await importFile(page, app.base, await pack(document));
    const inspector = page.locator('aside[data-panel="inspector"]');

    // C061: the header and the empty row of the source become slots.
    await open(page, "card");
    await select(page, "Header");
    await inspector.getByTestId("slot-make").click();
    await storedWhen(page, id, (_, doc) => slotsOf(doc).length === 1, "the first slot");
    await select(page, "Actions");
    await inspector.getByTestId("slot-make").click();
    const made = await storedWhen(page, id, (_, doc) => slotsOf(doc).length === 2, "the second slot");
    const slotId = slotsOf(made)[1]!.id!;
    await page.getByRole("treeitem", { name: /^Actions, frame, frame of slot Actions/ }).waitFor();

    // C062, C063, C066.
    const slot = inspector.locator('[data-section="component-slot"]');
    await slot.getByLabel("Description").fill("What one can do with the card");
    await slot.getByLabel("Minimum items").click();
    await slot.getByLabel("Minimum items").fill("1");
    await slot.getByLabel("Minimum items").press("Enter");
    // Both instances are empty, so a minimum marks them: the dialog says how many first.
    await page.getByRole("dialog").getByText("Instances that will be marked: 2. Nothing is taken away from them.").waitFor();
    await page.getByTestId("slot-narrow-confirm").click();
    await slot.getByLabel("Maximum items").click();
    await slot.getByLabel("Maximum items").fill("3");
    await slot.getByLabel("Maximum items").press("Enter");
    await slot.getByText(/^Preferred components/).click();
    await slot.getByRole("checkbox", { name: "Button" }).check();
    await storedWhen(page, id, (_, doc) => {
      const own = slotsOf(doc)[1]!;
      return own.min === 1 && own.max === 3 && own.preferred?.length === 1 && own.description !== undefined;
    }, "the settings of the slot");
    await shot(page, "1440-light-author");

    // Both instances show an empty slot; the outline is not part of the drawing.
    const outlines = page.locator("[data-slot-outline]");
    await until(() => outlines.count(), (count) => count === 2, "two outlines");
    await page.keyboard.press("Escape");
    await shot(page, "1440-light-empty");
    await page.locator(`[data-slot-outline][data-instance="${first}"] button`).click();
    const choice = inspector.getByLabel("Content type of slot Actions");
    await until(() => choice.evaluate((element) => element === window.document.activeElement), Boolean, "the focus on the choice of the slot");
    expect((await choice.inputValue()).startsWith("comp:")).toBe(true);
    const add = inspector.getByRole("button", { name: "Add to slot Actions" }).last();
    await add.click();
    await storedWhen(page, id, (_, doc) => contentOf(doc, first).length === 1, "one button");
    await until(() => outlines.count(), (count) => count === 1, "one outline left");
    // The button stands in the row of the instance: 320 + 12 + 8 across, 96 + 8 down.
    await until(async () => (await coloursAt(page, [[320 + 12 + 8 + 28, 96 + 8 + 16]]))[0]!, (colour) => close(colour, BUTTON), "the button in the slot");

    await add.click();
    await choice.selectOption({ label: "Layer: rectangle" });
    await add.click();
    const full = await storedWhen(page, id, (_, doc) => contentOf(doc, first).length === 3, "three items");
    const order = contentOf(full, first);
    await until(() => add.isDisabled(), Boolean, "Add off at the maximum");
    await inspector.getByText("Slot limit reached (3). Remove content to add more.").waitFor();
    await inspector.getByTestId("slot-state-Actions").getByText(/3 of 1–3/).waitFor();
    await shot(page, "1440-light-full");

    // C065: by the buttons of the rows, then by dragging in the layer list; undo takes each back.
    const rows = inspector.locator(".lh-slot-rows > li");
    await rows.nth(2).getByRole("button", { name: /^Move .* up$/ }).click();
    await storedWhen(page, id, (_, doc) => contentOf(doc, first).join() === [order[0], order[2], order[1]].join(), "moved up");
    expect(await rows.nth(1).evaluate((row) => row.contains(window.document.activeElement))).toBe(true);

    const tree = page.getByRole("tree", { name: "Layers" });
    const source = tree.locator(`[data-node-id="${order[1]}"]`);
    await open(page, first);
    const from = (await source.boundingBox())!;
    const to = (await tree.locator(`[data-node-id="${order[0]}"]`).boundingBox())!;
    // The list shows the content of an instance in one of two directions: the far edge of the other row is past it in both.
    const downward = to.y > from.y;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + (downward ? to.height - 3 : 3), { steps: 8 });
    await page.mouse.up();
    await storedWhen(page, id, (_, doc) => contentOf(doc, first)[0] === order[1], "dragged to the start");

    const inActions = (doc: StoredDocument, ids: readonly string[]) => ids.every((item) => layerOf(doc, item).slot === slotId && layerOf(doc, item).parent_id?.value === first);
    const content = contentOf((await storedWhen(page, id, () => true, "stored")), first);
    expect(inActions(await storedWhen(page, id, () => true, "stored"), content)).toBe(true);

    // A detached instance inside a slot stays in that slot.
    await open(page, first);
    await tree.locator(`[data-node-id="${content[0]}"]`).click();
    await inspector.getByRole("button", { name: "Detach instance" }).click();
    await storedWhen(page, id, (_, doc) => layerOf(doc, content[0]!).kind !== "instance" && inActions(doc, content), "detached, in the slot");

    // Group and ungroup leave the layers in their slot.
    await tree.locator(`[data-node-id="${content[1]}"]`).click();
    await tree.locator(`[data-node-id="${content[2]}"]`).click({ modifiers: ["ControlOrMeta"] });
    await tree.locator(`[data-node-id="${content[2]}"]`).click({ button: "right" });
    await page.getByTestId("layer-menu-group").click();
    const grouped = await storedWhen(page, id, (_, doc) => contentOf(doc, first).length === 2, "grouped");
    const group = contentOf(grouped, first).find((item) => !content.includes(item))!;
    expect(layerOf(grouped, group).slot).toBe(slotId);
    await tree.locator(`[data-node-id="${group}"]`).click({ button: "right" });
    await page.getByTestId("layer-menu-ungroup").click();
    await storedWhen(page, id, (_, doc) => contentOf(doc, first).length === 3 && inActions(doc, content), "ungrouped, in the slot");

    // Under a locked instance the slot is not removed, and nothing moves.
    const lock = page.getByTestId(`layer-lock-${first}`);
    await tree.locator(`[data-node-id="${first}"]`).hover();
    await lock.click();
    await storedWhen(page, id, (_, doc) => layerOf(doc, first).locked, "locked");
    await select(page, "Actions");
    await inspector.getByTestId("slot-remove").click();
    await page.getByTestId("slot-locked").waitFor();
    await shot(page, "1440-light-locked");
    expect(await page.getByTestId("slot-change-keep").count()).toBe(0);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    const refused = await storedWhen(page, id, () => true, "stored");
    expect(slotsOf(refused)).toHaveLength(2);
    expect(inActions(refused, content)).toBe(true);
    await tree.locator(`[data-node-id="${first}"]`).hover();
    // The row of a locked layer says it is disabled, which Playwright takes to mean its buttons too.
    await lock.click({ force: true });
    await storedWhen(page, id, (_, doc) => !layerOf(doc, first).locked, "unlocked");

    // The slot goes from the source: the list is shown first, and the content can stay beside the instance.
    await select(page, "Actions");
    await inspector.getByTestId("slot-remove").click();
    const losses = page.getByTestId("slot-losses");
    await losses.getByRole("listitem").first().waitFor();
    await shot(page, "1440-light-remove");
    await page.getByTestId("slot-change-keep").click();
    await storedWhen(page, id, (_, doc) => contentOf(doc, first).length === 0 && slotsOf(doc).length === 1, "one slot left, content kept");
    const kept = (await storedWhen(page, id, () => true, "stored")) as unknown as Document;
    for (const item of order) expect(kept.manifest.pages[0]!.nodes.some((node) => node.id.value === item)).toBe(true);
    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await storedWhen(page, id, (_, doc) => contentOf(doc, first).length === 3, "back in the slot");

    // The same screens narrower and in the dark.
    const block = async () => {
      await fit(page);
      await page.locator(`[data-slot-outline][data-instance="${instances[1]}"] button`).click();
      await until(() => choice.evaluate((element) => element === window.document.activeElement), Boolean, "the focus on the choice of the slot");
    };
    await page.setViewportSize({ width: 1100, height: 800 });
    await block();
    await shot(page, "1100-light-add");
    await dark(page);
    await block();
    await shot(page, "1100-dark-add");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.keyboard.press("Escape");
    await select(page, "Actions");
    await slot.getByLabel("Slot name").waitFor();
    await shot(page, "1440-dark-author");
    await page.getByRole("treeitem", { name: /^Card Instance, instance/ }).first().click();
    await shot(page, "1440-dark-instance");

    expect(errors.filter((error) => !cutOffByNextPage(app.engine, app.base, error))).toEqual([]);
    expect(app.outside).toEqual([]);
    expect(slotId).toBeTruthy();
    await context.close();

    // A phone, with a finger: the same blocks in the sheet, every control large enough.
    const phone = await app.context({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) });
    const small = await phone.newPage();
    // The project list keeps its way to a file in the sidebar, so the window is wide until the project is open.
    await small.setViewportSize({ width: 1440, height: 1000 });
    const smallId = await importFile(small, app.base, await pack(made as unknown as Document));
    await small.setViewportSize({ width: 390, height: 844 });
    await fit(small);
    await shot(small, "390-light-empty");
    await small.locator(`[data-slot-outline][data-instance="${first}"] button`).tap();
    const sheet = small.getByRole("group", { name: "Content slots" }).filter({ visible: true });
    // Only what is on the screen: the side panel of the wide window is still there, hidden.
    const sheetChoice = small.getByLabel("Content type of slot Actions").filter({ visible: true });
    await until(() => sheetChoice.evaluate((element) => element === window.document.activeElement), Boolean, "the focus in the sheet");
    await shot(small, "390-light-add");
    await sheet.getByRole("button", { name: "Add to slot Actions" }).tap();
    await small.locator(".lh-slot-rows > li").filter({ visible: true }).first().waitFor();
    for (const control of [sheetChoice, sheet.getByRole("button", { name: "Add to slot Actions" }), small.locator(".lh-slot-rows button").filter({ visible: true }).first()]) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
    }
    await small.locator(".lh-slot-rows").filter({ visible: true }).scrollIntoViewIfNeeded();
    await shot(small, "390-light-filled");
    // The page is read again, so what was added is saved first.
    await storedWhen(small, smallId, (_, doc) => contentOf(doc, first).length === contentOf(made, first).length + 1, "the added item saved");
    await dark(small);
    await small.locator(`[data-slot-outline][data-instance="${instances[1]}"] button`).tap();
    await small.getByLabel("Content type of slot Actions").filter({ visible: true }).waitFor();
    await shot(small, "390-dark-add");
    await phone.close();
  }, 600_000);
});
