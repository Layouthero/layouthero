/**
 * @vitest-environment node
 *
 * What the seventh assessment of the look found in the editor, the header and the plan, in the production build in
 * headless Chromium. Each check is a fact of the page: where things stand, what they say, what a press does.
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
const saved = (page: Page) => page.locator(".lh-statusbar-save").getByText("Zapisano", { exact: false }).first().waitFor();

/** Chooses a layer in the list, which holds only the rows in sight. */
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

/** A new project, empty or from an example, opened in Design. */
async function onProject(options: BrowserContextOptions, example: string | null, visit: (page: Page, project: string) => Promise<void>, keepTutorial = false): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", acceptDownloads: true, ...options });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    await page.goto(`${app.base}/projects/new`);
    await page.getByLabel(/Nazwa projektu/).fill("Pracownia");
    if (example) await page.getByTestId(`starter-option-${example}`).click();
    await page.locator("form button[type=submit]").first().click();
    await canvas(page).waitFor();
    if (!keepTutorial) await page.getByRole("button", { name: "Pomiń samouczek" }).click();
    await visit(page, /^.*\/p\/[^/]+/.exec(page.url())![0]);
  } finally {
    await context.close();
  }
}
const onExample = (options: BrowserContextOptions, visit: (page: Page, project: string) => Promise<void>) => onProject(options, "example-landing", visit);

describe("one header on every stage", () => {
  const name = (page: Page) => page.locator(".lh-header .lh-bar-project");
  const preview = (page: Page) => page.locator(".lh-header").getByTestId("open-prototype-preview");
  const output = (page: Page) => page.locator(".lh-header .lh-bar-export");

  it.each([1440, 1024])("the name, the stages, the preview and the export stand in the same places at %i px", async (width) => {
    await onExample({ viewport: { width, height: 900 } }, async (page, project) => {
      const places: Record<string, number[]> = {};
      for (const stage of ["design", "plan", "explore", "review", "deliver"]) {
        await page.goto(`${project}/${stage}`);
        await output(page).waitFor();
        await page.locator(".lh-main h1, .lh-canvas-viewport, [role=application]").first().waitFor();
        // With the stand-in typeface the name of the app is a few pixels wider or narrower.
        await page.evaluate(() => document.fonts.ready);
        const [title, stages, play, out] = [await box(name(page)), await box(page.locator(".lh-header nav").first()), await box(preview(page)), await box(output(page))];
        places[stage] = [title.x, stages.x, play.x + play.width, out.x + out.width].map(Math.round);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), stage).toBeLessThanOrEqual(0);
      }
      const [first, ...others] = Object.values(places);
      // The parts of a pixel are not the same everywhere.
      for (const place of others) place.forEach((at, index) => expect(Math.abs(at - first![index]!), JSON.stringify(places)).toBeLessThanOrEqual(1));
    });
  }, 180_000);

  it("its menus work outside Design: the project file at once, the web page and the images on Deliver, the preview and back", async () => {
    await onExample({}, async (page, project) => {
      await page.goto(`${project}/plan`);
      await output(page).click();
      const file = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: /\.lhproj/ }).click();
      expect((await file).suggestedFilename()).toMatch(/\.lhproj$/);
      await page.getByTestId("editor-notice").waitFor();

      await output(page).click();
      await page.getByRole("menuitem", { name: /Strona WWW i kod/ }).click();
      await page.waitForURL(/\/deliver/);

      await page.goto(`${project}/review`);
      await preview(page).click();
      await page.waitForURL(/\/play/);
      await page.goBack();
      await page.waitForURL(/\/review/);

      await name(page).click();
      await page.getByRole("menuitem", { name: /Wszystkie projekty/ }).click();
      await page.waitForURL(/\/projects$/);
    });
  }, 120_000);
});

