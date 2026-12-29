/**
 * @vitest-environment node
 *
 * 0.3.7 part 3, "See them all", on the built app: the components view, the playground, and the
 * numbers for 500 components. With `F10D_SHOTS=<folder>` the screens of the walk are written there.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { measurePage } from "../test/pageConditions.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, select, startRealApp, storedWhen, until, withScreen, type RealApp } from "../test/realApp.ts";
import { buttonComponent } from "../canvas/dsUi.fixture.tsx";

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

/** Closes the first-start note and the storage notice, and lets the bottom message leave. */
const tidy = async (page: Page) => {
  await page.getByRole("button", { name: /Skip tutorial|Pomiń samouczek/ }).click({ timeout: 1500 }).catch(() => undefined);
  await page.getByTestId("storage-upgrade").locator(".lh-storage-notice-close").click({ timeout: 1500 }).catch(() => undefined);
  if (await page.locator('[data-testid="editor-notice"]').count()) {
    await page.locator('[data-testid="editor-notice"]').first().waitFor({ state: "detached", timeout: 8000 }).catch(() => undefined);
  }
};

const shot = async (page: Page, name: string) => {
  if (process.env.F10D_SHOTS) {
    await tidy(page);
    await page.screenshot({ path: path.join(process.env.F10D_SHOTS, `${name}.png`) });
  }
};

function component(key: string, name: string, rgb: [number, number, number], group?: string): Component {
  const root = layer("frame", `${key}-root`, [0, 0, 160, 48], { rgb });
  const text = layer("text", `${key}-label`, [16, 14, 128, 20], { inside: `${key}-root`, rgb: [255, 255, 255], ...words(name, 14) });
  root.children.push(text.id);
  return { id: parseId(key), name, root_node_id: root.id, nodes: [root, text] as Node[], overrides_whitelist: [], ...(group ? { group } : {}) };
}

/** A button with a real text label, a tone axis and a label property, drawn as the playground shows it. */
function playgroundButton(): Component {
  const root = layer("frame", "pgb-root", [0, 0, 160, 48], { rgb: [20, 40, 200] });
  const label = layer("text", "pgb-label", [16, 14, 128, 20], { inside: "pgb-root", rgb: [255, 255, 255], ...words("Continue", 14) });
  root.children.push(label.id);
  return {
    id: parseId("pgb"), name: "Playground button", group: "Actions", root_node_id: root.id, nodes: [root, label] as Node[],
    overrides_whitelist: ["paint"],
    variant_axes: [{ name: "tone", values: ["primary", "secondary"], default_value: "primary" }],
    variants: [{ combination: { tone: "primary" }, properties: {} }, { combination: { tone: "secondary" }, properties: {} }],
    properties: [{ name: "label", type: "text", default: "Continue", target: "pgb-label.text.characters" }],
  };
}

const badge = () => component("badge", "Badge", [20, 40, 200], "Overlays");
const star = () => component("star", "Star", [200, 120, 40], "Actions");
const card = (): Component => {
  const root = layer("frame", "card-root", [0, 0, 200, 120], { rgb: [250, 250, 250] });
  const inner = layer("instance", "card-badge", [16, 16, 160, 48], { inside: "card-root", component_ref: parseId("badge") });
  root.children.push(inner.id);
  return { id: parseId("card"), name: "Card", root_node_id: root.id, nodes: [root, inner] as Node[], overrides_whitelist: [], group: "Overlays" };
};

const open = async (page: Page, nodes: Node[], components: Component[]) => importFile(page, app.base, await pack(documentOf("See them all", [nodes], components)));
const use = (name: string, of: string, x: number, y: number) => layer("instance", name, [x, y, 160, 48], { component_ref: parseId(of) });
const plain = (name: string, x: number) => layer("frame", name, [x, 0, 160, 48], { rgb: [70, 70, 90] });

const library = async (page: Page) => {
  const tab = page.getByRole("tab", { name: "Library", exact: true });
  if (await tab.count()) await tab.click();
  else await page.getByRole("button", { name: /^(Biblioteka|Library)/ }).click({ force: true });
  await page.getByTestId("library-section").selectOption("components");
};

const openView = async (page: Page) => {
  await library(page);
  await page.getByTestId("see-all-components").click();
  await page.getByTestId("components-view").waitFor();
};

