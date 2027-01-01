/**
 * @vitest-environment node
 *
 * V5-F11: six screens with the same card in the built app. A title is chosen, its counterparts with Shift+M, and all
 * six get new words at once. Then "Show only selection", the list by kind, both menus and a phone. The judge is the
 * stored document. `LH_SHOTS=<folder>` keeps pictures of the states; `V5F11_SPEED=1` also times the commands in a
 * page of 10,000 layers.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { FORMAT_VERSION, parseId, type Document, type Node, type NodeKind } from "@layouthero/core";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, layerNames, nodesOf, pack, pointAt, saved, select, settledJson, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

const SCREENS = [1, 2, 3, 4, 5, 6];

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function node(id: string, kind: NodeKind, name: string, parent: string | null, geometry: [number, number, number, number], extra: Partial<Node> = {}): Node {
  const [x, y, width, height] = geometry;
  return {
    id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: 230, g: 232, b: 240, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

/** Six screens, each with a card that holds a title, a price and a picture. Each title and price has its own words. */
function design(locked?: number): Document {
  const dark = { kind: "solid" as const, r: 20, g: 20, b: 30, a: 255 };
  const words = (characters: string, size: number) => ({ paint: dark, text: { characters, font_id: "inter-regular-4.0", font_size: size } });
  const nodes = SCREENS.flatMap((n) => [
    node(`screen-${n}`, "frame", `Screen ${n}`, null, [((n - 1) % 3) * 280, Math.floor((n - 1) / 3) * 320, 260, 300], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } }),
    node(`card-${n}`, "frame", "Card", `screen-${n}`, [20, 20, 220, 260]),
    node(`title-${n}`, "text", "Title", `card-${n}`, [12, 12, 196, 32], { ...words(`Title ${n}`, 24), ...(n === locked ? { locked: true } : {}) }),
    node(`price-${n}`, "text", "Price", `card-${n}`, [12, 56, 196, 24], words(`${n}0 zł`, 16)),
    node(`picture-${n}`, "rect", "Picture", `card-${n}`, [12, 96, 196, 150]),
  ]);
  for (const item of nodes) item.children = nodes.filter((other) => other.parent_id?.value === item.id.value).map((other) => other.id);
  const iso = "2026-12-26T00:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-v5f11"), project_id: parseId("proj-v5f11"), title: "Six screens",
      created_at: iso, updated_at: iso, active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: SCREENS.map((n) => parseId(`screen-${n}`)) }],
    },
    tokens: [],
    components: [],
  };
}

async function open(locked?: number, options: BrowserContextOptions = {}, document: Document = design(locked)): Promise<{ page: Page; projectId: string; errors: string[] }> {
  const page = await (await app.context(options)).newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    if (!cutOffByNextPage(app.engine, app.base, error.message)) errors.push(error.message);
  });
  const projectId = await importFile(page, app.base, await pack(document));
  return { page, projectId, errors };
}

const chosenIds = async (page: Page): Promise<string[]> => ((await page.locator("[data-selection-ids]").getAttribute("data-selection-ids")) ?? "").split(" ").sort();
const titles = (nodes: StoredNode[]) => SCREENS.map((n) => (nodes.find((item) => item.id === `title-${n}`)!.text as { characters: string }).characters);
/** Every layer but the titles, and of the titles everything but their words. */
const rest = (nodes: StoredNode[]) => nodes.map((item) => (item.name === "Title" ? { ...item, text: { ...(item.text as object), characters: "" } } : item));

/** Chooses the title of the first row that has one, then its counterparts, and says how long that took to show. */
async function chooseAllTitles(page: Page): Promise<number> {
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Title,/ }).first().click();
  const before = Date.now();
  await page.keyboard.press("Shift+M");
  await page.locator('[data-selection-note="true"]').waitFor();
  return Date.now() - before;
}

async function type(page: Page, words: string): Promise<void> {
  const field = page.getByRole("textbox", { name: "Text content" });
  await field.fill(words);
  await field.press("Enter");
}

