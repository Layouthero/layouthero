/**
 * @vitest-environment node
 *
 * V5-F05 (0.3.2): modes and saved styles in the built app. Two frames are seen in different modes, the page and the
 * table of modes change what is drawn, saved styles follow the mode and come off by hand, and the tokens leave the
 * app for code and for another project.
 * The judge is the pixels of the canvas, of Play and of the exported page, the stored document and the files.
 * `V5F05_WRITE=1` keeps the pictures and files as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { parseId, type Component, type Document, type Token } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { readZip } from "../export/zip.ts";
import {
  canvasOf,
  close,
  coloursAt,
  coloursOf,
  createBlank,
  downloadOf,
  importFile,
  pack,
  saved,
  select,
  startRealApp,
  storedJson,
  storedProject,
  storedWhen,
  until,
  withScreen,
  type RealApp,
  type StoredDocument,
  type StoredNode,
} from "../test/realApp.ts";
import { playPicture } from "../test/comparePictures.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const OUT = process.env.V5F05_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F05") : null;
type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255];
const BLUE: Rgb = [30, 90, 200];
const GREEN: Rgb = [30, 140, 90];
const RED: Rgb = [200, 40, 60];
const PURPLE: Rgb = [110, 40, 160];
const DARK: Rgb = [24, 27, 42];
const ORANGE: Rgb = [214, 120, 40];
const GRAY: Rgb = [200, 200, 200];

/** A point in each layer of {@link design}, in document points. Layers in a frame are placed from its corner. */
const AT = {
  card: [70, 50],
  mirror: [70, 130],
  plain: [165, 40],
  chipOut: [40, 202],
  badge: [260, 50],
  chipIn: [240, 132],
} satisfies Record<string, [number, number]>;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const rgb = ([r, g, b]: Rgb) => ({ r, g, b, a: 255 });
const token = (id: string, kind: Token["kind"]["kind"], value: unknown, south?: unknown): Token =>
  ({
    id: parseId(id),
    name: id,
    kind: { kind },
    value,
    alias: null,
    collection: parseId("brand"),
    ...(south === undefined ? {} : { mode_values: { south: { value: south } } }),
  }) as Token;

/** Two frames: the left one in the page's modes, the right one in the mode "South". */
function design(): Document {
  const chip: Component = {
    id: parseId("chip"),
    name: "Chip",
    group: "Actions",
    root_node_id: parseId("chip-root"),
    nodes: [layer("frame", "chip-root", [0, 0, 64, 24], { rgb: DARK })],
    overrides_whitelist: ["paint"],
    variant_axes: [{ name: "size", values: ["large", "small"], default_value: "large" }],
    variants: [
      { combination: { size: "large" }, properties: {} },
      { combination: { size: "small" }, properties: { paint: { kind: "solid", ...rgb(ORANGE) } } },
    ],
  };
  const instance = (name: string, inside: string, x: number, y: number) =>
    layer("instance", name, [x, y, 64, 24], { inside, component_ref: parseId("chip"), variant: { size: "large" }, variant_tokens: { size: "size" } });
  const nodes = [
    layer("frame", "Screen", [0, 0, 200, 260], { rgb: WHITE }),
    layer("rect", "Card", [20, 20, 100, 60], { inside: "Screen", rgb: GRAY, style: "panel" }),
    layer("rect", "Mirror", [20, 100, 100, 60], { inside: "Screen", rgb: GRAY, style: "panel", modes: { brand: "south" } }),
    layer("rect", "Plain", [140, 20, 50, 40], { inside: "Screen", rgb: RED }),
    instance("ChipOut", "Screen", 20, 190),
    layer("frame", "Aside", [200, 0, 180, 260], { rgb: WHITE, modes: { brand: "south" } }),
    layer("rect", "Badge", [20, 20, 80, 60], { inside: "Aside", rgb: GRAY, token_bindings: { fill: parseId("ink") } }),
    instance("ChipIn", "Aside", 20, 120),
  ];
  const document = documentOf("Modes", [nodes], [chip], [token("ink", "color", rgb(BLUE), rgb(GREEN)), token("size", "text", "large", "small")]);
  document.token_collections = [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }], default_mode: "north" }];
  document.styles = [
    {
      id: parseId("panel"),
      name: "Panel",
      kind: "appearance",
      fills: [{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(BLUE), color_token: "ink" } }],
    },
  ];
  return document;
}

