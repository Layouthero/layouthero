// Assessment 11, the pages around the editor, in the production build in headless Chromium. SHOTS=<folder> keeps a
// picture of each state.
import { mkdirSync } from "node:fs";
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { directions, explored, pair } from "./assessment7.shared.ts";
import { quiet } from "./assessment8.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const app = useApp();
const shot = async (page: Page, name: string, fullPage = false) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 80, fullPage });
};
const sized = (width: number) => (width < 500 ? { ...PHONE, viewport: { width, height: 844 } } : { viewport: { width, height: 900 } });
const meet = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("New project", () => {
  it.each([1440, 1024, 390].flatMap((width) => (["light", "dark"] as const).map((theme) => [width, theme] as const)))("keeps the circle of the choice off the picture (%i %s)", async (width, theme) => {
    await app.on(sized(width), { theme }, async (page) => {
      await page.goto(`${app.base()}/projects/new`);
      await page.locator(".lh-starter-card img").first().waitFor();
      await quiet(page);
      await shot(page, `new-project-${width}-${theme}`);
      const cards = page.locator(".lh-starter-card");
      expect(await cards.count()).toBeGreaterThan(4);
      for (const card of await cards.all()) {
        const circle = await box(card.locator(".lh-starter-check"));
        const picture = await box(card.locator(".lh-starter-picture"));
        expect(meet(circle, picture), await card.locator("strong").innerText()).toBe(false);
      }
      // A choice looks the same as before: the circle of the chosen card is filled and inside its card.
      const chosen = page.locator(".lh-starter-card[aria-checked='true']");
      const [own, circle] = [await box(chosen), await box(chosen.locator(".lh-starter-check"))];
      expect(circle.x + circle.width).toBeLessThanOrEqual(own.x + own.width);
    });
  }, 90_000);
});

