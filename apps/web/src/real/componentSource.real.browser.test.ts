/**
 * @vitest-environment node
 *
 * The source of a component in the built app: the canvas drawn by the real engine and the stored document. A component
 * is made, used twice and changed on the canvas; its instances follow and keep what they changed themselves.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { DocumentStore, parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, exportProject, importFile, nodesOf, pack, saved, select, settledJson, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

// A busy computer: what is typed or chosen here has to stay while the app is still catching up.
process.env.LH_LATE ||= "400";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 120_000 };
async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    // The engine knows every field these steps write: a warning here would tell a person about a fault that is not there.
    expect(await page.getByText(/^Canvas warnings/).allInnerTexts()).toEqual([]);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

type Rgb = [number, number, number];
const RED: Rgb = [210, 20, 30];
const BLUE: Rgb = [20, 40, 200];
const GREEN: Rgb = [10, 160, 60];

const tile = (): Node[] => [
  layer("frame", "Tile", [40, 40, 200, 80], { rgb: BLUE }),
  layer("rect", "Icon", [10, 10, 30, 30], { inside: "Tile", rgb: RED }),
  layer("text", "Label", [50, 12, 140, 24], { inside: "Tile", rgb: [255, 255, 255], ...words("Continue", 16) }),
];
function component(id: string, name: string, nodes: Node[], extra: Partial<Component> = {}): Component {
  for (const node of nodes) if (node.parent_id) nodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
  return { id: parseId(id), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: ["chip-label.text.characters", "paint"], ...extra };
}
/** As it comes from a starter project: the document has instances of it, but not the layers it was made from. */
const chip = () => component("comp-chip", "Chip", [
  layer("frame", "chip-root", [0, 0, 160, 40], { rgb: BLUE }),
  layer("rect", "chip-dot", [10, 10, 20, 20], { inside: "chip-root", rgb: RED }),
  layer("text", "chip-label", [40, 8, 110, 24], { inside: "chip-root", rgb: [255, 255, 255], ...words("New", 14) }),
]);
const use = (name: string, x: number, y: number, extra: Partial<Node> = {}) => layer("instance", name, [x, y, 160, 40], { component_ref: parseId("comp-chip"), ...extra });

const open = async (page: Page, title: string, pages: Node[][], components: Component[] = [], ...operations: Operation[]) => {
  const store = new DocumentStore({ document: documentOf(title, pages, components) });
  if (operations.length > 0) {
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!applied.ok) throw new Error(applied.error.message);
  }
  return importFile(page, app.base, await pack(store.getDocument() as Document));
};
const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const componentsOf = (document: StoredDocument) => document.components as unknown as Array<{ nodes: Array<Omit<Node, "id"> & { id: string }> }>;
const undo = (page: Page) => page.getByRole("button", { name: /^Undo/ }).first().click();
const shows = (page: Page, x: number, y: number, colour: Rgb, what: string) => until(async () => (await coloursAt(page, [[x, y]]))[0]!, (now) => close(now, colour, 6), what);
/** Brings the whole page into view: a point outside it has no colour. */
const fit = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+1");
};
/** The drawing of a layer, read at the same places in each. */
const picture = (page: Page, { geometry: { x, y, width, height } }: StoredNode) =>
  coloursAt(page, Array.from({ length: 12 * 8 }, (_, i): [number, number] => [x + ((i % 12) + 0.5) * (width / 12), y + (Math.floor(i / 12) + 0.5) * (height / 8)]));
const section = (page: Page) => page.getByTestId("component-source");
const updateButton = (page: Page) => page.getByTestId("source-update");
const menuOf = async (page: Page, name: string) => {
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) }).click({ button: "right" });
  return page.getByRole("menu");
};
const says = (page: Page, text: RegExp) => page.getByText(text).first().waitFor();
const number = async (page: Page, label: string, value: number) => {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
  await input.press("Enter");
};
const toggleLock = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+Shift+l");
};
/** The component waits for "Update component" instead of following its source in the same edit (0.3.6). */
const byHand = async (page: Page) => {
  await page.getByTestId("source-update-by-hand").check();
  await says(page, /Updating by hand is on for/);
};
const textField = (page: Page) => page.locator("textarea.lh-inspector-textarea");

