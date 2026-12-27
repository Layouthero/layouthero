/**
 * @vitest-environment node
 *
 * What the sixth assessment of the look found in the editor, in the production build in headless Chromium.
 * Each check is a fact of the page: where things stand, what they say, what a press does.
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
const canvas = (page: Page) => page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
/** Chooses a layer in the list, which holds only the rows in sight. */
async function layer(page: Page, name: RegExp, modifiers: Array<"ControlOrMeta"> = []): Promise<void> {
  const row = page.getByRole("treeitem", { name }).first();
  await page.getByRole("treeitem").first().waitFor();
  for (let step = 0; step < 30 && (await row.count()) === 0; step += 1) {
    await page.getByRole("tree").first().hover();
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(60);
  }
  await row.click({ modifiers });
}

/** The example with a page for a computer and one for a phone, opened in Design without the first steps. */
async function onExample(options: BrowserContextOptions, visit: (page: Page, project: string) => Promise<void>, stress = false): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", ...options });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    await page.goto(`${app.base}/projects/new`);
    await page.getByLabel(/Nazwa projektu/).fill("Pracownia");
    await page.getByTestId("starter-option-example-landing").click();
    await page.locator("form button[type=submit]").first().click();
    await canvas(page).waitFor();
    await page.getByRole("button", { name: "Pomiń samouczek" }).click();
    if (stress) {
      await page.evaluate(() => localStorage.setItem("layouthero:layout-stress-v1", "1"));
      await page.reload();
      await canvas(page).waitFor();
    }
    await visit(page, /^.*\/p\/[^/]+/.exec(page.url())![0]);
  } finally {
    await context.close();
  }
}

/** A chosen layer on a phone, with the canvas in sight again. */
async function chooseOnPhone(page: Page, name: RegExp): Promise<void> {
  await page.locator(".lh-design-panel-controls").getByRole("button", { name: "Warstwy", exact: true }).click();
  await layer(page, name);
  await page.keyboard.press("Escape");
  await page.getByTestId("selected-bar").waitFor();
}

describe("the outline of a chosen layer", () => {
  it("of a small one is thin, with its corners on the corners; its sides are taken from outside", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      const outline = page.locator(".lh-canvas-selection");
      await outline.waitFor();
      // At this zoom the text is some 12 px high.
      const at = await box(outline);
      expect(at.height).toBeGreaterThan(8);
      expect(at.height).toBeLessThan(24);
      const look = await outline.evaluate((node) => {
        const frame = node.getBoundingClientRect();
        return {
          line: getComputedStyle(node).outlineWidth,
          handles: [...node.querySelectorAll<HTMLElement>(".lh-canvas-handle")].map((handle) => {
            const drawn = getComputedStyle(handle, "::after");
            const place = handle.getBoundingClientRect();
            const [left, top, size] = [parseFloat(drawn.left), parseFloat(drawn.top), parseFloat(drawn.width)];
            const [x, y] = [place.left + left + size / 2, place.top + top + size / 2];
            return Math.max(Math.min(Math.abs(x - frame.left), Math.abs(x - frame.right)), Math.min(Math.abs(y - frame.top), Math.abs(y - frame.bottom)));
          }),
        };
      });
      expect(look.line).toBe("1px");
      expect(look.handles).toHaveLength(4);
      expect(Math.max(...look.handles)).toBeLessThanOrEqual(0.6);

      const width = page.locator('[data-geometry-field="width"]');
      const height = page.locator('[data-geometry-field="height"]');
      const before = [await width.inputValue(), await height.inputValue()];
      // Its right side, taken 2 px outside: only the width changes.
      await page.mouse.move(at.x + at.width + 2, at.y + at.height / 2);
      await page.mouse.down();
      await page.mouse.move(at.x + at.width - 58, at.y + at.height / 2, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => width.inputValue()).not.toBe(before[0]);
      expect(Number(await width.inputValue())).toBeLessThan(Number(before[0]));
      expect(await height.inputValue()).toBe(before[1]);
    });
  }, 120_000);

  it("of a very low one on a phone is the outline alone", async () => {
    await onExample(PHONE, async (page) => {
      // A phone opens the page close enough to read; far out the layer is low.
      await page.getByRole("button", { name: "Dopasuj stronę" }).click();
      await chooseOnPhone(page, /^Zapowiedź/);
      const outline = page.locator(".lh-canvas-selection");
      expect((await box(outline)).height).toBeLessThan(8);
      expect(await outline.locator(".lh-canvas-handle").evaluateAll((handles) => handles.map((handle) => getComputedStyle(handle, "::after").content))).toEqual(["none", "none", "none", "none"]);
    });
  }, 120_000);
});