describe("on a phone", () => {
  it("the inspector is a sheet of at most half the screen, with the chosen layer over it", async () => {
    await onExample(PHONE, async (page) => {
      const controls = page.locator(".lh-design-panel-controls");
      const zoom = async () => Number((await canvas(page).getAttribute("data-camera"))!.split(",")[2]);
      // The whole page is small enough that the sheet has something to come closer to.
      await page.getByRole("button", { name: "Dopasuj stronę" }).click();
      const before = await zoom();
      await controls.getByRole("button", { name: "Warstwy", exact: true }).click();
      await layer(page, /^Nagłówek/);
      await page.keyboard.press("Escape");
      await page.getByTestId("selected-bar").waitFor();
      await controls.getByRole("button", { name: "Inspektor", exact: true }).click();
      const sheet = page.locator(".lh-drawer--sheet");
      await sheet.waitFor();
      await expect.poll(async () => Math.round((await box(sheet)).height)).toBeLessThanOrEqual(392);
      const over = await box(sheet);
      expect(Math.round(over.y + over.height)).toBe(780);
      const outline = page.locator(".lh-canvas-selection");
      await expect.poll(async () => { const at = await box(outline); return at.y + at.height <= over.y; }).toBe(true);
      expect((await box(outline)).y).toBeGreaterThanOrEqual((await box(canvas(page))).y - 1);
      // Large enough to see what changes there; the zoom of before comes back when the sheet is closed.
      const near = await zoom();
      expect(near).toBeGreaterThanOrEqual(0.4);
      // The design over the sheet is seen as it is, without a veil.
      expect(await page.locator(".lh-drawer-backdrop--clear").evaluate((node) => getComputedStyle(node).backgroundColor)).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      await page.keyboard.press("Escape");
      await expect.poll(zoom).toBeCloseTo(before, 3);
    });
  }, 120_000);
});

describe("the canvas says what is chosen", () => {
  it("the size of the chosen layer is always shown, on the canvas and in view", async () => {
    await onExample({}, async (page) => {
      for (const name of [/^Nagłówek/, /^Zapowiedź/, /^Zobacz kolekcję/, /^Strona główna \/ komputer/]) {
        await layer(page, name);
        const chip = page.getByTestId("selection-chip");
        await chip.waitFor();
        expect(await chip.innerText(), String(name)).toMatch(/(^| · )\d+(,\d+)? × \d+(,\d+)?$/);
        const [at, view] = [await box(chip), await box(canvas(page))];
        expect(at.y, String(name)).toBeGreaterThanOrEqual(view.y);
        expect(at.y + at.height, String(name)).toBeLessThanOrEqual(view.y + view.height);
        expect(at.x, String(name)).toBeGreaterThanOrEqual(view.x);
        expect(at.x + at.width, String(name)).toBeLessThanOrEqual(view.x + view.width);
      }
    });
  }, 120_000);

  it("a layer chosen on the canvas is in sight in the list, and every level of the list goes in by the same step", async () => {
    await onExample({ viewport: { width: 1440, height: 620 } }, async (page) => {
      const list = page.getByRole("tree").first();
      await page.getByRole("treeitem").first().waitFor();
      const steps = await list.evaluate((node) => {
        const at = new Map<number, number>();
        for (const row of node.querySelectorAll<HTMLElement>("[role=treeitem]")) at.set(Number(row.getAttribute("aria-level")), parseFloat(getComputedStyle(row).paddingInlineStart));
        return [...at.entries()].sort((a, b) => a[0] - b[0]).map(([, inset]) => inset);
      });
      expect(steps.length).toBeGreaterThanOrEqual(3);
      expect(steps.slice(1).map((inset, index) => inset - steps[index]!)).toEqual(steps.slice(1).map(() => 12));

      await canvas(page).focus();
      await list.evaluate((node) => { let up: HTMLElement | null = node as HTMLElement; while (up && up.scrollHeight <= up.clientHeight + 1) up = up.parentElement; if (up) up.scrollTop = up.scrollHeight; });
      const view = await box(canvas(page));
      for (const [x, y] of [[0.3, 0.3], [0.35, 0.7], [0.75, 0.4]] as const) {
        await page.mouse.click(view.x + view.width * x, view.y + view.height * y, { button: "right" });
        await page.keyboard.press("Escape");
        const row = page.locator('[role=treeitem][aria-selected="true"]').first();
        if ((await row.count()) === 0) continue;
        // Nothing lies over it either: "New section" stands over the end of the list.
        await expect.poll(() => row.evaluate((node) => {
          const line = node.getBoundingClientRect();
          return [line.top + 3, line.bottom - 3].every((at) => node.contains(document.elementFromPoint(line.left + line.width / 2, at)));
        })).toBe(true);
      }
    });
  }, 120_000);

  it("a size that follows by itself is dashed, and a number typed there makes it fixed", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zapowiedź/);
      const field = (which: string) => page.locator(`[data-geometry-field="${which}"]`);
      await field("height").waitFor();
      const follows = [];
      for (const which of ["width", "height"]) if ((await field(which).getAttribute("data-size-follows")) !== null) follows.push(which);
      expect(follows.length).toBeGreaterThan(0);
      const which = follows[0]!;
      const look = () => field(which).evaluate((node) => getComputedStyle(node).borderTopStyle);
      expect(await look()).toBe("dashed");
      await field(which).fill("200");
      await field(which).press("Enter");
      await expect.poll(() => field(which).getAttribute("data-size-follows")).toBeNull();
      await page.getByRole("treeitem").first().focus();
      expect(await look()).toBe("solid");
      expect(await field(which).inputValue()).toBe("200");
    });
  }, 120_000);
});

