/**
 * @vitest-environment node
 *
 * Component properties in the built app, by hand and without an agent: a button gets a text, a yes/no, a swap and a
 * choice property, is used on two screens, is changed, and loses a property that is in use.
 *
 * The panels are then measured at three widths, light and dark, with a finger on the narrowest one. With
 * `F10_SHOTS=<folder>` the screens of the walk are written there.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { DocumentStore, parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import { createComponentFromNodeCommand, createInstanceCommand } from "../canvas/componentCommand.ts";
import { addChoice, addProperty, setPreferred, templateLayerOf } from "../canvas/componentPropertyEdits.ts";
import { measurePage } from "../test/pageConditions.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, nodesOf, pack, saved, select, settledJson, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
async function inContext(run: (page: Page) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
  const context = await app.context(options);
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const shot = async (page: Page, name: string) => {
  if (process.env.F10_SHOTS) await page.screenshot({ path: path.join(process.env.F10_SHOTS, `${name}.png`) });
};

type Rgb = [number, number, number];
const RED: Rgb = [210, 20, 30];
const BLUE: Rgb = [20, 40, 200];
const GREEN: Rgb = [10, 160, 60];
const YELLOW: Rgb = [240, 200, 20];
const WHITE: Rgb = [255, 255, 255];

/** A library component of one colour, to swap between. */
function mark(id: string, name: string, rgb: Rgb): Component {
  const root = layer("frame", `${id}-root`, [0, 0, 24, 24], { rgb });
  return { id: parseId(id), name, root_node_id: root.id, nodes: [root], overrides_whitelist: [] };
}
function component(id: string, name: string, nodes: Node[], extra: Partial<Component> = {}): Component {
  for (const node of nodes) if (node.parent_id) nodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
  return { id: parseId(id), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [], ...extra };
}

/** The button as it is drawn on the first page, before it is a component. */
const button = (...more: Node[]): Node[] => [
  layer("frame", "Button", [40, 40, 240, 56], { rgb: BLUE }),
  layer("instance", "Icon", [12, 16, 24, 24], { inside: "Button", component_ref: parseId("star") }),
  layer("text", "Label", [44, 16, 110, 24], { inside: "Button", rgb: WHITE, ...words("Continue", 16) }),
  layer("text", "Tag", [156, 16, 40, 24], { inside: "Button", rgb: WHITE, ...words("New", 14) }),
  layer("rect", "Badge", [206, 16, 24, 24], { inside: "Button", rgb: YELLOW }),
  ...more,
];

const open = async (page: Page, title: string, pages: Node[][], components: Component[]) =>
  importFile(page, app.base, await pack(documentOf(title, pages, components) as Document));

const fit = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+1");
};
/** The colour in the middle of a box inside a copy, in the measures of the component. */
const shows = (page: Page, of: StoredNode, at: [number, number], colour: Rgb, what: string) =>
  // The canvas is rebuilt on a change of page, so a read in between has no colour yet.
  until(async () => (await coloursAt(page, [[of.geometry.x + at[0], of.geometry.y + at[1]]]).catch(() => [[0, 0, 0]]))[0]!, (now) => close(now, colour, 8), what);
const ICON: [number, number] = [24, 28];
const BADGE: [number, number] = [218, 28];

type Stored = Omit<Component, "id"> & { id: string };
const componentNamed = (document: StoredDocument, name: string) => (document.components as unknown as Stored[]).find((item) => item.name === name)!;
const instances = (document: StoredDocument) => nodesOf(document).filter(({ kind, name }) => kind === "instance" && name !== "Icon" && name !== "Counter");
const values = (document: StoredDocument, id: string) => nodesOf(document).find((node) => node.id === id)!.overrides as Record<string, unknown>;

