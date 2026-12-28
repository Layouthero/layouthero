/**
 * @vitest-environment node
 *
 * Control states of a set of variants, by hand: five buttons become one set with a State axis, the
 * axis is turned into the state of a control, a value is renamed and keeps its look, looks are
 * chosen, the role becomes Link, each step is undone and redone, and the default variant is
 * refused. Screens at 1440 and 390, light and dark, English and Polish, and one with long names.
 *
 * With `LH_CONTROL_STATES_WRITE=1` the pictures are written to
 * docs/production-plan/evidence/038-control-states.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { parseId, type Document, type Node, type StrokeLayer } from "@layouthero/core";
import { cutOffByNextPage, importFile, pack, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

const OUT = process.env.LH_CONTROL_STATES_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/038-control-states") : null;
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) });
};

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
async function inContext(run: (page: Page) => Promise<void>, options: Parameters<RealApp["context"]>[0] = {}): Promise<void> {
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

interface StoredSet {
  id: string;
  name: string;
  axes: Array<{ name: string; values: string[]; states?: Record<string, string> }>;
  members: Array<{ component_id: string; values: string[] }>;
}
const setOf = (document: StoredDocument) => (document as unknown as { component_sets?: StoredSet[] }).component_sets?.[0];
const componentsOf = (document: StoredDocument) => document.components as unknown as Array<{ id: string; name: string; root_node_id: string; nodes: Array<{ id: string; semantic_role: string | null }> }>;
const rootRoles = (document: StoredDocument) =>
  componentsOf(document).map((component) => component.nodes.find((node) => node.id === component.root_node_id)!.semantic_role);

const VALUES = ["Default", "Hover", "Focus", "Down", "Off"] as const;

/** The look of each state: another fill, another stroke, and a badge only the hover look has. */
const LOOKS: Record<string, { fill: [number, number, number]; stroke: [number, number, number]; width: number; label: string; badge?: boolean }> = {
  Default: { fill: [37, 99, 235], stroke: [23, 37, 84], width: 2, label: "Continue" },
  Hover: { fill: [29, 78, 216], stroke: [255, 255, 255], width: 2, label: "Continue", badge: true },
  Focus: { fill: [37, 99, 235], stroke: [250, 204, 21], width: 3, label: "Continue" },
  Down: { fill: [23, 37, 84], stroke: [23, 37, 84], width: 2, label: "Continue" },
  Off: { fill: [203, 213, 225], stroke: [148, 163, 184], width: 1, label: "Continue" },
};
const strokeOf = (look: { stroke: [number, number, number]; width: number }): StrokeLayer => ({
  id: "s1", visible: true, thickness: look.width, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: look.stroke[0], g: look.stroke[1], b: look.stroke[2], a: 255 },
});
/** A button as a person draws it: a filled frame with a stroke and words in it. */
const button = (key: string, name: string, y: number, look: (typeof LOOKS)[string]): Node[] => [
  { ...layer("frame", key, [40, y, 160, 48], { rgb: look.fill, surface: { strokes: [strokeOf(look)] } }), name },
  { ...layer("text", `${key}-label`, [24, 14, 112, 20], { inside: key, ...words(look.label, 14) }), name: "Label" },
  ...(look.badge ? [{ ...layer("rect", `${key}-badge`, [132, 6, 20, 20], { inside: key, rgb: [255, 255, 255] }), name: "Badge" }] : []),
];
const buttons = (values: readonly string[] = VALUES) => values.flatMap((value, at) => button(`b${at}`, `Button/${value}`, 40 + at * 70, LOOKS[value] ?? LOOKS.Default!));