const named = (nodes: StoredNode[], name: string): StoredNode & { modes?: Record<string, string>; style?: string } =>
  nodes.find((node) => node.name === name)!;
const stylesOf = (document: StoredDocument): Array<{ id: { value: string }; name: string }> => (document as unknown as { styles?: Array<{ id: { value: string }; name: string }> }).styles ?? [];
const pageModes = (document: StoredDocument): unknown => (document.manifest.pages[0] as unknown as { modes?: unknown }).modes;

const seen = (page: Page, point: [number, number], color: Rgb, what: string) =>
  until(async () => (await coloursAt(page, [point]))[0]!, (now) => close(now, color), what);
const picture = async (page: Page, name: string): Promise<void> => {
  if (OUT) await page.screenshot({ path: path.join(OUT, name) });
};

/** Opens a part of the inspector. */
async function part(page: Page, section: string): Promise<Locator> {
  const details = page.locator(`details[data-section="${section}"]:visible`);
  if ((await details.getAttribute("open")) === null) await details.locator("> summary").click();
  return details;
}
const modeSelect = (page: Page) => page.locator('select[data-mode-collection="brand"]:visible');
const styleSelect = (page: Page) => page.locator('select[data-style-kind="appearance"]:visible');
const layersTab = (page: Page) => page.getByRole("tab", { name: "Layers", exact: true }).click();
const library = async (page: Page, section: string): Promise<void> => {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  // By option value, not by the label: a rename of the section must not break this again.
  await page.getByTestId("library-section").selectOption(section);
};
const undo = async (page: Page): Promise<void> => {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
};
/** Lets go of the layers: the inspector then speaks of the page. */
const nothingChosen = async (page: Page): Promise<void> => {
  await canvasOf(page).focus();
  await page.keyboard.press("Escape");
  await page.locator('details[data-section="page-modes"]:visible').waitFor();
};

async function closeSheet(page: Page): Promise<void> {
  const sheet = page.locator(".lh-drawer--sheet");
  if (await sheet.count()) {
    await sheet.locator(".lh-drawer-header button").click();
    await sheet.waitFor({ state: "detached" });
  }
}

/** On a narrow window the panels are sheets, each opened by its own button above the canvas. */
async function panel(page: Page, which: "layers" | "library" | "inspector"): Promise<void> {
  const buttons = page.locator(".lh-design-panel-controls button");
  if (page.viewportSize()!.width < 700) {
    await buttons.first().waitFor();
    await closeSheet(page);
    await buttons.nth(["layers", "library", "inspector"].indexOf(which)).click();
  } else if (which === "layers") await layersTab(page);
  else if (which === "library") await page.getByRole("tab", { name: "Library", exact: true }).click();
}

/** Every control in the part is at least 44 px high under a finger; a check box counts with its label. */
async function fits(page: Page, part: string, where: string): Promise<void> {
  // Firefox has neither a touch screen to emulate nor a coarse pointer.
  if (app.engine === "firefox") return;
  const small = await page.locator(part).first().evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>("button, select, textarea, summary, input:not([type=checkbox]), label:has(> input[type=checkbox])"))
      .map((element) => ({ box: element.getBoundingClientRect(), what: `${element.tagName} ${element.getAttribute("aria-label") ?? element.textContent?.slice(0, 40)}` }))
      .filter(({ box }) => box.width > 0 && box.height > 0 && box.height < 43.5)
      .map(({ box, what }) => `${what}: ${Math.round(box.height)}`),
  );
  expect(small, where).toEqual([]);
}