const toPage = async (page: Page, name: "Page 1" | "Page 2") => {
  await page.locator(".lh-page-tab", { hasText: name }).click();
  await page.waitForURL(new RegExp(`/design/page-${name.at(-1)}`));
  await page.locator('.lh-page-tab[aria-current="page"]', { hasText: name }).waitFor();
  await canvasOf(page).waitFor();
  await fit(page);
};
const layersTab = (page: Page) => page.getByRole("tab", { name: "Layers", exact: true }).click();
const insert = async (page: Page, name: string) => {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption("components");
  await page.getByTestId("component-library-list").getByRole("button", { name: new RegExp(`^${name}\\b`) }).first().click();
  await page.getByRole("button", { name: "Insert on the canvas" }).click();
};
/** Makes the property from the layer: the choice in the field of its value. */
const make = async (page: Page, layerName: string, field: "text.characters" | "visible" | "component", kind: string) => {
  await select(page, layerName);
  await page.getByTestId("layer-properties").locator(`[data-layer-field="${field}"] select`).selectOption(`new:${kind}`);
  await page.getByTestId("layer-properties").locator(`[data-layer-field="${field}"]`).getByRole("button", { name: /^Add property/ }).click();
  await page.getByTestId("layer-properties").locator(`[data-layer-field="${field}"] input`).waitFor();
};
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? (document.activeElement as HTMLInputElement | null)?.value ?? null);
/** The panel of the inspector: the library keeps a list of its own, also while it is not shown. */
const inspectorPanel = (page: Page) => page.getByRole("tabpanel", { name: "Properties" });
const list = (page: Page) => inspectorPanel(page).getByTestId("property-list");
const properties = (page: Page) => page.getByTestId("instance-properties");
const row = (page: Page, name: string) => properties(page).locator(`[data-property-name="${name}"]`);
const number = async (page: Page, label: string, value: number) => {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
  await input.press("Enter");
};

