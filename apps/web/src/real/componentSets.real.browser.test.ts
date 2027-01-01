/**
 * @vitest-environment node
 *
 * Sets of variants in the built app, by hand and without an agent: three buttons become three components and then one
 * set with two properties, the set stands side by side on the canvas, a copy goes through its variants on two pages
 * and keeps its words, and a variant in use is listed before it goes.
 *
 * With `F10B_SHOTS=<folder>` the screens of the walk are written there.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { DocumentStore, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { createComponentFromNodeCommand, createInstanceCommand } from "../canvas/componentCommand.ts";
import { combineOperations, proposeCombine } from "../canvas/variantSetEdits.ts";
import { measurePage } from "../test/pageConditions.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, nodesOf, pack, settledJson, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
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
  if (process.env.F10B_SHOTS) await page.screenshot({ path: path.join(process.env.F10B_SHOTS, `${name}.png`) });
};

type Rgb = [number, number, number];
const BLUE: Rgb = [20, 40, 200];
const GREEN: Rgb = [10, 130, 50];
const RED: Rgb = [190, 20, 30];
const WHITE: Rgb = [255, 255, 255];

/** A button as a person draws it: a frame of one colour with words in it. */
const button = (key: string, name: string, y: number, rgb: Rgb): Node[] => [
  { ...layer("frame", key, [40, y, 160, 48], { rgb }), name },
  { ...layer("text", `${key}-label`, [24, 14, 112, 20], { inside: key, rgb: WHITE, ...words("Continue", 14) }), name: "Label" },
];
const NAMES = ["Button/Dark/Default", "Button/Dark/Hover", "Button/Light/Default"] as const;
const buttons = () => [...button("one", NAMES[0], 40, BLUE), ...button("two", NAMES[1], 110, GREEN), ...button("three", NAMES[2], 180, RED)];

const open = async (page: Page) => importFile(page, app.base, await pack(documentOf("Sets", [buttons(), []]) as Document));

interface StoredSet {
  id: string;
  name: string;
  axes: Array<{ name: string; values: string[] }>;
  members: Array<{ component_id: string; values: string[] }>;
}
interface StoredComponent {
  id: string;
  name: string;
  nodes: Array<{ id: string; name: string; kind: string; paint: unknown }>;
}
const setOf = (document: StoredDocument) => (document as unknown as { component_sets?: StoredSet[] }).component_sets?.[0];
const componentsOf = (document: StoredDocument) => document.components as unknown as StoredComponent[];
const copies = (document: StoredDocument) => nodesOf(document).filter((node) => node.kind === "instance");
const copy = async (page: Page, id: string, at: number) => copies((await storedJson(page, id)).document)[at]!;
/** The values of the variant a copy shows, and the words it has of its own for that variant's text. */
const stateOf = (document: StoredDocument, node: StoredNode) => {
  const set = setOf(document)!;
  const component = (node as unknown as { component_ref: string }).component_ref;
  const label = componentsOf(document).find((item) => item.id === component)!.nodes.find((item) => item.name === "Label")!.id;
  return { values: set.members.find((member) => member.component_id === component)!.values, words: (node.overrides as Record<string, unknown>)[`${label}.text.characters`] };
};

const fit = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+1");
};
/** The colour near the corner of a copy, beside its words. */
const shows = (page: Page, of: StoredNode, colour: Rgb, what: string) =>
  until(async () => (await coloursAt(page, [[of.geometry.x + 8, of.geometry.y + 8]]).catch(() => [[0, 0, 0]]))[0]!, (now) => close(now, colour, 8), what);
const toPage = async (page: Page, name: "Page 1" | "Page 2") => {
  await page.locator(".lh-page-tab", { hasText: name }).click();
  await page.waitForURL(new RegExp(`/design/page-${name.at(-1)}`));
  await page.locator('.lh-page-tab[aria-current="page"]', { hasText: name }).waitFor();
  await canvasOf(page).waitFor();
  await fit(page);
};
const layersTab = (page: Page) => page.getByRole("tab", { name: "Layers", exact: true }).click();
const library = async (page: Page) => {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption("components");
};
const card = (page: Page, name: string) => page.getByTestId("component-library-list").getByRole("button", { name: new RegExp(`^${name.replaceAll("/", "\\/")}\\b`) }).first();
// In a narrow window the closed side column keeps an inspector of its own, out of sight.
const controls = (page: Page) => page.getByTestId("instance-set-controls").filter({ visible: true });

