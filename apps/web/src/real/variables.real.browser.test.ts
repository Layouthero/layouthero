/**
 * @vitest-environment node
 *
 * V5-F05: number, text and on/off tokens in the built app. They are made in the library, given to layers,
 * changed, detached by hand, refused where a change cannot be, exported as CSS and carried to another project.
 * The judge is the stored document, the colors of the canvas and the files the app writes.
 * `V5F05_WRITE=1` keeps the pictures and files as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Token } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import {
  canvasOf,
  close,
  coloursAt,
  createBlank,
  importFile,
  pack,
  pointAt,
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
import { documentOf, layer, words } from "../test/realDoc.ts";

const OUT = process.env.V5F05_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F05") : null;
const WHITE = [255, 255, 255];
const BLUE = [30, 90, 200];
const RED = [200, 40, 60];

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function design(tokens: Token[] = []): Document {
  const nodes = [
    layer("frame", "Screen", [0, 0, 400, 260], { rgb: [255, 255, 255] }),
    layer("rect", "Card", [20, 20, 100, 60], { inside: "Screen", rgb: [30, 90, 200] }),
    layer("text", "Label", [20, 100, 240, 40], { inside: "Screen", rgb: [0, 0, 0], ...words("Coffee", 24) }),
    layer("rect", "Badge", [20, 160, 80, 40], { inside: "Screen", rgb: [200, 40, 60] }),
  ];
  return documentOf("Variables", [nodes], [], tokens);
}

const library = async (page: Page, section: string): Promise<void> => {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption({ label: section });
};
const layersTab = (page: Page) => page.getByRole("tab", { name: "Layers", exact: true }).click();

/** Opens the part of the inspector that gives fields their tokens. */
async function tokensPart(page: Page): Promise<void> {
  const part = page.locator('details[data-section="variables"]:visible');
  if ((await part.getAttribute("open")) === null) await part.locator("> summary").click();
}
const field = (page: Page, property: string) => page.locator(`select[data-variable-field="${property}"]:visible`);
const give = async (page: Page, property: string, token: string): Promise<void> => {
  await tokensPart(page);
  await field(page, property).selectOption({ label: token });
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
  const small = await page.locator(part).first().evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>("button, select, textarea, summary, input:not([type=checkbox]), label:has(> input[type=checkbox])"))
      .map((element) => ({ box: element.getBoundingClientRect(), what: `${element.tagName} ${element.getAttribute("aria-label") ?? element.textContent?.slice(0, 40)}` }))
      .filter(({ box }) => box.width > 0 && box.height > 0 && box.height < 43.5)
      .map(({ box, what }) => `${what}: ${Math.round(box.height)}`),
  );
  expect(small, where).toEqual([]);
}

/** Makes a token with the form of "Values". */
async function make(page: Page, kind: "number" | "text" | "boolean", name: string, value: string | boolean): Promise<void> {
  await page.getByRole("button", { name: "New token" }).click();
  await page.getByLabel("Category").selectOption(kind);
  await page.getByLabel("Token name").fill(name);
  if (typeof value === "boolean") await page.getByRole("checkbox", { name: "On", exact: true }).setChecked(value);
  else await page.getByLabel("Value", { exact: true }).fill(value);
  await page.getByRole("button", { name: "Add token" }).click();
  await page.locator(".lh-library-row", { hasText: name.split(".").pop()! }).first().waitFor();
}

const named = (nodes: StoredNode[], name: string): StoredNode => nodes.find((node) => node.name === name)!;
const bindings = (nodes: StoredNode[], name: string): Record<string, string | null> => (named(nodes, name).token_bindings ?? {}) as Record<string, string | null>;
const tokensOf = (document: StoredDocument): Array<{ id: string; name: string; value: unknown }> => document.tokens as Array<{ id: string; name: string; value: unknown }>;
const idOf = async (page: Page, project: string, name: string): Promise<string> => tokensOf((await storedJson(page, project)).document).find((token) => token.name === name)!.id;
const seenAt = (page: Page, point: [number, number], color: number[], what: string) =>
  until(async () => (await coloursAt(page, [point]))[0]!, (now) => close(now, color), what);
