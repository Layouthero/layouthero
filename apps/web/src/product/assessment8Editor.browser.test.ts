/**
 * @vitest-environment node
 *
 * What the eighth assessment of the look found in the editor, in the production build in headless Chromium. Each check is
 * a fact of the page: where things stand, what they say, what a press does.
 */
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveApp } from "../test/browserApp.ts";

let app: Awaited<ReturnType<typeof serveApp>>;
let browser: Browser;

beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true };
const box = async (part: Locator) => (await part.boundingBox())!;
const saved = (page: Page) => page.locator(".lh-statusbar-save").getByText("Zapisano", { exact: false }).first().waitFor();

async function layer(page: Page, name: RegExp): Promise<void> {
  const row = page.getByRole("treeitem", { name }).first();
  await page.getByRole("treeitem").first().waitFor();
  for (let step = 0; step < 30 && (await row.count()) === 0; step += 1) {
    await page.getByRole("tree").first().hover();
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(60);
  }
  await row.click();
}

/** The example of a landing page, opened in Design. */
async function onExample(options: BrowserContextOptions, visit: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", ...options });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    await page.goto(`${app.base}/projects/new`);
    await page.getByLabel(/Nazwa projektu/).fill("Pracownia");
    await page.getByTestId("starter-option-example-landing").click();
    await page.locator("form button[type=submit]").first().click();
    await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
    await page.getByRole("button", { name: "Pomiń samouczek" }).click();
    await visit(page);
  } finally {
    await context.close();
  }
}

describe("the inspector", () => {
  it("has no row of dead buttons, and its steps of the order stand in the column of the values", async () => {
    await onExample({}, async (page) => {
      const panel = page.locator(".lh-inspector-panel");
      const align = panel.locator('[data-arrange-action^="align-"]');
      await layer(page, /komputer/);
      await panel.getByRole("group", { name: "Kolejność" }).waitFor();
      expect(await align.count()).toBe(0);
      // The order and the kind of layout: the same left and right edge.
      const [order, layout] = [await box(panel.locator(".lh-inspector-order")), await box(panel.locator('[data-section="layout"] .lh-icon-choice').first())];
      expect(Math.abs(order.x - layout.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(order.x + order.width - layout.x - layout.width)).toBeLessThanOrEqual(1);
      // The two turns take the column of the numbers above them.
      const [turns, height] = [await box(panel.locator(".lh-arrange-buttons--turn")), await box(panel.getByLabel("Wysokość", { exact: false }).first())];
      expect(Math.abs(turns.x + turns.width - height.x - height.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(turns.x - height.x)).toBeLessThanOrEqual(24);
    });
  }, 120_000);

  it("a link of the prototype is changed in its row, and one undo brings it back", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      await page.locator(".lh-inspector-panel, aside[data-panel=inspector]").first().getByRole("tab", { name: "Prototyp" }).or(page.getByRole("button", { name: "Prototyp", exact: true })).first().click();
      await page.getByTestId("prototype-open-form").click();
      await page.getByTestId("prototype-add").click();
      const row = page.locator("[data-prototype-edit]");
      await row.waitFor();
      const before = await row.innerText();
      await row.click();
      await page.getByTestId("prototype-trigger").selectOption("after_delay");
      await page.getByRole("button", { name: "Zapisz łącze" }).click();
      await expect.poll(() => row.innerText()).not.toBe(before);
      expect(await row.count()).toBe(1);
      expect(await row.evaluate((button) => button === document.activeElement)).toBe(true);
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(() => row.innerText()).toBe(before);
    });
  }, 120_000);
});

describe("the code of a layer", () => {
  it("a word with a hyphen is never cut after the hyphen", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      await page.getByRole("tab", { name: "Kod" }).or(page.getByRole("button", { name: "Kod", exact: true })).first().click();
      const words = page.getByTestId("inspect-css-code").locator(".lh-code-word");
      await words.first().waitFor();
      const lines = await words.evaluateAll((all) => all.map((word) => {
        const room = word.closest("code")!.getBoundingClientRect().width;
        const free = Object.assign(word.cloneNode(true) as HTMLElement, { style: "position:absolute;max-width:none;white-space:nowrap" });
        word.parentElement!.append(free);
        const fits = free.getBoundingClientRect().width <= room;
        free.remove();
        return { word: word.textContent, fits, height: Math.round(word.getBoundingClientRect().height) };
      }));
      expect(lines.find(({ word }) => word === "sans-serif")).toMatchObject({ fits: true });
      // The name of a token or a layer may be longer than the panel; every other word stands in one line.
      const line = Math.min(...lines.map(({ height }) => height));
      expect(lines.filter(({ fits, height }) => fits && height > line)).toEqual([]);
    });
  }, 120_000);
});