describe("the panels keep their edges", () => {
  it("every value of an instance stands in the column of the fields, with its name and the way back before it", async () => {
    await onExample({}, async (page) => {
      await layer(page, /^Zobacz kolekcję/);
      // The values of a layer stand on that layer: walk every layer of the instance.
      const tree = page.getByTestId("instance-look-tree");
      await tree.waitFor();
      const layerNames = await tree.getByRole("treeitem").allInnerTexts();
      const seen: { start: number; end: number; sameLine: boolean; order: boolean; changed: boolean }[] = [];
      for (const name of layerNames) {
        await tree.getByRole("treeitem", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).first().click();
        const rows = page.locator(".lh-inspector-panel .lh-override-row");
        if ((await rows.count()) === 0) continue;
        seen.push(...(await rows.evaluateAll((all) => all.map((row) => {
          const [name, field, back] = [".lh-override-name > label", ".lh-inspector-token-row", ".lh-override-name > .lh-override-reset"].map((part) => row.querySelector(`:scope > ${part}`)?.getBoundingClientRect());
          const whole = row.getBoundingClientRect();
          return { start: Math.round(field!.left), end: Math.round(field!.right - whole.right), sameLine: Math.abs(name!.top + name!.height / 2 - field!.top - field!.height / 2) <= 2, order: name!.left <= whole.left + 1 && (!back || (back.left >= name!.left + 20 && back.right <= field!.left)), changed: Boolean(back) };
        }))));
      }
      expect(seen.length).toBeGreaterThanOrEqual(2);
      expect(seen.some((row) => row.changed)).toBe(true);
      expect(new Set(seen.map((row) => row.start)).size).toBe(1);
      expect(seen.filter((row) => !row.sameLine || !row.order || row.end !== 0)).toEqual([]);
    });
  }, 120_000);

  it("the contrast of a color is a sample, a number and a verdict, whole for both themes", async () => {
    await onExample({}, async (page) => {
      await page.getByRole("tab", { name: "Biblioteka", exact: true }).click();
      await page.getByTestId("library-section").selectOption("colors");
      await page.locator(".lh-library-list button").first().click();
      const rows = page.locator(".lh-contrast-results > li");
      await rows.first().waitFor();
      expect(await rows.count()).toBe(2);
      for (const row of await rows.all()) {
        expect(await row.innerText()).toMatch(/^Aa\s*(Jasny|Ciemny) motyw\s*\d+(,\d+)?:1\s*(wystarcza \(AAA?\)|za niski|tylko duży tekst)$/);
        expect(await row.locator("strong").evaluate((node) => { const text = document.createRange(); text.selectNodeContents(node); return text.getClientRects().length; })).toBeLessThanOrEqual(2);
      }
    });
  }, 120_000);
});

describe("a new project speaks one language", () => {
  it("its page and its first layers have names in the language of the application, and the first steps speak of the stage in sight", async () => {
    await onProject({}, null, async (page) => {
      await page.getByText(/^Jesteś w Design/).waitFor();
      expect(await page.getByText(/Przejdź do Design/).count()).toBe(0);
      await page.getByRole("button", { name: "Pomiń samouczek" }).click();
      await page.getByRole("button", { name: "Strona 1", exact: true }).first().waitFor();
      const view = await box(canvas(page));
      await canvas(page).focus();
      await page.keyboard.press("f");
      await page.mouse.move(view.x + 200, view.y + 150);
      await page.mouse.down();
      await page.mouse.move(view.x + 600, view.y + 450, { steps: 5 });
      await page.mouse.up();
      await page.getByRole("treeitem", { name: /^Ramka 1/ }).waitFor();

      // A text drawn as a tall box begins one line high: its height comes from what is written.
      await canvas(page).focus();
      await page.keyboard.press("t");
      const frame = await box(page.locator(".lh-canvas-selection"));
      await page.mouse.move(frame.x + 40, frame.y + 40);
      await page.mouse.down();
      await page.mouse.move(frame.x + 240, frame.y + 200, { steps: 5 });
      await page.mouse.up();
      await page.locator("textarea:focus, [contenteditable]:focus").first().waitFor();
      await page.keyboard.type("Jeden wiersz");
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.getByRole("treeitem", { name: /^Tekst 1/ }).waitFor();
      expect(Number((await page.locator('[data-geometry-field="height"]').inputValue()).replace(",", "."))).toBeLessThanOrEqual(40);
    }, true);
  }, 120_000);
});

