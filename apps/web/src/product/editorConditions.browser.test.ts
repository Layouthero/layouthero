/**
 * @vitest-environment node
 *
 * Conditions of use of the editor (package 6) in the production build: the states a person works in, each one
 * measured with `test/pageConditions.ts`: nothing cut, covered or lying on another text, contrast, a name for every
 * control, 44 px for a finger. In Polish and English, light and dark, with interface texts 40% longer in both
 * directions, with long names from the person. The other views are in screens.browser.test.ts.
 * LH_EDITOR_ONLY=<text> keeps the states whose name holds the text; SHOTS=<folder> keeps a picture of every state.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeStorageNotice, serveApp } from "../test/browserApp.ts";
import { importKit } from "../test/kitProject.ts";
import { measureFocus, measurePage } from "../test/pageConditions.ts";

const SHOTS = process.env.SHOTS;
let browser: Browser;
let app: Awaited<ReturnType<typeof serveApp>>;
beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await app?.close();
});

interface Run {
  width: number;
  theme?: "light" | "dark";
  locale?: "pl" | "en";
  /** Interface texts 40% longer and the layout from right to left. */
  stress?: boolean;
  /** With `stress`: the long texts, in the direction of the language. */
  leftToRight?: boolean;
  touch?: boolean;
  longNames?: boolean;
}

const canvas = (page: Page) => page.locator("[data-camera]").first();
const pause = (page: Page, ms = 250) => page.waitForTimeout(ms);
const phone = (page: Page) => page.viewportSize()!.width < 1000;
/** On a phone the panels are windows, opened from the bar: layers, library, inspector. */
async function panel(page: Page, index: 0 | 1 | 2): Promise<void> {
  if (phone(page)) await page.locator(".lh-design-panel-controls button").nth(index).click();
  else if (index < 2) await page.locator(".lh-design-panel [role=tab], .lh-design-left [role=tab]").nth(index).click();
  await pause(page);
}
async function layer(page: Page, name: RegExp, more: RegExp[] = []): Promise<void> {
  await panel(page, 0);
  const list = page.locator(phone(page) ? "[role=dialog] .lh-drawer-content" : ".lh-design-panel-scroll").first();
  // A long list holds only the rows in sight.
  const reach = async (wanted: RegExp) => {
    const row = page.getByRole("treeitem", { name: wanted }).first();
    for (let step = 0; step < 60 && (await row.count()) === 0; step += 1) {
      // Over the part of the list in sight: a hover of the whole tree would first scroll to its middle.
      const at = (await list.boundingBox())!;
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.wheel(0, 150);
      await pause(page, 60);
    }
    return row;
  };
  await (await reach(name)).click();
  for (const other of more) await (await reach(other)).click({ modifiers: ["ControlOrMeta"] });
  if (phone(page)) {
    await page.keyboard.press("Escape");
    await pause(page);
    await panel(page, 2);
  }
  await pause(page);
}
const openAll = (page: Page) => page.evaluate(() => { for (const part of document.querySelectorAll<HTMLDetailsElement>(".lh-inspector details, [role=dialog] details")) part.open = true; });
const tab = async (page: Page, index: number) => {
  await page.locator(phone(page) ? "[role=dialog] [role=tab]" : "aside[data-panel=inspector] [role=tab]").nth(index).click();
  await pause(page, 700);
};
// By name: a section that is added to the list does not move the others.
const libraryTab = async (page: Page, section: string) => {
  await panel(page, 1);
  await page.getByTestId("library-section").selectOption(section);
  await pause(page, 500);
};