/** Draws nothing new: makes a component of each button, from the menu of its layer. */
async function components(page: Page, id: string): Promise<void> {
  for (const [at, name] of NAMES.entries()) {
    await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) }).click({ button: "right" });
    await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
    await storedJsonWhen(page, id, (_, document) => componentsOf(document).length === at + 1, `the component of ${name}`);
  }
}

async function combine(page: Page, id: string): Promise<void> {
  await library(page);
  await page.getByTestId("combine-variants-open").click();
  const dialog = page.getByRole("dialog", { name: "Combine as variants" });
  for (const name of NAMES) await dialog.getByRole("checkbox", { name, exact: true }).check();
  await expect.poll(() => dialog.getByLabel("Name of the set").inputValue()).toBe("Button");
  await dialog.getByLabel("Name of property 1").fill("Theme");
  await dialog.getByLabel("Name of property 2").fill("State");
  expect(await dialog.getByLabel(`State of ${NAMES[1]}`).inputValue()).toBe("Hover");
  // The dialog stands outside the library, with the fields and the lists of the library.
  expect(await dialog.locator("input.lh-inspector-input, select").evaluateAll((fields) => [...new Set(fields.map((field) => field.getBoundingClientRect().height))])).toEqual([28]);
  expect(await dialog.locator("ul").evaluateAll((lists) => [...new Set(lists.map((list) => getComputedStyle(list).paddingLeft))])).toEqual(["0px"]);
  await shot(page, "1-combine");
  await dialog.getByTestId("combine-confirm").click();
  await storedJsonWhen(page, id, (_, document) => setOf(document) !== undefined, "the set");
}

const variantsOf = (document: StoredDocument) => componentsOf(document).slice(0, 3).map((component) => component.nodes.find((node) => node.name === "Label")!.paint);

