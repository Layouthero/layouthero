/**
 * @vitest-environment node
 *
 * V5-F05 (0.3.1): order in variables, in the built app. Variables are given to a stroke and a shadow, the
 * eyedropper offers the matching one, a scope set later keeps the use and shows it, many are changed at once,
 * and a list of 300 in four collections is read and searched at three widths in both themes.
 * The judge is the stored document and the pixels of the canvas. `V5F05_WRITE=1` keeps the pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Token } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { canvasOf, close, coloursAt, importFile, pack, pointAt, select, startRealApp, storedJson, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const OUT = process.env.V5F05_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F05") : null;
const BLUE = [30, 90, 200];
const RED = [200, 40, 60];
const GREEN = [20, 140, 90];

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const token = (id: string, name: string, kind: Token["kind"]["kind"], value: unknown, collection?: string): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...(collection ? { collection: parseId(collection) } : {}) }) as Token;
const rgba = ([r, g, b]: number[]) => ({ r, g, b, a: 255 });

const COLLECTIONS = [
  ["brand", "Brand"],
  ["product", "Product"],
  ["marketing", "Marketing"],
  ["motion", "Motion and size"],
] as const;

/** Three hundred variables: the four the walk uses, and 296 more in groups inside groups. */
function manyTokens(): Token[] {
  const own = [
    token("ink", "line/ink", "color", rgba(RED), "brand"),
    token("shade", "shade/soft", "color", rgba(GREEN), "brand"),
    token("line-width", "line/width", "number", 8, "brand"),
    token("tea", "copy/title", "text", "Tea", "product"),
  ];
  const more = Array.from({ length: 296 }, (_, index) => {
    const [collection] = COLLECTIONS[index % 4]!;
    // One name is long, to see what a narrow panel does with it.
    const long = index === 0 ? " for the button under the pointer" : "";
    const name = `${["surface", "text", "border", "space"][index % 4]}/${["primary", "secondary", "quiet"][index % 3]}/step ${String(index + 1).padStart(3, "0")}${long}`;
    return index % 4 === 3 ? token(`t${index}`, name, "number", index, collection) : token(`t${index}`, name, "color", rgba([(index * 7) % 256, 180, 250 - (index % 200)]), collection);
  });
  return [...own, ...more];
}

function design(tokens: Token[]): Document {
  const nodes = [
    layer("frame", "Screen", [0, 0, 400, 260], { rgb: [255, 255, 255] }),
    layer("rect", "Card", [40, 40, 160, 80], {
      inside: "Screen",
      rgb: [30, 90, 200],
      surface: {
        strokes: [{ id: "stroke-1", color: rgba([0, 0, 0]), thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], visible: true }],
        shadows: [{ id: "shadow-1", kind: "outer", color: rgba([0, 0, 0]), blur: 0, spread: 0, offset_x: 0, offset_y: 40, visible: true }],
      },
    }),
    layer("rect", "Badge", [260, 40, 80, 40], { inside: "Screen", rgb: [200, 40, 60] }),
  ];
  const document = documentOf("Order", [nodes], [], tokens);
  document.token_collections = COLLECTIONS.map(([id, name]) => ({ id: parseId(id), name }));
  document.manifest.required_features = ["paint.strokes", "paint.shadows", "tokens.types.1", "tokens.library.1"];
  return document;
}

const named = (nodes: StoredNode[], name: string): StoredNode => nodes.find((node) => node.name === name)!;
type Item = { color_token?: string; width_token?: string; color_opacity?: number };
const item = (nodes: StoredNode[], list: "strokes" | "shadows"): Item => (named(nodes, "Card").surface as Record<string, Item[]>)[list]![0]!;
const seenAt = (page: Page, point: [number, number], color: number[], what: string) => until(async () => (await coloursAt(page, [point]))[0]!, (now) => close(now, color), what);
const picture = async (page: Page, name: string): Promise<void> => {
  if (OUT) await page.screenshot({ path: path.join(OUT, name) });
};

async function library(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption({ label: "Values" });
}
const rows = (page: Page) => page.locator(".lh-library-token-item:visible");
const search = (page: Page) => page.getByRole("searchbox", { name: "Search names, values and descriptions" });
const open = async (page: Page, name: string): Promise<void> => {
  await search(page).fill(name);
  await rows(page).first().locator(".lh-library-row").click();
};

async function closeSheet(page: Page): Promise<void> {
  const sheet = page.locator(".lh-drawer--sheet");
  if (await sheet.count()) {
    await sheet.locator(".lh-drawer-header button").click();
    await sheet.waitFor({ state: "detached" });
  }
}
async function panel(page: Page, which: "layers" | "library" | "inspector"): Promise<void> {
  const buttons = page.locator(".lh-design-panel-controls button");
  if (page.viewportSize()!.width < 700) {
    await buttons.first().waitFor();
    await closeSheet(page);
    await buttons.nth(["layers", "library", "inspector"].indexOf(which)).click();
  } else if (which !== "inspector") await page.getByRole("tab", { name: which === "layers" ? "Layers" : "Library", exact: true }).click();
}