describe("modes in the built app", () => {
  it("draw a layer with its own mode, follow the choice of the layer and the page, the table, Play and the export", async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const project = await importFile(page, app.base, await pack(design()));

      // Drawn: the styled layer takes the look of the style, not its stored gray, and the mode around it.
      await seen(page, AT.card, BLUE, "the styled layer is drawn in the default mode");
      await seen(page, AT.mirror, GREEN, "the styled layer with its own mode is drawn in that mode");
      await seen(page, AT.badge, GREEN, "a layer in a frame with a mode follows the frame");
      await seen(page, AT.chipOut, DARK, "the token chooses the large variant outside");
      await seen(page, AT.chipIn, ORANGE, "the token chooses the small variant inside the frame");
      await layersTab(page);
      await page.getByTestId("layer-modes-Mirror").waitFor();
      await page.getByTestId("layer-modes-Aside").waitFor();
      await picture(page, "modes-two-frames.png");

      // The layer: inherit, then its own again.
      await select(page, "Mirror");
      await part(page, "modes");
      expect(await modeSelect(page).inputValue()).toBe("south");
      await modeSelect(page).selectOption({ label: "Inherit (North)" });
      await seen(page, AT.mirror, BLUE, "without its own mode the layer follows the page");
      await storedWhen(page, project, (nodes) => !named(nodes, "Mirror").modes, "the choice is gone from the layer");
      await undo(page);
      await seen(page, AT.mirror, GREEN, "one undo gives the mode back");
      await select(page, "Aside");
      await part(page, "modes");
      await modeSelect(page).selectOption({ label: "North" });
      await seen(page, AT.badge, BLUE, "the frame changes what is inside it");
      await seen(page, AT.chipIn, DARK, "and the variant inside it");
      await picture(page, "modes-inspector.png");
      await undo(page);
      await seen(page, AT.badge, GREEN, "undone");

      // The page: everything that names no mode of its own follows.
      await nothingChosen(page);
      await modeSelect(page).selectOption({ label: "South" });
      await seen(page, AT.card, GREEN, "the page gives the styled layer its mode");
      await seen(page, AT.chipOut, ORANGE, "and the variant");
      await storedWhen(page, project, (_nodes, document) => JSON.stringify(pageModes(document)) === '{"brand":"south"}', "the page names the mode");
      await undo(page);
      await seen(page, AT.card, BLUE, "undone");

      // The table of modes: one value changes the layers that are in that mode, and no other.
      await library(page, "values");
      await page.getByRole("button", { name: "Table of modes of Brand" }).click();
      const dialog = page.getByRole("dialog");
      expect(await dialog.locator(".lh-mode-tools :is(select, input.lh-inspector-input)").evaluateAll((fields) => [...new Set(fields.map((field) => field.getBoundingClientRect().height).filter(Boolean))])).toEqual([28]);
      await dialog.locator('td[data-token="ink"][data-mode="south"] button').click();
      await dialog.locator("input[data-cell-value]").fill("#6E28A0");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await dialog.locator('td[data-token="ink"][data-mode="south"]', { hasText: /6E28A0/i }).waitFor();
      await picture(page, "modes-table.png");

      // A mode in use: the layers are named and nothing is removed without saying so.
      await dialog.getByRole("button", { name: "Mode South" }).click();
      // The table scrolls on its own and has few rows: its box must not cut the menu off.
      expect(
        await page.getByRole("menuitem").evaluateAll((items) =>
          items.filter((item) => {
            const box = item.getBoundingClientRect();
            return !item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }).map((item) => item.textContent),
        ),
        "entries of the menu that cannot be seen",
      ).toEqual([]);
      await picture(page, "mode-menu.png");
      await page.getByRole("menuitem", { name: "Delete mode" }).click();
      await dialog.getByText(/Used by: .*Mirror/).waitFor();
      await picture(page, "mode-delete-in-use.png");
      await dialog.getByRole("button", { name: "Show the layers" }).click();
      await seen(page, AT.mirror, PURPLE, "the layer in the changed mode is drawn with the new value");
      await seen(page, AT.badge, PURPLE, "so is the layer in the frame");
      await seen(page, AT.card, BLUE, "the default mode keeps its value");
      await layersTab(page);
      await until(
        () => page.getByRole("treeitem", { name: /^Mirror,/ }).getAttribute("aria-selected"),
        (value) => value === "true",
        "the layers of the mode are selected",
      );
      await undo(page);
      await seen(page, AT.mirror, GREEN, "undone");

      // Play draws the modes too.
      await saved(page);
      const stored = (await storedProject(page, project)).document as unknown as Document;
      const played = await playPicture(app, page, project);
      // The width of a PNG stands at byte 16; the frame is 200 points wide.
      const scale = played.readUInt32BE(16) / 200;
      const [card, mirror, chip] = await coloursOf(page, played, [AT.card, AT.mirror, AT.chipOut].map(([x, y]): [number, number] => [Math.round(x * scale), Math.round(y * scale)]));
      expect(close(card!, BLUE, 6), `the styled layer in Play ${card}`).toBe(true);
      expect(close(mirror!, GREEN, 6), `the layer with its own mode in Play ${mirror}`).toBe(true);
      expect(close(chip!, DARK, 6), `the variant in Play ${chip}`).toBe(true);
      await picture(page, "play-modes.png");

      // The exported page shows the same colors, and its data attribute changes them.
      const result = exportHtml(stored, { format: "html" });
      const html = result.files.find((file) => file.path === "index.html")!.content as string;
      const exported = await context.newPage();
      await exported.setViewportSize({ width: 420, height: 320 });
      await exported.setContent(html);
      const colours = async (): Promise<number[][]> => {
        const box = (await exported.locator(".lh-document").boundingBox())!;
        const points = [AT.card, AT.mirror, AT.badge, AT.chipOut, AT.chipIn].map(([x, y]): [number, number] => [Math.round(box.x + x), Math.round(box.y + y)]);
        return coloursOf(exported, await exported.screenshot({ fullPage: true }), points);
      };
      const same = (found: number[][], wanted: Rgb[]) => found.every((color, index) => close(color, wanted[index]!, 6));
      const first = await colours();
      expect(same(first, [BLUE, GREEN, GREEN, DARK, ORANGE]), JSON.stringify(first)).toBe(true);
      if (OUT) await exported.screenshot({ path: path.join(OUT, "export-modes.png"), fullPage: true });
      expect(html).toContain('data-lh-brand="south"');
      await exported.locator(".lh-document").evaluate((root) => root.setAttribute("data-lh-brand", "south"));
      const second = await colours();
      // The variant is chosen when the page is exported; the colors follow the attribute.
      expect(same(second, [GREEN, GREEN, GREEN, DARK, ORANGE]), JSON.stringify(second)).toBe(true);
      if (OUT) fs.writeFileSync(path.join(OUT, "export-modes.html"), html);
      await exported.close();
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 300_000);

  it("keep saved styles: a change by hand takes one off, one can be made, given, renamed and deleted", async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const project = await importFile(page, app.base, await pack(design()));
      await seen(page, AT.card, BLUE, "drawn");
      await layersTab(page);
      await select(page, "Card");
      await part(page, "styles");
      expect(await styleSelect(page).inputValue()).toBe("panel");

      // A color typed by hand: the style comes off in the same step, and the editor says so.
      const fill = page.locator('li[data-fill-id="base"] input[type="text"]:visible').first();
      if (!(await fill.isVisible())) await page.locator('details:has(li[data-fill-id="base"]) > summary').first().click();
      await fill.fill("#C8283C");
      await fill.press("Enter");
      await seen(page, AT.card, RED, "the typed color is drawn");
      await storedWhen(page, project, (nodes) => !named(nodes, "Card").style, "the style is off");
      await page.getByText("Took the saved style Panel off the layer.", { exact: false }).first().waitFor();
      await picture(page, "style-detached.png");
      await undo(page);
      await seen(page, AT.card, BLUE, "one undo gives the style back");
      await storedWhen(page, project, (nodes) => named(nodes, "Card").style === "panel", "stored again");

      // "None" keeps what the layer shows.
      await select(page, "Card");
      await part(page, "styles");
      await styleSelect(page).selectOption("");
      await storedWhen(page, project, (nodes) => !named(nodes, "Card").style, "no style");
      await seen(page, AT.card, BLUE, "the layer looks as before");
      await undo(page);
      await storedWhen(page, project, (nodes) => named(nodes, "Card").style === "panel", "undone");

      // A new style from a layer, given to another one.
      await select(page, "Plain");
      await part(page, "styles");
      await page.locator('button[data-save-style="appearance"]:visible').click();
      await page.getByRole("textbox", { name: "Name of the style" }).fill("Alarm");
      await page.getByRole("textbox", { name: "Name of the style" }).press("Enter");
      const made = await storedWhen(page, project, (_nodes, document) => stylesOf(document).length === 2, "the style is saved");
      const alarm = stylesOf(made).find((style) => style.name === "Alarm")!.id.value;
      await select(page, "Card");
      await part(page, "styles");
      await styleSelect(page).selectOption({ label: "Alarm" });
      await seen(page, AT.card, RED, "the other layer takes the look of the new style");
      await storedWhen(page, project, (nodes) => named(nodes, "Card").style === alarm, "stored");
      await picture(page, "style-inspector.png");

      // The library: rename, then delete a style in use.
      await library(page, "styles");
      await page.getByRole("button", { name: "Style Alarm" }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      await page.getByRole("textbox", { name: "Name of the style" }).fill("Alert");
      await page.getByRole("textbox", { name: "Name of the style" }).press("Enter");
      await storedWhen(page, project, (_nodes, document) => stylesOf(document).some((style) => style.name === "Alert"), "renamed");
      await picture(page, "style-library.png");
      await page.getByRole("button", { name: "Style Alert" }).click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByText(/Used by: .*Card/).waitFor();
      await picture(page, "style-delete-in-use.png");
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      await storedWhen(page, project, (nodes, document) => stylesOf(document).length === 1 && !named(nodes, "Card").style, "deleted");
      await seen(page, AT.card, RED, "the layers keep the look it gave them");
      await seen(page, AT.plain, RED, "both of them");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 300_000);

  it("give the tokens to code, and to another project with no differences", async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const source = await importFile(page, app.base, await pack(design()));
      await library(page, "system");
      const details = page.getByTestId("token-exchange");
      const open = async () => {
        if ((await details.getAttribute("open")) === null) await details.locator("> summary").click();
      };
      await open();
      const download = await downloadOf(page, () => details.getByRole("button", { name: "Download tokens for code" }).click());
      const files = Object.fromEntries(readZip(new Uint8Array(download.bytes)).map((entry) => [entry.path, Buffer.from(entry.bytes).toString("utf8")]));
      expect(Object.keys(files).sort()).toEqual(["tokens.css", "tokens.json", "tokens.ts"]);
      const css = files["tokens.css"]!;
      expect(css).toContain('[data-lh-brand="south"]');
      expect(css).toContain("rgb(30,140,90)");
      if (OUT) for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(OUT, `code-${name}`), content);

      const exchange = async (): Promise<string> => {
        await open();
        await details.getByRole("button", { name: "Save the tokens to a file" }).click();
        return details.getByRole("textbox", { name: "Saved tokens" }).inputValue();
      };
      const first = await exchange();
      const carried = await createBlank(page, app.base, "Carried");
      await library(page, "system");
      await open();
      await details.locator("details > summary").last().click();
      await details.getByRole("textbox", { name: "Tokens as JSON" }).fill(first);
      await details.getByRole("button", { name: "Show what will change" }).click();
      await details.getByTestId("token-merge-apply").click();
      const tokens = async (id: string) => (await storedJson(page, id)).document.tokens as unknown[];
      await until(() => tokens(carried), (found) => found.length === 2, "the tokens are saved");
      expect(await tokens(carried)).toEqual(await tokens(source));
      const collections = async (id: string) => ((await storedJson(page, id)).document as unknown as { token_collections: unknown }).token_collections;
      expect(await collections(carried)).toEqual(await collections(source));
      // The file is the same but for the project it names and the note about bound layers, which the new one has none of.
      const tokensOnly = (text: string) => {
        const { source: _source, warnings: _warnings, ...rest } = JSON.parse(text) as Record<string, unknown>;
        return rest;
      };
      expect(tokensOnly(await exchange())).toEqual(tokensOnly(first));
      if (OUT) fs.writeFileSync(path.join(OUT, "modes.dtcg.json"), `${JSON.stringify(JSON.parse(first), null, 2)}\n`);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 240_000);

  it("show the mode that was just added on a phone", async () => {
    const context = await app.context(app.engine === "firefox" ? {} : { hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) });
    const page = await context.newPage();
    try {
      await importFile(page, app.base, await pack(design()));
      await page.setViewportSize({ width: 390, height: 780 });
      await panel(page, "library");
      await page.getByTestId("library-section").selectOption("values");
      await page.getByRole("button", { name: "Table of modes of Brand" }).click();
      const dialog = page.getByRole("dialog", { name: "Modes of Brand" });
      await dialog.getByRole("button", { name: "Add mode" }).click();
      await dialog.getByRole("textbox", { name: "Name of the new mode" }).fill("Winter");
      await dialog.getByRole("button", { name: "Save" }).click();
      await dialog.locator("th[data-mode]:visible").filter({ hasText: "Winter" }).waitFor();
      expect(await dialog.locator("th[data-mode]:visible").count()).toBe(1);
      expect(await dialog.locator(".lh-mode-pick select").evaluate((select: HTMLSelectElement) => select.selectedOptions[0]!.textContent)).toBe("Winter");
      expect(await dialog.getByRole("button", { name: "Add mode" }).evaluate((button) => button === document.activeElement)).toBe(true);
      await picture(page, "added-390.png");
    } finally {
      await context.close();
    }
  }, 120_000);

  it("fit the three window widths, in both themes, and a finger", async () => {
    const context = await app.context(app.engine === "firefox" ? {} : { hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) });
    const page = await context.newPage();
    try {
      await importFile(page, app.base, await pack(design()));
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width: 1440, height: 1000 });
        if (theme === "dark") await page.getByRole("button", { name: "Toggle theme" }).click();
        for (const [width, height] of [[1440, 1000], [1100, 800], [390, 780]] as const) {
          await page.setViewportSize({ width, height });
          const at = `${width}-${theme}`;
          expect(await page.evaluate(() => window.document.documentElement.dataset.theme)).toBe(theme);

          // The layer's mode and saved style in the inspector.
          await panel(page, "layers");
          await select(page, "Mirror");
          await panel(page, "inspector");
          await part(page, "modes");
          await part(page, "styles");
          await styleSelect(page).scrollIntoViewIfNeeded();
          await fits(page, 'details[data-section="modes"]:visible', `the modes of a layer at ${at}`);
          await fits(page, 'details[data-section="styles"]:visible', `the styles of a layer at ${at}`);
          await picture(page, `inspector-${at}.png`);

          // The table of modes, with one cell open.
          await panel(page, "library");
          await page.getByTestId("library-section").selectOption("values");
          await page.getByRole("button", { name: "Table of modes of Brand" }).click();
          const dialog = page.getByRole("dialog", { name: "Modes of Brand" });
          await dialog.waitFor();
          await dialog.locator('td[data-token="ink"] button:visible').last().click();
          await dialog.locator("input[data-cell-value]").waitFor();
          const sideways = await page.evaluate(() => window.document.documentElement.scrollWidth - window.innerWidth);
          expect(sideways, `the page does not scroll sideways at ${at}`).toBeLessThanOrEqual(0);
          await fits(page, ".lh-mode-scroll", `the table at ${at}`);
          const low = await dialog.locator(".lh-mode-tools select:visible, input[data-cell-value]").evaluateAll((fields) => (matchMedia("(pointer: coarse)").matches ? fields.map((field) => field.getBoundingClientRect().height).filter((height) => height < 44) : []));
          expect(low, `fields too low for a finger at ${at}`).toEqual([]);
          await picture(page, `table-${at}.png`);
          await page.keyboard.press("Escape");
          await dialog.getByRole("button", { name: "Close" }).last().click();
          await dialog.waitFor({ state: "detached" });

          // The saved styles in the library.
          await page.getByTestId("library-section").selectOption("styles");
          await page.getByRole("button", { name: "Style Panel" }).waitFor();
          await fits(page, ".lh-library-section:visible", `the saved styles at ${at}`);
          await picture(page, `styles-${at}.png`);
          await page.getByTestId("library-section").selectOption("values");
          await panel(page, "layers");
          await closeSheet(page);
        }
      }
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 300_000);
});
