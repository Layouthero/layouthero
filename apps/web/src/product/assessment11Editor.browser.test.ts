/**
 * @vitest-environment node
 *
 * What the eleventh assessment of the look found in the editor, in the production build in headless Chromium. Each check is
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

type Box = { x: number; y: number; width: number; height: number };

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

const at = async (page: Page, selector: string): Promise<Box> => (await page.locator(selector).first().boundingBox())!;

/** How far the ink of the letter H in a list lies from the middle of the list, in pixels of CSS: more than nothing is too low. */
async function low(page: Page, list: Locator): Promise<number> {
  await list.evaluate((select: HTMLSelectElement) => {
    select.options[select.selectedIndex]!.text = "HHH";
    select.style.backgroundImage = "none";
  });
  const png = (await list.screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: "image/png" }));
    const paper = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
    paper.drawImage(picture, 0, 0);
    const edge = 4;
    const { data: dots, width, height } = paper.getImageData(edge, edge, picture.width - 2 * edge, picture.height - 2 * edge);
    const rows: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dot = (y * width + x) * 4;
        if (Math.abs(dots[dot]! - dots[0]!) + Math.abs(dots[dot + 1]! - dots[1]!) + Math.abs(dots[dot + 2]! - dots[2]!) > 200) { rows.push(y); break; }
      }
    }
    if (rows.length === 0) throw new Error("no letters");
    return (rows[0]! + rows.at(-1)! + 1) / 2 - height / 2;
  }, png);
}

describe("lists of choice", () => {
  it("the words stand in the middle of the list, level with the arrow, on every page", async () => {
    await onExample({}, async (page) => {
      const project = page.url().replace(/\/design.*$/, "");
      let checked = 0;
      for (const path of [page.url(), `${project}/play`, `${app.base}/projects`, `${app.base}/settings/preferences`]) {
        if (path !== page.url()) await page.goto(path);
        else await layer(page, /^Zapowiedź/);
        await page.locator("select:visible").first().waitFor().catch(() => { throw new Error(`no list on ${path}`); });
        for (const list of await page.locator("select:visible:enabled").all()) {
          await list.scrollIntoViewIfNeeded();
          const name = `${path.replace(app.base, "")} ${await list.evaluate((select: HTMLSelectElement) => select.labels?.[0]?.textContent || select.getAttribute("aria-label") || select.className)}`;
          expect(Math.abs(await low(page, list)), name).toBeLessThanOrEqual(1);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThanOrEqual(6);
    });
  }, 180_000);
});

describe("the canvas", () => {
  it("the size stays at the layer it belongs to, and says only the size", async () => {
    await onExample({}, async (page) => {
      const chip = page.getByTestId("selection-chip");
      const near = async (name: string) => {
        await chip.waitFor();
        const [size, box] = [(await chip.boundingBox())!, await at(page, ".lh-canvas-selection:has([data-testid=selection-chip])")];
        const gap = Math.max(box.x - size.x - size.width, size.x - box.x - box.width, box.y - size.y - size.height, size.y - box.y - box.height, 0);
        expect(gap, name).toBeLessThanOrEqual(60);
        expect(await chip.innerText(), name).toMatch(/^\d+ × \d+$/);
      };
      for (const name of [/^Nagłówek/, /^Zapowiedź/, /^Opis/, /^Ilustracja/]) {
        await layer(page, name);
        await near(String(name));
      }
      await layer(page, /^Zapowiedź/);
      await page.getByRole("treeitem", { name: /^Ilustracja/ }).first().click({ modifiers: ["ControlOrMeta"] });
      await page.locator(".lh-inspector--multi").waitFor();
      await near("several layers");
    });
  }, 120_000);

  it("the outline of a layer ends with the picture of the width it is shown in", async () => {
    await onExample({}, async (page) => {
      await page.getByRole("button", { name: "Wszystkie szerokości" }).click();
      const frame = page.locator(".lh-width-views-frame").first();
      await frame.waitFor();
      expect(await frame.evaluate((node) => getComputedStyle(node).overflow)).toBe("clip");
    });
  }, 120_000);
});

describe("the inspector", () => {
  it("with several layers every row stands in a part with a heading: the sides, the numbers and the turn in one", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      await page.getByRole("treeitem", { name: /^Opis/ }).first().click({ modifiers: ["ControlOrMeta"] });
      const panel = page.locator(".lh-inspector--multi");
      await panel.waitFor();
      const place = panel.locator('[data-section="position"]');
      expect(await place.locator("[data-arrange-rotate-by]").count()).toBe(1);
      const loose = await panel.evaluate((node) => [...node.querySelectorAll("button, input, select")].filter((control) => !control.closest("[data-section]") && !control.closest(".lh-inspector-audit")).map((control) => control.outerHTML.slice(0, 90)));
      expect(loose).toEqual([]);
    });
  }, 120_000);

  it("the sign of a changed value of an instance stays inside the panel, and the list of components is not cut", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zobacz kolekcję/);
      const row = page.locator(".lh-override-row[data-overridden]").first();
      await row.waitFor();
      const facts = await row.evaluate((node) => {
        const sign = getComputedStyle(node, "::before");
        const label = node.querySelector("label")!;
        return { from: parseFloat(sign.left), to: parseFloat(sign.left) + parseFloat(sign.width), words: parseFloat(getComputedStyle(label).paddingLeft) };
      });
      expect(facts.from).toBeGreaterThanOrEqual(0);
      expect(facts.words).toBeGreaterThan(facts.to);
    });
  }, 120_000);
});