describe("see them all", () => {
  it("a member change carries values the new member knows, and keeps the rest for the way back", T, () =>
    inContext(async (page) => {
      const aRoot = layer("frame", "a-root", [0, 0, 160, 48], { rgb: [20, 40, 200] });
      const aTitle = layer("text", "a-title", [16, 14, 80, 20], { inside: "a-root", rgb: [255, 255, 255], ...words("Alpha", 14) });
      const aIcon = layer("instance", "a-icon", [120, 12, 32, 24], { inside: "a-root", component_ref: parseId("badge") });
      aRoot.children.push(aTitle.id, aIcon.id);
      const cardA: Component = {
        id: parseId("card-a"), name: "Card A", group: "Cards", root_node_id: aRoot.id, nodes: [aRoot, aTitle, aIcon] as Node[], overrides_whitelist: [],
        properties: [
          { id: "title", name: "Title", type: "text", default: "Alpha", targets: ["a-title.text.characters"] },
          { id: "icon", name: "Icon", type: "instance", default: "badge", targets: ["a-icon.component"] },
        ],
      };
      const bRoot = layer("frame", "b-root", [0, 0, 160, 48], { rgb: [200, 40, 20] });
      const bHeading = layer("text", "b-heading", [16, 14, 80, 20], { inside: "b-root", rgb: [255, 255, 255], ...words("Beta", 14) });
      bRoot.children.push(bHeading.id);
      const cardB: Component = {
        id: parseId("card-b"), name: "Card B", group: "Cards", root_node_id: bRoot.id, nodes: [bRoot, bHeading] as Node[], overrides_whitelist: [],
        properties: [{ id: "heading", name: "Heading", type: "text", default: "Beta", targets: ["b-heading.text.characters"] }],
      };
      const doc = {
        ...documentOf("Carried values", [[]], [cardA, cardB, component("badge", "Badge", [20, 40, 200], "Overlays"), component("star", "Star", [200, 120, 20], "Actions")]),
        component_sets: [
          {
            id: parseId("set-card"), name: "Card",
            axes: [{ name: "size", values: ["a", "b"] }],
            members: [
              { component_id: parseId("card-a"), values: ["a"] },
              { component_id: parseId("card-b"), values: ["b"] },
            ],
          },
        ],
      };
      const id = await importFile(page, app.base, await pack(doc));
      await openView(page);
      await page.getByTestId("component-card-card-a").click();
      await page.getByTestId("component-playground").waitFor();
      await page.locator('[data-testid="component-playground"] input#playground-title').fill("Custom");
      await page.keyboard.press("Enter");
      await page.locator('[data-testid="component-playground"] select#playground-icon').selectOption("star");
      // To the other member: the insert must not be refused by the values it does not know.
      await page.getByTestId("playground-set-axis-size").locator("select").selectOption("b");
      await page.getByText("Shows Card B.").waitFor({ timeout: 5_000 });
      await page.getByTestId("playground-insert").click();
      await storedWhen(page, id, (nodes) => nodes.some((node) => node.kind === "instance" && (node.component_ref as { value?: string } | undefined)?.value === "card-b"), "Card B inserts after the member change");
      // Back to A: what was changed there is still there.
      await page.getByTestId("playground-set-axis-size").locator("select").selectOption("a");
      await page.getByText("Shows Card A.").waitFor({ timeout: 5_000 });
      expect(await page.locator('[data-testid="component-playground"] input#playground-title').inputValue()).toBe("Custom");
      expect(await page.locator('[data-testid="component-playground"] select#playground-icon').inputValue()).toBe("star");
    }));

  it("a set with holes: the selects, the hint, the picture and the insert name one member", T, () =>
    inContext(async (page) => {
      const tile = (key: string, name: string, width: number, rgb: [number, number, number]): Component => {
        const root = layer("frame", `${key}-root`, [0, 0, width, 48], { rgb });
        return { id: parseId(key), name, group: "Tiles", root_node_id: root.id, nodes: [root], overrides_whitelist: [] };
      };
      const members = [
        tile("tile-spo", "Small primary on", 80, [20, 40, 200]),
        tile("tile-sso", "Small secondary off", 80, [200, 40, 20]),
        tile("tile-lpo", "Large primary off", 160, [20, 200, 40]),
        tile("tile-lso", "Large secondary on", 160, [200, 200, 20]),
      ];
      const doc = {
        ...documentOf("Set with holes", [[]], members),
        component_sets: [
          {
            id: parseId("set-tile"), name: "Tile",
            axes: [
              { name: "size", values: ["small", "large"] },
              { name: "tone", values: ["primary", "secondary"] },
              { name: "state", values: ["on", "off"] },
            ],
            members: [
              { component_id: parseId("tile-spo"), values: ["small", "primary", "on"] },
              { component_id: parseId("tile-sso"), values: ["small", "secondary", "off"] },
              { component_id: parseId("tile-lpo"), values: ["large", "primary", "off"] },
              { component_id: parseId("tile-lso"), values: ["large", "secondary", "on"] },
            ],
          },
        ],
      };
      const id = await importFile(page, app.base, await pack(doc));
      await openView(page);
      await page.getByTestId("component-card-tile-spo").click();
      await page.getByTestId("component-playground").waitFor();
      const shown = async (name: string, values: Record<string, string>) => {
        await page.getByText(`Shows ${name}.`).waitFor({ timeout: 5_000 });
        for (const [axis, value] of Object.entries(values)) {
          expect(await page.getByTestId(`playground-set-axis-${axis}`).locator("select").inputValue()).toBe(value);
        }
      };
      await shown("Small primary on", { size: "small", tone: "primary", state: "on" });
      await page.getByTestId("playground-set-axis-tone").locator("select").selectOption("secondary");
      await shown("Small secondary off", { size: "small", tone: "secondary", state: "off" });
      await page.getByTestId("playground-set-axis-size").locator("select").selectOption("large");
      await shown("Large secondary on", { size: "large", tone: "secondary", state: "on" });
      await shot(page, "20-set-holes");
      await page.getByTestId("playground-set-axis-state").locator("select").selectOption("off");
      await shown("Large primary off", { size: "large", tone: "primary", state: "off" });
      await page.getByTestId("playground-insert").click();
      await storedWhen(page, id, (nodes) => nodes.some((node) => node.kind === "instance" && (node.component_ref as { value?: string } | undefined)?.value === "tile-lpo"), "the inserted instance names the member shown");
    }));

  it("shows the view and the playground, and a search with no result", T, () =>
    inContext(async (page) => {
      const id = await open(page, [use("First", "badge", 0, 80), use("Second", "badge", 0, 160)], [badge(), star(), card(), playgroundButton()]);
      await openView(page);
      await page.getByTestId("component-card-badge").waitFor();
      await shot(page, "8-view");

      // A search with no result says so in words.
      await page.getByTestId("components-view").getByRole("searchbox").fill("zzz-no-match");
      await page.getByText("No component matches “zzz-no-match”.").waitFor();
      await shot(page, "9-view-no-result");
      await page.getByTestId("components-view").getByRole("searchbox").fill("");

      // The playground draws the chosen variant and property values.
      await page.getByTestId("component-card-pgb").click();
      await page.getByTestId("component-playground").waitFor();
      await page.getByTestId("playground-axis-tone").locator("select").selectOption("secondary");
      await page.locator('[data-testid="playground-picture"] img').first().waitFor({ timeout: 10_000 });
      const before = await page.locator('[data-testid="playground-picture"] img').getAttribute("src");
      await page.getByLabel(/^label\b/i).fill("Save");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        (previous) => {
          const img = document.querySelector('[data-testid="playground-picture"] img');
          return !!img && img.getAttribute("src") !== previous;
        },
        before,
        { timeout: 10_000 },
      );
      await shot(page, "10-playground");

      // Long text on a chosen text: reset first, so the long label, not the chosen value, is drawn.
      await page.getByTestId("playground-reset").click();
      const wide = () => page.locator('[data-testid="playground-picture"] img').getAttribute("src").catch(() => null);
      const short = await wide();
      await page.getByTestId("playground-long").check();
      // The label is a text property, and nothing else of this button may be changed.
      await until(wide, (now) => now !== null && now !== short, "the picture with the long text");
      expect(await page.getByText("No long text for this component.").count()).toBe(0);
      await shot(page, "11-playground-long");

      // Dark and long together: two choices, both stay as picked.
      await page.getByTestId("playground-theme-dark").click();
      expect(await page.getByTestId("playground-theme-dark").getAttribute("aria-pressed")).toBe("true");
      expect(await page.getByTestId("playground-long").isChecked()).toBe(true);
      await page.waitForTimeout(400);
      await shot(page, "11-playground-long-dark");

      // Inserting from the playground says so in words and the view stays open.
      await page.getByTestId("playground-insert").click();
      await expect.poll(async () => (await page.getByTestId("editor-notice").first().textContent().catch(() => null)) ?? "").toContain("Inserted Playground button.");
      await page.getByTestId("components-view").waitFor();
      // Shot before tidy: the notice is the point of this picture.
      if (process.env.F10D_SHOTS) await page.screenshot({ path: path.join(process.env.F10D_SHOTS, "16-insert-notice.png") });
      await tidy(page);
      expect((await measurePage(page)).faults.filter((fault) => /lh-components-view|lh-components-view-card|lh-playground/.test(fault.what))).toEqual([]);
      void id;
    }));

  it("goes to the source on the page that is open, and on another one", T, () =>
    inContext(async (page) => {
      const starRoot = layer("frame", "src-star-root", [400, 0, 160, 48], { rgb: [200, 120, 40] });
      const badgeRoot = layer("frame", "src-badge-root", [0, 0, 160, 48], { rgb: [20, 40, 200] });
      await importFile(page, app.base, await pack(documentOf("Two sources", [[plain("Plain", 0), starRoot], [badgeRoot]], [badge(), star()])));
      await select(page, "Plain");
      const chosen = () => page.locator('[role="treeitem"][aria-selected="true"]').allInnerTexts();
      const goTo = async (id: string, name: string) => {
        await openView(page);
        // The frame of the search shows the focus, not a second box inside it.
        const search = page.getByTestId("view-search");
        await until(() => search.evaluate((element) => document.activeElement === element), (focused) => focused, "the search focused");
        expect(await search.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
        await page.getByTestId(`component-card-${id}`).click();
        await page.getByTestId("components-view-source").click();
        await page.getByTestId("components-view").waitFor({ state: "detached" });
        await page.getByRole("tab", { name: "Layers", exact: true }).click();
        await until(chosen, (names) => names.length === 1 && names[0]!.includes(name), `the source ${name} chosen`);
      };
      await goTo("star", "src-star-root");
      await shot(page, "17-source-same-page");
      await goTo("badge", "src-badge-root");
      await goTo("badge", "src-badge-root");
    }));

  it("a message stands above the tools, also while the strip about storage is there", T, () =>
    inContext(async (page) => {
      await open(page, [plain("Plain", 0)], [badge()]);
      const strip = page.locator(".lh-notice-dock > *").first();
      await strip.waitFor();
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+I");
      await page.getByRole("dialog", { name: "Insert component" }).waitFor();
      await page.keyboard.press("Enter");
      const message = (await page.locator(".lh-toast").first().boundingBox())!;
      const tools = (await page.getByRole("button", { name: /^Rectangle/ }).first().boundingBox())!;
      expect((await strip.boundingBox())!.height).toBeGreaterThan(20);
      expect(message.y + message.height).toBeLessThanOrEqual(tools.y);
      if (process.env.F10D_SHOTS) await page.screenshot({ path: path.join(process.env.F10D_SHOTS, "23-message-over-strip.png") });
    }));

  it("the trial has targets for a finger on a phone", T, () =>
    inContext(
      async (page) => {
        await open(page, [use("First", "badge", 0, 80)], [badge(), playgroundButton()]);
        await page.setViewportSize({ width: 390, height: 844 });
        await openView(page);
        await page.getByTestId("component-card-pgb").click();
        await page.getByTestId("component-playground").scrollIntoViewIfNeeded();
        for (const target of [page.getByTestId("playground-theme-light"), page.getByTestId("playground-theme-dark"), page.locator(".lh-components-view-search")]) {
          const box = (await target.boundingBox())!;
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
        }
        await shot(page, "18-trial-touch");
      },
      { viewport: { width: 1440, height: 780 }, hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) },
    ));

  it("shows the view in Polish in the dark at 800, and a component without a picture", T, () =>
    inContext(async (page) => {
      // Import first, in English: the archive input is labelled in the interface language.
      const brokenRoot = layer("frame", "broken-root", [0, 0, 2000, 120], { rgb: [200, 40, 40] });
      const broken: Component = { id: parseId("broken"), name: "Broken", root_node_id: brokenRoot.id, nodes: [brokenRoot], overrides_whitelist: [] };
      await open(page, [use("First", "badge", 0, 80)], [badge(), star(), broken]);
      await page.evaluate(() => {
        window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "dark", density: "comfortable" }));
        window.localStorage.setItem("layouthero:locale-v1", "pl");
      });
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 800, height: 1000 });
      await openView(page);
      await page.getByTestId("component-card-badge").waitFor();
      await shot(page, "12-view-dark-pl");

      // A component that cannot be drawn says so in words in the playground.
      await page.getByTestId("component-card-broken").click();
      await page.getByTestId("component-playground").waitFor();
      await page.getByText("Ten komponent nie da się tu narysować.").waitFor({ timeout: 10_000 });
      await shot(page, "13-no-picture-pl");
      expect((await measurePage(page)).faults.filter((fault) => /lh-components-view|lh-components-view-card|lh-playground/.test(fault.what))).toEqual([]);
    }));

  it("shows the view at 390 in Polish", T, () =>
    inContext(async (page) => {
      await open(page, [use("First", "badge", 0, 80)], [badge(), star(), card()]);
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await openView(page);
      await page.getByTestId("component-card-badge").waitFor();
      await shot(page, "14-view-phone-pl");
      // A choice brings the details into view, and the cards above them keep their height.
      const cardHeight = async () => (await page.getByTestId("component-card-card").boundingBox())!.height;
      await page.getByTestId("component-card-card").locator("img").waitFor();
      const before = await cardHeight();
      const view = (await page.getByTestId("components-view").boundingBox())!;
      await page.getByTestId("component-card-badge").click();
      const box = (id: string) => page.getByTestId(id).boundingBox().then((found) => found!);
      const details = await until(() => box("components-view-details"), (at) => at.y >= view.y && at.y < view.y + view.height / 2, `the details in the view at ${view.y}`);
      expect(await box("components-view")).toEqual(view);
      expect(details.height).toBeGreaterThan(200);
      const list = page.locator(".lh-components-view-grid");
      expect(await list.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
      expect(await cardHeight()).toBe(before);
      await page.getByTestId("component-playground").scrollIntoViewIfNeeded();
      await shot(page, "14-view-phone-details-pl");
      expect((await measurePage(page)).faults.filter((fault) => /lh-components-view|lh-components-view-card|lh-playground/.test(fault.what))).toEqual([]);
    }));

  it("refuses to delete a component a property names, in the new words", T, () =>
    inContext(async (page) => {
      // A component whose property default names the badge: the refusal names the property.
      const holder: Component = {
        ...buttonComponent(),
        id: parseId("holder"),
        name: "Holder",
        properties: [{ id: "icon", name: "Icon", type: "instance", default: "badge", targets: [] }],
      };
      const id = await open(page, [use("First", "badge", 0, 80)], [badge(), holder]);
      await tidy(page);
      await library(page);
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Badge\b/ }).first().click();
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Delete Badge?" });
      await dialog.waitFor();
      expect(await dialog.getByRole("alert").innerText()).toContain("Holder");
      await shot(page, "15-refused-property");
      void id;
    }));

  it("shows a set member and a property with two targets", T, () =>
    inContext(async (page) => {
      const smallRoot = layer("frame", "size-small-root", [0, 0, 80, 32], { rgb: [20, 40, 200] });
      const small: Component = { id: parseId("size-small"), name: "Size small", group: "Sizes", root_node_id: smallRoot.id, nodes: [smallRoot], overrides_whitelist: [] };
      const largeRoot = layer("frame", "size-large-root", [0, 0, 160, 48], { rgb: [20, 40, 200] });
      const large: Component = { id: parseId("size-large"), name: "Size large", group: "Sizes", root_node_id: largeRoot.id, nodes: [largeRoot], overrides_whitelist: [] };
      const capRoot = layer("frame", "cap-root", [0, 0, 200, 48], { rgb: [70, 70, 90] });
      const capA = layer("text", "cap-a", [16, 14, 80, 20], { inside: "cap-root", rgb: [255, 255, 255], ...words("One", 14) });
      const capB = layer("text", "cap-b", [104, 14, 80, 20], { inside: "cap-root", rgb: [255, 255, 255], ...words("Two", 14) });
      capRoot.children.push(capA.id, capB.id);
      const caption: Component = {
        id: parseId("caption"), name: "Caption", group: "Overlays", root_node_id: capRoot.id, nodes: [capRoot, capA, capB] as Node[], overrides_whitelist: [],
        properties: [{ id: "caption", name: "Caption", type: "text", default: "Hi", targets: ["cap-a.text.characters", "cap-b.text.characters"] }],
      };
      const withSets = {
        ...documentOf("Sets and two targets", [[]], [small, large, caption]),
        component_sets: [
          {
            id: parseId("set-size"), name: "Size", axes: [{ name: "size", values: ["small", "large"] }],
            members: [
              { component_id: parseId("size-small"), values: ["small"] },
              { component_id: parseId("size-large"), values: ["large"] },
            ],
          },
        ],
      };
      await importFile(page, app.base, await pack(withSets));
      await openView(page);

      // A property with two targets: the value is written to both texts of the picture.
      await page.getByTestId("component-card-caption").click();
      await page.getByTestId("component-playground").waitFor();
      await page.locator('[data-testid="component-playground"] input#playground-caption').fill("Same");
      await page.keyboard.press("Enter");
      await page.locator('[data-testid="playground-picture"] img').first().waitFor({ timeout: 10_000 });
      await shot(page, "17-two-targets");

      // A component of a set: one control per axis, and the member it leads to is named.
      await page.getByTestId("component-card-size-small").click();
      await page.getByTestId("component-playground").waitFor();
      const before = await page.locator('[data-testid="playground-picture"] img').getAttribute("src");
      await page.getByTestId("playground-set-axis-size").locator("select").selectOption("large");
      await page.getByText("Shows Size large.").waitFor({ timeout: 5_000 });
      await page.waitForFunction(
        (previous) => {
          const img = document.querySelector('[data-testid="playground-picture"] img');
          return !!img && img.getAttribute("src") !== previous;
        },
        before,
        { timeout: 10_000 },
      );
      await shot(page, "18-set");
      expect((await measurePage(page)).faults.filter((fault) => /lh-components-view|lh-components-view-card|lh-playground/.test(fault.what))).toEqual([]);
    }));

  it("refuses to delete a component named by twenty properties, six lines and the rest counted", T, () =>
    inContext(async (page) => {
      const victimRoot = layer("frame", "victim-root", [0, 0, 80, 32], { rgb: [200, 40, 40] });
      const victim: Component = { id: parseId("victim"), name: "Victim", root_node_id: victimRoot.id, nodes: [victimRoot], overrides_whitelist: [] };
      const holders: Component[] = Array.from({ length: 20 }, (_, index) => {
        const root = layer("frame", `holder-${index}-root`, [0, 0, 80, 32], { rgb: [70, 70, 90] });
        return {
          id: parseId(`holder-${index}`), name: `Holder ${index}`, root_node_id: root.id, nodes: [root], overrides_whitelist: [],
          properties: [{ id: "icon", name: "Icon", type: "instance", default: "victim", targets: [] }],
        };
      });
      await open(page, [plain("Plain", 0)], [victim, ...holders]);
      await tidy(page);
      await library(page);
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Victim\b/ }).first().click();
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Delete Victim?" });
      await dialog.waitFor();
      const alertText = await dialog.getByRole("alert").innerText();
      expect(alertText).toContain("Victim is the default of these properties. Choose another default there first:");
      expect(alertText).toContain("and 14 other places");
      expect(await dialog.getByRole("listitem").count()).toBe(6);
      await shot(page, "19-refused-20");
    }));

  it("shows the set with holes in Polish dark and on a phone", T, async () => {
    const tile = (key: string, name: string, width: number, rgb: [number, number, number]): Component => {
      const root = layer("frame", `${key}-root`, [0, 0, width, 48], { rgb });
      return { id: parseId(key), name, group: "Tiles", root_node_id: root.id, nodes: [root], overrides_whitelist: [] };
    };
    const doc = () => ({
      ...documentOf("Set with holes", [[plain("Plain", 0)]], [
        tile("tile-spo", "Small primary on", 80, [20, 40, 200]),
        tile("tile-sso", "Small secondary off", 80, [200, 40, 20]),
        tile("tile-lpo", "Large primary off", 160, [20, 200, 40]),
        tile("tile-lso", "Large secondary on", 160, [200, 200, 20]),
      ]),
      component_sets: [
        {
          id: parseId("set-tile"), name: "Tile",
          axes: [
            { name: "size", values: ["small", "large"] },
            { name: "tone", values: ["primary", "secondary"] },
            { name: "state", values: ["on", "off"] },
          ],
          members: [
            { component_id: parseId("tile-spo"), values: ["small", "primary", "on"] },
            { component_id: parseId("tile-sso"), values: ["small", "secondary", "off"] },
            { component_id: parseId("tile-lpo"), values: ["large", "primary", "off"] },
            { component_id: parseId("tile-lso"), values: ["large", "secondary", "on"] },
          ],
        },
      ],
    });
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(doc()));
      await page.evaluate(() => {
        window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "dark", density: "comfortable" }));
        window.localStorage.setItem("layouthero:locale-v1", "pl");
      });
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 800, height: 1000 });
      await openView(page);
      await page.getByTestId("component-card-tile-spo").click();
      await page.getByTestId("playground-set-axis-tone").locator("select").selectOption("secondary");
      await page.getByText("Pokaże Small secondary off.").waitFor({ timeout: 5_000 });
      await shot(page, "20-set-holes-dark-pl");
    });
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(doc()));
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await openView(page);
      await page.getByTestId("component-card-tile-spo").click();
      await page.getByTestId("playground-set-axis-tone").locator("select").selectOption("secondary");
      await page.getByText("Pokaże Small secondary off.").waitFor({ timeout: 5_000 });
      await shot(page, "20-set-holes-phone-pl");
    });
  });

  it("shows a slot in words, in English light, Polish dark and on a phone", T, async () => {
    const slotCard = (): Component => {
      const root = layer("frame", "slot-root", [0, 0, 160, 48], { rgb: [20, 40, 200] });
      return {
        id: parseId("slot-card"), name: "Slot card", group: "Cards", root_node_id: root.id, nodes: [root], overrides_whitelist: [],
        slots: [{
          name: "content", id: "content-slot", node_id: root.id, allowed_kinds: ["instance", "text"],
          description: "Anything the card shows", preferred: [parseId("badge")],
        }],
      };
    };
    const walk = async (page: Page, name: string) => {
      await openView(page);
      await page.getByTestId("component-card-slot-card").click();
      await page.getByTestId("component-playground").waitFor();
      await page.getByText(/Anything the card shows/).waitFor({ timeout: 5_000 });
      expect(await page.locator('[data-testid^="playground-slot-"]').count()).toBe(0);
      await shot(page, name);
    };
    await inContext(async (page) => {
      await open(page, [plain("Plain", 0)], [slotCard(), badge()]);
      await walk(page, "21-slot-words");
    });
    await inContext(async (page) => {
      await open(page, [plain("Plain", 0)], [slotCard(), badge()]);
      await page.evaluate(() => {
        window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "dark", density: "comfortable" }));
        window.localStorage.setItem("layouthero:locale-v1", "pl");
      });
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 800, height: 1000 });
      await walk(page, "21-slot-words-dark-pl");
    });
    await inContext(async (page) => {
      await open(page, [plain("Plain", 0)], [slotCard(), badge()]);
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await walk(page, "21-slot-words-phone-pl");
    });
  });

  it("refuses a deletion in Polish dark and on a phone, grouped by kind", T, async () => {
    const walk = async (page: Page, name: string, dark: boolean) => {
      const victimRoot = layer("frame", "victim-root", [0, 0, 80, 32], { rgb: [200, 40, 40] });
      const victim: Component = { id: parseId("victim"), name: "Victim", root_node_id: victimRoot.id, nodes: [victimRoot], overrides_whitelist: [] };
      const holders: Component[] = Array.from({ length: 3 }, (_, index) => {
        const root = layer("frame", `holder-${index}-root`, [0, 0, 80, 32], { rgb: [70, 70, 90] });
        return {
          id: parseId(`holder-${index}`), name: `Holder ${index}`, root_node_id: root.id, nodes: [root], overrides_whitelist: [],
          properties: [{ id: "icon", name: "Icon", type: "instance", default: "victim", targets: [] }],
        };
      });
      await open(page, [plain("Plain", 0)], [victim, ...holders]);
      await page.evaluate((isDark) => {
        window.localStorage.setItem("layouthero:locale-v1", "pl");
        if (isDark) window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "dark", density: "comfortable" }));
      }, dark);
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.setViewportSize({ width: dark ? 800 : 390, height: dark ? 1000 : 844 });
      await tidy(page);
      await library(page);
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Victim\b/ }).first().click();
      await page.getByTestId("delete-component").click();
      const dialog = page.getByRole("dialog", { name: "Usunąć Victim?" });
      await dialog.waitFor();
      await dialog.getByRole("alert").getByText("Icon komponentu Holder 0").waitFor({ timeout: 5_000 });
      await shot(page, name);
    };
    await inContext((page) => walk(page, "22-refused-grouped-dark-pl", true));
    await inContext((page) => walk(page, "22-refused-grouped-phone-pl", false));
  });

  it("measures 500 components: view, search letter, insert list", T, () =>
    inContext(async (page) => {
      const many = Array.from({ length: 500 }, (_, index) => component(`c${index}`, `Component ${index}`, [20 + (index % 200), 40, 200], index % 2 ? "Actions" : "Overlays"));
      await open(page, [plain("Plain", 0)], many);
      await tidy(page);
      // The palette, not the library: with 500 components the library is busy drawing pictures.
      // The opening is measured in the page: the command is chosen here, and a MutationObserver
      // sees the first card as soon as the view commits it.
      // Each time is the first after the page came, taken three times: one slow moment of a shared machine decides nothing.
      const views: number[] = [];
      const searches: number[] = [];
      const inserts: number[] = [];
      for (let round = 0; round < 3; round += 1) {
        if (round > 0) {
          await page.reload();
          await canvasOf(page).waitFor();
          await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
        }
        await canvasOf(page).focus();
        await page.keyboard.press("ControlOrMeta+K");
        await page.getByRole("dialog", { name: /Command|Palette|Polecenia/ }).first().waitFor({ timeout: 10_000 }).catch(() => undefined);
        await page.keyboard.type("See all components");
        views.push(await page.evaluate(async () => {
          const started = performance.now();
          const done = new Promise<number>((resolve) => {
            const observer = new MutationObserver(() => {
              if (document.querySelector('[data-testid="component-card-c0"]')) {
                observer.disconnect();
                resolve(Math.round(performance.now() - started));
              }
            });
            observer.observe(document.body, { childList: true, subtree: true });
          });
          const target = [...document.querySelectorAll('[role="option"], [role="button"], button')].find((item) => item.textContent?.trim() === "See all components");
          if (target) (target as HTMLElement).click();
          else document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          return Promise.race([done, new Promise<number>((resolve) => setTimeout(() => resolve(-1), 5_000))]);
        }));
        await page.getByTestId("component-card-c0").waitFor();

        // A letter in the search under 50 ms.
        // Measured in the page: a MutationObserver sees the filtered grid as soon as React
        // commits it, without Playwright round trips around the keystroke.
        searches.push(await page.evaluate(async () => {
          const input = document.querySelector('[data-testid="components-view"] input[type="search"]') as HTMLInputElement;
          input.focus();
          const started = performance.now();
          const done = new Promise<number>((resolve) => {
            const observer = new MutationObserver(() => {
              if (document.querySelectorAll('[data-testid^="component-card-"]').length < 500) {
                observer.disconnect();
                resolve(Math.round(performance.now() - started));
              }
            });
            observer.observe(document.body, { childList: true, subtree: true });
          });
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
          setter.call(input, "4");
          input.dispatchEvent(new Event("input", { bubbles: true }));
          return Promise.race([done, new Promise<number>((resolve) => setTimeout(() => resolve(-1), 5_000))]);
        }));

        // The insert list opens under 100 ms. Measured in the page, like the search: the key
        // is dispatched here and a MutationObserver sees the dialog as soon as it is committed.
        await page.keyboard.press("Escape");
        await page.getByTestId("components-view").waitFor({ state: "detached", timeout: 5_000 });
        await select(page, "Plain");
        const [insertMs, firstRows] = await page.evaluate(async () => {
          const canvas = document.querySelector('[role="application"][aria-label="Design canvas"]') as HTMLElement;
          canvas.focus();
          const started = performance.now();
          const done = new Promise<[number, number]>((resolve) => {
            const observer = new MutationObserver(() => {
              if ([...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.getAttribute("aria-label")?.includes("Insert") || dialog.textContent?.includes("Insert component"))) {
                observer.disconnect();
                resolve([Math.round(performance.now() - started), document.querySelectorAll('[role="dialog"] [role="option"]').length]);
              }
            });
            observer.observe(document.body, { childList: true, subtree: true });
          });
          canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "I", shiftKey: true, bubbles: true }));
          return Promise.race([done, new Promise<[number, number]>((resolve) => setTimeout(() => resolve([-1, 0]), 5_000))]);
        });
        const dialog = page.getByRole("dialog", { name: "Insert component" });
        await dialog.waitFor();
        // The first rows come with the dialog, the rest right after it.
        expect(firstRows).toBeLessThanOrEqual(60);
        await dialog.getByRole("option").nth(499).waitFor({ state: "attached" });
        inserts.push(insertMs);
      }
      const middle = (times: number[]) => [...times].sort((a, b) => a - b)[1]!;
      const [viewMs, searchMs, insertMs] = [middle(views), middle(searches), middle(inserts)];

      const numbers = { viewMs, views, searchMs, searches, insertMs, inserts, components: 500, engine: app.engine };
      console.log("MEASUREMENTS-500", JSON.stringify(numbers));
      if (process.env.F10D_SHOTS) {
        fs.writeFileSync(path.join(process.env.F10D_SHOTS, "measurements-500.json"), JSON.stringify(numbers, null, 2));
      }
      // -1 says that nothing came within five seconds.
      for (const ms of [...views, ...searches, ...inserts]) expect(ms).toBeGreaterThanOrEqual(0);
      expect(viewMs).toBeLessThan(200);
      expect(searchMs).toBeLessThan(50);
      expect(insertMs).toBeLessThan(100);
    }));
});