interface Words {
  layers: string;
  createComponent: string;
  library: string;
  combine: string;
  axisName: (position: number) => string;
  stateAxis: string;
  lookOf: (value: string) => string;
  itIs: string;
}
const EN: Words = {
  layers: "Layers",
  createComponent: "Create component",
  library: "Library",
  combine: "Combine as variants",
  axisName: (position) => `Name of property ${position}`,
  stateAxis: "This axis is the state of a control",
  lookOf: (value) => `Look of ${value}`,
  itIs: "It is a",
};
const PL: Words = {
  layers: "Warstwy",
  createComponent: "Utwórz komponent",
  library: "Biblioteka",
  combine: "Połącz w warianty",
  axisName: (position) => `Nazwa właściwości ${position}`,
  stateAxis: "Ta oś to stan kontrolki",
  lookOf: (value) => `Wygląd ${value}`,
  itIs: "To jest",
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function makeComponents(page: Page, id: string, words: Words, names: readonly string[]): Promise<void> {
  for (const [at, name] of names.entries()) {
    await page.getByRole("tree", { name: words.layers }).getByRole("treeitem", { name: new RegExp(`^${escaped(name)},`) }).click({ button: "right" });
    await page.getByRole("menu").getByRole("menuitem", { name: words.createComponent }).click();
    await storedJsonWhen(page, id, (_, document) => document.components.length === at + 1, `the component of ${name}`);
  }
}

async function combine(page: Page, id: string, words: Words, names: readonly string[]): Promise<void> {
  await page.getByRole("tab", { name: words.library, exact: true }).click();
  await page.getByTestId("library-section").selectOption("components");
  await page.getByTestId("combine-variants-open").click();
  const dialog = page.getByRole("dialog", { name: words.combine });
  for (const name of names) await dialog.getByRole("checkbox", { name, exact: true }).check();
  await dialog.getByLabel(words.axisName(1)).fill("State");
  await dialog.getByTestId("combine-confirm").click();
  await storedJsonWhen(page, id, (_, document) => setOf(document) !== undefined, "the set");
}

async function openVariant(page: Page, words: Words, name: string): Promise<void> {
  await page.getByRole("tab", { name: words.library, exact: true }).click();
  await page.getByTestId("library-section").selectOption("components");
  await page.getByTestId("component-library-list").getByRole("button", { name: new RegExp(`^${escaped(name)}(?=\\s|$)`) }).first().click();
  await page.getByTestId("component-set").waitFor();
}

/** The set panel of the first variant, with its state axis turned on. */
async function turnOn(page: Page, id: string, words: Words, names: readonly string[]): Promise<void> {
  await openVariant(page, words, names[0]!);
  await page.getByRole("checkbox", { name: words.stateAxis }).first().click();
  await storedJsonWhen(page, id, (_, document) => setOf(document)!.axes[0]!.states !== undefined, "the states");
}

describe("control states, by hand", () => {
  it("turns the State axis on, renames a value, chooses looks and a role, undoes and redoes each, and refuses the default variant", T, () =>
    inContext(async (page) => {
      const names = VALUES.map((value) => `Button/${value}`);
      const id = await importFile(page, app.base, await pack(documentOf("States", [buttons(), []]) as Document));
      await makeComponents(page, id, EN, names);
      await combine(page, id, EN, names);
      await turnOn(page, id, EN, names);
      const made = (await storedJson(page, id)).document;
      expect(setOf(made)!.axes[0]).toEqual({ name: "State", values: [...VALUES], states: { hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" } });
      expect(rootRoles(made)).toEqual(["button", "button", "button", "button", "button"]);
      await shot(page, "1-states-on");

      // Rename Hover: the look stays with the value.
      const valueField = page.getByLabel("State: value Hover");
      await valueField.fill("Hovering");
      await valueField.press("Enter");
      await storedJsonWhen(page, id, (_, document) => setOf(document)!.axes[0]!.values.includes("Hovering"), "renamed");
      expect(setOf((await storedJson(page, id)).document)!.axes[0]!.states).toMatchObject({ hover: "Hovering" });

      // Choose looks: Down gives its pressed look up, Off takes the pressed look.
      await page.getByLabel(EN.lookOf("Down")).selectOption("nothing");
      await page.getByLabel(EN.lookOf("Off")).selectOption("pressed");
      const looksChosen = async () => (await storedJson(page, id)).document;
      await until(async () => setOf(await looksChosen())!.axes[0]!.states, (states) => states?.hover === "Hovering" && states?.focus === "Focus" && states?.pressed === "Off" && Object.keys(states).length === 3, "looks chosen");
      await shot(page, "2-looks-chosen");

      // It is a link now.
      await page.getByLabel(EN.itIs).selectOption("link");
      await storedJsonWhen(page, id, (_, document) => rootRoles(document).every((role) => role === "link"), "link role");
      await shot(page, "3-link");

      // Undo every step, redo every step.
      for (let step = 0; step < 5; step += 1) {
        await page.keyboard.press("Control+z");
        await page.waitForTimeout(150);
      }
      await storedJsonWhen(page, id, (_, document) => setOf(document)!.axes[0]!.states === undefined, "all undone");
      for (let step = 0; step < 5; step += 1) {
        await page.keyboard.press("Control+y");
        await page.waitForTimeout(150);
      }
      await until(async () => { const document = (await storedJson(page, id)).document; return { roles: rootRoles(document), states: setOf(document)!.axes[0]!.states }; }, (now) => now.roles.every((role) => role === "link") && now.states?.hover === "Hovering" && now.states?.focus === "Focus" && now.states?.pressed === "Off", "all redone");

      // Removing the default variant would put Hovering, a look, on the default: refused.
      const revision = (await storedJson(page, id)).revision;
      await page.getByTestId("component-set").getByRole("button", { name: "Delete variant" }).click();
      await page.getByRole("alert").waitFor();
      expect(await page.getByRole("alert").textContent()).toContain("Take that look away first.");
      expect((await storedJson(page, id)).revision).toBe(revision);
      await page.getByRole("alert").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(200);
      await shot(page, "4-default-refused");
    }));

  it.each([{ width: 1440 }, { width: 390 }])("shows the state axis at $width px, light and dark, in English and Polish", { timeout: 300_000 }, async ({ width }) => {
    for (const locale of ["en", "pl"] as const) {
      for (const dark of [false, true]) {
        const context: BrowserContext = await app.context();
        const page = await context.newPage();
        context.setDefaultTimeout(15_000);
        try {
          await page.goto(app.base);
          await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "en"));
          const id = await importFile(page, app.base, await pack(documentOf("States", [buttons(), []]) as Document));
          await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          const words = locale === "pl" ? PL : EN;
          const names = VALUES.map((value) => `Button/${value}`);
          // Made by hand at the wide width, then the window shrinks for the picture.
          await makeComponents(page, id, words, names);
          await combine(page, id, words, names);
          await turnOn(page, id, words, names);
          if (dark) await page.locator('button:has-text("Switch to dark theme"), button:has-text("Przełącz na ciemny motyw")').first().click();
          await page.setViewportSize({ width, height: 900 });
          await page.waitForTimeout(300);
          // On a narrow window the panels are windows, opened from the bar; open the variant again.
          if (width < 1000) {
            const libraryButton = page.locator(".lh-design-panel-controls button").nth(1);
            if ((await libraryButton.getAttribute("aria-expanded")) !== "true") await libraryButton.click();
            await page.waitForTimeout(300);
            await page.getByTestId("library-section").filter({ visible: true }).selectOption("components");
            await page.waitForTimeout(300);
            // The narrow list is virtualized: search for the variant, then open it.
            await page.getByLabel(/Search components|Szukaj komponentów/).filter({ visible: true }).fill("Default");
            await page.getByTestId("component-library-list").filter({ visible: true }).getByRole("button", { name: new RegExp(`^${escaped(names[0]!)}\\b`) }).first().click();
          }
          await page.getByTestId("component-set").filter({ visible: true }).evaluate((element) => element.scrollIntoView({ block: "start" }));
          await page.waitForTimeout(200);
          await shot(page, `matrix-${width}-${locale}-${dark ? "dark" : "light"}`);
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
  });

  it("keeps the words whole with long names", T, () =>
    inContext(async (page) => {
      const values = ["Default (resting, calm and ready)", "Hover (pointing at it)", "Focus (keyboard on it)", "Down (pressed under the finger)", "Off (switch is off)"];
      const names = values.map((value) => `Button/${value}`);
      const id = await importFile(page, app.base, await pack(documentOf("States", [buttons(values), []]) as Document));
      await makeComponents(page, id, EN, names);
      await combine(page, id, EN, names);
      await openVariant(page, EN, names[0]!);
      await page.getByRole("checkbox", { name: EN.stateAxis }).first().click();
      await page.waitForTimeout(400);
      await page.getByTestId("component-set").evaluate((element) => element.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(200);
      await shot(page, "5-long-names");
    }));
});
