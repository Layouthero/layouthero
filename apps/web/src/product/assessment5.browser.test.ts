/**
 * @vitest-environment node
 *
 * What the fifth assessment of the look found, in the production build in headless Chromium.
 * Each check is a fact of the page: where things stand, what they say, what a press does.
 */
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument, serveApp } from "../test/browserApp.ts";
import { openAssistant } from "../test/designBarPage.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";
import { parseId } from "@layouthero/core";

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

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function on(options: BrowserContextOptions, visit: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", ...options });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    await visit(await context.newPage());
  } finally {
    await context.close();
  }
}

const box = async (part: Locator) => (await part.boundingBox())!;
const canvas = (page: Page) => page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');

/** A first project made in the app: the tutorial goes with it. Returns its address without the stage. */
async function firstProject(page: Page, example?: string): Promise<string> {
  await page.goto(`${app.base}/projects/new`);
  await page.getByLabel(/Nazwa projektu/).fill("Pierwszy");
  if (example) await page.getByTestId(`starter-option-${example}`).click();
  await page.locator("form button[type=submit]").first().click();
  await canvas(page).waitFor();
  return /^.*\/p\/[^/]+/.exec(page.url())![0];
}

/** Two frames; only the first is changed by the directions. */
function twoFrames(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  Object.assign(page.nodes[0]!.geometry, { width: 1200, height: 700 });
  page.nodes[0]!.paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
  Object.assign(page.nodes[1]!.geometry, { x: 80, y: 80, width: 600, height: 80 });
  page.nodes[1]!.text = { characters: "Headline", font_size: 56, font_id: "inter-regular-4.0" };
  page.nodes[1]!.paint = { kind: "solid", r: 20, g: 20, b: 20, a: 255 };
  page.nodes.push(makeNode({ id: parseId("frame-2"), kind: "frame", name: "Untouched", geometry: { x: 1300, y: 0, width: 1200, height: 700, rotation: 0 }, paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 } }));
  page.ordered_root_ids.push(parseId("frame-2"));
  return document;
}

async function withStub(options: BrowserContextOptions, visit: (page: Page, id: string) => Promise<void>): Promise<void> {
  const id = parseId("frame-1");
  // The second answer is a frame as dark as its headline.
  const stub = await startStub({
    propose: ({ prompt }) => {
      const n = Number(/Variant (\d)/.exec(prompt)?.[1] ?? 2);
      const tone = [240, 30, 225][(n - 1) % 3]!;
      return { proposal_id: `p${n}`, summary: `Wariant ${n}`, operations: [{ kind: "UpdateNode", id, patch: { paint: { kind: "solid", r: tone, g: tone, b: tone, a: 255 } } }] };
    },
  });
  try {
    await on(options, async (page) => {
      const project = await importDocument(page, app.base, twoFrames());
      await page.evaluate((endpoint) => {
        const key = "layouthero:preferences-v1";
        const kept = JSON.parse(localStorage.getItem(key) ?? "{}");
        kept.aiProfiles = { profiles: [{ id: "stub", name: "Stub", endpoint, model: "stub-model" }], activeId: "stub" };
        localStorage.setItem(key, JSON.stringify(kept));
      }, stub.profile.endpoint);
      await visit(page, project);
    });
  } finally {
    await stub.close();
  }
}