describe("found and told once", () => {
  it("the command of the name that was typed comes first", async () => {
    await onExample({}, async (page) => {
      for (const [typed, first] of [["tekst", /^Tekst/], ["ramka", /^Ramka/], ["historia", /^Historia/]] as const) {
        await page.keyboard.press("ControlOrMeta+k");
        await page.locator(".lh-command-search").fill(typed);
        const best = page.getByRole("option").first();
        await expect.poll(() => best.innerText()).toMatch(first);
        await page.keyboard.press("Escape");
      }
    });
  }, 120_000);

  it("the message about a file that did not go in is gone when the next one is chosen", async () => {
    await onExample({}, async (page) => {
      const open = async () => {
        await page.locator(".lh-header .lh-bar-project").click();
        await page.getByRole("menuitem", { name: /Importuj…/ }).click();
        await page.getByRole("dialog", { name: /Importuj plik/ }).waitFor();
      };
      await open();
      await page.locator(".lh-import-drop input").setInputFiles({ name: "zepsuty.lhproj", mimeType: "application/zip", buffer: Buffer.from("to nie jest archiwum") });
      const confirm = page.getByRole("button", { name: /Potwierdź import/i });
      if (await confirm.isEnabled().catch(() => false)) await confirm.click();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: /Importuj plik/ }).waitFor({ state: "detached" });
      await open();
      expect(await page.getByTestId("editor-notice").count()).toBe(0);
    });
  }, 120_000);

  it("work kept as a copy after a conflict is said to be kept", async () => {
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
      await second.getByTestId("conflict-save-copy").first().click();
      const line = second.locator(".lh-statusbar-save");
      await line.getByText("Kopia zapisana").first().waitFor();
      expect(await line.getByText("Niezapisane").count()).toBe(0);
      expect(await line.getByRole("alert").count()).toBe(0);
    });
  }, 120_000);
});

describe("the plan and the size of letters", () => {
  it("every part of the plan is corrected and added to from its own heading", async () => {
    await onExample({}, async (page, project) => {
      await page.goto(`${project}/plan`);
      const correct = page.getByRole("button", { name: /^Popraw: / });
      await correct.first().waitFor();
      const count = await correct.count();
      expect(count).toBeGreaterThanOrEqual(3);
      const heads = await page.locator(".lh-plan-card-head").evaluateAll((rows) => rows.map((row) => {
        const [title, button] = [row.querySelector("h2, h3")!.getBoundingClientRect(), row.querySelector("button")!.getBoundingClientRect()];
        return Math.abs(title.top + title.height / 2 - (button.top + button.height / 2));
      }));
      expect(heads.length).toBeGreaterThanOrEqual(3);
      expect(Math.max(...heads)).toBeLessThanOrEqual(4);
      await correct.first().click();
      // The same part, now with its fields, and the keyboard is there.
      await page.locator(".lh-brief-fieldset").waitFor();
      expect(await page.evaluate(() => document.activeElement?.closest(".lh-brief-fieldset") !== null)).toBe(true);
    });
  }, 120_000);

  it.each(["design", "plan"])("no words of %s are smaller than 12 px, except the numbers of the rulers", async (stage) => {
    await onExample({}, async (page, project) => {
      await page.goto(`${project}/${stage}`);
      await page.locator(".lh-main h1, [role=application]").first().waitFor();
      if (stage === "design") await layer(page, /^Nagłówek/);
      const small = await page.evaluate(() => {
        const found = new Set<string>();
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let text = walk.nextNode(); text; text = walk.nextNode()) {
          const parent = text.parentElement!;
          if (!text.textContent!.trim() || parent.closest(".lh-canvas-ruler, .lh-visually-hidden, script, style, [class*=ruler]")) continue;
          const place = parent.getBoundingClientRect();
          if (place.width < 2 || place.height < 2 || !parent.checkVisibility()) continue;
          const size = parseFloat(getComputedStyle(parent).fontSize);
          // A label of 1 px is only for a reader of the screen: what is seen there is a sign.
          if (size > 1 && size < 12) found.add(`${size} ${parent.className} ${text.textContent!.trim().slice(0, 30)}`);
        }
        return [...found];
      });
      expect(small).toEqual([]);
    });
  }, 120_000);
});