describe("component properties, by hand", () => {
  it("makes four properties, uses the button on two screens, keeps their values through a change and lists them before a removal", T, () =>
    inContext(async (page) => {
      const id = await open(page, "Properties", [button(), []], [mark("star", "Star", RED), mark("heart", "Heart", GREEN)]);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Button,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => componentNamed(document, "Button") !== undefined, "the component");

      // Each value of a layer gets its property where the layer is. The first one by keyboard: the arrows of a closed
      // list make nothing, and the button beside it does.
      await select(page, "Label");
      const walked = page.getByTestId("layer-properties").locator('[data-layer-field="text.characters"]');
      const start = (await storedJson(page, id)).revision;
      await walked.locator("select").focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Escape");
      await walked.locator("select").selectOption("new:text");
      expect((await settledJson(page, id)).revision).toBe(start);
      await walked.locator("select").focus();
      // Safari on a Mac skips buttons with Tab unless the person asks for them; Option+Tab goes to every control.
      await page.keyboard.press(app.engine === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
      expect(await focused(page)).toBe("Add property: Text");
      await page.keyboard.press("Enter");
      await walked.locator("input").waitFor();
      await until(() => focused(page), (now) => now === "Label", "the focus on the new name");
      await shot(page, "1-layer-text");
      await make(page, "Badge", "visible", "boolean");
      await make(page, "Icon", "component", "instance");
      await make(page, "Tag", "text.characters", "select");

      // At the component: one list, with choices and preferred components.
      await select(page, "Button");
      await list(page).getByTestId("property-choices").locator("summary").click();
      await list(page).getByRole("textbox", { name: "New choice of Tag" }).fill("Sale");
      await list(page).getByRole("button", { name: "Add" }).click();
      await list(page).getByTestId("property-preferred").locator("summary").click();
      await list(page).getByTestId("property-preferred").getByRole("checkbox", { name: "Heart" }).check();
      const made = await storedJsonWhen(page, id, (_, document) => (componentNamed(document, "Button").properties?.[2]?.preferred?.length ?? 0) === 1, "the preferred component");
      expect(componentNamed(made, "Button").properties!.map(({ name, type }) => [name, type])).toEqual([["Label", "text"], ["Badge", "boolean"], ["Icon", "instance"], ["Tag", "select"]]);
      await shot(page, "2-component-list");

      // Two screens use it.
      await insert(page, "Button");
      await storedJsonWhen(page, id, (_, document) => instances(document).length === 1, "a copy on the first screen");
      await toPage(page, "Page 2");
      await layersTab(page);
      await insert(page, "Button");
      const used = await storedJsonWhen(page, id, (_, document) => instances(document).length === 2, "a copy on the second screen");
      const [first, second] = instances(used) as [StoredNode, StoredNode];
      const keys = Object.fromEntries(componentNamed(used, "Button").properties!.map((property) => [property.name, property.id!]));

      // The copy on the second screen says its own.
      await row(page, "Label").getByRole("textbox").fill("Pay now");
      await page.keyboard.press("Enter");
      await row(page, "Badge").getByRole("checkbox").uncheck();
      const swap = row(page, "Icon").getByRole("combobox");
      expect(await swap.locator("optgroup").first().getAttribute("label")).toBe("Preferred");
      await swap.selectOption("heart");
      await row(page, "Tag").getByRole("combobox").selectOption("Sale");
      const set = await storedJsonWhen(page, id, (_, document) => Object.keys(values(document, second.id)).length === 4, "four values");
      expect(values(set, second.id)).toEqual({ [keys.Label!]: "Pay now", [keys.Badge!]: false, [keys.Icon!]: "heart", [keys.Tag!]: "Sale" });
      expect(values(set, first.id)).toEqual({});
      await fit(page);
      await shows(page, second, ICON, GREEN, "the other icon");
      await shows(page, second, BADGE, BLUE, "no badge");
      await shot(page, "3-copy-on-screen-two");

      // The component changes: another word, another height.
      await toPage(page, "Page 1");
      await layersTab(page);
      await select(page, "Label");
      const text = page.locator("textarea.lh-inspector-textarea");
      await text.fill("Next");
      await text.press("Enter");
      await select(page, "Button");
      await number(page, "Height", 72);
      await storedJsonWhen(page, id, (all) => all.find((node) => node.name === "Button")!.geometry.height === 72, "the changed source");
      // The component follows its source in the same edit: nothing is left to update by hand.
      await expect.poll(() => page.getByTestId("source-update").innerText()).toBe("Component is up to date");
      const updated = await storedJsonWhen(page, id, (all) => all.find((node) => node.id === second.id)!.geometry.height === 72, "the copies follow");
      expect(values(updated, second.id)).toEqual(values(set, second.id));
      expect(componentNamed(updated, "Button").properties!.map(({ name, default: value }) => [name, value])).toEqual([["Label", "Next"], ["Badge", true], ["Icon", "star"], ["Tag", "New"]]);
      await fit(page);
      await shows(page, first, ICON, RED, "the copy without its own values");
      await toPage(page, "Page 2");
      await shows(page, second, ICON, GREEN, "the icon is kept");
      await shows(page, second, BADGE, BLUE, "the badge stays hidden");

      // A property in use is not removed before the copies that use it are listed.
      await toPage(page, "Page 1");
      await layersTab(page);
      await select(page, "Button");
      const before = (await storedJson(page, id)).revision;
      await list(page).getByRole("button", { name: "Remove the property Label" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByTestId("source-losses").waitFor();
      expect(await dialog.innerText()).toContain("Property “Label” of the layer “Label”, instances with their own value: 1. They keep the value on the layer");
      expect(await dialog.innerText()).toContain("Button Instance on Page 2");
      expect(await page.getByTestId("source-losses").locator("li li").count()).toBe(1);
      await shot(page, "4-removal-list");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "detached" });
      expect((await settledJson(page, id)).revision).toBe(before);
      await list(page).getByRole("button", { name: "Remove the property Label" }).click();
      await page.getByTestId("property-change-confirm").click();
      const removed = await storedJsonWhen(page, id, (_, document) => componentNamed(document, "Button").properties!.length === 3, "removed");
      expect(Object.values(values(removed, second.id))).toContain("Pay now");
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      const back = await storedJsonWhen(page, id, (_, document) => componentNamed(document, "Button").properties!.length === 4, "one step back");
      expect(values(back, second.id)).toEqual(values(set, second.id));

      // All of it is there after a restart.
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await toPage(page, "Page 2");
      await shows(page, second, ICON, GREEN, "after a restart");
    }));

  it("shows a part inside and a two-value variant on the copy, renames, orders and detaches", T, () =>
    inContext(async (page) => {
      const counter = component("counter", "Counter", [
        layer("frame", "counter-root", [0, 0, 40, 24], { rgb: GREEN }),
        layer("text", "counter-number", [4, 4, 32, 16], { inside: "counter-root", rgb: WHITE, ...words("1", 12) }),
      ], { properties: [{ id: "count", name: "Count", type: "text", default: "1", targets: ["counter-number.text.characters"] }] });
      // A taller button, so that the counter stands inside it.
      const [frame, ...inside] = button(layer("instance", "Counter", [44, 44, 40, 24], { inside: "Button", component_ref: parseId("counter") }));
      const tall = { ...frame!, geometry: { ...frame!.geometry, height: 80 } };
      const id = await open(page, "Parts", [[tall, ...inside]], [mark("star", "Star", RED), counter]);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Button,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => componentNamed(document, "Button") !== undefined, "the component");

      // Two properties, renamed, put in order, and one layer detached again.
      await make(page, "Label", "text.characters", "text");
      await make(page, "Badge", "visible", "boolean");
      await select(page, "Button");
      const name = list(page).getByRole("textbox", { name: "Name of the property Label" });
      await name.fill("Button text");
      await name.press("Enter");
      await list(page).getByRole("button", { name: "Move Badge up" }).click();
      await select(page, "Badge");
      await page.getByTestId("layer-properties").getByRole("button", { name: "Detach from the property Badge" }).click();
      const renamed = await storedJsonWhen(page, id, (_, document) => componentNamed(document, "Button").properties?.[0]?.targets?.length === 0, "detached");
      expect(componentNamed(renamed, "Button").properties!.map((property) => property.name)).toEqual(["Badge", "Button text"]);

      // A variant axis of two values, made in the library.
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Button\b/ }).first().click();
      const variants = page.getByTestId("component-variants-editor");
      await page.getByTestId("component-manage").locator("> summary").click();
      await page.getByText("Variant axes", { exact: true }).click();
      await variants.getByLabel("New axis").fill("Wide");
      await variants.getByLabel("Values (comma-separated)").fill("no, yes");
      await variants.getByRole("button", { name: "Add variant axis" }).click();
      await storedJsonWhen(page, id, (_, document) => (componentNamed(document, "Button").variant_axes?.length ?? 0) === 1, "the axis");
      const missing = page.getByTestId("missing-combinations-alert").getByRole("button");
      if (await missing.count()) await missing.click();

      // At the component: the axis becomes a switch, and the counter inside shows its own property.
      await layersTab(page);
      await select(page, "Button");
      await list(page).locator('[data-switch-axis="Wide"] select').selectOption("yes");
      await list(page).getByTestId("property-nested").locator("summary").click();
      await list(page).getByTestId("property-nested").getByRole("checkbox", { name: /Counter/ }).check();
      await storedJsonWhen(page, id, (_, document) => (componentNamed(document, "Button").nested_properties?.length ?? 0) === 1, "the shown part");
      await shot(page, "5-switch-and-part");

      await insert(page, "Button");
      await storedJsonWhen(page, id, (_, document) => instances(document).length === 1, "a copy");
      const inspector = page.getByTestId("instance-inspector");
      expect(await properties(page).locator("[data-property-name]").evaluateAll((rows) => rows.map((item) => item.getAttribute("data-property-name")))).toEqual(["Badge", "Button text"]);
      await inspector.getByRole("checkbox", { name: "Wide" }).check();
      const part = page.getByTestId("instance-shown-parts").getByRole("textbox");
      await part.fill("7");
      await part.press("Enter");
      const set = await storedJsonWhen(page, id, (_, document) => Object.keys(values(document, instances(document)[0]!.id)).length === 1, "the value of the part");
      const copy = instances(set)[0]!;
      expect(Object.values(values(set, copy.id))).toEqual(["7"]);
      expect((copy as StoredNode & { variant?: Record<string, string> }).variant).toEqual({ Wide: "yes" });
      expect(await page.getByTestId("instance-other-changes").locator("summary").innerText()).toBe("Other changes (0)");
      await shot(page, "6-copy-switch-and-part");
    }));
});