describe("the library", () => {
  it("the system of tokens is three parts with short names, and nothing in it takes two lines of a button", async () => {
    await onExample({ viewport: { width: 1024, height: 768 } }, async (page) => {
      await page.getByRole("tab", { name: "Biblioteka", exact: true }).click();
      await page.locator(".lh-library select").first().selectOption({ label: "System tokenów" });
      const part = page.getByTestId("token-exchange");
      await part.waitFor();
      expect(await part.getByRole("button", { name: "Zapisz tokeny do pliku" }).isVisible()).toBe(false);
      await part.locator("summary").first().click();
      await part.locator('input[type="file"]').setInputFiles({ name: "moje-tokeny.json", mimeType: "application/json", buffer: Buffer.from("{}") });
      await part.getByRole("button", { name: "Pokaż, co się zmieni" }).waitFor();
      const lines = await page.getByTestId("token-system").evaluate((node) =>
        [...node.querySelectorAll<HTMLElement>("button:not(.lh-library-row), summary, .lh-inspector-group-label")].filter((item) => item.offsetParent).map((item) => {
          const range = document.createRange();
          range.selectNodeContents(item);
          // The sign beside the words stands half a pixel off them: another line begins below the one before.
          const rows = [...range.getClientRects()].filter((rect) => rect.width > 1 && rect.height > 8).sort((a, b) => a.top - b.top);
          return [item.textContent, rows.filter((rect, index) => index === 0 || rect.top >= rows[index - 1]!.bottom - 3).length] as const;
        }));
      expect(lines.filter(([, count]) => count > 1)).toEqual([]);
      const gaps = await part.evaluate((node) => {
        const boxes = [...node.children].map((child) => child.getBoundingClientRect()).filter((box) => box.height > 0);
        return boxes.slice(2).map((box, index) => box.top - boxes[index + 1]!.bottom);
      });
      expect(Math.min(...gaps)).toBeGreaterThan(5.9);
    });
  }, 120_000);
});

describe("the history", () => {
  it("does not repeat what the canvas said before, and the chosen version differs from the one under the keyboard", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      await page.keyboard.press("ControlOrMeta+d");
      await page.getByRole("button", { name: "Historia", exact: true }).first().click();
      const window = page.getByRole("dialog", { name: "Historia" });
      await window.waitFor();
      expect(await window.locator(".lh-inspector-status").count()).toBe(0);
      const rows = window.locator(".lh-history-entry");
      await rows.nth(1).focus();
      const [chosen, focused] = await rows.evaluateAll((list) => list.slice(0, 2).map((row) => { const look = getComputedStyle(row); return { bar: look.boxShadow, fill: look.backgroundColor }; }));
      expect(chosen!.bar).toContain("inset");
      expect(focused!.bar).toBe("none");
      // What happens in the window itself is told in it.
      await rows.nth(1).click();
      await window.getByRole("button", { name: "Przywróć", exact: false }).click();
      await window.locator(".lh-inspector-status").first().waitFor();
    });
  }, 120_000);
});