const picture = async (page: Page, name: string): Promise<void> => {
  if (OUT) await page.screenshot({ path: path.join(OUT, name) });
};

describe("number, text and on/off tokens in the built app", () => {
  it("are made, given to layers, changed, detached by hand, refused and exported as CSS", async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const project = await importFile(page, app.base, await pack(design()));
      await library(page, "Values");
      await make(page, "number", "card.width", "200");
      await make(page, "number", "card.height", "80");
      await make(page, "text", "copy.title", "Tea");
      await make(page, "boolean", "promo.shown", false);
      // The form names the kinds as the list does.
      expect(await page.getByLabel("Category").locator("option").allTextContents()).toEqual(["Numbers", "Texts", "On/off", "Typefaces", "Font weights", "Letter case", "Shadows"]);
      await picture(page, "library-values.png");

      // One layer: its width, its text, whether it shows.
      await layersTab(page);
      await select(page, "Card");
      await seenAt(page, [190, 40], WHITE, "before the token the card is narrow");
      await give(page, "width", "card.width");
      await storedWhen(page, project, (nodes) => Boolean(bindings(nodes, "Card").width), "the width is bound");
      await seenAt(page, [190, 40], BLUE, "the card is as wide as the token says");
      // The line of the token stands right under the fields it speaks of.
      const fieldBox = (await page.getByLabel("Width", { exact: true }).boundingBox())!;
      const noteBox = (await page.locator('[data-bound="width"]').first().boundingBox())!;
      expect(noteBox.y - (fieldBox.y + fieldBox.height)).toBeGreaterThanOrEqual(0);
      expect(noteBox.y - (fieldBox.y + fieldBox.height)).toBeLessThan(16);
      await picture(page, "inspector-one-layer.png");

      await select(page, "Label");
      await give(page, "characters", "copy.title");
      await storedWhen(page, project, (nodes) => Boolean(bindings(nodes, "Label").characters), "the text is bound");
      // Many layers at once.
      await select(page, "Card", "Badge");
      await give(page, "height", "card.height");
      await storedWhen(page, project, (nodes) => Boolean(bindings(nodes, "Card").height && bindings(nodes, "Badge").height), "both heights are bound");
      await seenAt(page, [60, 90], BLUE, "the card is as high as the token says");

      await select(page, "Badge");
      await seenAt(page, [60, 180], RED, "the badge shows");
      await give(page, "visible", "promo.shown");
      await seenAt(page, [60, 180], WHITE, "the token hides the badge");
      // The list marks it, and its eye lets go of the token.
      await page.getByRole("treeitem", { name: /^Badge,.*hidden by the token promo\.shown/ }).waitFor();
      await picture(page, "hidden-by-token.png");
      // The row of a hidden layer is marked aria-disabled, which Playwright passes on to its buttons; the eye still works.
      await page.getByTestId("layer-visibility-Badge").click({ force: true });
      await storedWhen(page, project, (nodes) => !bindings(nodes, "Badge").visible, "showing it by hand detaches");
      await page.getByText("Detached: promo.shown.", { exact: false }).first().waitFor();
      await seenAt(page, [60, 180], RED, "the badge shows again");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await seenAt(page, [60, 180], WHITE, "one undo gives the token back");

      // A change of the token reaches the layer.
      await library(page, "Values");
      await page.locator(".lh-library-row", { hasText: "width" }).click();
      await page.getByLabel("Value", { exact: true }).fill("300");
      await page.getByRole("button", { name: "Save", exact: true }).last().click();
      await seenAt(page, [300, 40], BLUE, "the card follows the changed token");

      // By hand: the typed width stays, the token is let go of, and one undo gives it back.
      await layersTab(page);
      await select(page, "Card");
      const width = page.getByLabel("Width", { exact: true });
      expect(await width.inputValue()).toBe("300");
      await width.fill("150");
      await width.press("Enter");
      await storedWhen(page, project, (nodes) => !bindings(nodes, "Card").width && named(nodes, "Card").geometry.width === 150, "the typed width detaches");
      await page.getByText("Detached: card.width.", { exact: false }).first().waitFor();
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, project, (nodes) => Boolean(bindings(nodes, "Card").width), "undo gives the token back");

      // Typing on the canvas makes the text the layer's own and leaves the token alone.
      const [x, y] = await pointAt(page, 40, 116);
      await page.mouse.dblclick(x, y);
      await page.getByRole("textbox", { name: /text/i }).last().waitFor();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Cocoa");
      await page.keyboard.press("ControlOrMeta+Enter");
      const typed = await storedWhen(page, project, (nodes) => !bindings(nodes, "Label").characters, "typing detaches");
      expect((named(typed.manifest.pages[0]!.nodes, "Label").text as { characters: string }).characters).toBe("Cocoa");
      expect(tokensOf((await storedJson(page, project)).document).find((token) => token.name === "copy.title")!.value).toBe("Tea");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, project, (nodes) => Boolean(bindings(nodes, "Label").characters), "undo gives the text token back");

      // A token in use: the layers are named and can be selected.
      await library(page, "Values");
      await page.locator(".lh-library-row", { hasText: "title" }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).last().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByText(/Layers: .*\/ Label\./).waitFor();
      await picture(page, "delete-in-use.png");
      await dialog.getByRole("button", { name: "Show the layers" }).click();
      await layersTab(page);
      await until(
        () => page.getByRole("treeitem", { name: /^Label,/ }).getAttribute("aria-selected"),
        (value) => value === "true",
        "the layer of the token is selected",
      );

      // A cycle: the message names the layers and nothing changes.
      await library(page, "Values");
      await page.getByRole("button", { name: "New token" }).click();
      await page.getByLabel("Category").selectOption("number");
      await page.getByLabel("Token name").fill("card.narrow");
      await page.getByLabel("Takes its value from").selectOption({ label: "card.width" });
      await page.getByRole("button", { name: "Add token" }).click();
      await page.locator(".lh-library-row", { hasText: "narrow" }).waitFor();
      await page.locator(".lh-library-row", { hasText: "width" }).click();
      await page.getByLabel("Takes its value from").selectOption({ label: "card.narrow" });
      // The list shows the new token before it is written; the comparison below needs it written.
      await storedWhen(page, project, (_, document) => JSON.stringify(document.tokens).includes("card.narrow"), "the new token is stored");
      const revision = (await storedProject(page, project)).revision;
      await page.getByRole("button", { name: "Save", exact: true }).last().click();
      await page.getByText(/card\.width would take its value from itself\..*\/ Card/).first().waitFor();
      await picture(page, "cycle-refused.png");
      expect((await storedProject(page, project)).revision).toBe(revision);

      // The CSS of the stored document takes the values from the tokens.
      const stored = (await storedProject(page, project)).document as unknown as Document;
      const css = exportHtml(stored, { format: "html" }).files.map((file) => file.content).join("\n");
      expect(css).toContain(`var(--lh-token-${await idOf(page, project, "card.width")})`);
      expect(css).toContain(`var(--lh-token-${await idOf(page, project, "card.height")})`);
      expect(css).toContain("Tea");
      expect(css).not.toContain("Coffee");
      if (OUT) fs.writeFileSync(path.join(OUT, "export.html"), css);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 300_000);

  // Firefox has neither a touch screen to emulate nor a coarse pointer.
  it.skipIf(process.env.LH_ENGINE === "firefox")("fit a finger and the three window widths, in both themes", async () => {
    const context = await app.context({ hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) });
    const page = await context.newPage();
    try {
      const token = (id: string, kind: Token["kind"]["kind"], value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null }) as Token;
      const document = design([token("card.width", "number", 200), token("card.height", "number", 80), token("copy.title", "text", "Tea"), token("promo.shown", "boolean", false)]);
      const card = document.manifest.pages[0]!.nodes.find((node) => node.name === "Card")!;
      card.token_bindings = { width: parseId("card.width") };
      card.geometry = { ...card.geometry, width: 200 };
      document.manifest.pages[0]!.nodes.find((node) => node.name === "Badge")!.token_bindings = { visible: parseId("promo.shown") };
      await importFile(page, app.base, await pack(document));
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width: 1440, height: 1000 });
        if (theme === "dark") await page.getByRole("button", { name: "Toggle theme" }).click();
        for (const [width, height] of [[1440, 1000], [1100, 800], [390, 780]] as const) {
          await page.setViewportSize({ width, height });
          expect(await page.evaluate(() => window.document.documentElement.dataset.theme)).toBe(theme);
          await panel(page, "library");
          await page.getByTestId("library-section").selectOption({ label: "Values" });
          await page.locator(".lh-library-row", { hasText: "width" }).click();
          await fits(page, width < 700 ? ".lh-drawer--sheet" : ".lh-library-section:visible", `the library at ${width}`);
          if (["1440-light", "390-dark"].includes(`${width}-${theme}`)) await picture(page, `values-${width}-${theme}.png`);
          await panel(page, "layers");
          await select(page, "Card");
          await panel(page, "inspector");
          await tokensPart(page);
          await field(page, "width").scrollIntoViewIfNeeded();
          await fits(page, 'details[data-section="variables"]:visible', `the inspector at ${width}`);
          if (["1100-dark", "390-light"].includes(`${width}-${theme}`)) await picture(page, `tokens-${width}-${theme}.png`);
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

  it("go to another project through the exchange file with no differences", async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const token = (id: string, kind: Token["kind"]["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
        ({ id: { value: id }, name: id, kind: { kind }, value, alias: null, ...extra }) as Token;
      const source = await importFile(
        page,
        app.base,
        await pack(
          design([
            token("card.width", "number", 200, { modes: { light: 200, dark: 180 } }),
            token("card.copy", "number", 0, { alias: { value: "card.width" } }),
            token("copy.title", "text", "Tea {not.a.reference}"),
            token("promo.shown", "boolean", false, { modes: { dark: true } }),
          ]),
        ),
      );
      const exchange = async (): Promise<string> => {
        await library(page, "Overview");
        const details = page.getByTestId("library-exchange");
        if ((await details.getAttribute("open")) === null) await details.locator("> summary").click();
        await details.getByRole("button", { name: /^Show the exchange file/ }).click();
        return details.getByRole("textbox", { name: "Exchange file (DTCG format)", exact: true }).inputValue();
      };
      const first = await exchange();
      const carried = await createBlank(page, app.base, "Carried");
      await library(page, "Overview");
      const details = page.getByTestId("library-exchange");
      if ((await details.getAttribute("open")) === null) await details.locator("> summary").click();
      await details.getByRole("textbox", { name: "Paste an exchange file (DTCG format)" }).fill(first);
      await details.getByRole("button", { name: "Load tokens" }).click();
      await page.getByText("Tokens imported from DTCG: 4.").first().waitFor();
      const second = await exchange();
      expect(JSON.parse(second)).toEqual(JSON.parse(first));
      // The tokens themselves are the same: names, kinds, references and the values of both themes.
      const kept = async (id: string) => tokensOf((await storedJson(page, id)).document);
      await until(() => kept(carried), (tokens) => tokens.length === 4, "the tokens are saved");
      expect(await kept(carried)).toEqual(await kept(source));
      if (OUT) fs.writeFileSync(path.join(OUT, "tokens.dtcg.json"), `${JSON.stringify(JSON.parse(second), null, 2)}\n`);

      // A type the app does not know leaves a report.
      await details.getByRole("textbox", { name: "Paste an exchange file (DTCG format)" }).fill('{"soft":{"$type":"gradient","$value":[]}}');
      await details.getByRole("button", { name: "Load tokens" }).click();
      await details.getByText(/UNSUPPORTED_DTCG_TYPE/).waitFor();
      await details.getByText(/UNSUPPORTED_DTCG_TYPE/).scrollIntoViewIfNeeded();
      await picture(page, "import-unknown-type.png");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 240_000);
});
