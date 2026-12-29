/**
 * @vitest-environment node
 *
 * What the tenth assessment of the look found in the editor, in the production build in headless Chromium. Each check is
 * a fact of the page: where things stand, what they say, what a press does.
 */
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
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

const TABLET: BrowserContextOptions = { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true };
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true };

/** The example of a landing page, opened in Design. */
async function onExample(options: BrowserContextOptions, visit: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", ...options });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    await page.goto(`${app.base}/projects/new`);
    await page.getByLabel(/Nazwa projektu/).fill("Strona pracowni ceramiki");
    await page.getByTestId("starter-option-example-landing").click();
    await page.locator("form button[type=submit]").first().click();
    await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
    await page.getByRole("button", { name: "Pomiń samouczek" }).click();
    await visit(page);
  } finally {
    await context.close();
  }
}

const rect = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;

async function library(page: Page, section: string): Promise<void> {
  await page.getByRole("tab", { name: "Biblioteka", exact: true }).click();
  await page.locator(".lh-library select").first().selectOption({ label: section });
}

describe("a tablet under a finger", () => {
  it("a hidden layer keeps its name in one line, and the commands of the chosen layer are one strip (assessment 14)", async () => {
    await onExample(TABLET, async (page) => {
      await page.getByRole("treeitem", { name: /^Zapowiedź/ }).first().click();
      const strip = await page.locator(".lh-inspector-layer > :is(.lh-inspector-flag, .lh-inspector-remove)").evaluateAll((all) => all.map((it) => it.getBoundingClientRect()).map(({ left, right, top, height }) => ({ left, right, top, height })));
      expect(strip).toHaveLength(3);
      strip.slice(1).forEach((at, index) => {
        expect(Math.abs(at.left - strip[index]!.right)).toBeLessThan(1);
        expect(at.top).toBe(strip[0]!.top);
      });
      for (const at of strip) expect(at.height).toBeGreaterThanOrEqual(44);

      await page.getByRole("treeitem", { name: /^Ilustracja: naczynia/ }).first().click();
      await page.locator(".lh-inspector-layer > .lh-inspector-flag").nth(1).click();
      const hidden = page.locator(".lh-layer-row:has(> .lh-layer-actions > .lh-layer-action--on) > .lh-layer-name").first();
      await hidden.waitFor();
      expect(await hidden.innerText()).toBe("Ilustracja: naczynia");
      expect(await hidden.evaluate((name) => name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight))).toBeLessThan(1.5);
    });
  }, 90_000);

  it("the lists of an editor window are as high as a finger needs", async () => {
    await onExample(TABLET, async (page) => {
      await page.getByRole("treeitem", { name: /^Zapowiedź/ }).first().click();
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.locator(".lh-command-search").fill("rename layers");
      await page.keyboard.press("Enter");
      const scope = page.getByRole("dialog").getByRole("combobox", { name: "Zakres" });
      expect((await scope.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    });
  }, 90_000);

  it("the whole menu of a layer is in the window, and no command is broken inside a word", async () => {
    await onExample(TABLET, async (page) => {
      await page.getByRole("treeitem", { name: /^Zapowiedź/ }).first().click();
      await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
      await page.keyboard.press("Shift+F10");
      const menu = page.getByRole("menu");
      await menu.waitFor();
      const facts = await menu.evaluate((pop) => ({
        hidden: pop.scrollHeight - pop.clientHeight,
        low: [...pop.querySelectorAll("[role=menuitem]")].filter((item) => item.getBoundingClientRect().height < 43.5).length,
        broken: [...pop.querySelectorAll<HTMLElement>("[role=menuitem] > span")].filter((name) => {
          const range = document.createRange();
          const text = name.firstChild as Text;
          return [...text.data.matchAll(/\S+/g)].some((word) => {
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            return new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size > 1;
          });
        }).map((name) => name.textContent),
      }));
      expect(facts).toEqual({ hidden: 0, low: 0, broken: [] });
      const at = (await menu.boundingBox())!;
      expect(at.y).toBeGreaterThanOrEqual(0);
      expect(at.y + at.height).toBeLessThanOrEqual(768);
    });
  }, 90_000);

  it("the name of the project stands beside the name of the app, and the size of a layer not on the name of its frame", async () => {
    await onExample(TABLET, async (page) => {
      const brand = await rect(page, ".lh-brand > span, .lh-brand");
      const letters = await page.locator(".lh-brand").evaluate((box) => { const range = document.createRange(); range.selectNodeContents(box); return range.getBoundingClientRect().right; });
      expect((await rect(page, ".lh-bar-project")).x).toBeGreaterThanOrEqual(Math.max(letters, brand.x + brand.width) - 1);
      await page.getByRole("treeitem", { name: /^Zapowiedź/ }).first().click();
      const chip = (await page.getByTestId("selection-chip").boundingBox())!;
      for (const name of await page.locator(".lh-frame-name-words").all()) {
        const words = (await name.boundingBox())!;
        const apart = chip.y + chip.height <= words.y || chip.y >= words.y + words.height || chip.x + chip.width <= words.x || chip.x >= words.x + words.width;
        expect(apart, JSON.stringify({ chip, words })).toBe(true);
      }
    });
  }, 90_000);
});

describe("the library", () => {
  it.each([["a mouse", {}], ["a finger", TABLET]] as const)("name and value of a token stand on one line with the values in one column (%s)", async (_, options) => {
    await onExample(options, async (page) => {
      await library(page, "Kolory");
      const rows = await page.locator(".lh-library-row").evaluateAll((all) => all.map((row) => {
        const [name, value] = [row.querySelector(".lh-library-name")!.getBoundingClientRect(), row.querySelector(".lh-library-meta")!.getBoundingClientRect()];
        return { line: Math.abs(name.top + name.height / 2 - value.top - value.height / 2) < 3, end: Math.round(value.right) };
      }));
      expect(rows.length).toBeGreaterThanOrEqual(6);
      expect(rows.every((row) => row.line)).toBe(true);
      expect(new Set(rows.map((row) => row.end)).size).toBe(1);
    });
  }, 90_000);

  it("a colour of a background is measured with the text on it, a colour of a text with the canvas", async () => {
    await onExample({}, async (page) => {
      await library(page, "Kolory");
      const preview = page.getByTestId("color-contrast-preview");
      await page.locator(".lh-library-row", { hasText: "strona" }).click();
      expect(await preview.locator("option").first().textContent()).toBe("Tło tekstu: tekst/główny");
      expect(await preview.locator("li[data-low]").count()).toBe(0);
      await page.locator(".lh-library-row", { hasText: "główny" }).click();
      expect(await preview.locator("option").first().textContent()).toBe("Domyślne tło płótna");
    });
  }, 90_000);
});

describe("a phone", () => {
  it("an open panel leaves the rest of the window to the design, and the zoom comes back with the panel closed", async () => {
    await onExample(PHONE, async (page) => {
      const bar = page.locator(".lh-canvas-topbar");
      expect(await bar.isVisible()).toBe(true);
      await page.getByRole("button", { name: "Inspektor", exact: true }).click();
      await page.locator(".lh-drawer--sheet").waitFor();
      expect(await bar.isVisible()).toBe(false);
      await page.locator(".lh-drawer-close").click();
      expect(await bar.isVisible()).toBe(true);
    });
  }, 90_000);
});