/** Every control in the part is at least 44 px high under a finger; a check box counts with its label. */
async function fits(page: Page, part: string, where: string): Promise<void> {
  const small = await page.locator(part).first().evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>("button, select, textarea, summary, input:not([type=checkbox]), label:has(> input[type=checkbox])"))
      .map((element) => ({ box: element.getBoundingClientRect(), what: `${element.tagName} ${element.getAttribute("aria-label") ?? element.textContent?.slice(0, 40)}` }))
      .filter(({ box }) => box.width > 0 && box.height > 0 && box.height < 43.5)
      .map(({ box, what }) => `${what}: ${Math.round(box.height)}`),
  );
  expect(small, where).toEqual([]);
}

describe("order in variables in the built app", () => {
  it("gives variables to a stroke and a shadow, offers them after the eyedropper, keeps a use outside a new scope and changes many at once", async () => {
    const context = await app.context();
    const page = await context.newPage();
    // Without the eyedropper of a browser the color is taken from the design, the same way everywhere.
    await page.addInitScript(() => Object.defineProperty(window, "EyeDropper", { value: undefined, configurable: true }));
    try {
      const project = await importFile(page, app.base, await pack(design(manyTokens())));
      const edge: [number, number] = [45, 80];
      const below: [number, number] = [120, 150];
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Card");
      await seenAt(page, edge, BLUE, "the stroke is thin at first");

      // A stroke: its color and its width.
      await page.getByRole("combobox", { name: "Token for Stroke 1: color" }).selectOption({ label: "line/ink" });
      await page.getByRole("combobox", { name: "Token for Stroke 1: thickness" }).selectOption({ label: "line/width" });
      await storedWhen(page, project, (nodes) => item(nodes, "strokes").color_token === "ink" && item(nodes, "strokes").width_token === "line-width", "the stroke is bound");
      await seenAt(page, edge, RED, "the stroke has the color and the width of the variables");
      // A shadow, with a share of the variable's color of its own.
      await page.getByRole("combobox", { name: "Token for Shadow 1: color" }).selectOption({ label: "shade/soft" });
      await seenAt(page, below, GREEN, "the shadow has the color of the variable");
      const share = page.getByRole("spinbutton", { name: "Share of the token's color in Shadow 1: color (%)" });
      await share.fill("50");
      await share.press("Enter");
      await storedWhen(page, project, (nodes) => item(nodes, "shadows").color_opacity === 0.5, "the share is stored");
      await seenAt(page, below, [138, 198, 172], "half of the variable's color over white");
      await share.scrollIntoViewIfNeeded();
      await picture(page, "inspector-appearance.png");

      // A change of the variable reaches the stroke.
      await library(page);
      await open(page, "line/width");
      await page.getByLabel("Value", { exact: true }).fill("16");
      await page.getByRole("button", { name: "Save", exact: true }).last().click();
      await seenAt(page, [52, 80], RED, "the stroke follows the changed width");

      // The eyedropper: the color of the badge is the color of line/ink.
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Card");
      await page.getByRole("button", { name: "Fill: choose a color" }).click();
      const picker = page.getByRole("dialog", { name: /^Color: Fill/ });
      await picker.getByRole("button", { name: "Pick a color from the design (Escape ends)" }).click();
      // The left part of the badge: the picker lies over the right side of the design.
      const [x, y] = await pointAt(page, 268, 60);
      await page.mouse.click(x, y);
      await picker.locator('[data-match="line/ink"]').waitFor();
      expect(await picker.locator('[data-match="line/ink"] small').textContent()).toBe("same");
      const before = (await storedProject(page, project)).document.manifest.pages[0]!.nodes;
      expect(named(before, "Card").token_bindings?.fill ?? null).toBeNull();
      await picture(page, "eyedropper-offer.png");
      await picker.getByRole("button", { name: "Use line/ink" }).click();
      await storedWhen(page, project, (nodes) => (named(nodes, "Card").token_bindings as { fill?: { value: string } } | undefined)?.fill?.value === "ink", "the fill is bound only now");
      await page.keyboard.press("Escape");

      // A scope set later: the use stays, is drawn and is shown; the badge is not offered the variable.
      await library(page);
      await open(page, "line/ink");
      const more = page.getByTestId("token-more").locator("details");
      if ((await more.getAttribute("open")) === null) await more.locator("> summary").click();
      for (const place of ["Fill", "Shadow color", "Gradient stops"]) await more.getByRole("checkbox", { name: place, exact: true }).uncheck();
      await rows(page).first().getByText("outside its scope: 1", { exact: false }).waitFor();
      await page.getByTestId("token-more").getByText(/Used outside its scope by: .*Card/).waitFor();
      await seenAt(page, [120, 80], RED, "the fill keeps the color");
      await picture(page, "outside-scope.png");
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Badge");
      const choices = await page.getByRole("combobox", { name: "Color token" }).locator("option").allTextContents();
      expect(choices).toContain("shade/soft");
      expect(choices).not.toContain("line/ink");

      // Many at once, in one undo step.
      await library(page);
      await search(page).fill("copy/");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await page.getByRole("button", { name: /^Choose all \(/ }).click();
      await page.getByRole("combobox", { name: "Move to collection" }).selectOption({ label: "Marketing" });
      await page.locator('[data-collection="Marketing"] .lh-library-token-item').first().waitFor();
      // Saving lags behind the screen: the stored project is read until it holds the change.
      const saved = () => storedJson(page, project);
      const tokensIn = (now: Awaited<ReturnType<typeof saved>>) => now.document.tokens as Array<{ id: string; collection?: string }>;
      const moved = await until(saved, (now) => tokensIn(now).find((entry) => entry.id === "tea")?.collection === "marketing", "the move is saved");
      await page.getByRole("button", { name: "Duplicate", exact: true }).click();
      const doubled = await until(saved, (now) => tokensIn(now).length === 301, "the copy is saved");
      expect(doubled.revision).toBe(moved.revision + 1);
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(saved, (now) => tokensIn(now).length === 300, "one undo takes the copy away");

      // The export names the variables where CSS can hold them.
      const stored = (await storedProject(page, project)).document as unknown as Document;
      const css = exportHtml(stored, { format: "html" }).files.map((file) => file.content).join("\n");
      for (const id of ["ink", "shade", "line-width"]) expect(css, id).toContain(`var(--lh-token-${id})`);
      if (OUT) fs.writeFileSync(path.join(OUT, "export-appearance.html"), css);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 300_000);

  // Firefox has neither a touch screen to emulate nor a coarse pointer.
  it.skipIf(process.env.LH_ENGINE === "firefox")("keeps a list of 300 variables readable and searchable at three widths, in both themes", async () => {
    const context = await app.context({ hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) });
    const page = await context.newPage();
    try {
      const bound = design(manyTokens());
      const card = bound.manifest.pages[0]!.nodes.find((node) => node.name === "Card")!;
      card.surface!.strokes![0]!.color_token = "ink";
      bound.manifest.required_features = [...bound.manifest.required_features!, "tokens.bindings.3"];
      await importFile(page, app.base, await pack(bound));
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width: 1440, height: 1000 });
        if (theme === "dark") await page.getByRole("button", { name: "Toggle theme" }).click();
        for (const [width, height] of [[1440, 1000], [1100, 800], [390, 780]] as const) {
          await page.setViewportSize({ width, height });
          await panel(page, "library");
          await page.getByTestId("library-section").selectOption({ label: "Values" });
          await search(page).fill("");
          await rows(page).first().waitFor();
          // About a hundred rows are drawn; each collection says how many it holds.
          expect(await rows(page).count()).toBe(100);
          const held = await page.locator(".lh-token-section-head .lh-library-meta:visible").allTextContents();
          expect(held.reduce((sum, count) => sum + Number(count), 0)).toBe(300);
          const region = width < 700 ? ".lh-drawer--sheet" : ".lh-library-section:visible";
          await fits(page, region, `the list at ${width}`);
          // Nothing is wider than the panel.
          expect(await page.locator(region).first().evaluate((root) => root.scrollWidth - root.clientWidth), `overflow at ${width}`).toBeLessThanOrEqual(0);
          await picture(page, `list-300-${width}-${theme}.png`);
          await page.getByRole("button", { name: /^Show more/ }).first().click();
          await until(async () => rows(page).count(), (count) => count > 100, "more rows are drawn");
          await search(page).fill("primary/step 0");
          await until(async () => rows(page).count(), (count) => count > 0 && count < 40, "the search narrows the list");
          await page.getByRole("button", { name: "Select", exact: true }).click();
          await page.getByRole("button", { name: /^Choose all \(/ }).click();
          await fits(page, region, `the changes of many at ${width}`);
          // While tokens are chosen the value makes room: no name of a step is cut.
          const cut = await page.locator(".lh-library-token-item .lh-library-name:visible").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent));
          expect(cut.filter((name) => !name?.includes("under the pointer")), `names cut at ${width}`).toEqual([]);
          // The four actions stand on one line, not split by a narrow panel.
          const tops = await page.locator(".lh-token-bar .lh-inspector-button--icon:visible").evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().top)));
          expect(tops, `the actions at ${width}`).toHaveLength(4);
          expect(new Set(tops).size, `the actions at ${width}`).toBe(1);
          await picture(page, `list-select-${width}-${theme}.png`);
          await page.getByRole("button", { name: "Done", exact: true }).click();

          await panel(page, "layers");
          await select(page, "Card");
          await panel(page, "inspector");
          const choice = page.getByRole("combobox", { name: "Token for Stroke 1: color" });
          await choice.scrollIntoViewIfNeeded();
          expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
          await picture(page, `appearance-${width}-${theme}.png`);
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