describe("V5-F11 in the built app", () => {
  it("changes the titles of six screens at once, leaves all else as it was, and one undo brings it back", async () => {
    const { page, projectId, errors } = await open();
    try {
      const start = nodesOf((await storedJson(page, projectId)).document);
      const took = await chooseAllTitles(page);
      console.log(`V5-F11 ${app.engine}: Shift+M to the note ${took} ms`);
      expect(await chosenIds(page)).toEqual(SCREENS.map((n) => `title-${n}`));
      expect(await page.locator('[data-selection-note="true"]').textContent()).toBe("Matching layers: 6 of 6 screens.");
      expect(await page.getByRole("textbox", { name: "Text content" }).getAttribute("placeholder")).toBe("Mixed");

      await type(page, "Summer sale");
      const changed = nodesOf(await storedJsonWhen(page, projectId, (nodes) => titles(nodes).every((item) => item === "Summer sale"), "six titles"));
      expect(rest(changed)).toEqual(rest(start));
      await saved(page);

      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      const back = nodesOf(await storedJsonWhen(page, projectId, (nodes) => titles(nodes)[0] === "Title 1", "undone"));
      expect(back).toEqual(start);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it("leaves a locked title as it is and says so", async () => {
    const { page, projectId, errors } = await open(3);
    try {
      // Which row is first does not matter: any of the five that can be chosen.
      await chooseAllTitles(page);
      expect(await chosenIds(page)).toEqual([1, 2, 4, 5, 6].map((n) => `title-${n}`));
      expect(await page.locator('[data-selection-note="true"]').textContent()).toBe("Matching layers: 6 of 6 screens. 1 locked or hidden layer was left out.");
      await type(page, "Summer sale");
      const changed = nodesOf(await storedJsonWhen(page, projectId, (nodes) => titles(nodes)[0] === "Summer sale", "five titles"));
      expect(titles(changed)).toEqual(SCREENS.map((n) => (n === 3 ? "Title 3" : "Summer sale")));

      // Locked while it is chosen with another: the edit changes the other one and says what it leaves out.
      const at = (nodes: StoredNode[], id: string) => nodes.find((item) => item.id === id)!.geometry;
      await select(page, "Screen 1", "Screen 2");
      const row = page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Screen 2,/ });
      await row.hover();
      await row.getByRole("button", { name: "Lock Screen 2" }).click();
      await page.locator('[data-selection-left-out="1"]').waitFor();
      const y = page.locator('[data-geometry-field="y"]');
      await y.fill("40");
      await y.press("Enter");
      const moved = nodesOf(await storedJsonWhen(page, projectId, (nodes) => at(nodes, "screen-1").y === 40, "one screen moved"));
      expect(at(moved, "screen-2").y).toBe(0);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);
});

const tree = (page: Page) => page.getByRole("tree", { name: "Layers" });
const rows = (page: Page, name: string) => tree(page).getByRole("treeitem", { name: new RegExp(`^${name},`) });
const banner = (page: Page) => page.locator(".lh-canvas-root [data-focus-banner]");
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (page: Page, selector: string): Promise<Box> => (await page.locator(selector).first().boundingBox())!;
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
/** The line about the view floats over the top of the canvas: it takes no room from it and no other control there is covered. */
async function bannerFloats(page: Page, canvas: Partial<Box>): Promise<void> {
  const view = await boxOf(page, ".lh-canvas-view");
  expect(view).toMatchObject(canvas);
  const line = (await banner(page).boundingBox())!;
  expect(line.x).toBeGreaterThanOrEqual(view.x);
  expect(line.x + line.width).toBeLessThanOrEqual(view.x + view.width);
  expect(line.y + line.height).toBeLessThan(view.y + view.height / 2);
  for (const control of await page.locator(".lh-canvas-topbar > :not([data-focus-banner])").all()) {
    const box = await control.boundingBox();
    if (box) expect(overlap(line, box), (await control.getAttribute("class")) ?? "a control").toBe(false);
  }
  // Nothing of it is cut: the words and the way out.
  expect(await banner(page).locator(".lh-focus-banner-text").evaluate((words) => words.scrollWidth <= words.clientWidth)).toBe(true);
  const way = (await banner(page).locator(".lh-focus-banner-leave").boundingBox())!;
  expect(way.x >= line.x && way.x + way.width <= line.x + line.width).toBe(true);
}
/** The white of the first and of the second screen, at a place where no card lies. */
const screens = (page: Page) => coloursAt(page, [[8, 8], [288, 8]]);
const WHITE = [255, 255, 255];

async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.LH_SHOTS) return;
  fs.mkdirSync(process.env.LH_SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(process.env.LH_SHOTS, `${app.engine}-${name}.png`) });
}