/** The states of the editor; each one begins with the project just opened. */
const STATES: Array<[string, (page: Page) => Promise<void>]> = [
  ["opened", async () => {}],
  ["layers", (page) => panel(page, 0)],
  ["frame", async (page) => { await layer(page, /komputer/); await openAll(page); }],
  // On a phone a bar over the canvas names the chosen layer: it stands above the tools.
  ["chosen layer", async (page) => { await layer(page, /^Zapowiedź/); if (phone(page)) { await page.keyboard.press("Escape"); await page.getByTestId("selected-bar").waitFor(); await pause(page); } }],
  ["auto layout", async (page) => { await layer(page, /^Przyciski/); await openAll(page); }],
  ["text", async (page) => { await layer(page, /^Zapowiedź/); await openAll(page); }],
  ["picture", async (page) => { await layer(page, /^Ilustracja/); await openAll(page); }],
  ["instance", async (page) => { await layer(page, /^Zobacz kolekcję/); await openAll(page); }],
  ["several layers", async (page) => { await layer(page, /^Zapowiedź/, [/^Opis/, /^Ilustracja/]); await openAll(page); }],
  ["prototype", async (page) => { await layer(page, /^Zobacz kolekcję/); await tab(page, 1); await openAll(page); }],
  ["code", async (page) => { await layer(page, /^Zapowiedź/); await tab(page, 2); }],
  ...["overview", "components", "colors", "typography", "spacing", "system", "versions"].map((name): [string, (page: Page) => Promise<void>] => [`library: ${name}`, (page) => libraryTab(page, name)]),
  ["library: icons", async (page) => { await libraryTab(page, "icons"); await page.getByTestId("icon-grid").getByRole("button").first().waitFor(); await pause(page); }],
  ["library: a component", async (page) => { await libraryTab(page, "components"); await page.locator(".lh-component-card button").first().click(); await pause(page, 900); }],
  ["library: a color", async (page) => { await libraryTab(page, "colors"); await page.locator(".lh-library-list button").first().click(); await pause(page); }],
  ["assistant", async (page) => {
    if (phone(page)) {
      await page.locator(".lh-design-bar .lh-menu-trigger, .lh-design-bar [aria-haspopup=menu]").last().click();
      await page.getByRole("menuitem", { name: /Asystent AI|AI assistant/ }).click();
    } else await page.locator(".lh-design-bar").getByRole("button", { name: /^(Asystent AI|AI assistant)/ }).click();
    await page.getByTestId("ai-dock").waitFor();
    await pause(page);
  }],
  ["palette", async (page) => { await page.keyboard.press("ControlOrMeta+k"); await pause(page); }],
  ["menu of the canvas", async (page) => { await layer(page, /^Zapowiedź/); if (phone(page)) await page.keyboard.press("Escape"); await canvas(page).focus(); await page.keyboard.press("Shift+F10"); await page.getByRole("menu").waitFor(); }],
  ["menu of the bar", async (page) => { await page.locator(".lh-design-bar [aria-haspopup=menu]").first().click(); await page.getByRole("menu").waitFor(); }],
  // In the menu of the project; on a phone that menu is a part of "More", the last one of the bar.
  ["history", async (page) => { const menus = page.locator(".lh-design-bar [aria-haspopup=menu]"); await (phone(page) ? menus.last() : menus.first()).click(); await page.getByRole("menuitem", { name: /Histor/ }).click(); await page.getByRole("dialog").waitFor(); await pause(page, 900); }],
];

