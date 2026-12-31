/**
 * @vitest-environment node
 *
 * What the third assessment of the look found outside the editor, in the production build in headless Chromium.
 * Each check is a fact of the page: where things stand, what they say, what a press does.
 */
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStub, type Stub } from "../test/aiStubServer.ts";
import { importDocument, serveApp } from "../test/browserApp.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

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

/** A page as wide as a real one. */
function wideDocument(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  Object.assign(document.manifest.pages[0]!.nodes[0]!.geometry, { width: 1200, height: 700 });
  return document;
}

async function open(options: BrowserContextOptions, visit: (page: Page, id: string) => Promise<void>, document = wideDocument()): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", ...options });
  context.setDefaultTimeout(15_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    await visit(page, await importDocument(page, app.base, document));
  } finally {
    await context.close();
  }
}

/** Each direction paints the first frame of the document in a color of its own; the second is described in two lines. */
const COLORS = [[244, 232, 220], [225, 205, 248], [206, 219, 206]] as const;
async function painter(): Promise<Stub> {
  const document = makeDocument();
  const id = document.manifest.pages[0]!.ordered_root_ids[0]!;
  return startStub({
    propose: ({ prompt }) => {
      const n = Number(/(?:Wariant|Variant) (\d)/.exec(prompt)?.[1] ?? 1);
      const [r, g, b] = COLORS[(n - 1) % 3]!;
      return { proposal_id: `p${n}`, summary: n === 2 ? "Wariant 2, ciemniejsze tło i spokojniejszy nagłówek nad zdjęciem, a pod nim więcej miejsca na opis i jeden wyraźny przycisk" : `Wariant ${n}`, operations: [{ kind: "UpdateNode", id, patch: { paint: { kind: "solid", r, g, b, a: 255 } } }] };
    },
  });
}

async function withDirections(options: BrowserContextOptions, visit: (page: Page) => Promise<void>): Promise<void> {
  const stub = await painter();
  try {
    await open(options, async (page, id) => {
      await page.evaluate((endpoint) => {
        const key = "layouthero:preferences-v1";
        const kept = JSON.parse(localStorage.getItem(key) ?? "{}");
        kept.aiProfiles = { profiles: [{ id: "stub", name: "Stub", endpoint, model: "stub-model" }], activeId: "stub" };
        localStorage.setItem(key, JSON.stringify(kept));
      }, stub.profile.endpoint);
      await page.goto(`${app.base}/p/${id}/explore`);
      await page.getByLabel("Opis zadania").fill("Trzy kierunki dla pierwszej ramki");
      await page.getByTestId("explore-generate").click();
      await page.getByTestId("explore-results").waitFor();
      await page.waitForFunction(() => document.querySelectorAll("[data-testid='explore-preview-image']").length >= 4);
      await visit(page);
    });
  } finally {
    await stub.close();
  }
}