describe("sets of variants, by hand", () => {
  it("makes three buttons one set with two properties, and a copy on two pages goes through it and keeps its words", T, () =>
    inContext(async (page) => {
      const id = await open(page);
      await components(page, id);
      const before = (await storedJson(page, id)).document;
      await combine(page, id);

      const made = (await storedJson(page, id)).document;
      expect(setOf(made)!.axes).toEqual([{ name: "Theme", values: ["Dark", "Light"] }, { name: "State", values: ["Default", "Hover"] }]);
      expect(made.components).toEqual(before.components);
      // Side by side, the states across and the themes down.
      const at = Object.fromEntries(nodesOf(made).filter((node) => !node.parent_id).map((node) => [node.name, [node.geometry.x, node.geometry.y]]));
      expect(at).toEqual({ [NAMES[0]]: [40, 40], [NAMES[1]]: [248, 40], [NAMES[2]]: [40, 136] });
      await layersTab(page);
      await fit(page);
      await page.locator('[data-variant-label="column"]').first().waitFor();
      expect(await page.locator("[data-variant-label]").allTextContents()).toEqual(["State: Default", "State: Hover", "Theme: Dark", "Theme: Light"]);
      await shot(page, "2-side-by-side");

      // A copy on each page, with words of its own.
      for (const name of ["Page 1", "Page 2"] as const) {
        await toPage(page, name);
        await library(page);
        await card(page, NAMES[0]).click();
        await page.getByRole("button", { name: "Insert on the canvas" }).click();
      }
      await storedJsonWhen(page, id, (_, document) => copies(document).length === 2, "two copies");
      for (const [index, name] of (["Page 1", "Page 2"] as const).entries()) {
        await toPage(page, name);
        await layersTab(page);
        await page.locator(`[data-node-id="${(await copy(page, id, index)).id}"]`).first().click();
        await controls(page).waitFor();
        await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^Label/ }).click();
        const own = page.locator('[data-testid="instance-inspector"] textarea[id$="-chars"], [data-testid="instance-inspector"] input[id$="-chars"]').filter({ visible: true });
        await own.fill(`Pay now ${index + 1}`);
        await own.press("Enter");
        await storedJsonWhen(page, id, (_, document) => Object.values(copies(document)[index]!.overrides as object).includes(`Pay now ${index + 1}`), "the words");

        const walk: Array<[string, string, string[], Rgb]> = [
          ["State", "Hover", ["Dark", "Hover"], GREEN],
          // Light with Hover does not exist: the variant that has Light stands in.
          ["Theme", "Light", ["Light", "Default"], RED],
          ["Theme", "Dark", ["Dark", "Default"], BLUE],
        ];
        for (const [property, value, values, colour] of walk) {
          await controls(page).getByLabel(property).selectOption(value);
          const document = await storedJsonWhen(page, id, (_, now) => JSON.stringify(stateOf(now, copies(now)[index]!).values) === JSON.stringify(values), `${property}: ${value}`);
          expect(stateOf(document, copies(document)[index]!)).toEqual({ values, words: `Pay now ${index + 1}` });
          await fit(page);
          await shows(page, copies(document)[index]!, colour, `${values.join(" / ")} is drawn on ${name}`);
          expect(await own.inputValue()).toBe(`Pay now ${index + 1}`);
        }
        await controls(page).getByLabel("State").selectOption("Hover");
        await storedJsonWhen(page, id, (_, now) => stateOf(now, copies(now)[index]!).values[1] === "Hover", "back to Hover");
        expect(await controls(page).getByLabel("Theme").locator("option").allTextContents()).toEqual(["Dark", "Light (shows Light / Default)"]);
        await shot(page, `3-instance-${name.replace(" ", "-")}`);
      }

      // A variant in use is listed before it goes, and Cancel leaves everything.
      await library(page);
      await card(page, NAMES[1]).click();
      const set = page.getByTestId("component-set");
      await set.getByRole("button", { name: "Delete variant" }).click();
      const asked = page.getByRole("dialog", { name: "Delete the variant Dark / Hover?" });
      await asked.getByTestId("set-affected-instances").getByRole("listitem").first().waitFor();
      expect(await asked.getByTestId("set-affected-instances").getByRole("listitem").count()).toBe(2);
      await shot(page, "4-delete-variant");
      const untouched = (await storedJson(page, id)).revision;
      await asked.getByRole("button", { name: "Cancel" }).click();
      expect((await settledJson(page, id)).revision).toBe(untouched);
      await set.getByRole("button", { name: "Delete variant" }).click();
      await asked.getByTestId("set-confirm").click();
      const after = await storedJsonWhen(page, id, (_, document) => setOf(document)!.members.length === 2, "the variant is gone");
      for (const [index, node] of copies(after).entries()) expect(stateOf(after, node)).toEqual({ values: ["Dark", "Default"], words: `Pay now ${index + 1}` });
      await page.reload();
      await canvasOf(page).waitFor();
      await toPage(page, "Page 1");
      await expect.poll(() => page.locator('[data-variant-label="column"]').allTextContents()).toEqual(["State: Default"]);
      expect(setOf((await storedJson(page, id)).document)!.members).toHaveLength(2);
    }));

  it.each([["and the variants follow in the same edit", false], ["and updates the variants together in one step when they are updated by hand", true]])("changes a layer in every variant at once, %s", T, (_, byHand) =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(prepared(byHand).document));
      await layersTab(page);
      const labels = ["one-label", "two-label", "three-label"];
      await page.locator(`[data-node-id="${labels[0]}"]`).first().click();
      const section = page.getByTestId("variant-layers");
      expect(await section.getByTestId("variant-layers-count").textContent()).toBe("Found in 3 of 3 variants");
      const first = variantsOf((await storedJson(page, id)).document);
      await section.getByRole("button", { name: "Select in all variants" }).click();
      await page.getByRole("textbox", { name: "Fill", exact: true }).fill("#ffd000");
      await page.keyboard.press("Enter");
      // The keys of a stored color stand in the order of the alphabet.
      const yellow = { solid: { a: 255, b: 0, g: 208, r: 255 } };
      const sources = (document: StoredDocument) => labels.map((label) => nodesOf(document).find((node) => node.id === label)!.paint);
      const changed = await storedJsonWhen(page, id, (_, document) => sources(document).every((paint) => JSON.stringify(paint) === JSON.stringify(yellow)), "every source");
      const before = byHand ? variantsOf(changed) : first;
      if (byHand) await section.getByTestId("variants-update").click();
      await storedJsonWhen(page, id, (_, document) => variantsOf(document).every((paint) => JSON.stringify(paint) === JSON.stringify(yellow)), "every variant");
      await shot(page, "5-all-variants");
      expect(await section.getByTestId("variants-update").textContent()).toBe("All variants are up to date");
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await storedJsonWhen(page, id, (_, document) => JSON.stringify(variantsOf(document)) === JSON.stringify(before), "one step back");
    }));
});