describe("V5-F11 views and menus in the built app", () => {
  it("shows only the card of one screen, says so, and leaves the project as it is", async () => {
    const { page, projectId, errors } = await open();
    try {
      const before = await storedJson(page, projectId);
      expect(await screens(page)).toEqual([WHITE, WHITE]);
      // The list shows what lies in front first: the card of the first screen is its last.
      await rows(page, "Card").last().click();
      const canvas = await boxOf(page, ".lh-canvas-view");
      await page.keyboard.press("Shift+F");
      await banner(page).waitFor();
      await bannerFloats(page, canvas);
      expect(await banner(page).locator(".lh-focus-banner-text").textContent()).toBe("Showing only: Card");
      expect(await layerNames(page)).toEqual(["Screen 1", "Card", "Picture", "Price", "Title"]);
      await until(() => screens(page), ([first, second]) => close(first!, WHITE) && !close(second!, WHITE), "only the first screen is drawn");
      await expect.poll(() => page.locator("[data-frame-name]").count()).toBe(1);

      // Escape lets go of the chosen layers, and with nothing chosen leaves the view.
      await canvasOf(page).focus();
      for (let step = 0; step < 3; step += 1) await page.keyboard.press("Escape");
      expect(await banner(page).count()).toBe(0);
      await until(() => screens(page), ([, second]) => close(second!, WHITE), "all screens are drawn again");
      expect(await settledJson(page, projectId)).toEqual(before);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it("names what is shown whole, also in the list of layers, and the overview map has only that frame", async () => {
    const document = design();
    document.manifest.pages[0]!.nodes.find((item) => item.id.value === "screen-1")!.name = "Moss bowl page";
    const { page, errors } = await open(undefined, {}, document);
    try {
      await rows(page, "Moss bowl page").last().click();
      await page.keyboard.press("Shift+F");
      const said = page.locator(".lh-focus-banner-text");
      await expect.poll(() => said.count()).toBe(2);
      expect(await said.evaluateAll((texts) => texts.map((text) => [text.textContent, text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight]))).toEqual([
        ["Showing only: Moss bowl page", false],
        ["Showing only: Moss bowl page", false],
      ]);
      await shot(page, "named");
      // The map comes when a part of what is shown stands outside of the view.
      const marks = page.locator("[data-minimap-frame]");
      for (let press = 0; press < 12 && (await marks.count()) === 0; press += 1) {
        await page.getByRole("button", { name: "Zoom in", exact: true }).first().click();
        await page.waitForTimeout(100);
      }
      expect(await marks.evaluateAll((frames) => frames.map((frame) => frame.getAttribute("title")))).toEqual(["Moss bowl page"]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it("chooses by the keys, by color, by fill, by font and by token", async () => {
    // Two pictures take their fill from a token.
    const document = design();
    const red = { r: 200, g: 0, b: 0, a: 255 };
    document.tokens = [{ id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: red, alias: null }];
    for (const item of document.manifest.pages[0]!.nodes) {
      if (item.id.value === "picture-1" || item.id.value === "picture-4") item.surface = { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: red, color_token: "brand" } }] };
    }
    const { page, errors } = await open(undefined, {}, document);
    const chooses = async (ids: string[]) => expect.poll(() => chosenIds(page)).toEqual([...ids].sort());
    const press = async (key: string, ids: string[]) => {
      await page.keyboard.press(key);
      await chooses(ids);
    };
    const command = async (words: string, ids: string[]) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type(words);
      await press("Enter", ids);
    };
    const every = (name: string, numbers = SCREENS) => numbers.map((n) => `${name}-${n}`);
    try {
      // The list shows what lies in front first: the last title is the one of the first screen.
      await rows(page, "Title").last().click();
      await chooses(["title-1"]);
      await canvasOf(page).focus();
      await press("Alt+Shift+I", ["picture-1", "price-1"]);
      await press("Shift+Enter", ["card-1"]);
      await press("Enter", ["picture-1", "price-1", "title-1"]);

      await rows(page, "Title").last().click();
      await command("select same font", every("title"));

      await rows(page, "Title").last().click();
      await command("color #14141e", [...every("title"), ...every("price")]);

      await rows(page, "Picture").first().click();
      await chooses(["picture-6"]);
      await command("select same fill", [...every("card"), ...every("picture", [2, 3, 5, 6])]);

      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption({ label: "Values" });
      await page.locator(".lh-library-token-item:visible .lh-library-row").first().click();
      await page.getByRole("button", { name: "Select layers" }).click();
      await chooses(every("picture", [1, 4]));
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it("narrows the list by kind and offers the commands in the menus", async () => {
    const { page, errors } = await open();
    try {
      await page.locator(".lh-layer-kinds > summary").click();
      await page.getByRole("checkbox", { name: "Texts" }).check();
      await page.getByText("Texts · 12 of 30").waitFor();
      await shot(page, "1440-light-filter");
      await page.locator(".lh-layer-kinds > summary").click();
      await page.getByRole("button", { name: "Clear", exact: true }).click();

      await rows(page, "Title").first().click({ button: "right" });
      await page.getByRole("menuitem", { name: "Select…" }).click();
      await shot(page, "1440-light-menu");
      await page.getByRole("menuitem", { name: /other screens/ }).click();
      await page.locator('[data-selection-note="true"]').waitFor();
      expect((await chosenIds(page)).length).toBe(6);
      await shot(page, "1440-light-matching");

      // The same in the menu of the canvas, on a screen.
      const box = (await canvasOf(page).boundingBox())!;
      await rows(page, "Screen 1").click();
      const [x, y] = await pointAt(page, 8, 8);
      expect(x).toBeGreaterThan(box.x);
      await page.mouse.click(x, y, { button: "right" });
      await page.getByRole("menuitem", { name: /Show only selection/ }).click();
      await banner(page).waitFor();
      await shot(page, "1440-light-only");
      await banner(page).getByRole("button", { name: "Show all" }).click();
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it.each([
    ["1440-dark", { viewport: { width: 1440, height: 1000 }, colorScheme: "dark" }],
    ["1100-light", { viewport: { width: 1100, height: 800 }, colorScheme: "light" }],
    ["1100-dark", { viewport: { width: 1100, height: 800 }, colorScheme: "dark" }],
  ] as const)("shows the chosen titles, the filter and the view at %s", async (name, options) => {
    const { page, errors } = await open(3, options);
    try {
      const layers = page.getByRole("tab", { name: "Layers", exact: true });
      if (await layers.isVisible()) await layers.click();
      await chooseAllTitles(page);
      await shot(page, `${name}-matching`);
      const canvas = await boxOf(page, ".lh-canvas-view");
      await page.keyboard.press("Shift+F");
      await banner(page).waitFor();
      await bannerFloats(page, canvas);
      await page.locator(".lh-layer-kinds > summary").click();
      await page.getByRole("checkbox", { name: "Texts" }).check();
      await shot(page, `${name}-only-filter`);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);

  it.each(["light", "dark"] as const)("works on a phone with targets of 44 px, %s", async (colorScheme) => {
    // The import goes through the project list, which a phone lays out another way: open wide, then turn narrow.
    const { page, errors } = await open(undefined, { hasTouch: true, colorScheme });
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      const { width } = await boxOf(page, ".lh-canvas-view");
      await page.locator(".lh-design-panel-controls").getByRole("button", { name: "Layers", exact: true }).click();
      const target = async (what: ReturnType<Page["locator"]>, name: string) => {
        const box = (await what.boundingBox())!;
        expect(box.height, name).toBeGreaterThanOrEqual(43.5);
      };
      // The panel of the wide window stays in the page, hidden: everything is looked for in the sheet.
      const sheet = page.getByRole("dialog", { name: "Layers" });
      const kinds = sheet.locator(".lh-layer-kinds > summary");
      await target(kinds, "the filter button");
      await kinds.tap();
      await target(sheet.locator(".lh-layer-kinds-list label").first(), "a kind");
      await shot(page, `390-${colorScheme}-kinds`);
      await sheet.getByRole("checkbox", { name: "Texts" }).check();
      await target(sheet.getByRole("button", { name: "Clear", exact: true }), "Clear");
      await kinds.tap();
      await sheet.getByRole("button", { name: "Clear", exact: true }).tap();

      // Keys are off inside the sheet, so the way there is the menu of the row (a long press).
      await sheet.getByRole("treeitem", { name: /^Card,/ }).last().click({ button: "right" });
      const entry = page.getByRole("menuitem", { name: /Show only selection/ });
      await target(entry, "the menu entry");
      await entry.tap();
      const way = sheet.getByRole("button", { name: "Show all" });
      await target(way, "Show all");
      // The canvas says it too while the sheet is up.
      expect(await banner(page).isVisible()).toBe(true);
      await shot(page, `390-${colorScheme}-only`);
      // Over the canvas, with the sheet put away.
      await sheet.getByRole("button", { name: /close/i }).tap();
      await sheet.waitFor({ state: "hidden" });
      await shot(page, `390-${colorScheme}-only-canvas`);
      await bannerFloats(page, { width });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 180_000);
});

/** `screenCount` screens with a card of 18 layers each: 20 layers a screen. */
function large(screenCount: number): Document {
  const document = design();
  const page = document.manifest.pages[0]!;
  const nodes: Node[] = [];
  for (let n = 0; n < screenCount; n += 1) {
    nodes.push(node(`s${n}`, "frame", `Screen ${n}`, null, [(n % 25) * 280, Math.floor(n / 25) * 320, 260, 300]));
    nodes.push(node(`c${n}`, "frame", "Card", `s${n}`, [10, 10, 240, 280]));
    for (let item = 0; item < 18; item += 1) nodes.push(node(`l${n}-${item}`, "rect", `Box ${item}`, `c${n}`, [8 + (item % 3) * 76, 8 + Math.floor(item / 3) * 44, 70, 36]));
  }
  const children = new Map<string, Node["children"]>();
  for (const item of nodes) if (item.parent_id) children.set(item.parent_id.value, [...(children.get(item.parent_id.value) ?? []), item.id]);
  for (const item of nodes) item.children = children.get(item.id.value) ?? [];
  page.nodes = nodes;
  page.ordered_root_ids = nodes.filter((item) => !item.parent_id).map((item) => item.id);
  return document;
}

describe.runIf(process.env.V5F11_SPEED === "1")("V5-F11 in a page of 10,000 layers", () => {
  it("times each command from the key to the drawn selection", async () => {
    const { page, errors } = await open(undefined, {}, large(500));
    try {
      // From the key to the frame after the inspector names another selection.
      const timed = async (key: string): Promise<number> => {
        await page.evaluate(() => {
          const read = () => `${document.querySelector("[data-selection-ids]")?.getAttribute("data-selection-ids")}|${document.querySelector("[data-selection-id]")?.getAttribute("data-selection-id")}|${document.querySelector("[data-focus-banner]") !== null}`;
          const before = read();
          const state = { from: 0, took: 0 };
          (window as unknown as { lhTimed: typeof state }).lhTimed = state;
          window.addEventListener("keydown", () => (state.from = performance.now()), { capture: true, once: true });
          const observer = new MutationObserver(() => {
            if (read() === before || state.from === 0) return;
            observer.disconnect();
            requestAnimationFrame(() => (state.took = performance.now() - state.from));
          });
          observer.observe(document.body, { subtree: true, childList: true, attributes: true });
        });
        await page.keyboard.press(key);
        await page.waitForFunction(() => (window as unknown as { lhTimed: { took: number } }).lhTimed.took > 0, undefined, { timeout: 60_000 });
        return page.evaluate(() => Math.round((window as unknown as { lhTimed: { took: number } }).lhTimed.took));
      };
      await rows(page, "Screen 499").click();
      await canvasOf(page).focus();
      const report: Record<string, number> = {};
      report["children (Enter)"] = await timed("Enter");
      report["children again (Enter)"] = await timed("Enter");
      report["next sibling (.)"] = await timed(".");
      report["matching in 500 screens (Shift+M)"] = await timed("Shift+M");
      report["parent of 500 (Shift+Enter)"] = await timed("Shift+Enter");
      // A change with thousands chosen: from the key until the editor draws again.
      const changed = async (key: string): Promise<number> => {
        const from = Date.now();
        await page.keyboard.press(key);
        await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        return Date.now() - from;
      };
      report["9,000 children of 500 cards (Enter)"] = await timed("Enter");
      report["move 9,000 by a key (ArrowRight)"] = await changed("ArrowRight");
      report["their parents again (Shift+Enter)"] = await timed("Shift+Enter");
      // One screen chosen, so that there is something to turn the choice into.
      await rows(page, "Screen 499").click();
      await canvasOf(page).focus();
      report["invert (Alt+Shift+I)"] = await timed("Alt+Shift+I");
      report["show only (Shift+F)"] = await timed("Shift+F");
      report["show all again (Shift+F)"] = await timed("Shift+F");
      // The usual case: one screen of the 500 shown alone.
      await rows(page, "Screen 499").click();
      await canvasOf(page).focus();
      report["show only one screen (Shift+F)"] = await timed("Shift+F");
      report["show all from one screen (Shift+F)"] = await timed("Shift+F");
      // The boxes of one card, then everything with their fill, from the command list.
      await rows(page, "Screen 499").click();
      await canvasOf(page).focus();
      await timed("Enter");
      await timed("Enter");
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("same fill");
      report["same fill, about 10,000 found (command list)"] = await timed("Enter");
      console.log(`V5-F11 ${app.engine}, 10,000 layers: ${JSON.stringify(report)}`);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await page.context().close();
    }
  }, 600_000);
});
