/**
 * @vitest-environment node
 *
 * What the ninth assessment of the look found in the editor, in the production build in headless Chromium. Each check is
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

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true };
type Box = { x: number; y: number; width: number; height: number };
const over = (a: Box, b: Box) => a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1 && a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1;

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

describe("the canvas", () => {
  it("the size of the chosen layer lies on no text of the design when a place without it is beside the layer", async () => {
    await onExample({}, async (page) => {
      const chip = page.getByTestId("selection-chip");
      const boxes = new Map<string, Box>();
      const names = [/^Zapowiedź/, /^Nagłówek/, /^Opis/];
      const at = new Map<string, Box>();
      for (const name of names) {
        await layer(page, name);
        await chip.waitFor();
        boxes.set(String(name), (await page.locator(".lh-canvas-selection").first().boundingBox())!);
        at.set(String(name), (await chip.boundingBox())!);
      }
      // The heading has its neighbours as near as the size is high, so there the size lies under it as in every design tool.
      at.delete(String(names[1]));
      for (const [chosen, label] of at) {
        for (const [other, text] of boxes) expect(over(label, text), `${chosen}: ${JSON.stringify(label)} on ${other} ${JSON.stringify(text)}`).toBe(false);
      }
    });
  }, 120_000);

  it("a phone opens the page on a frame that can be read; the button shows the whole page", async () => {
    await onExample(PHONE, async (page) => {
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      const zoom = async () => Number((await canvas.getAttribute("data-camera"))!.split(",")[2]);
      await expect.poll(zoom).toBeGreaterThan(0.6);
      await page.getByRole("button", { name: "Dopasuj stronę" }).click();
      await expect.poll(zoom).toBeLessThan(0.25);
    });
  }, 120_000);
});

describe("the panels", () => {
  it("a file of tokens is asked for in the words of the app, and its text waits behind a line", async () => {
    await onExample({}, async (page) => {
      await page.getByRole("tab", { name: "Biblioteka", exact: true }).click();
      const place = page.locator(".lh-library select").first();
      await place.selectOption({ label: "System tokenów" });
      const part = page.getByTestId("token-exchange");
      await part.locator("summary").first().click();
      await part.getByRole("button", { name: "Wczytaj plik tokenów" }).waitFor();
      expect(await part.locator('input[type="file"]').isVisible()).toBe(false);
      expect(await part.locator("textarea").isVisible()).toBe(false);
      await part.locator('input[type="file"]').setInputFiles({ name: "moje-tokeny.json", mimeType: "application/json", buffer: Buffer.from("{}") });
      await part.getByText("Wczytany plik: moje-tokeny.json").waitFor();
      expect(await part.getByRole("button", { name: "Pokaż, co się zmieni" }).isEnabled()).toBe(true);
    });
  }, 120_000);

  it("on a tablet the assistant and the export say their names, and nothing in the header is cut", async () => {
    await onExample({ viewport: { width: 1024, height: 768 } }, async (page) => {
      const header = page.locator("header.lh-header, .lh-header").first();
      expect(await header.locator(".lh-bar-assistant .lh-bar-short").isVisible()).toBe(true);
      expect(await header.locator(".lh-bar-export .lh-bar-text").isVisible()).toBe(true);
      const facts = await header.evaluate((node) => {
        const parts = [...node.querySelectorAll<HTMLElement>(".lh-header-brand, .lh-stages, .lh-header-actions")].map((part) => part.getBoundingClientRect());
        return { over: node.scrollWidth - node.clientWidth, gaps: parts.slice(1).map((part, index) => part.left - parts[index]!.right) };
      });
      expect(facts.over).toBeLessThanOrEqual(0);
      for (const gap of facts.gaps) expect(gap).toBeGreaterThanOrEqual(0);
    });
  }, 120_000);
});