/** A phone form with a grey caption near the top and a word that leaves the frame on the right, as the assessed one. */
function form(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  page.nodes.splice(1);
  const frame = page.nodes[0]!;
  frame.children = [];
  Object.assign(frame, { name: "Formularz", paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  Object.assign(frame.geometry, { x: 0, y: 0, width: 390, height: 794 });
  const words = (id: string, characters: string, tone: number, [x, y, width, height]: [number, number, number, number]) => {
    const node = makeNode({ id: parseId(id), kind: "text", name: id, geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: tone, g: tone, b: tone, a: 255 } });
    node.text = { characters, font_size: 16, font_id: "inter-regular-4.0" };
    node.parent_id = frame.id;
    frame.children.push(node.id);
    page.nodes.push(node);
  };
  words("caption", "Pola oznaczone gwiazdką są wymagane", 170, [20, 160, 350, 22]);
  words("terms", "Regulamin", 170, [20, 200, 200, 22]);
  words("leaves", "Wystaje poza ramkę", 30, [340, 260, 200, 24]);
  return document;
}

describe("Review", () => {
  it.each([
    ["1440 light, two pixels to one", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }, {}, 2],
    ["1024 dark", { viewport: { width: 1024, height: 900 } }, { theme: "dark" }, 1],
    ["390 long right to left", { ...PHONE, deviceScaleFactor: 3 }, { rtl: true, locale: "en" }, 3],
  ] as const)("draws the place of a finding sharp and cuts no word (%s)", async (name, options, look, density) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), form());
      await page.goto(`${app.base()}/p/${id}/review`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt|Run audit/ }).first().click();
      const picture = page.getByTestId("quality-audit").getByTestId("page-picture");
      await picture.getByTestId("page-mark").first().waitFor();
      expect(await picture.getByTestId("page-mark").first().getAttribute("data-node-id")).toBe("caption");
      const part = picture.getByTestId("page-part");
      await part.waitFor();
      // The pointer out of the way: a finding under it would be the one shown.
      await page.mouse.move(2, 2);
      await picture.evaluate((part) => part.scrollIntoView({ block: "center" }));
      await quiet(page);
      expect(await picture.getByTestId("page-mark").first().getAttribute("data-node-id")).toBe("caption");
      await shot(page, `review-place-${name.split(" ")[0]}`);
      const [seen, drawn, frame, mark] = [await box(picture.locator(".lh-page-place")), await box(part), await box(picture.getByTestId("page-frame-edge")), await box(picture.getByTestId("page-mark").first())];
      // The engine drew what is seen, with as many pixels as the screen shows it with.
      for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(drawn[side] - seen[side]), side).toBeLessThanOrEqual(2);
      expect(await part.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThanOrEqual(seen.width * density - 2);
      // The word that leaves the frame is not seen in part.
      const scale = frame.width / 390;
      const word = { left: frame.x + 340 * scale, top: frame.y + 260 * scale, bottom: frame.y + 284 * scale };
      expect(seen.x + seen.width <= word.left + 1 || seen.y + seen.height <= word.top + 1 || seen.y >= word.bottom - 1, JSON.stringify({ seen, word })).toBe(true);
      // The layer has room around it.
      expect(mark.y - seen.y).toBeGreaterThan(2);
      expect(seen.y + seen.height - (mark.y + mark.height)).toBeGreaterThan(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("Explore", () => {
  it.each([
    ["1440", sized(1440), {}],
    ["1024 dark", sized(1024), { theme: "dark" }],
    ["390", sized(390), {}],
    ["390 long right to left", sized(390), { rtl: true, locale: "en" }],
  ] as const)("starts as calm as its results: the modes are tabs and no empty field waits (%s)", async (name, options, look) => {
    await explored(app, options, look, async (page) => {
      await page.locator(".lh-explore-start img").waitFor();
      await quiet(page);
      await shot(page, `explore-start-${name.replaceAll(" ", "-")}`, true);
      const modes = await box(page.locator(".lh-explore-modes"));
      expect(modes.height).toBeLessThanOrEqual(56);
      // What the chosen way does is still said, once, in a line under the tabs.
      expect(await page.locator(".lh-explore-mode-body").innerText()).toMatch(look.locale === "en" ? /four versions/ : /czterech wersji/);
      // Nothing with a dashed edge stands for a picture that is not there.
      expect(await page.locator(".lh-explore-lenses, .lh-explore-start").evaluateAll((parts) => parts.flatMap((part) => [part, ...part.querySelectorAll("*")]).filter((part) => getComputedStyle(part).borderTopStyle === "dashed").length)).toBe(0);
      // The three ways of the directions are small cards of the form, under the question of how many (twelfth
      // assessment), and the picture beside them is named for what it is: the starting point.
      const rows = page.locator(".lh-explore-setup .lh-explore-lenses > li");
      expect(await rows.count()).toBe(3);
      for (const row of await rows.all()) expect((await box(row)).height).toBeLessThanOrEqual(150);
      const first = await box(rows.first());
      const ask = await box(page.locator(".lh-explore-ask"));
      expect(first.y).toBeGreaterThanOrEqual(ask.y + ask.height - 1);
      const start = page.getByTestId("explore-start");
      expect(await start.innerText()).toContain(look.locale === "en" ? "Starting point" : "Punkt wyjścia");
      expect(await page.locator(".lh-explore-setup").getByTestId("explore-start").count()).toBe(0);
      expect((await box(start.locator("img"))).width).toBeLessThanOrEqual(322);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      // The modes are still reached and changed with the keyboard.
      await page.locator(".lh-explore-mode input:checked").focus();
      await page.keyboard.press(look.rtl ? "ArrowLeft" : "ArrowRight");
      expect(await page.locator(".lh-explore-mode input:checked").getAttribute("value")).toBe("tasks");
      expect(await page.locator(".lh-explore-mode-body").innerText()).toMatch(look.locale === "en" ? /its own copy/ : /osobnej kopii/);
    });
  }, 90_000);

  it.each([["1440", sized(1440), {}], ["390 dark", sized(390), { theme: "dark" }]] as const)("does not show the document as a choice among the directions, and takes a choice back (%s)", async (name, options, look) => {
    await explored(app, options, look, async (page) => {
      await directions(page);
      await quiet(page);
      await shot(page, `explore-result-${name.replaceAll(" ", "-")}`);
      const base = page.getByTestId("explore-card-base");
      expect(await base.locator("input[type='radio']").count()).toBe(0);
      expect(await base.innerText()).not.toMatch(/Wybrany|Chosen/);
      expect(await page.locator("input[type='radio'][name^='explore-pick-']:checked").count()).toBe(0);
      expect(await page.getByTestId("explore-unpick").count()).toBe(0);
      const first = page.locator(".lh-explore-card:not(.lh-explore-card--base) input[type='radio']").first();
      await first.check({ force: true });
      const back = page.getByTestId("explore-unpick");
      // On a phone one card is in view at a time: the document's card is brought up first.
      if (!(await back.isVisible())) await page.locator(".lh-explore-switch button").first().click();
      await back.click();
      expect(await page.locator("input[type='radio'][name^='explore-pick-']:checked").count()).toBe(0);
      expect(await back.count()).toBe(0);
    });
  }, 90_000);
});

/** Two frames side by side on a page with a long name, so that the rows have the most to say and a file name is long. */
function shop(): ReturnType<typeof makeDocument> {
  const document = pair();
  document.manifest.pages[0]!.name = "Szczegóły produktu z bardzo długą nazwą strony";
  return document;
}

describe("Deliver", () => {
  it.each([
    ["1440", sized(1440), {}],
    ["1024 dark", sized(1024), { theme: "dark" }],
    ["390", sized(390), {}],
    ["390 long right to left", sized(390), { rtl: true, locale: "en" }],
  ] as const)("says one sentence in a row of the download list, with the sizes in one column (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), shop());
      await page.goto(`${app.base()}/p/${id}/deliver`);
      await page.locator(".lh-export-packages .lh-export-meta").first().waitFor();
      await quiet(page);
      await shot(page, `deliver-list-${name.replaceAll(" ", "-")}`, true);
      const rows = page.locator(".lh-export-packages > li[data-role]");
      expect(await rows.count()).toBeGreaterThan(3);
      const read = await rows.evaluateAll((all) =>
        all.map((row) => {
          const said = [...row.querySelectorAll<HTMLElement>(".lh-export-what > span")].filter((part) => part.checkVisibility());
          const [title, size] = [row.querySelector("strong")!.getBoundingClientRect(), row.querySelector(".lh-export-meta")!.getBoundingClientRect()];
          return { spans: said.length, sentences: said.map((part) => part.textContent!.replace(/\b(np|e\.g)\./g, "").split(/[.!?](?:\s|$)/).filter(Boolean).length), right: size.right, left: size.left, level: (() => {
            const at = row.getBoundingClientRect();
            const middle = (box: DOMRect) => box.top + box.height / 2;
            return Math.max(Math.abs(middle(size) - middle(at)), Math.abs(middle(row.querySelector(":scope > button")!.getBoundingClientRect()) - middle(at)));
          })() };
        }),
      );
      for (const row of read) {
        expect(row.spans).toBe(1);
        expect(row.sentences).toEqual([1]);
      }
      // On a wide screen each size and button stand in the middle of the whole row (thirteenth assessment), and all
      // sizes end on one line.
      if (name.startsWith("1")) {
        for (const row of read) expect(row.level).toBeLessThanOrEqual(3);
        expect(Math.max(...read.map((row) => row.right)) - Math.min(...read.map((row) => row.right))).toBeLessThanOrEqual(1);
      }
      // The rest is one press away, and by the keyboard.
      const fixed = rows.filter({ has: page.getByTestId("web-fixed-width") });
      const why = fixed.getByTestId("web-side-why");
      expect(await why.isVisible()).toBe(false);
      await fixed.locator("summary").focus();
      await page.keyboard.press("Enter");
      await why.waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);

  it.each([["1440", sized(1440), {}], ["1024 dark", sized(1024), { theme: "dark" }]] as const)("names the files of the code whole (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), shop());
      await page.goto(`${app.base()}/p/${id}/deliver`);
      await openDeliverPart(page, "code");
      await page.getByTestId("code-inspector").waitFor();
      await quiet(page);
      await shot(page, `deliver-code-${name.replaceAll(" ", "-")}`);
      // Since the twelfth assessment the tabs never make a second row: where one cannot hold them, the files are a list.
      const list = page.getByTestId("code-file-select");
      if (await list.isVisible()) {
        const names = await list.locator("option").evaluateAll((all) => all.map((it) => it.textContent!.replace(/[\u2066-\u2069]/g, "")));
        expect(Math.max(...names.map((it) => it.length))).toBeGreaterThan(30);
      } else {
        const tabs = await page.getByRole("tab").evaluateAll((all) => all.map((tab) => ({ name: tab.getAttribute("aria-label")!, text: tab.textContent!.replace(/[\u2066-\u2069]/g, ""), cut: tab.scrollWidth - tab.clientWidth, top: Math.round(tab.getBoundingClientRect().top) })));
        expect(Math.max(...tabs.map((tab) => tab.name.length))).toBeGreaterThan(30);
        for (const tab of tabs) {
          expect(tab.text).toBe(tab.name);
          expect(tab.cut).toBeLessThanOrEqual(1);
        }
        expect(new Set(tabs.map((tab) => tab.top)).size).toBe(1);
        expect(await page.locator(".lh-code-tabs").evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
      }
    });
  }, 90_000);
});