describe("the source of a component", () => {
  it("is changed on the canvas; one update takes all instances along, keeps their own text and is one step to undo", T, () =>
    inContext(async (page) => {
      const id = await open(page, "Source", [tile()]);
      await shows(page, 60, 60, RED, "the drawn tile");
      await (await menuOf(page, "Tile")).getByRole("menuitem", { name: "Create component" }).click();
      const row = page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Tile, frame, source of the component Tile$/ });
      await row.waitFor();
      expect(await row.locator(".lh-kind-icon").getAttribute("data-kind")).toBe("component");

      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      const insert = async () => {
        await page.getByTestId("component-library-list").getByRole("button", { name: /^Tile\b/ }).first().click();
        await page.getByRole("button", { name: "Insert on the canvas" }).click();
      };
      await insert();
      await storedJsonWhen(page, id, (all) => all.filter(({ kind }) => kind === "instance").length === 1, "one instance");
      await insert();
      await storedJsonWhen(page, id, (all) => all.filter(({ kind }) => kind === "instance").length === 2, "two instances");
      const [first, second] = nodesOf((await storedJson(page, id)).document).filter(({ kind }) => kind === "instance") as [StoredNode, StoredNode];
      const label = componentsOf((await storedJson(page, id)).document)[0]!.nodes[2]!.id;

      // The second instance says something of its own.
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^Label/ }).click();
      await page.locator('[data-testid="instance-inspector"] textarea[id$="-chars"], [data-testid="instance-inspector"] input[id$="-chars"]').filter({ visible: true }).fill("Mine");
      await page.keyboard.press("Enter");
      await storedJsonWhen(page, id, (all) => (all.find((node) => node.id === second.id)!.overrides as Record<string, unknown>)[`${label}.text.characters`] === "Mine", "the override");

      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Tile");
      await section(page).getByText("Tile · instances: 2").waitFor();
      expect(await updateButton(page).innerText()).toBe("Component is up to date");
      expect(await updateButton(page).isDisabled()).toBe(true);
      await byHand(page);

      // The source gets another text, another size and one more layer. The instances wait.
      await select(page, "Label");
      await section(page).getByText(/^This layer is part of the source of Tile/).waitFor();
      await textField(page).fill("Pay");
      await textField(page).press("Enter");
      await select(page, "Icon");
      await number(page, "Width", 60);
      await select(page, "Tile");
      await number(page, "Height", 120);
      await storedJsonWhen(page, id, (all) => byName(all, "Tile").geometry.height === 120 && byName(all, "Icon").geometry.width === 60, "the changed source");
      await fit(page);
      await shows(page, first.geometry.x + 60, first.geometry.y + 35, BLUE, "the instance still has the small icon");
      expect(await updateButton(page).innerText()).toBe("Update component");
      await saved(page);
      const before = JSON.stringify((await storedJson(page, id)).document.components);
      await updateButton(page).click();
      await says(page, /Updated the component “Tile”/);
      const after = await storedJsonWhen(page, id, (all) => all.find((node) => node.id === first.id)!.geometry.height === 120, "the instances have the new height");
      await fit(page);
      await shows(page, first.geometry.x + 60, first.geometry.y + 35, RED, "the instance has the wide icon");

      // The first instance is the source, dot for dot; the second differs only where its own text is.
      const [one, two] = [first.id, second.id].map((of) => nodesOf(after).find((node) => node.id === of)!) as [StoredNode, StoredNode];
      const textRow = (i: number) => Math.floor(i / 12) < 3;
      const sameAsSource = async (instance: StoredNode, skip: (dot: number) => boolean) => {
        const source = await picture(page, byName(nodesOf(after), "Tile"));
        return (await picture(page, instance)).every((dot, i) => skip(i) || close(dot, source[i]!, 12));
      };
      // The canvas is drawn a moment after the change is stored.
      await until(() => sameAsSource(one, () => false), (same) => same, "the first instance looks like the source");
      await until(() => sameAsSource(two, textRow), (same) => same, "the second instance looks like the source, but for its text");
      expect(componentsOf(after)[0]!.nodes[2]!.text!.characters).toBe("Pay");
      expect(two.overrides).toEqual({ [`${label}.text.characters`]: "Mine" });
      expect(await updateButton(page).innerText()).toBe("Component is up to date");

      await undo(page);
      const undone = await storedJsonWhen(page, id, (all) => all.find((node) => node.id === first.id)!.geometry.height === 80, "undone in one step");
      expect(JSON.stringify(undone.components)).toBe(before);
      expect(byName(nodesOf(undone), "Tile").geometry.height, "the source keeps its change").toBe(120);

      // Again, now from the palette, and it is still there after a restart.
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search commands").first().fill("update component");
      await page.getByRole("option", { name: /Update component/ }).first().click();
      await storedJsonWhen(page, id, (all) => all.find((node) => node.id === first.id)!.geometry.height === 120, "updated from the palette");
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await fit(page);
      await shows(page, first.geometry.x + 60, first.geometry.y + 35, RED, "after a restart");
      await row.waitFor();
      expect((await exportProject(page)).bytes.length).toBeGreaterThan(0);
    }));

  it.each([["on the page", null], ["inside a frame", "Stage"]] as const)("a change of a source %s reaches the instances in the same edit, is saved, and is one step to undo", T, (_, stage) =>
    inContext(async (page) => {
      const id = await open(page, "Follows", [[...(stage ? [layer("frame", stage, [0, 0, 700, 500], { rgb: [255, 255, 255] })] : []), layer("rect", "Card", [20, 20, 200, 80], { ...(stage ? { inside: stage } : {}), rgb: RED })]]);
      await (await menuOf(page, "Card")).getByRole("menuitem", { name: "Create component" }).click();
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.some(({ kind }) => kind === "instance"), "an instance");
      const instance = (all: StoredNode[]) => all.find(({ kind }) => kind === "instance")!;
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Card");
      await number(page, "Height", 120);
      const followed = await storedJsonWhen(page, id, (all) => byName(all, "Card").geometry.height === 120 && instance(all).geometry.height === 120, "the instance follows, and both are stored");
      expect(componentsOf(followed)[0]!.nodes[0]!.geometry.height).toBe(120);
      expect(await updateButton(page).innerText()).toBe("Component is up to date");
      await saved(page);
      await fit(page);
      const { x, y } = instance(nodesOf(followed)).geometry;
      await shows(page, x + 20, y + 110, RED, "the taller instance is drawn");
      await undo(page);
      const undone = await storedJsonWhen(page, id, (all) => instance(all).geometry.height === 80, "undone in one step");
      expect(byName(nodesOf(undone), "Card").geometry.height).toBe(80);
      await saved(page);
    }));

  it("leads from an instance to the source, puts one on the page when there is none, and says what an update takes away", T, () =>
    inContext(async (page) => {
      const id = await open(page, "Without a source", [
        [use("First", 0, 0), use("Second", 0, 80, { overrides: { "chip-label.text.characters": "Mine" } })],
        [use("Elsewhere", 0, 0)],
      ], [chip()]);
      await shows(page, 20, 20, RED, "the instance");
      await select(page, "Second");
      await page.getByTestId("instance-inspector").getByTestId("edit-component").click();
      const laid = await storedJsonWhen(page, id, (all) => all.some((node) => node.id === "src-chip-root"), "the source is on the page");
      const root = nodesOf(laid).find((node) => node.id === "src-chip-root")!;
      expect(root.geometry.x).toBeGreaterThanOrEqual(160);
      await section(page).getByText("Chip · instances: 3").waitFor();
      expect(await updateButton(page).isDisabled(), "the copy is the component").toBe(true);
      await shows(page, root.geometry.x + 20, root.geometry.y + 20, RED, "it is drawn");

      // Another page leads back to it.
      await page.getByText("Page 2", { exact: true }).first().click();
      await page.waitForURL(/page-2/);
      await select(page, "Elsewhere");
      const menu = await menuOf(page, "Elsewhere");
      await menu.getByRole("menuitem", { name: "Edit component" }).click();
      await page.waitForURL(/page-1\?node=src-chip-root/);
      await section(page).waitFor();

      // The colour of the dot changes, the text goes. One instance has its own text: that is said first.
      await select(page, "chip-label");
      await canvasOf(page).focus();
      await page.keyboard.press("Delete");
      await select(page, "Chip");
      await storedJsonWhen(page, id, (all) => !all.some((node) => node.id === "src-chip-label"), "the text is gone from the source");
      await updateButton(page).click();
      const dialog = page.getByRole("dialog", { name: "Update the component “Chip”?" });
      await dialog.getByText("Overrides in instances: 1").waitFor();
      expect((await dialog.getByTestId("source-losses").innerText()).split("\n").map((line) => line.trim()).filter(Boolean)).toEqual(["Override “chip-label — text”, instances: 1", "Second on Page 1"]);
      const before = JSON.stringify((await storedJson(page, id)).document);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect(JSON.stringify((await settledJson(page, id)).document)).toBe(before);
      await updateButton(page).click();
      await dialog.getByTestId("source-update-confirm").click();
      const after = await storedJsonWhen(page, id, (all) => Object.keys(byName(all, "Second").overrides as object).length === 0, "the override went with its layer");
      expect(componentsOf(after)[0]!.nodes.map((node) => node.id)).toEqual(["chip-root", "chip-dot"]);
      await undo(page);
      await storedJsonWhen(page, id, (all, document) => (byName(all, "Second").overrides as Record<string, unknown>)["chip-label.text.characters"] === "Mine" && componentsOf(document)[0]!.nodes.length === 3, "one step brings all of it back");
    }));

  it("says what to do when it cannot: a component in itself, a pinned version, a locked source", T, () =>
    inContext(async (page) => {
      const id = await open(page, "Refused", [[use("First", 0, 0)]], [chip()]);
      await select(page, "First");
      await page.getByTestId("edit-component").click();
      await section(page).waitFor();
      await byHand(page);
      await select(page, "chip-dot");
      await number(page, "Width", 24);
      await select(page, "Chip");
      await toggleLock(page);
      await until(() => updateButton(page).isEnabled(), Boolean, "the source differs");
      await updateButton(page).click();
      await says(page, /The layer “Chip” is locked\. Unlock it/);
      await toggleLock(page);

      // The instance goes into its own source.
      await storedJsonWhen(page, id, (all) => byName(all, "Chip")?.locked === false && all.find(({ id: of }) => of === "src-chip-dot")?.geometry.width === 24, "unlocked");
      const instance = page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^First,/ });
      await instance.dragTo(page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Chip,/ }), { targetPosition: { x: 90, y: 14 } });
      await storedJsonWhen(page, id, (all) => all.find(({ name }) => name === "First")?.parent_id === "src-chip-root", "the instance is in the source");
      await select(page, "Chip");
      await updateButton(page).click();
      await says(page, /would be inside itself: Chip → Chip\. Delete that instance/);
    }));

  it("keeps a part from instances and waits for an update by hand, without a warning on the canvas", T, () =>
    inContext(async (page) => {
      const id = await open(page, "Switches", [tile()]);
      await (await menuOf(page, "Tile")).getByRole("menuitem", { name: "Create component" }).click();
      const switches = async () => {
        const made = (await storedJson(page, id)).document.components[0] as unknown as Component | undefined;
        return { locked: (made?.locked_overrides ?? []).length > 0, waits: made?.update_by_hand === true };
      };
      const none = async (what: string) => {
        await saved(page);
        // The engine draws the changed document before the list of warnings is read.
        await fit(page);
        await shows(page, 60, 60, RED, what);
        expect(await page.getByText(/^Canvas warnings/).allInnerTexts(), what).toEqual([]);
      };
      const fill = page.getByTestId("instance-may-change").getByRole("checkbox", { name: "Fill" }).first();
      expect(await fill.isChecked(), "a new component lets its instances change the fill of the main layer").toBe(true);
      await fill.uncheck();
      await until(switches, (now) => now.locked, "the locked part");
      await none("with a locked part");
      await byHand(page);
      await until(switches, (now) => now.locked && now.waits, "both switches");
      await none("with both switches");
    }),
  );

  it("does not change what a pinned version shows", T, () =>
    inContext(async (page) => {
      await open(page, "Pinned", [[use("First", 0, 0)]], [chip()], { kind: "PublishLibraryRelease", version: "v1" }, { kind: "PinLibraryRelease", version: "v1" });
      await select(page, "First");
      await page.getByTestId("edit-component").click();
      await says(page, /shows the published library version v1.*Unpin that version/);
      expect(await page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem").count()).toBe(1);
    }));

  it("takes a change made in the library over to the source, so the next update keeps it", T, () =>
    inContext(async (page) => {
      const id = await open(page, "From the library", [[use("First", 0, 0)]], [chip()]);
      await select(page, "First");
      await page.getByTestId("edit-component").click();
      await section(page).waitFor();
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Chip\b/ }).first().click();
      await page.getByTestId("component-manage").locator("> summary").click();
      await page.locator("summary", { hasText: "Change the component and its instances" }).click();
      await page.getByLabel("Background color (hex)").fill("#0aa03c");
      await page.getByLabel("I understand the impact of the change on the dependencies above").check();
      await page.getByRole("button", { name: /^Save changes \(instances/ }).click();
      const green = { solid: { a: 255, b: GREEN[2], g: GREEN[1], r: GREEN[0] } };
      const stored = await storedJsonWhen(page, id, (all) => JSON.stringify(all.find((node) => node.id === "src-chip-root")?.paint) === JSON.stringify(green), "the source is green too");
      expect(componentsOf(stored)[0]!.nodes[0]!.paint).toEqual(green);
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Chip");
      expect(await updateButton(page).innerText()).toBe("Component is up to date");
      await fit(page);
      await shows(page, 5, 5, GREEN, "the instance");
    }));

  it("has variants that are changed with ordinary fields: a color and a text", T, () =>
    inContext(async (page) => {
      const kinds = { variant_axes: [{ name: "Kind", values: ["Plain", "Sale"], default_value: "Plain" }], variants: [{ combination: { Kind: "Plain" }, properties: {} }, { combination: { Kind: "Sale" }, properties: {} }] };
      const id = await open(page, "Variants", [[use("First", 0, 0), use("Second", 200, 0, { variant: { Kind: "Sale" } })]], [{ ...chip(), ...kinds }]);
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Chip\b/ }).first().click();
      await page.getByTestId("component-manage").locator("> summary").click();
      await page.locator("summary", { hasText: "Variant axes" }).click();
      const form = page.getByTestId("variant-rule-form");
      await form.getByLabel("Kind").selectOption("Sale");
      await form.getByLabel("Layer").selectOption({ value: "chip-dot" });
      await form.getByLabel("Color", { exact: true }).fill("#0aa03c");
      await form.getByRole("button", { name: "Save the variant change" }).click();
      await form.getByTestId("variant-rules").getByText("#0AA03C").waitFor();
      await form.getByLabel("Layer").selectOption({ value: "chip-label" });
      await form.getByLabel("Property").selectOption({ label: "Text" });
      await form.getByLabel("Text", { exact: true }).fill("-20%");
      await form.getByRole("button", { name: "Save the variant change" }).click();
      await form.getByTestId("variant-rules").getByText("-20%").waitFor();
      await fit(page);
      await shows(page, 220, 20, GREEN, "the variant");
      await shows(page, 20, 20, RED, "the plain one");
      await saved(page);
      const component = (await storedJson(page, id)).document.components as unknown as Array<{ variants: unknown }>;
      expect(component[0]!.variants).toEqual([
        { combination: { Kind: "Plain" }, properties: {} },
        { combination: { Kind: "Sale" }, properties: { "chip-dot.paint": { solid: { r: GREEN[0], g: GREEN[1], b: GREEN[2], a: 255 } }, "chip-label.text.characters": "-20%" } },
      ]);
      await undo(page);
      await undo(page);
      await shows(page, 220, 20, RED, "the variant after two steps back");
    }));
});
