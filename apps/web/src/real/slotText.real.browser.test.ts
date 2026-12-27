/**
 * @vitest-environment node
 *
 * A text added to the slot of a copy, by hand in the built app: the card is a row of a name and a slot, and the name
 * stays on one line. The next step takes it back.
 *
 * With `SLOT_SHOTS=<folder>` the screens are written there.
 */
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Component, Document, Node } from "@layouthero/core";
import { parseId } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, importFile, nodesOf, pack, startRealApp, storedJsonWhen, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const BLUE: [number, number, number] = [20, 40, 200];
const WHITE: [number, number, number] = [255, 255, 255];
const row = (side: number): Node["layout"] => ({ kind: "row", gap: 8, padding: { top: side, right: side, bottom: side, left: side }, align: "start" });

/** A card 200 px wide: a name that takes the free room, and the price in a slot beside it. */
function cardDocument(slotId?: string): Document {
  const nodes = [
    { ...layer("frame", "card", [0, 0, 200, 40], { rgb: BLUE }), layout: row(8), size_mode: ["fixed", "hug"] },
    { ...layer("text", "name", [0, 0, 100, 20], { inside: "card", rgb: WHITE, ...words("Moss bowl") }), size_mode: ["fill", "hug"] },
    { ...layer("frame", "action", [0, 0, 40, 20], { inside: "card" }), layout: row(0), size_mode: ["hug", "hug"] },
    { ...layer("text", "price", [0, 0, 40, 20], { inside: "action", rgb: WHITE, ...words("€32", 14) }), size_mode: ["hug", "hug"] },
  ] as Node[];
  for (const node of nodes) if (node.parent_id) nodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
  const component = {
    id: parseId("comp-card"),
    name: "Card",
    root_node_id: parseId("card"),
    nodes,
    overrides_whitelist: [],
    slots: [{ ...(slotId ? { id: slotId } : {}), name: "Action", node_id: parseId("action"), allowed_kinds: ["text", "rect"] }],
  } as unknown as Component;
  const copy = { ...layer("instance", "copy", [40, 40, 200, 40]), size_mode: ["fixed", "hug"], component_ref: parseId("comp-card") } as Node;
  const document = documentOf("Slot", [[copy]], [component]);
  return slotId ? { ...document, required_features: ["components.slots.2"] } : document;
}

const SLOTS: Array<[string, string | undefined]> = [["a slot without an id", undefined], ["a slot with an id", "action"]];

it.each(SLOTS)("%s takes a text that leaves the name beside it on one line", { timeout: 120_000 }, async (_, slotId) => {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(cardDocument(slotId)));
    await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^copy,/ }).click();
    await canvasOf(page).focus();
    await page.keyboard.press("Shift+1");
    const shot = async (name: string) => {
      if (process.env.SLOT_SHOTS) await page.screenshot({ path: path.join(process.env.SLOT_SHOTS, `${app.engine}-${slotId ?? "old"}-${name}.png`) });
    };
    /** The card with one line of words ends above y = 88; with two lines it goes on to about 96. */
    const oneLine = (what: string) =>
      until(async () => coloursAt(page, [[45, 60], [45, 92]]), ([card, below]) => close(card!, BLUE, 8) && !close(below!, BLUE, 40), what);
    await oneLine("the card with its example");

    const block = page.getByTestId("instance-slots").filter({ visible: true });
    await block.getByRole("combobox").first().selectOption({ label: "Layer: rectangle" });
    await block.getByRole("combobox").first().selectOption({ label: "Layer: text" });
    await block.getByRole("button", { name: /^Add to slot/ }).first().click();
    const stored = await storedJsonWhen(page, id, (nodes) => nodes.some((node) => node.kind === "text"), "the text in the slot");
    const text = nodesOf(stored).find((node) => node.kind === "text")! as unknown as { name: string; size_mode: string[] };
    expect([text.name, text.size_mode]).toEqual(["Slot content (text)", ["hug", "hug"]]);
    await shot("added");
    await oneLine("the name beside the new text is on one line");

    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+z");
    await storedJsonWhen(page, id, (nodes) => !nodes.some((node) => node.kind === "text"), "the slot without the text");
    await oneLine("the card with its example again");
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