describe("Explore: the directions are compared next to each other", () => {
  it("two stand in a row (seventh assessment: larger pictures); at 1440 x 900 the pictures of the first row are whole on the screen", async () => {
    await withDirections({}, async (page) => {
      for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
        await page.setViewportSize({ width, height });
        // The cards are laid out anew after the window changes: they are measured once they stand still.
        let before = "";
        await expect.poll(async () => {
          const now = await page.locator(".lh-explore-card").evaluateAll((items) => JSON.stringify(items.map((item) => [...item.children].map((part) => [part.getBoundingClientRect().top, part.getBoundingClientRect().height]))));
          const same = now === before;
          before = now;
          return same;
        }, { interval: 150 }).toBe(true);
        const cards = await page.locator(".lh-explore-card").evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ top, bottom }) => ({ top: Math.round(top), bottom: Math.round(bottom) })));
        const end = await page.evaluate(() => document.getElementById("main")!.getBoundingClientRect().bottom);
        expect(cards).toHaveLength(4);
        expect(cards.map((card) => card.top), `${width}px`).toEqual([cards[0]!.top, cards[0]!.top, cards[2]!.top, cards[2]!.top]);
        // A longer description in one card does not move its answer below those of the others.
        const [lines, answers] = await page.evaluate(() => ["[data-testid^='explore-card-direction'] > .lh-explore-summary", ".lh-explore-pick"].map((part) => [...document.querySelectorAll(part)].map((item) => item.getBoundingClientRect()).map(({ top, height }) => ({ top: Math.round(top), height }))));
        expect(lines![1]!.height).toBeGreaterThan(lines![0]!.height * 1.5);
        // The document is not a choice (eleventh assessment): the words that say what it is stand on the line of the first
        // direction's answer, and the second direction's answer on that of the third. No card holds a button for all the
        // directions (twelfth assessment).
        const mark = await page.locator(".lh-explore-card-start").evaluate((words) => words.getBoundingClientRect().top + words.getBoundingClientRect().height / 2);
        expect(answers).toHaveLength(3);
        expect(Math.abs(answers![0]!.top + answers![0]!.height / 2 - mark), `${width}px`).toBeLessThanOrEqual(2);
        expect(await page.locator(".lh-explore-card").getByTestId("explore-discard-all").count()).toBe(0);
        expect(answers![1]!.top, `${width}px`).toBe(answers![2]!.top);
        const pictures = await page.getByTestId("explore-results").getByTestId("explore-preview-image").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().bottom));
        if (width === 1440) for (const bottom of pictures.slice(0, 2)) expect(bottom).toBeLessThanOrEqual(end);
      }
    });
  }, 120_000);

  it("a press makes a picture large, and the next one stands in the same place", async () => {
    await withDirections({}, async (page) => {
      const small = (await page.getByTestId("explore-card-direction-1").getByTestId("explore-preview-image").boundingBox())!;
      await page.getByTestId("explore-enlarge-direction-1").click();
      const view = page.getByTestId("explore-view");
      const large = (await view.getByRole("img").boundingBox())!;
      expect(large.width).toBeGreaterThan(small.width * 1.6);
      await view.getByTestId("explore-show-direction-1").focus();
      await page.keyboard.press("ArrowRight");
      expect(await view.getByRole("img").getAttribute("alt")).toContain("kierunku 2");
      expect(await view.getByRole("img").boundingBox()).toEqual(large);
      await page.getByTestId("explore-view-pick").click();
      expect(await page.getByTestId("explore-card-direction-2").getAttribute("data-state")).toBe("picked");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("explore-enlarge-direction-1");
    });
  }, 120_000);

  it("on a phone a switch puts the versions in one place, one after the other, and the task is not cut", async () => {
    await withDirections({ viewport: { width: 390, height: 844 } }, async (page) => {
      const places: unknown[] = [];
      for (const id of ["base", "direction-1", "direction-2", "direction-3"]) {
        await page.locator(".lh-explore-switch").getByTestId(`explore-show-${id}`).click();
        const shown = page.locator(".lh-explore-card:visible");
        expect(await shown.count()).toBe(1);
        expect(await shown.getAttribute("data-testid")).toBe(`explore-card-${id}`);
        places.push(await shown.getByRole("img").boundingBox());
      }
      expect(new Set(places.map((place) => JSON.stringify(place))).size).toBe(1);
      expect(await page.locator(".lh-explore-asked-brief").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    });
  }, 120_000);
});

describe("Explore: combining changes shows what is chosen", () => {
  it("the cards lead to it; both sides of a conflict show their color; the picture of the result stays after it is applied", async () => {
    await withDirections({}, async (page) => {
      await page.getByTestId("stage-subnav").getByRole("button", { name: "Połącz zmiany" }).click();
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Połącz zmiany");
      const sets = page.locator(".lh-explore-merge-columns");
      const last = (await sets.locator("fieldset").last().boundingBox())!;
      const all = (await sets.boundingBox())!;
      expect(Math.abs(last.x + last.width - (all.x + all.width))).toBeLessThanOrEqual(1);
      for (const n of [1, 2]) await page.getByTestId(`explore-merge-set-direction-${n}`).getByRole("checkbox").first().check();
      const conflict = page.getByTestId("explore-merge-conflict");
      await conflict.waitFor();
      expect(await conflict.getByTestId("change-swatch").evaluateAll((items) => items.map((item) => getComputedStyle(item).backgroundColor))).toEqual(["rgb(244, 232, 220)", "rgb(225, 205, 248)"]);
      const edge = (await conflict.boundingBox())!;
      expect((await page.getByTestId("explore-merge-status").boundingBox())!.y - edge.y - edge.height).toBeGreaterThanOrEqual(8);
      await conflict.getByRole("radio").nth(1).check();
      await page.getByTestId("explore-merge-apply").click();
      await page.getByTestId("explore-applied-picture").getByRole("img").waitFor();
      // It is the first thing under the ways of working, before the form for the next task.
      expect((await page.getByTestId("explore-applied").boundingBox())!.y).toBeLessThan((await page.getByTestId("explore-setup").boundingBox())!.y);
      await page.getByTestId("explore-applied").getByRole("link", { name: "Otwórz w Design" }).click();
      await page.waitForURL(/\/design/);
    });
  }, 120_000);
});