describe("Projects", () => {
  const shaped = (title: string, width: number, height: number) => {
    const document = makeDocument();
    document.manifest.title = title;
    const frame = document.manifest.pages[0]!.nodes[0]!;
    Object.assign(frame.geometry, { x: 0, y: 0, width, height });
    frame.paint = { kind: "solid", r: 92, g: 64, b: 180, a: 255 };
    return document;
  };

  it.each([
    ["1440", sized(1440), {}],
    ["1024 dark", sized(1024), { theme: "dark" }],
    ["390", sized(390), {}],
    ["390 long right to left", sized(390), { rtl: true, locale: "en" }],
  ] as const)("fills the picture of a project and hands out a copy from a small card (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await importDocument(page, app.base(), shaped("Telefon", 390, 844));
      await importDocument(page, app.base(), shaped("Komputer", 1440, 960));
      await page.goto(`${app.base()}/projects`);
      await page.locator(".lh-project-thumbnail-image").nth(1).waitFor();
      const notice = page.getByTestId("storage-warning");
      await notice.waitFor();
      const steps = page.locator(".lh-tutorial").getByRole("button", { name: /samouczek|tutorial|Zamknij|Close/i });
      if (await steps.first().isVisible().catch(() => false)) await steps.first().click();
      await shot(page, `projects-${name.replaceAll(" ", "-")}`);
      for (const card of await page.getByTestId("project-thumbnail").all()) {
        const [picture, ground] = [await box(card.locator("img")), await box(card)];
        // No grey beside, over or under the picture.
        for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(picture[side] - ground[side]), side).toBeLessThanOrEqual(1.5);
        expect(await card.locator("img").evaluate((img) => [getComputedStyle(img).objectFit, getComputedStyle(img).objectPosition])).toEqual(["cover", "50% 0%"]);
      }
      // The warning is a card in a band of its own (thirteenth assessment), not a bar with a line across the window: the
      // list ends above it, so it lies on no card wherever the list is scrolled.
      const own = await box(notice);
      expect(own.width).toBeLessThanOrEqual(options.viewport.width);
      expect(await page.locator(".lh-notice-dock:has(> [data-testid='storage-warning'])").evaluate((dock) => getComputedStyle(dock).borderTopWidth)).toBe("0px");
      const list = await box(page.locator("#main"));
      expect(list.y + list.height).toBeLessThanOrEqual(own.y + 0.5);
      // The action it asks for is at hand at once, on a phone too.
      expect(await notice.getByTestId("storage-copy").isVisible()).toBe(true);
      // The card lies on no card of a project once the list is scrolled to its end.
      await page.locator("#main").evaluate((main) => { main.scrollTop = main.scrollHeight; });
      const last = await box(page.getByTestId("project-card").last());
      const now = await box(notice);
      expect(meet(last, now)).toBe(false);
      await notice.getByTestId("storage-copy").click();
      await shot(page, `projects-${name.replaceAll(" ", "-")}-menu`);
      const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Komputer" }).click()]);
      expect(file.suggestedFilename()).toMatch(/^layouthero-recovery-.+\.json$/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("Connections", () => {
  const profile = { id: "stub", name: "Atrapa", endpoint: "http://127.0.0.1:52730/v1", model: "stub-model" };

  it.each([
    ["1440", sized(1440), {}],
    ["1024 dark", sized(1024), { theme: "dark" }],
    ["390", sized(390), {}],
    ["390 long right to left", sized(390), { rtl: true, locale: "en" }],
  ] as const)("heads the folds of the card of the model alike, the arrow before the words (%s)", async (name, options, look) => {
    await app.on(options, { ...look, preferences: { aiProfiles: { profiles: [profile], activeId: "stub" } } }, async (page) => {
      await page.goto(`${app.base()}/settings/connections`);
      await page.getByTestId("ai-model-settings-stub").waitFor();
      await quiet(page);
      await shot(page, `connections-${name.replaceAll(" ", "-")}`, true);
      const read = await page.evaluate(() => {
        // Where the words of a line begin, not where its box does.
        const words = (line: Element) => {
          const range = document.createRange();
          range.selectNodeContents(document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!);
          // All its lines together: words of the other direction are drawn in several pieces.
          const at = range.getBoundingClientRect();
          return Math.round(getComputedStyle(line).direction === "rtl" ? at.right : at.left);
        };
        const start = (part: Element) => Math.round(getComputedStyle(part).direction === "rtl" ? part.getBoundingClientRect().right : part.getBoundingClientRect().left);
        const folds = ["[data-testid='ai-model-settings-stub'] > summary", "[data-testid='connection-log-section'] > summary"].map((selector) => document.querySelector(selector)!);
        return {
          folds: folds.map((fold) => {
            const style = getComputedStyle(fold);
            return { words: words(fold), arrow: start(fold), size: style.fontSize, weight: style.fontWeight, color: style.color, before: getComputedStyle(fold, "::before").content, after: getComputedStyle(fold, "::after").content };
          }),
          lines: [".lh-connection-later > h2", ".lh-connection-later > p", ".lh-connection-panel .lh-setting-lead"].map((selector) => words(document.querySelector(selector)!)),
        };
      });
      const [limits, log] = read.folds;
      expect(limits).toEqual(log);
      expect(limits!.before).not.toBe("none");
      expect(limits!.after).toBe("none");
      // The arrows stand at the edge of the other lines, and the words of a fold after its arrow.
      const edges = [limits!.arrow, ...read.lines];
      expect(Math.max(...edges) - Math.min(...edges), edges.join()).toBeLessThanOrEqual(1);
      expect(Math.abs(limits!.words - limits!.arrow)).toBeGreaterThan(8);
      // The folds still open.
      await page.getByTestId("connection-log-section").locator("summary").click();
      await page.getByTestId("connection-log-empty").waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("Preferences", () => {
  it.each([
    ["1440", sized(1440), {}],
    ["1280 dark", sized(1280), { theme: "dark" }],
    ["1440 long right to left", sized(1440), { rtl: true, locale: "en" }],
    ["1024", sized(1024), {}],
    ["390", sized(390), {}],
  ] as const)("has even columns, counts in the letters of the names and groups that open (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await page.goto(`${app.base()}/settings/preferences`);
      await page.getByTestId("prefs-developer").waitFor();
      await quiet(page);
      await shot(page, `preferences-${name.replaceAll(" ", "-")}`, true);
      const groups = page.locator(".lh-keymap-groups details");
      expect(await groups.count()).toBe(4);
      expect(await page.locator(".lh-keymap-groups details[open]").count()).toBe(0);
      if (options.viewport.width >= 1280) {
        const [look1, keys, developer] = [await box(page.locator(".lh-settings-list > .lh-setting-card").first()), await box(page.locator(".lh-settings-section--keys")), await box(page.getByTestId("prefs-developer"))];
        expect(Math.abs(look1.width - keys.width), "width").toBeLessThanOrEqual(1);
        expect(Math.abs(look1.y + look1.height - (keys.y + keys.height)), "bottom").toBeLessThanOrEqual(1);
        // Neither card is mostly empty: what is in the shorter one fills all of it but a row of words.
        for (const card of [".lh-settings-list > .lh-setting-card", ".lh-settings-section--keys"]) {
          const spare = await page.locator(card).first().evaluate((it) => it.getBoundingClientRect().bottom - Math.max(...[...it.querySelectorAll(".lh-setting-row, .lh-keymap-foot")].map((row) => row.getBoundingClientRect().bottom)));
          expect(spare, card).toBeLessThanOrEqual(56);
        }
        expect(developer.width).toBeGreaterThan(look1.width * 1.9);
      }
      const letters = (selector: string) => page.locator(selector).first().evaluate((it) => [getComputedStyle(it).fontFamily, getComputedStyle(it).fontVariantNumeric]);
      expect(await letters(".lh-keymap-count")).toEqual(await letters(".lh-keymap-groups summary h3"));
      // A group opens from the keyboard and its shortcuts are there.
      await groups.first().locator("summary").focus();
      await page.keyboard.press("Enter");
      expect(await page.getByTestId("keymap-binding-rect").innerText()).toBe("R");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("Product page", () => {
  it.each([
    ["1440", sized(1440), {}],
    ["1024 dark", sized(1024), { theme: "dark" }],
    ["390 English", sized(390), { locale: "en" }],
    ["390 long right to left", sized(390), { rtl: true, locale: "en" }],
  ] as const)("shows six features of one size and leaves no unit alone on a line (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await page.goto(`${app.base()}/product`);
      const features = page.getByTestId("product-benefits").locator("li");
      await features.nth(5).waitFor();
      await quiet(page);
      await page.getByTestId("product-benefits").evaluate((it) => it.scrollIntoView({ block: "start" }));
      await shot(page, `product-${name.replaceAll(" ", "-")}`);
      const boxes = await features.evaluateAll((all) => all.map((it) => it.getBoundingClientRect().toJSON() as DOMRect));
      for (const side of ["width", "height"] as const) expect(Math.max(...boxes.map((it) => it[side])) - Math.min(...boxes.map((it) => it[side])), side).toBeLessThanOrEqual(1);
      const rows = [...new Set(boxes.map((it) => Math.round(it.top)))].sort((a, b) => a - b);
      expect(rows[1]! - rows[0]! - boxes[0]!.height).toBeLessThanOrEqual(16);
      // Every "px" of the page stands on the line of its number.
      const alone = await page.evaluate(() => {
        const found: string[] = [];
        const walker = document.createTreeWalker(document.querySelector("#main")!, NodeFilter.SHOW_TEXT);
        const rect = (node: Text, at: number) => {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect();
        };
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
          for (const match of node.data.matchAll(/\d(\s)px/g)) {
            const [digit, unit] = [rect(node, match.index), rect(node, match.index + 2)];
            if (unit.width > 0 && Math.abs(digit.top - unit.top) > 3) found.push(node.data);
            if (match[1] !== "\u00a0") found.push(`may break: ${node.data}`);
          }
        }
        return found;
      });
      expect(alone).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("Plan, filled", () => {
  const example = async (page: Page) => {
    await page.goto(`${app.base()}/projects/new`);
    await page.locator(".lh-starter-card", { hasText: /ceramik|pottery|ceramic/i }).click();
    await page.locator("[data-testid='create-project'], form button[type='submit']").first().click();
    await page.waitForURL(/\/p\/[^/]+/);
    const id = page.url().match(/\/p\/([^/]+)/)![1];
    await page.goto(`${app.base()}/p/${id}/plan`);
    // A picture is drawn when its card comes near the window.
    await page.getByTestId("plan-read-screens").evaluate((list) => list.scrollIntoView({ block: "center" }));
    await page.getByTestId("plan-read-screens").locator("img").nth(1).waitFor();
    await page.locator("#main").evaluate((main) => { main.scrollTop = 0; });
    // The tutorial of a new project stays above the plan, as the assessment saw it; only the storage card is closed.
    const storage = page.getByTestId("storage-warning").locator(".lh-storage-notice-close");
    if (await storage.isVisible()) await storage.click();
  };

  it.each([
    ["1440 dark", sized(1440), { theme: "dark" }],
    ["1440", sized(1440), {}],
    ["1024", sized(1024), {}],
    // As the assessment took it: a narrow window of a computer, not a phone under a finger.
    ["390", { viewport: { width: 390, height: 844 } }, {}],
  ] as const)("has columns of about one height, pictures that fill their cards and content high on a phone (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await example(page);
      await page.locator(".lh-tutorial").waitFor();
      await shot(page, `plan-${name.replaceAll(" ", "-")}`);
      for (const place of await page.locator(".lh-plan-screens .lh-plan-screen-picture").all()) {
        const [picture, ground] = [await box(place.locator("img")), await box(place)];
        // A wide screen fills its card; a tall one reaches its foot and takes more than half of its width.
        if ((await place.getAttribute("data-shape")) === "portrait") {
          expect(picture.width / ground.width).toBeGreaterThan(0.55);
          expect(Math.abs(picture.y + picture.height - (ground.y + ground.height))).toBeLessThanOrEqual(1.5);
        } else for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(picture[side] - ground[side]), side).toBeLessThanOrEqual(1.5);
        expect(ground.width).toBeGreaterThan(options.viewport.width < 500 ? 130 : 300);
      }
      const columns = await page.locator(".lh-plan-read > .lh-plan-column").evaluateAll((all) => all.map((it) => it.getBoundingClientRect().toJSON() as DOMRect));
      if (options.viewport.width > 1180) {
        const [first, second] = [columns[0]!.height, columns[1]!.height];
        expect(Math.min(first, second) / Math.max(first, second), `${first} ${second}`).toBeGreaterThan(0.75);
      }
      // The parts are read in the order of the list beside them.
      expect(await page.locator(".lh-plan-read .lh-plan-card > :is(h2, .lh-plan-card-head h2), .lh-plan-read h2").evaluateAll((all) => all.map((it) => it.textContent))).toEqual(["Brief produktu", "Wymagania", "Ekrany", "Stany ekranów", "Odbiorcy", "Scenariusze", "Decyzje"]);
      if (options.viewport.width < 500) expect((await box(page.locator(".lh-plan-read .lh-plan-card").first())).y).toBeLessThan(352);
      // A state and the way to it stay inside their card.
      const states = page.locator(".lh-coverage-state");
      const card = await box(page.locator(".lh-plan-card:has(.lh-coverage-state)"));
      for (const row of await states.all()) {
        const at = await box(row);
        expect(at.x + at.width).toBeLessThanOrEqual(card.x + card.width);
        expect(await row.evaluate((it) => it.scrollWidth <= it.clientWidth)).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});