describe("commands under a finger", () => {
  it("the menu of a layer is on the screen as a whole, with Delete in sight", async () => {
    await onExample(PHONE, async (page) => {
      await chooseOnPhone(page, /^Zapowiedź/);
      await canvas(page).focus();
      await page.keyboard.press("Shift+F10");
      const menu = page.getByRole("menu");
      await menu.waitFor();
      expect(await menu.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
      const last = await box(menu.getByRole("menuitem").last());
      expect(await menu.getByRole("menuitem").last().innerText()).toMatch(/Usuń/);
      expect(last.y + last.height).toBeLessThanOrEqual(780);
      const small = await menu.getByRole("menuitem").evaluateAll((items) => items.filter((item) => item.getBoundingClientRect().height < 44 || item.getBoundingClientRect().width < 44 || item.scrollWidth > item.clientWidth).map((item) => item.textContent));
      expect(small).toEqual([]);
    });
  }, 120_000);

  it("the bar over the canvas keeps the number of the zoom, and the widths of the page are one list", async () => {
    await onExample(PHONE, async (page) => {
      const zoom = page.locator(".lh-canvas-zoom");
      expect(await zoom.innerText()).toMatch(/\d+%$/);
      const bar = await page.locator(".lh-canvas-topbar > *").evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect()).map(({ top, left, right }) => [Math.round(top), left, right]));
      expect(new Set(bar.map(([top]) => top)).size).toBe(1);
      expect(Math.min(...bar.map(([, left]) => left!))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...bar.map(([, , right]) => right!))).toBeLessThanOrEqual(390);
      expect((await box(zoom)).width).toBeGreaterThan(20);
      const widths = page.getByRole("combobox", { name: "Szerokość podglądu" });
      await widths.selectOption("all");
      await page.getByTestId("width-views-close").click();
      expect(await widths.locator("option:checked").innerText()).toBe("Ramki");
      await widths.selectOption("390");
      expect(await widths.inputValue()).toBe("390");
    });
  }, 120_000);

  it("the rows of the palette are 44 px high and name no keys", async () => {
    await onExample(PHONE, async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      const rows = page.locator(".lh-command-option");
      await rows.first().waitFor();
      expect(Math.min(...(await rows.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height))))).toBeGreaterThanOrEqual(44);
      expect(await rows.locator(".lh-keycap:visible").count()).toBe(0);
    });
  }, 120_000);

  it("the commands of the open page are a menu in its own row", async () => {
    await onExample(PHONE, async (page) => {
      await page.locator(".lh-design-panel-controls").getByRole("button", { name: "Warstwy", exact: true }).click();
      const row = page.locator(".lh-page-row");
      const more = row.getByRole("button", { name: "Akcje aktywnej strony" });
      const [button, tab] = [await box(more), await box(row.locator(".lh-page-tab"))];
      expect(Math.abs(button.y + button.height / 2 - (tab.y + tab.height / 2))).toBeLessThanOrEqual(1);
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
      await more.click();
      await page.getByRole("menuitem", { name: "Zmień nazwę" }).click();
      const name = page.getByLabel("Nazwa strony");
      await name.fill("Start");
      await name.press("Enter");
      await page.getByRole("button", { name: "Start", exact: true }).waitFor();
    });
  }, 120_000);
});