describe("the list of layers", () => {
  it("a frame with auto layout has a picture of its own", async () => {
    await onExample({}, async (page) => {
      await page.getByRole("treeitem").first().waitFor();
      const kinds = await page.locator(".lh-layer-row .lh-kind-icon").evaluateAll((icons) => icons.map((icon) => icon.getAttribute("data-kind")));
      expect(kinds.some((kind) => kind?.startsWith("layout-"))).toBe(true);
    });
  }, 120_000);
});

describe("a conflict of two tabs", () => {
  it("is explained once: in the bar; the line at the foot says one word, on the left, and no save is offered", async () => {
    await onExample({}, async (page) => {
      await saved(page);
      const second = await page.context().newPage();
      await second.addInitScript(() => { (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel = undefined; });
      await second.goto(page.url());
      for (const [tab, name] of [[page, "Z pierwszej karty"], [second, "Z drugiej karty"]] as const) {
        await tab.bringToFront();
        await layer(tab, /^Zapowiedź/);
        const field = tab.getByLabel("Nazwa", { exact: true });
        await field.fill(name);
        await field.press("Enter");
        if (tab === page) { await tab.waitForTimeout(300); await saved(tab); }
      }
      await second.getByTestId("conflict-save-copy").first().waitFor();
      const line = second.locator(".lh-statusbar-save");
      const seen = await line.evaluate((bar) => [...bar.children].filter((part) => part.getBoundingClientRect().width > 2).map((part) => [(part as HTMLElement).innerText.trim(), Math.round(part.getBoundingClientRect().left)] as const));
      expect(seen.filter(([text]) => /Konflikt kart|inna karta/i.test(text))).toEqual([]);
      const word = seen.find(([text]) => text === "Niezapisane")!;
      expect(word[1]).toBe(Math.min(...seen.map(([, left]) => left)));
      // Read aloud it still says what happened.
      expect(await line.getByRole("alert").innerText()).toMatch(/Konflikt kart/);
      expect(await second.locator(".lh-bar-save").evaluate((button) => getComputedStyle(button).opacity)).toBe("0");
    });
  }, 120_000);
});

describe("on a phone", () => {
  it("the tools give the assistant their place until it closes", async () => {
    await onExample(PHONE, async (page) => {
      const tools = page.locator(".lh-tool-pill");
      const stage = await box(page.locator(".lh-canvas-stage"));
      expect(await tools.isVisible()).toBe(true);
      await page.locator(".lh-bar-more button, .lh-bar-more").first().click();
      await page.getByRole("menuitem", { name: /Asystent/ }).click();
      const dock = page.getByTestId("ai-dock");
      await dock.waitFor();
      await expect.poll(() => tools.isVisible()).toBe(false);
      const at = await box(dock);
      expect(stage.y + stage.height - (at.y + at.height)).toBeLessThanOrEqual(12);
      await dock.getByRole("button", { name: /Zamknij/ }).first().click();
      await expect.poll(() => tools.isVisible()).toBe(true);
    });
  }, 120_000);

  it("the inspector begins with its tabs, the way out stands beside them, and all numbers of a layer are in sight", async () => {
    await onExample(PHONE, async (page) => {
      const controls = page.locator(".lh-design-panel-controls");
      await controls.getByRole("button", { name: "Warstwy", exact: true }).click();
      await layer(page, /telefon/);
      await page.keyboard.press("Escape");
      await controls.getByRole("button", { name: "Inspektor", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Inspektor" });
      const [tabs, close] = [await box(sheet.locator(".lh-inspector-tabs")), await box(sheet.getByRole("button", { name: /Zamknij/ }).first())];
      expect(Math.abs(tabs.y + tabs.height / 2 - close.y - close.height / 2)).toBeLessThanOrEqual(2);
      expect(tabs.x + tabs.width).toBeLessThanOrEqual(close.x + 1);
      for (const name of ["X", "Y", "Szerokość", "Wysokość", "Obrót"]) {
        const field = await box(sheet.locator("input").and(page.getByLabel(new RegExp(`^${name}`))).first());
        expect(field.y + field.height, name).toBeLessThanOrEqual(780);
      }
    });
  }, 120_000);

  it("a menu names its commands without the keys", async () => {
    await onExample({ viewport: { width: 390, height: 780 } }, async (page) => {
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').click({ button: "right", position: { x: 150, y: 260 } });
      const menu = page.getByRole("menu").first();
      await menu.waitFor();
      expect(await menu.locator(".lh-keycap:visible").count()).toBe(0);
    });
  }, 120_000);
});