/** The button with its four properties and one copy, made by the changes the editor makes. */
function prepared(): { document: Document; copy: string } {
  const store = new DocumentStore({ document: documentOf("Properties", [button()], [mark("star", "Star", RED), mark("heart", "Heart", GREEN)]) });
  const run = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const doc = () => store.getDocument() as Document;
  const made = createComponentFromNodeCommand({ document: doc(), pageId: "page-1", sourceNodeId: "Button", name: "Button" });
  if (!made.ok) throw new Error(made.message);
  run(made.batch.operations);
  const component = () => doc().components.find((item) => item.id.value === made.componentId)!;
  for (const [name, type] of [["Label", "text"], ["Badge", "boolean"], ["Icon", "instance"], ["Tag", "select"]] as const) {
    run(addProperty(doc(), component(), templateLayerOf(doc(), component(), name)!, type));
  }
  run(addChoice(doc(), component(), component().properties![3]!.id!, "Sale"));
  run(setPreferred(doc(), component(), component().properties![2]!.id!, ["heart"]));
  const built = createInstanceCommand({ document: doc(), pageId: "page-1", componentId: made.componentId!, geometry: { x: 40, y: 140, width: 240, height: 56, rotation: 0 } });
  if (!built.ok) throw new Error(built.message);
  run(built.batch.operations);
  return { document: doc(), copy: doc().manifest.pages[0]!.nodes.find((node) => node.id.value === built.instanceId)!.name };
}