async function each(run: Run, visit: (page: Page, state: string) => Promise<void>): Promise<void> {
  const small = run.width < 1000;
  const context = await browser.newContext({ viewport: { width: run.width, height: small ? 780 : 860 }, colorScheme: run.theme ?? "light", reducedMotion: "reduce", ...(run.touch ? { hasTouch: true, isMobile: true } : {}) });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    const title = run.longNames ? "Przebudowa serwisu zamówień dla klientów hurtowych i detalicznych, wersja trzecia po uwagach" : "Warunki";
    const id = await importKit(page, app.base, "example-landing", title);
    await page.evaluate(([theme, locale, stress]) => {
      localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme, density: "comfortable" }));
      localStorage.setItem("layouthero:locale-v1", locale!);
      localStorage.setItem("layouthero:layout-stress-v1", stress!);
    }, [run.theme ?? "light", run.locale ?? "pl", run.stress ? "1" : "0"]);
    if (run.leftToRight) {
      await context.addInitScript(() => {
        new MutationObserver(() => {
          for (const el of document.querySelectorAll("[dir=rtl]")) el.setAttribute("dir", "ltr");
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["dir"] });
      });
    }
    const url = page.url();
    expect(url).toContain(id);
    for (const [state, reach] of STATES) {
      if (process.env.LH_EDITOR_ONLY && !state.includes(process.env.LH_EDITOR_ONLY)) continue;
      await page.goto(url);
      await canvas(page).waitFor();
      const skip = page.getByRole("button", { name: /Pomiń samouczek|Skip tutorial/ });
      if (await skip.isVisible().catch(() => false)) await skip.click();
      await until(page);
      // The notice about the memory of the browser goes away by itself; it is measured once, where it is the most in the way.
      if (state !== "opened") await closeStorageNotice(page);
      try {
        await reach(page);
      } catch (error) {
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `FAILED-${state.replaceAll(/\W+/g, "-")}.png`) });
        throw new Error(`${state}: ${String(error).split("\n").slice(0, 4).join(" ")}`);
      }
      // The row under the pointer has more buttons; a picture shows the panel at rest.
      if (SHOTS && !run.touch) await page.mouse.move(2, 2);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${Object.entries(run).map(([key, value]) => (value === true ? key : value)).join("-")}-${state.replaceAll(/\W+/g, "-")}.png`) });
      await visit(page, state);
    }
  } finally {
    await context.close();
  }
}
const until = (page: Page) => page.waitForFunction(() => document.querySelector("[data-scene-revision]")?.getAttribute("data-scene-revision") !== "none");

/** With a finger everything is larger: what stands next to something else still has to fit there. */
const beside = (page: Page, state: string): Promise<string[]> =>
  page.evaluate((now) => {
    const problems: string[] = [];
    const box = (element: Element) => element.getBoundingClientRect();
    if (now === "opened") {
      const parts = [...document.querySelectorAll(".lh-canvas-topbar > *")].map(box).filter((rect) => rect.width > 0);
      if (new Set(parts.map((rect) => Math.round(rect.top + rect.height / 2))).size > 1) problems.push("the widths and the zoom are in two rows");
    }
    for (const row of document.querySelectorAll(".lh-library-token-item:has(> .lh-surface-tool)")) {
      const value = row.querySelector(".lh-library-meta > bdi");
      const tool = row.querySelector(".lh-surface-tool")!;
      // On a tablet the button shows in the pressed row alone; one that is not there covers nothing.
      if (getComputedStyle(tool).opacity === "0" && getComputedStyle(tool).pointerEvents === "none") continue;
      if (value && box(value).width > 0 && box(value).right > box(tool).left && box(value).left < box(tool).right) problems.push(`the button covers ${value.textContent}`);
    }
    for (const card of document.querySelectorAll(".lh-component-card")) {
      // The overview shows the components without the button.
      const button = card.querySelector(".lh-component-insert");
      if (!button) continue;
      const [add, frame] = [box(button), box(card)];
      if (add.bottom > frame.bottom + 1 || add.top < box(card.querySelector(".lh-component-picture")!).bottom - 2) problems.push("the button of a component is outside its card or on its picture");
    }
    return problems;
  }, state);

/** A unit drawn over the end of a field stands where the field leaves room for it, in both directions of reading. */
const units = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-unit]")].flatMap((field) => {
    const unit = getComputedStyle(field, "::after");
    const input = field.querySelector("input");
    if (!input || unit.position !== "absolute" || field.getBoundingClientRect().width === 0) return [];
    const { paddingLeft, paddingRight } = getComputedStyle(input);
    const [left, right, width] = [unit.left, unit.right, unit.width].map(parseFloat) as [number, number, number];
    const free = left < right ? parseFloat(paddingLeft) - left - width : parseFloat(paddingRight) - right - width;
    return free < -0.5 ? [`${field.dataset.unit} covers ${input.value} by ${Math.round(-free)} px`] : [];
  }));

/** The chosen section of the library is named whole, and the name of the chosen layer has room for a word. */
const roomForNames = (page: Page): Promise<string[]> =>
  page.evaluate(() => [
    ...[...document.querySelectorAll<HTMLSelectElement>(".lh-library-pick-list")].flatMap((list) => {
      const { font, paddingLeft, paddingRight } = getComputedStyle(list);
      const pen = document.createElement("canvas").getContext("2d")!;
      pen.font = font;
      const name = list.selectedOptions[0]?.textContent ?? "";
      const cut = pen.measureText(name).width - (list.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
      return list.clientWidth > 0 && cut > 1 ? [`the section ${name} is cut by ${Math.round(cut)} px`] : [];
    }),
    ...[...document.querySelectorAll<HTMLElement>(".lh-inspector-layer .lh-inspector-input")].filter((name) => name.clientWidth > 0 && name.clientWidth < 96).map((name) => `the name of a layer has ${name.clientWidth} px`),
  ]);

async function faults(run: Run): Promise<string[]> {
  const found = new Map<string, string>();
  let controls = 0;
  await each(run, async (page, state) => {
    if (run.stress) expect(await page.evaluate(() => document.documentElement.dir)).toBe(run.leftToRight ? "ltr" : "rtl");
    const measured = await measurePage(page, { touch: run.touch });
    controls += measured.controls;
    if (!run.stress) for (const what of await roomForNames(page)) found.set(`names: ${what}`, state);
    for (const what of await units(page)) if (!found.has(`unit: ${what}`)) found.set(`unit: ${what}`, state);
    if (run.touch) for (const what of await beside(page, state)) found.set(`beside: ${what}`, state);
    for (const fault of measured.faults) if (!found.has(`${fault.kind}: ${fault.what}`)) found.set(`${fault.kind}: ${fault.what}`, state);
  });
  expect(controls).toBeGreaterThan(20);
  return [...found].map(([fault, state]) => `${state}: ${fault}`);
}

describe("the editor in the conditions people use it in", () => {
  const RUNS: Array<[string, Run]> = [
    ["1440 px, Polish, light", { width: 1440 }],
    ["1440 px, English, dark", { width: 1440, locale: "en", theme: "dark" }],
    ["1024 px, Polish, dark", { width: 1024, theme: "dark" }],
    ["1280 px, English, light, long names", { width: 1280, locale: "en", longNames: true }],
    ["390 px, Polish, light, with a finger", { width: 390, touch: true }],
    ["390 px, English, dark", { width: 390, locale: "en", theme: "dark" }],
    ["1024 px, with a finger", { width: 1024, touch: true }],
    ["1440 px, texts 40% longer", { width: 1440, stress: true, leftToRight: true }],
    ["1024 px, right to left", { width: 1024, stress: true, theme: "dark" }],
    ["390 px, right to left", { width: 390, stress: true }],
  ];
  // Every run has a browser context and a project of its own, so they go at the same time.
  it.concurrent.each(RUNS)("P6 %s: nothing cut or covered, contrast, names and sizes hold", { timeout: 600_000 }, async (_title, run) => {
    expect(await faults(run)).toEqual([]);
  });

  it.concurrent.each([1440, 390])("P6 %i px: every stop of Tab is on the screen, uncovered and marked", { timeout: 600_000 }, async (width) => {
    const problems: string[] = [];
    await each({ width }, async (page, state) => {
      if (/library|menu|several|picture|palette/.test(state)) return;
      const { faults: found, stops } = await measureFocus(page);
      expect(stops, state).toBeGreaterThan(3);
      problems.push(...found.map((fault) => `${state}: ${fault.what}`));
    });
    expect([...new Set(problems)]).toEqual([]);
  });
});