describe("the panels", () => {
  it("the first layer is not pale while the list stands at its beginning", async () => {
    await onExample({ viewport: { width: 1440, height: 2400 } }, async (page) => {
      const filter = page.locator(".lh-layer-filter");
      await filter.waitFor();
      expect(await filter.evaluate((node) => getComputedStyle(node, "::after").opacity)).toBe("0");
      await page.setViewportSize({ width: 1440, height: 700 });
      const list = page.locator(".lh-design-panel[data-panel=layers] .lh-design-panel-scroll");
      expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight + 100)).toBe(true);
      expect(await filter.evaluate((node) => getComputedStyle(node, "::after").opacity)).toBe("0");
      await list.evaluate((node) => node.scrollTo(0, 80));
      await expect.poll(() => filter.evaluate((node) => Number(getComputedStyle(node, "::after").opacity))).toBeGreaterThan(0.9);
    });
  }, 120_000);

  it("the fields of the inspector begin in one column, and every row is as wide as the panel", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Przyciski/);
      const inspector = page.locator(".lh-inspector-panel");
      const rows = await inspector.locator(".lh-inspector-row:not(.lh-inspector-row--wide, .lh-inspector-row--slider)").evaluateAll((items) =>
        items
          .filter((row) => row.getBoundingClientRect().height > 0 && row.children.length === 2)
          .map((row) => ({ name: row.children[0]!.textContent, value: Math.round(row.children[1]!.getBoundingClientRect().left * 2) / 2 })));
      expect(rows.length).toBeGreaterThanOrEqual(4);
      expect(new Set(rows.map((row) => row.value)).size, JSON.stringify(rows)).toBe(1);
      const [audit, row] = [await box(page.getByTestId("edit-audit-toggle")), await box(inspector.locator(".lh-inspector-row").first())];
      expect([audit.x, audit.width].map(Math.round)).toEqual([row.x, row.width].map(Math.round));
    });
  }, 120_000);

  it("a place set by auto layout looks the same with one layer and with several", async () => {
    await onExample({}, async (page) => {
      const look = () => page.locator('[data-geometry-field="x"]').evaluate((field) => [getComputedStyle(field).borderTopStyle, getComputedStyle(field).opacity, (field as HTMLInputElement).readOnly, (field as HTMLInputElement).disabled]);
      await layer(page, /^Zapowiedź/);
      const one = await look();
      await layer(page, /^Opis/, ["ControlOrMeta"]);
      await page.locator(".lh-inspector--multi").waitFor();
      expect(await look()).toEqual(one);
      expect(one).toEqual(["dashed", "1", true, false]);
    });
  }, 120_000);

  it("a layer without a link has no fields of one until they are asked for", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zobacz kolekcję/);
      await page.getByRole("tab", { name: "Prototyp", exact: true }).click();
      const part = page.getByTestId("prototype-section");
      await part.getByTestId("prototype-no-links").waitFor();
      expect(await part.getByRole("combobox").count()).toBe(0);
      await part.getByRole("button", { name: "Dodaj łącze" }).click();
      expect(await part.getByRole("combobox").count()).toBeGreaterThanOrEqual(4);
      await page.keyboard.press("Escape");
      expect(await part.getByRole("combobox").count()).toBe(0);
    });
  }, 120_000);

  it("the library has one list of its sections, and every color keeps its code beside its name", async () => {
    await onExample({}, async (page) => {
      await page.getByRole("tab", { name: "Biblioteka", exact: true }).click();
      const library = page.getByTestId("library-panel");
      const sections = library.getByRole("combobox", { name: "Sekcja biblioteki" });
      expect(await sections.locator("option").allInnerTexts()).toEqual(["Przegląd", "Ikony", "Komponenty", "Kolory", "Typografia", "Odstępy i rogi", "Wartości", "System tokenów", "Wersje i kod"]);
      const cut = await library.locator(".lh-library-token-item").evaluateAll((items) => {
        const bad: string[] = [];
        for (const item of items) {
          const value = item.querySelector<HTMLElement>(".lh-library-meta")!;
          const [row, place] = [item.getBoundingClientRect(), value.getBoundingClientRect()];
          if (value.scrollWidth > value.clientWidth + 1 || place.right > row.right || place.top < row.top || place.bottom > row.bottom) bad.push(item.textContent!);
        }
        return bad;
      });
      expect(cut).toEqual([]);
      expect(await library.getByTestId("artwork-theme-switcher").count()).toBe(1);
      // The heading of a part leads to the section.
      await library.getByRole("button", { name: /^Tokeny kolorów/ }).click();
      expect(await sections.inputValue()).toBe("colors");
      await sections.selectOption("typography");
      expect(await library.getByTestId("artwork-theme-switcher").count()).toBe(0);
    });
  }, 120_000);
});