describe("Review: what was found comes first", () => {
  it("the list stands before the picture at 1024 and 390, and the picture is as wide as the card", async () => {
    // A headline that does not fit in its box: without a finding there are no counts to filter by.
    const document = wideDocument();
    document.manifest.pages[0]!.nodes[1]!.geometry.height = 8;
    await open({}, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/review`);
      await page.getByRole("button", { name: "Uruchom audyt" }).click();
      const split = page.locator(".lh-review-split");
      await split.getByTestId("page-picture").waitFor();
      for (const width of [1024, 390]) {
        await page.setViewportSize({ width, height: 800 });
        // All three in one step, once the menu has moved out of the sidebar.
        await expect.poll(() => split.evaluate((element) => {
          const [whole, list, picture] = [element, element.querySelector(":scope > div")!, element.querySelector("[data-testid='page-picture']")!].map((item) => item.getBoundingClientRect());
          return { under: picture!.top >= list!.bottom, wide: Math.abs(whole!.width - picture!.width) <= 1 };
        }), `${width}px`).toEqual({ under: true, wide: true });
      }
      // The number and the word of a filter stand in the middle of it.
      const off = await page.locator(".lh-count-tile").evaluateAll((tiles) =>
        tiles.map((tile) => {
          const [box, value] = [tile, tile.querySelector(".lh-count-tile-label")!].map((item) => item.getBoundingClientRect());
          return Math.abs(box!.top + box!.height / 2 - (value!.top + value!.height / 2));
        }),
      );
      expect(off.length).toBeGreaterThan(0);
      expect(Math.max(...off)).toBeLessThanOrEqual(1.5);
    }, document);
  }, 120_000);
});

describe("Deliver: one part at a time", () => {
  const chosen = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-stage-view]")].filter((part) => part.offsetParent !== null).map((part) => part.dataset.stageView));
  const pick = (page: Page, part: string) => page.locator(`.lh-subnav-item[data-target="deliver-${part}-heading"]`).click();

  it("the menu opens a part, the preview runs without a second button, and the columns begin on one line", async () => {
    await open({}, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/deliver`);
      await page.getByTestId("export-files").waitFor();
      await page.getByTestId("page-picture").waitFor();
      expect(await chosen(page)).toEqual(["files"]);
      const chosenColor = () => page.locator(".lh-subnav-item[aria-current]").evaluate((item) => getComputedStyle(item).backgroundColor);
      const color = await chosenColor();
      // Each card ends where its text ends: a card stretched to the height of the other had an empty half.
      const tops = await page.locator("[data-stage-view='files'] > :is(article:not(.lh-site-checks), .lh-deliver-side)").evaluateAll((items) => items.map((item) => Math.round((item.matches("article") ? item : item.firstElementChild!).getBoundingClientRect().top)));
      expect(tops).toHaveLength(2);
      expect(new Set(tops).size).toBe(1);

      await pick(page, "code");
      expect(await chosen(page)).toEqual(["code"]);
      // The pointer still rests on it: the open part looks open all the same.
      expect(await page.locator(".lh-subnav-item[aria-current]").evaluate((item) => item.matches(":hover"))).toBe(true);
      expect(await chosenColor()).toBe(color);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("deliver-code-heading");
      expect(await page.getByRole("heading", { level: 1 }).isVisible()).toBe(true);
      const middle = async (id: string) => { const box = (await page.getByTestId(id).boundingBox())!; return box.y + box.height / 2; };
      expect(Math.abs((await middle("code-copy")) - (await middle("code-layer-select")))).toBeLessThanOrEqual(0.5);

      await pick(page, "diagnostics");
      expect(await chosen(page)).toEqual(["files"]);
      await page.getByRole("button", { name: "Zobacz gotową stronę" }).click();
      expect(await chosen(page)).toEqual(["preview"]);
      await page.locator("[data-testid='export-preview-status'][data-ready='true']").waitFor();
      expect(await page.locator(".lh-subnav-item[aria-current]").getAttribute("data-target")).toBe("deliver-preview-heading");
      // The whole width of the page is seen: it is drawn at its own width and made smaller, not cut.
      const place = page.locator(".lh-export-preview");
      const inside = () => page.getByTestId("export-preview").elementHandle().then((frame) => frame!.contentFrame()).then((frame) => frame!.evaluate(() => window.innerWidth));
      const width = async () => [Math.round((await page.getByTestId("export-preview").boundingBox())!.width), Math.round((await place.boundingBox())!.width) - 2];
      expect(await inside()).toBe(1200);
      const [shown, room] = await width();
      expect(shown).toBe(room);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(inside).toBeLessThan(390);
    });
  }, 120_000);

  it("right to left the badge is one piece and the counter of pages reads 1 of 2", async () => {
    const document = wideDocument();
    const page2 = structuredClone(document.manifest.pages[0]!);
    Object.assign(page2, { id: { ...page2.id, value: "second-page" }, name: "02" });
    page2.nodes = [];
    page2.ordered_root_ids = [];
    document.manifest.pages.push(page2);
    const first = document.manifest.pages[0]!;
    const desktop = first.nodes[0]!;
    const mobile = { ...structuredClone(desktop), id: { ...desktop.id, value: "fit-mobile" }, name: "Landing / Mobile", children: [] };
    desktop.name = "Landing / Desktop";
    Object.assign(mobile.geometry, { x: 1300, width: 390, height: 844 });
    first.nodes.push(mobile);
    first.ordered_root_ids.push(mobile.id);
    await open({}, async (page, id) => {
      const badge = page.locator(".lh-export-advice");
      // On a phone the mark of the recommended package goes under its name, and begins where the name begins.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.base}/p/${id}/deliver`);
      await badge.waitFor();
      const lefts = await page.locator(".lh-export-what").filter({ has: badge }).evaluate((what) => [what, what.querySelector(".lh-export-advice")!].map((part) => Math.round(part.getBoundingClientRect().left)));
      expect(lefts[1]).toBe(lefts[0]);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => localStorage.setItem("layouthero:layout-stress-v1", "1"));
      await page.goto(`${app.base}/p/${id}/deliver`);
      await page.reload();
      await badge.waitFor();
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      expect(await badge.evaluate((item) => item.getClientRects().length)).toBe(1);
      const [index, count] = await page.locator(".lh-page-pager").evaluate((pager) => {
        const text = document.createTreeWalker(pager, NodeFilter.SHOW_TEXT).nextNode()!;
        return ["1", "2"].map((digit) => { const range = document.createRange(); range.setStart(text, text.textContent!.indexOf(digit)); range.setEnd(text, text.textContent!.indexOf(digit) + 1); return range.getBoundingClientRect().x; });
      });
      expect(index!).toBeLessThan(count!);
    }, document);
  }, 120_000);
});