describe("Explore", () => {
  it("shows only the changed frame, says what changed, and warns about a text that got hard to read", async () => {
    await withStub({}, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/explore`);
      await page.getByLabel("Opis zadania").fill("Trzy kierunki dla pierwszej ramki");
      await page.getByTestId("explore-generate").click();
      await page.getByTestId("explore-results").waitFor();
      await page.waitForFunction(() => document.querySelectorAll("[data-testid='explore-preview-image']").length >= 4);
      const second = page.getByTestId("explore-card-direction-2");
      const picture = second.getByTestId("explore-preview-image");
      // Both frames would be 2500 px wide; the picture has the shape of the changed one and fills its card.
      const natural = await picture.evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight);
      expect(natural).toBeCloseTo(1200 / 700, 1);
      // It fills its card, or, where two rows of cards share one window (eighth assessment), the height of its place.
      const [shown, card, place] = [await box(picture), await box(second), await box(second.locator(".lh-explore-preview"))];
      expect(shown.width > card.width * 0.85 || shown.height > place.height - 10).toBe(true);
      expect(await page.getByTestId("explore-diff-direction-2").innerText()).toMatch(/^Tło ramki Frame 1: /);
      // Two directions stand in a row (seventh assessment), and their answers in one line.
      const middles = await page.locator(".lh-explore-card-actions > .lh-explore-pick").evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map((at) => at.top + at.height / 2));
      // Three directions' answers (the document is not a choice since the eleventh assessment): two rows of two cards,
      // and beside the first answer stand the words that name the document.
      const named = await box(page.locator(".lh-explore-card-start"));
      expect(middles).toHaveLength(3);
      expect(Math.abs(middles[0]! - (named.y + named.height / 2))).toBeLessThanOrEqual(2);
      expect(Math.abs(middles[1]! - middles[2]!)).toBeLessThanOrEqual(1);

      const note = page.getByTestId("explore-reading-direction-2");
      await note.waitFor();
      expect(await note.innerText()).toContain("Headline");
      expect(await page.getByTestId("explore-reading-direction-1").count()).toBe(0);
      await note.getByRole("button", { name: "Headline" }).click();
      const mark = page.getByTestId("explore-mark");
      await mark.waitFor();
      expect(await mark.getAttribute("data-layer")).toBe("text-a");
      // The frame around the layer lies where the layer is drawn: at the start of the picture, in its upper part.
      const [around, large] = [await box(mark.locator("rect").last()), await box(page.getByTestId("explore-view").getByRole("img"))];
      expect((around.x - large.x) / large.width).toBeCloseTo(80 / 1200, 1);
      expect((around.y - large.y) / large.height).toBeCloseTo(80 / 700, 1);
    });
  }, 120_000);
});

describe("the assistant", () => {
  it("shows a wide frame before and after in one place, warns, and leads to the text", async () => {
    await withStub({}, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/design`);
      await canvas(page).waitFor();
      await openAssistant(page);
      const dock = page.getByTestId("ai-dock");
      await dock.getByLabel("Polecenie dla asystenta").fill("Ciemne tło");
      await dock.getByRole("button", { name: "Uruchom asystenta" }).click();
      const pair = dock.getByTestId("ai-render-pair");
      await pair.getByTestId("explore-preview-image").first().waitFor({ state: "attached" });
      const shown = pair.locator("figure:visible");
      await expect.poll(() => shown.count()).toBe(1);
      expect(await shown.getAttribute("data-side")).toBe("after");
      // The warning is worked out from the picture and comes a moment after it, above it.
      await dock.getByTestId("ai-reading").waitFor();
      const place = await box(shown);
      await pair.getByRole("button", { name: "Przed" }).click();
      expect(await shown.getAttribute("data-side")).toBe("before");
      expect(await box(shown)).toEqual(place);
      await dock.getByTestId("ai-reading").getByRole("button", { name: "Headline" }).click();
      await expect.poll(() => page.getByRole("treeitem", { selected: true }).innerText()).toContain("Headline");
    });
  }, 120_000);

  it.each([1000, 1024, 1100])("leaves the tools and the zoom of a %i px window in one row each", async (width) => {
    await withStub({ viewport: { width, height: 768 } }, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/design`);
      await canvas(page).waitFor();
      await openAssistant(page);
      await page.getByTestId("ai-dock").waitFor();
      const rows = await page.evaluate(() => [".lh-tool-pill", ".lh-canvas-zoom-group"].map((group) => new Set([...document.querySelectorAll(`${group} button`)].map((item) => item.getBoundingClientRect()).filter((at) => at.width > 0).map((at) => Math.round(at.top + at.height / 2))).size));
      expect(rows).toEqual([1, 1]);
    });
  }, 120_000);
});

describe("Plan", () => {
  it("the tutorial is a strip in the page that covers nothing, with one way out", async () => {
    // One line; on a phone three lines of 14 px text under a row of buttons for a finger (assessment 9 asks for that size).
    for (const [context, high] of [[{}, 48], [PHONE, 128]] as const) {
      await on(context, async (page) => {
        const project = await firstProject(page, "example-landing");
        await page.goto(`${project}/plan`);
        const strip = page.locator(".lh-tutorial");
        await strip.waitFor();
        const title = page.getByRole("heading", { level: 1 });
        // On a slow computer the page draws its parts again after the strip came: measure it when it stands.
        await expect.poll(() => strip.boundingBox()).not.toBeNull();
        const at = await box(strip);
        // In the flow of the page: under its title (ninth assessment), as wide as the page, and low.
        expect(await strip.evaluate((node) => getComputedStyle(node).position)).toBe("static");
        const heading = await box(title);
        expect(at.y).toBeGreaterThanOrEqual(heading.y + heading.height);
        expect(at.height).toBeLessThanOrEqual(high);
        await strip.getByRole("button", { name: "Dalej" }).waitFor();
        expect(await strip.getByRole("button").count()).toBe(2);
        await strip.getByRole("button", { name: "Pomiń samouczek" }).click();
        await strip.waitFor({ state: "detached" });
      });
    }
  }, 120_000);

  it("on a phone its parts are one row with a list at its end, and the requirements come before the audience", async () => {
    await on(PHONE, async (page) => {
      const project = await firstProject(page, "example-landing");
      await page.goto(`${project}/plan`);
      const nav = page.getByRole("navigation", { name: "Sekcje etapu Plan" });
      await nav.getByTestId("stage-subnav-more").waitFor();
      const row = nav.locator(".lh-subnav-item:visible");
      const shown = await row.evaluateAll((items) => items.map((item) => ({ name: item.textContent!, top: Math.round(item.getBoundingClientRect().top), right: item.getBoundingClientRect().right })));
      expect(new Set(shown.map((tab) => tab.top)).size).toBe(1);
      expect(shown.at(-1)!.right).toBeLessThanOrEqual(390);
      expect(shown.at(-1)!.name).toBe("Więcej");
      await nav.getByTestId("stage-subnav-more").click();
      const listed = await nav.getByRole("menuitem").allTextContents();
      const names = [...shown.slice(0, -1).map((tab) => tab.name), ...listed];
      expect(names).toEqual([expect.stringContaining("Brief"), "Wymagania", "Ekrany", expect.stringContaining("Stany"), "Odbiorcy", "Scenariusze", "Decyzje"]);
      // The list leads to its part, and the row says where the person is.
      await nav.getByRole("menuitem", { name: "Decyzje" }).click();
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("brief-decisions-heading");
      expect(await nav.getByTestId("stage-subnav-more").innerText()).toBe("Decyzje");
    });
  }, 120_000);
});

describe("Deliver on a phone", () => {
  it("has the action beside its title, and the files of the code in one list that is not cut", async () => {
    await on(PHONE, async (page) => {
      const project = await firstProject(page, "example-landing");
      await page.goto(`${project}/deliver`);
      const title = page.getByRole("heading", { level: 1 });
      // The files are read once and the page is drawn again when they are there.
      await page.locator('[data-testid="deliver-generate-export"][aria-busy="false"]').waitFor();
      await page.locator(".lh-subnav-item[aria-current]").waitFor();
      const middle = async (part: Locator) => { const at = await box(part); return at.y + at.height / 2; };
      const action = page.locator(".lh-titlebar-actions");
      expect(Math.abs((await middle(title)) - (await middle(action)))).toBeLessThanOrEqual(6);
      expect((await box(page.locator(".lh-titlebar .lh-subtitle"))).y).toBeGreaterThan((await box(action)).y + (await box(action)).height - 1);

      await page.locator('.lh-subnav-item[data-target="deliver-code-heading"]').click();
      const files = page.getByRole("combobox", { name: "Plik" });
      await files.waitFor();
      expect(await page.locator(".lh-code-tabs").count()).toBe(0);
      const viewer = page.getByTestId("code-viewer");
      const paths = await files.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
      expect(paths.length).toBeGreaterThan(1);
      for (const path of paths) {
        await files.selectOption(path);
        expect(await viewer.getAttribute("data-path")).toBe(path);
      }
      expect(await page.locator(".lh-main").evaluate((main) => main.scrollWidth - main.clientWidth)).toBeLessThanOrEqual(0);
    });
  }, 120_000);
});

describe("the bar and the tools of Design", () => {
  it("a touch phone has all tools in one row, the shapes behind one button", async () => {
    await on(PHONE, async (page) => {
      await page.goto(`${app.base}/p/${await importDocument(page, app.base, twoFrames())}/design`);
      await canvas(page).waitFor();
      const tools = await page.locator(".lh-tool-pill button:visible").evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map((at) => ({ top: Math.round(at.top), left: at.left, right: at.right, width: at.width })));
      expect(new Set(tools.map((tool) => tool.top)).size).toBe(1);
      expect(Math.min(...tools.map((tool) => tool.left))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...tools.map((tool) => tool.right))).toBeLessThanOrEqual(390);
      expect(Math.min(...tools.map((tool) => tool.width))).toBeGreaterThanOrEqual(44);
      await page.getByRole("button", { name: /^Kształty/ }).click();
      await page.getByRole("menuitem", { name: /Elipsa/ }).click();
      expect(await page.getByRole("button", { name: /^Kształty/ }).getAttribute("aria-label")).toContain("Elipsa");
    });
  }, 120_000);

  it("a narrow window shows the names of the panels, and their icons when a name would be cut", async () => {
    await on(PHONE, async (page) => {
      await page.goto(`${app.base}/p/${await importDocument(page, app.base, twoFrames())}/design`);
      await canvas(page).waitFor();
      const row = page.locator(".lh-design-panel-controls");
      const cut = () => row.locator(".lh-bar-panel-name").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth + 1).length);
      const icons = () => row.locator(".lh-bar-panel-icon:visible").count();
      expect(await row.getAttribute("data-names")).toBe("shown");
      expect([await cut(), await icons()]).toEqual([0, 0]);
      await page.setViewportSize({ width: 320, height: 700 });
      await expect.poll(() => row.getAttribute("data-names")).toBe("icons");
      expect(await icons()).toBe(3);
      await page.getByRole("button", { name: "Biblioteka", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(() => row.getAttribute("data-names")).toBe("shown");
      expect([await cut(), await icons()]).toEqual([0, 0]);
    });
  }, 120_000);

  it("the save button is seen only while a change waits to be saved", async () => {
    await on({}, async (page) => {
      await page.goto(`${app.base}/p/${await importDocument(page, app.base, twoFrames())}/design`);
      await canvas(page).waitFor();
      const save = page.locator(".lh-bar-save");
      expect(await save.evaluate((button) => getComputedStyle(button).opacity)).toBe("0");
      expect(await save.isDisabled()).toBe(true);
      // Without room taken away: the neighbours do not move when it comes.
      expect((await box(save)).width).toBeGreaterThan(20);
    });
  }, 120_000);
});