/** The set as the dialog makes it, with a copy of one variant on the first page. */
function prepared(byHand = false): { document: Document; copy: string } {
  const store = new DocumentStore({ document: documentOf("Sets", [buttons(), []]) as Document });
  const read = () => store.getDocument();
  const run = (operations: Operation[]) => {
    const applied = store.applyBatch({ expected_revision: read().manifest.revision, operations });
    if (!applied.ok) throw new Error(applied.error.message);
  };
  const pageId = read().manifest.pages[0]!.id.value;
  for (const [at, name] of NAMES.entries()) {
    const made = createComponentFromNodeCommand({ document: read(), pageId, sourceNodeId: ["one", "two", "three"][at]!, name });
    if (!made.ok) throw new Error(made.message);
    run(made.batch.operations);
  }
  const draft = proposeCombine(read().components, (position) => `Property ${position}`);
  // Two components outside any set, so that there is something left to combine.
  for (const [at, name] of ["Chip/Plain", "Chip/Loud"].entries()) {
    run([{ kind: "CreateComponent", component: { id: parseId(`chip-${at}`), name, root_node_id: parseId(`chip-${at}-root`), nodes: [layer("frame", `chip-${at}-root`, [0, 0, 80, 24], { rgb: BLUE })], overrides_whitelist: [] } }]);
  }
  run(combineOperations(read(), { ...draft, axes: ["Theme", "State"] }, true).operations);
  if (byHand) run(read().components.slice(0, 3).map((component) => ({ kind: "UpdateComponent", id: component.id, patch: { update_by_hand: true } })));
  const placed = createInstanceCommand({ document: read(), pageId, componentId: read().components[1]!.id.value });
  if (!placed.ok) throw new Error(placed.message);
  run(placed.batch.operations);
  const copy = read().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!;
  return { document: read(), copy: copy.id.value };
}

/** Short fields keep their label for a screen reader only; Firefox still measures the one point it has. */
const unreadLabels = (page: Page) =>
  page.locator(".lh-inspector-field[data-short] > label").evaluateAll((labels) =>
    labels.filter((label) => getComputedStyle(label).color === "rgba(0, 0, 0, 0)").map((label) => `[${label.textContent!.trim()}] 1.00 of `));

const VIEWS = [1440, 1100, 390].flatMap((width) => (["light", "dark"] as const).map((theme) => ({ width, theme })));

describe("the panels of sets of variants, at every width", () => {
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
        /** On a narrow window the panels are windows, opened from the bar. */
        const panel = (index: number) => page.locator(".lh-design-panel-controls button").nth(index).click();
        const check = async (state: string) => {
          await page.waitForTimeout(400);
          await shot(page, `${width}-${theme}-${state}`);
          const unread = await unreadLabels(page);
          const found = (await measurePage(page, { touch })).faults.filter((fault) => !(fault.kind === "contrast" && unread.some((label) => fault.what.includes(label))));
          faults.push(...found.map((fault) => `${state} ${fault.kind}: ${fault.what}`));
        };
        const start = async () => {
          await page.goto(url);
          await canvasOf(page).waitFor();
          const skip = page.getByRole("button", { name: "Skip tutorial" });
          if (await skip.isVisible().catch(() => false)) await skip.click();
        };

        await start();
        const openLibrary = async () => {
          if (!touch) return library(page);
          await panel(1);
          await page.getByTestId("library-section").selectOption("components");
        };
        await openLibrary();
        await page.getByTestId("combine-variants-open").click();
        const dialog = page.getByRole("dialog", { name: "Combine as variants" });
        for (const name of ["Chip/Plain", "Chip/Loud"]) await dialog.getByRole("checkbox", { name, exact: true }).check();
        await check("dialog");
        await page.keyboard.press("Escape");
        // In a narrow window Escape closes the library with the dialog.
        if (touch && !(await card(page, NAMES[1]).isVisible())) await openLibrary();
        await card(page, NAMES[1]).click();
        const set = page.getByTestId("component-set");
        await set.waitFor();
        await set.scrollIntoViewIfNeeded();
        await check("set");
        await set.getByTestId("set-add-variant").scrollIntoViewIfNeeded();
        await check("set-end");
        await set.getByRole("button", { name: "Delete variant" }).click();
        await page.getByRole("dialog", { name: "Delete the variant Dark / Hover?" }).waitFor();
        await check("delete");

        await start();
        if (touch) await panel(0);
        else await layersTab(page);
        // In a narrow window the closed side column keeps a list of its own, out of sight.
        await page.locator(`[data-node-id="${copy}"]`).filter({ visible: true }).first().click();
        if (touch) {
          await page.keyboard.press("Escape");
          await panel(2);
        }
        await controls(page).waitFor();
        await controls(page).scrollIntoViewIfNeeded();
        await check("instance");
        expect(faults).toEqual([]);
      },
      { viewport: { width: 1440, height: touch ? 780 : 900 }, colorScheme: theme, reducedMotion: "reduce", ...(touch ? { hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) } : {}) },
    );
  });
});