describe("Play: the preview begins with what fits this window", () => {
  /** A desktop page with its phone layout. */
  function twoWidths(): ReturnType<typeof makeDocument> {
    const document = wideDocument();
    const page = document.manifest.pages[0]!;
    const desktop = page.nodes[0]!;
    const mobile = { ...structuredClone(desktop), id: { ...desktop.id, value: "play-mobile" }, name: "Landing / Mobile", children: [] };
    Object.assign(desktop, { name: "Landing / Desktop" });
    Object.assign(mobile.geometry, { x: 1300, width: 390, height: 844 });
    page.nodes.push(mobile);
    page.ordered_root_ids.push(mobile.id);
    return document;
  }

  it("a phone starts at the phone layout, a computer at the desktop one; square corners stay square", async () => {
    for (const [width, height, name] of [[390, 844, "Landing / Mobile"], [1440, 900, "Landing / Desktop"]] as const) {
      await open({ viewport: { width, height } }, async (page, id) => {
        await page.goto(`${app.base}/p/${id}/play`);
        const picture = page.getByTestId("play-frame-img");
        await picture.waitFor();
        expect(await page.getByTestId("play-frame-name").textContent()).toContain(name);
        // The start frame is named by the sentence on a computer and by the one control on a phone.
        expect((await page.getByTestId("play-start").textContent())!.replace(/[\u2066-\u2069]/g, "")).toContain(width === 390 ? `Zaczyna od: ${name}` : name);
        expect(await picture.evaluate((image) => getComputedStyle(image.parentElement!).borderTopLeftRadius)).toBe("0px");
      }, twoWidths());
    }
  }, 120_000);

  it("the bar: only the way out has an edge, the title is not marked like a tab, and at 768 both answers stand in one row", async () => {
    await open({ viewport: { width: 768, height: 1024 } }, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/play`);
      await page.getByTestId("play-frame-img").waitFor();
      const edged = await page.locator(".lh-play-head .lh-button").evaluateAll((buttons) => buttons.filter((button) => getComputedStyle(button).borderTopColor !== "rgba(0, 0, 0, 0)").map((button) => (button as HTMLElement).dataset.testid));
      expect(edged).toEqual(["play-end"]);
      expect(await page.getByTestId("play-frame-name").evaluate((title) => [document.activeElement === title, getComputedStyle(title).boxShadow])).toEqual([true, "none"]);
      const [keep, choose] = [(await page.getByTestId("play-start-keep").boundingBox())!, (await page.getByTestId("play-start-choose").boundingBox())!];
      expect(choose.y).toBe(keep.y);
    }, twoWidths());
  }, 120_000);
});

describe("Connections: one list, one line for each", () => {
  it("at 390 five places in five even rows, at 1024 the switch of the pages ends where the page below it ends", async () => {
    await open({ viewport: { width: 390, height: 844 } }, async (page) => {
      await page.goto(`${app.base}/settings/connections`);
      const entries = page.locator(".lh-connection-entry");
      await entries.first().waitFor();
      const boxes = await entries.evaluateAll((items) => items.map((item) => { const box = item.getBoundingClientRect(); return [box.y, box.height, box.right]; }));
      expect(boxes).toHaveLength(5);
      // Three rows, the last with one place in it, until the ninth assessment.
      expect(new Set(boxes.map(([y]) => y)).size).toBe(5);
      expect(Math.max(...boxes.map(([, , right]) => right!))).toBeLessThanOrEqual(390);
      expect(new Set(boxes.map(([, height]) => height)).size).toBe(1);

      await page.setViewportSize({ width: 1024, height: 768 });
      const ends = () => page.evaluate(() => [".lh-settings-nav", ".lh-connections"].map((name) => document.querySelector(name)!.getBoundingClientRect().right));
      await expect.poll(async () => { const [tabs, list] = await ends(); return tabs! - list!; }).toBe(0);
      // Only the name is bold; what state it is in is not.
      expect(await page.locator(".lh-connection-state").first().evaluate((state) => getComputedStyle(state).fontWeight)).toBe("400");

      await page.goto(`${app.base}/settings/preferences`);
      const list = page.locator(".lh-settings-list--wide").first();
      await list.waitFor();
      const box = (await list.boundingBox())!;
      expect(1024 - box.x - box.width).toBe(box.x);
    });
  }, 120_000);
});

describe("Plan: the menu of a phone and the height of the buttons", () => {
  it("at 390 the menu is one row inside the screen, with a list for the names without room, and marks the part in view; the buttons of the title bar are as high as the rest", async () => {
    for (const locale of ["pl-PL", "en-US"]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        await page.goto(`${app.base}/projects/new`);
        await page.getByTestId("starter-option-example-mobile").click();
        await page.locator("form button[type=submit]").click();
        await page.waitForURL(/\/design/);
        await page.goto(page.url().replace(/\/design.*/, "/plan"));
        await page.getByTestId("plan-read").waitFor();
        const items = await page.locator(".lh-subnav-item:visible").evaluateAll((buttons) => buttons.map((button) => { const box = button.getBoundingClientRect(); return { text: button.textContent, marked: button.getAttribute("aria-current"), y: box.y, start: box.left, end: box.right }; }));
        // The brief is what is on screen, right below the menu; the audience comes after it.
        expect(items.map((item) => item.marked)).toEqual(["location", ...items.slice(1).map(() => null)]);
        expect(new Set(items.map((item) => item.y)).size).toBe(1);
        for (const item of items) {
          expect(item.start, item.text!).toBeGreaterThanOrEqual(0);
          expect(item.end, item.text!).toBeLessThanOrEqual(390);
        }
        const screens = page.locator(".lh-subnav-item[data-target=brief-inventory-heading]");
        await screens.click();
        await expect.poll(() => screens.getAttribute("aria-current")).toBe("location");
        // The last part waits in the list; from there it is the one the row names.
        const more = page.getByTestId("stage-subnav-more");
        await more.click();
        const last = page.locator(".lh-subnav [role=menuitem]").last();
        const name = await last.innerText();
        await last.click();
        await expect.poll(() => more.innerText()).toBe(name);
      } finally {
        await context.close();
      }
    }
    await open({}, async (page, id) => {
      await page.goto(`${app.base}/p/${id}/plan`);
      await page.getByTestId("plan-first-step").waitFor();
      const heights = await page.locator(".lh-plan .lh-stage-body .lh-button, .lh-plan .lh-titlebar .lh-button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height).filter((height) => height > 0));
      expect(heights.length).toBeGreaterThan(5);
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
    });
  }, 120_000);
});

describe("Library: without the inspector beside it the form takes the place of the list", () => {
  it("on a phone a press on a color shows its form at once; the arrow and Escape lead back to the row", async () => {
    const document = wideDocument();
    document.tokens = Array.from({ length: 14 }, (_, index) => ({ id: { value: `color-${index}` }, name: `palette/tone-${index}`, kind: { kind: "color" }, value: { r: index * 10, g: 90, b: 160, a: 255 }, alias: null })) as never;
    await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }, async (page) => {
      await page.locator(".lh-design-bar").getByRole("button", { name: "Biblioteka" }).click();
      const drawer = page.locator(".lh-drawer");
      await drawer.getByTestId("library-section").selectOption("colors");
      const row = drawer.getByRole("button", { name: /palette\/tone-12/ });
      for (const back of ["arrow", "Escape"]) {
        await row.click();
        const name = drawer.getByLabel("Nazwa tokenu koloru");
        await name.waitFor();
        expect(await name.inputValue()).toBe("palette/tone-12");
        const [field, title] = [(await name.boundingBox())!, (await drawer.getByRole("heading", { name: "Edytuj token koloru" }).boundingBox())!];
        // In the sheet over the lower half of the screen.
        const sheet = (await drawer.boundingBox())!;
        expect(title.y, back).toBeGreaterThanOrEqual(sheet.y);
        expect(field.y + field.height, back).toBeLessThan(sheet.y + sheet.height);
        expect(await row.isVisible()).toBe(false);
        if (back === "arrow") await drawer.getByRole("button", { name: "Wróć do listy" }).click();
        else await page.keyboard.press("Escape");
        await row.waitFor();
        expect(await row.evaluate((element) => element === element.ownerDocument.activeElement), back).toBe(true);
        expect(await drawer.count()).toBe(1);
      }
    }, document);
  }, 90_000);
});

describe("Projects: the bin shows what is in it", () => {
  it("two long names that differ at their end show it, beside the text and in two lines; a short name stays as it is", async () => {
    const pattern = "Bardzo długa nazwa projektu, która opisuje całą kampanię świąteczną dla trzech rynków i dwóch języków";
    const named = (name: string) => {
      const document = wideDocument();
      document.manifest.title = name;
      return document;
    };
    await open({}, async (page) => {
      await importDocument(page, app.base, named(`${pattern} 11`));
      await importDocument(page, app.base, named("NieprzerwanaNazwaBezSpacjiKtóraMożeRozepchnąćKartęWGaleriiProjektówINieKończySięWDwóchWierszachGaleriiProjektów5"));
      await importDocument(page, app.base, named("Żółć"));
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("project-title").nth(3).waitFor();
        await page.evaluate(() => document.fonts.ready.then(() => new Promise(requestAnimationFrame)));
        const names = await page.locator(".lh-two-lines").evaluateAll((boxes) =>
          boxes.map((box) => {
            const short = box.querySelector(".lh-two-lines-short")!;
            return {
              name: box.textContent,
              shown: getComputedStyle(short).display === "none" ? null : short.getAttribute("data-short"),
              lines: Math.round(box.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(box).lineHeight)),
              inside: box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1,
            };
          }),
        );
        const of = (start: string, finish: string) => names.find(({ name }) => name!.startsWith(start) && name!.endsWith(finish));
        const fine = { lines: 2, inside: true };
        expect(of("Bardzo", " 4"), `${width}`).toMatchObject({ shown: expect.stringMatching(/^Bardzo długa .*…języków 4$/), ...fine });
        expect(of("Bardzo", " 11"), `${width}`).toMatchObject({ shown: expect.stringMatching(/^Bardzo długa .*…języków 11$/), ...fine });
        expect(of("Nieprzerwana", "5"), `${width}`).toMatchObject({ shown: expect.stringMatching(/^NieprzerwanaNazwa.*…eriiProjektów5$/), ...fine });
        expect(of("Żółć", ""), `${width}`).toMatchObject({ shown: null, lines: 1 });
      }
    }, named(`${pattern} 4`));
  }, 120_000);

  it("a project moved to the bin has its picture there; on a phone the title stands off the header and no key is hinted at", async () => {
    await open({ viewport: { width: 390, height: 844 } }, async (page) => {
      await page.goto(`${app.base}/projects`);
      await page.getByTestId("project-card").waitFor();
      const [header, title] = [(await page.locator("header").first().boundingBox())!, (await page.getByRole("heading", { level: 1 }).boundingBox())!];
      expect(title.y - header.y - header.height).toBeGreaterThanOrEqual(16);
      expect(await page.getByTestId("projects-search").getAttribute("placeholder")).toBe("Szukaj");
      await page.getByTestId("project-menu-button").click();
      await page.getByTestId("delete-project-button").click();
      await page.getByTestId("delete-confirm").click();
      await page.getByTestId("projects-notice").getByRole("link", { name: "Otwórz kosz" }).click();
      await page.getByTestId("trash-item").locator("[data-thumbnail-status=ready]").waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      await page.getByTestId("undo-trash-button").click();
      await page.getByTestId("projects-trash-empty").waitFor();
    });
  }, 120_000);
});

describe("Pages outside a project: one place for the same things", () => {
  it("the title, the start of the text and the links about the app stand in the same place on every page", async () => {
    await open({}, async (page) => {
      const places: unknown[] = [];
      for (const path of ["/projects", "/starter-materials", "/product", "/settings/preferences"]) {
        await page.goto(`${app.base}${path}`);
        const title = page.getByRole("heading", { level: 1 });
        await title.waitFor();
        const link = page.locator(".lh-info-pages a").first();
        await link.waitFor();
        const foot = await page.locator(".lh-info-pages").first().evaluate((box) => { const nav = box.closest("nav")!; return getComputedStyle(box).marginTop !== "0px" || nav.querySelector(".lh-library") !== null; });
        places.push([(await title.boundingBox())!.x, await title.evaluate((item) => getComputedStyle(item).fontSize), foot]);
      }
      expect(new Set(places.map((place) => JSON.stringify(place))).size, JSON.stringify(places)).toBe(1);
    });
  }, 120_000);

  it("settings: every row of a card has the same space above its name; new project: one kind of check mark at every width", async () => {
    await open({}, async (page) => {
      await page.goto(`${app.base}/settings/preferences`);
      const gaps = await page.locator("section[aria-labelledby=prefs-appearance] .lh-setting-row").evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top - row.previousElementSibling!.getBoundingClientRect().bottom)));
      expect(gaps).toEqual([0, 0, 0, 0]);
      await page.goto(`${app.base}/projects/new`);
      const card = page.getByTestId("starter-option-blank");
      await card.waitFor();
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 800 });
        const mark = await card.evaluate((item) => { const picture = item.querySelector(".lh-starter-picture")!; return [getComputedStyle(item.querySelector(".lh-starter-check")!, "::after").content, getComputedStyle(picture, "::after").content, getComputedStyle(picture.firstElementChild!).visibility]; });
        // In the ring beside the name (assessment no. 7), clear of the picture of the choice.
        expect(mark, String(width)).toEqual(['""', "none", "visible"]);
      }
      expect(await page.locator(".lh-new-project-actions").evaluate((bar) => getComputedStyle(bar, "::before").backgroundImage)).toContain("linear-gradient");
    });
  }, 120_000);
});