/** Unfolds what the panels of this card fold. */
const openAll = (page: Page) => page.evaluate(() => { for (const part of document.querySelectorAll<HTMLDetailsElement>("[data-testid=property-list] details, [data-testid=instance-other-changes]")) part.open = true; });
/** Scrolls the panel alone to the part: `scrollIntoView` would move the whole app under its bar. */
const bring = (page: Page, part: string) =>
  inspectorPanel(page).getByTestId(part).evaluate((element) => {
    let panel = element.parentElement;
    while (panel && !/auto|scroll/.test(getComputedStyle(panel).overflowY)) panel = panel.parentElement;
    if (panel) panel.scrollTop += element.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8;
  });
/**
 * The short fields of the inspector (width, font size and the like) keep their label for a screen reader
 * and draw a mark in its place: the label is transparent and one point high. Firefox still gives that
 * point a box large enough to be measured; nobody reads it, so it is not a fault of contrast.
 */
const unreadLabels = (page: Page) =>
  page.locator(".lh-inspector-field[data-short] > label").evaluateAll((labels) =>
    labels.filter((label) => getComputedStyle(label).color === "rgba(0, 0, 0, 0)").map((label) => `[${label.textContent!.trim()}] 1.00 of `));
/** On a narrow window the panels are windows, opened from the bar. */
async function choose(page: Page, name: string): Promise<void> {
  const narrow = page.viewportSize()!.width < 1000;
  const panel = (index: number) => page.locator(".lh-design-panel-controls button").nth(index).click();
  if (narrow) await panel(0);
  await page.getByRole("treeitem", { name: new RegExp(`^${name},`) }).first().click();
  if (narrow) {
    await page.keyboard.press("Escape");
    await panel(2);
  }
}

const VIEWS = [1440, 1100, 390].flatMap((width) => (["light", "dark"] as const).map((theme) => ({ width, theme })));

describe("the panels of component properties, at every width", () => {
  it.each(VIEWS)("have nothing cut, covered or too small at $width px, $theme", T, async ({ width, theme }) => {
    const touch = width < 1000;
    const { document, copy } = prepared();
    await inContext(
      async (page) => {
        await page.addInitScript((value) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
        const id = await importFile(page, app.base, await pack(document));
        const url = `${app.base}/p/${id}/design`;
        // The start page of a narrow window hides what the import waits for: the window shrinks afterwards.
        await page.setViewportSize({ width, height: touch ? 780 : 900 });
        const faults: string[] = [];
        const states: Array<[string, string, string]> = [["component", "Button", "property-list"], ["layer", "Label", "layer-properties"], ["copy", copy, "instance-properties"]];
        for (const [state, name, part] of states) {
          await page.goto(url);
          await canvasOf(page).waitFor();
          const skip = page.getByRole("button", { name: "Skip tutorial" });
          if (await skip.isVisible().catch(() => false)) await skip.click();
          await choose(page, name);
          await inspectorPanel(page).getByTestId(part).waitFor();
          await openAll(page);
          await bring(page, part);
          await page.waitForTimeout(400);
          // Before the measuring, which scrolls the page to each control.
          await shot(page, `${width}-${theme}-${state}`);
          const unread = await unreadLabels(page);
          const found = (await measurePage(page, { touch })).faults.filter((fault) => !(fault.kind === "contrast" && unread.some((label) => fault.what.includes(label))));
          faults.push(...found.map((fault) => `${state} ${fault.kind}: ${fault.what}`));
        }
        expect(faults).toEqual([]);
      },
      { viewport: { width: 1440, height: touch ? 780 : 900 }, colorScheme: theme, reducedMotion: "reduce", ...(touch ? { hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) } : {}) },
    );
  });
});