describe("read from right to left", () => {
  it("the arrow of a list does not lie on its sign, and the end of a name is what is cut", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      const sides = await page.locator(".lh-inspector-panel .lh-inspector-field[data-short]:has(> svg) select").evaluateAll((lists) =>
        lists.map((list) => ({ arrow: getComputedStyle(list).backgroundPositionX, sign: list.parentElement!.querySelector("svg")!.getBoundingClientRect().left - list.getBoundingClientRect().left })));
      expect(sides.length).toBeGreaterThanOrEqual(2);
      for (const { arrow, sign } of sides) {
        expect(sign).toBeLessThan(20);
        expect(arrow).toMatch(/^(right|calc\(100%)/);
      }
      // The bar over the canvas belongs to the application: it begins on the right.
      const [widths, zoom] = [await box(page.locator(".lh-canvas-topbar > *").first()), await box(page.locator(".lh-canvas-zoom-group"))];
      expect(widths.x).toBeGreaterThan(zoom.x);
      expect(await page.locator(".lh-canvas-viewport, .lh-canvas-view").first().evaluate((node) => getComputedStyle(node).direction)).toBe("ltr");
    }, true);
  }, 120_000);
});

describe("said once and whole", () => {
  it("a save that failed has its reason in the bar and one word in the status line", async () => {
    await onExample({}, async (page) => {
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
          if (this.name !== "kv") throw new DOMException("quota", "QuotaExceededError");
          return put.apply(this, args);
        };
      });
      await layer(page, /^Zapowiedź/);
      const name = page.getByLabel("Nazwa", { exact: true });
      await name.fill("Zmiana bez miejsca");
      await name.press("Enter");
      await page.locator(".lh-save-problem-text").filter({ hasText: /brakuje miejsca/ }).waitFor();
      const seen = await page.locator(".lh-statusbar-save").evaluate((bar) => [...bar.children].filter((part) => part.getBoundingClientRect().width > 2).map((part) => (part as HTMLElement).innerText.trim()).filter(Boolean));
      expect(seen[0]).toBe("Niezapisane");
      expect(seen.join(" ")).not.toMatch(/miejsca/);
      expect(await page.locator(".lh-statusbar-save [role=alert]").innerText()).toMatch(/Brak miejsca/);
    });
  }, 120_000);

  it("the newest point of the history has its whole title", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Strona główna \/ komputer/);
      await canvas(page).focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ControlOrMeta+k");
      await page.locator(".lh-command-search").fill("Historia");
      await page.keyboard.press("Enter");
      const title = page.locator(".lh-history-entry-title").first();
      await title.waitFor();
      expect(await title.evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight].every((over) => over <= 1))).toBe(true);
      expect(await page.locator(".lh-history-entry-now").count()).toBe(1);
    });
  }, 120_000);

  it("on a phone the title of a new plan is followed by its description, with the actions beside it", async () => {
    await onExample(PHONE, async (page) => {
      await page.goto(`${app.base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/).fill("Pusty");
      await page.locator("form button[type=submit]").first().click();
      await canvas(page).waitFor();
      await page.goto(`${/^.*\/p\/[^/]+/.exec(page.url())![0]}/plan`);
      await page.getByRole("link", { name: "Podgląd prototypu" }).waitFor();
      const title = page.locator(".lh-titlebar h1");
      const [at, about, actions] = [await box(title), await box(page.locator(".lh-titlebar .lh-subtitle")), await box(page.locator(".lh-titlebar-actions"))];
      expect(Math.abs(at.y + at.height / 2 - (actions.y + actions.height / 2))).toBeLessThanOrEqual(4);
      expect(about.y).toBeGreaterThanOrEqual(actions.y + actions.height - 1);
    });
  }, 120_000);
});
