/** @vitest-environment node */
// Assessment 13, the pages around the editor, in the production build in headless Chromium. SHOTS=<folder> keeps a
// picture of each state.
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { audited, box, type Look, PHONE, useApp } from "./assessment6.shared.ts";
import { directions, explored, faulty, pair } from "./assessment7.shared.ts";
import { quiet } from "./assessment8.shared.ts";

const app = useApp();
const shot = async (page: Page, name: string, fullPage = false) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 80, fullPage });
};
const sized = (width: number) => (width < 500 ? { ...PHONE, viewport: { width, height: 844 } } : { viewport: { width, height: 900 } });
const SIZES = [
  ["1440", sized(1440), {}],
  ["1024 dark", sized(1024), { theme: "dark" }],
  ["768 English", sized(768), { locale: "en" }],
  ["390", sized(390), {}],
  ["320 long right to left", sized(320), { rtl: true, locale: "en" }],
] as [string, object, Look][];
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const slug = (name: string) => name.replaceAll(" ", "-");

describe("Review", () => {
  it.each(SIZES)("shows the edge of the frame and how far a layer reaches past it (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), faulty(0));
      await page.goto(`${app.base()}/p/${id}/review`);
      await audited(page);
      const picture = page.getByTestId("quality-audit").getByTestId("page-picture");
      const past = picture.getByTestId("page-past");
      await past.first().waitFor();
      await picture.locator("canvas, img").first().waitFor();
      await quiet(page);
      await picture.scrollIntoViewIfNeeded();
      await shot(page, `review-past-${slug(name)}`);
      // The letters of the layer end 38.87 px past the right edge of a frame 600 wide, as the finding beside says.
      expect(await past.first().getAttribute("data-side")).toBe("right");
      expect(await past.first().innerText()).toBe("39 px");
      expect(await page.locator(".lh-finding-row").first().innerText()).toMatch(/38[.,]87/);
      const [edge, part, mark] = [await box(picture.getByTestId("page-parent-edge").first()), await box(past.first()), await box(picture.getByTestId("page-mark").first())];
      // The part that sticks out begins at the edge of the frame, is that long and lies beside the marked layer.
      expect(Math.abs(part.x - (edge.x + edge.width))).toBeLessThanOrEqual(3);
      expect(Math.abs(part.width - (38.87 / 600) * edge.width)).toBeLessThanOrEqual(3);
      expect(Math.abs(part.y + part.height / 2 - (mark.y + mark.height / 2))).toBeLessThanOrEqual(3);
      expect(await fits(page)).toBe(true);
      if (name === "1440") {
        const columns = await page.locator(".lh-finding-row").first().evaluate((row) => [...row.children].map((cell) => cell.getBoundingClientRect().width));
        expect(columns[1]!, columns.join()).toBeGreaterThan(columns[0]! * 1.8);
      }
    });
  }, 90_000);
});

describe("Review checks again", () => {
  it.each([["1440", sized(1440), {}], ["390", sized(390), {}], ["320 long right to left", sized(320), { rtl: true, locale: "en" }]] as [string, object, Look][])("and nothing under the result moves (%s)", async (_name, options, look) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), faulty(0));
      await page.goto(`${app.base()}/p/${id}/review`);
      await audited(page);
      await quiet(page);
      // Every frame of the screen from the click until the check has ended.
      const seen = await page.evaluate(async () => {
        const card = document.querySelector('[data-testid="quality-audit"]')!;
        const row = card.querySelector(".lh-finding-row")!;
        const button = [...document.querySelectorAll("button")].find((item) => /Uruchom audyt|Run audit/.test(item.textContent ?? ""))!;
        const top = () => row.getBoundingClientRect().top - card.getBoundingClientRect().top;
        const [tops, running] = [[top()], [false]];
        const ended = new Promise<void>((resolve) => {
          const watch = new MutationObserver(() => {
            const loads = card.querySelector('[data-testid="quality-loading"]') !== null;
            tops.push(top());
            running.push(loads);
            if (!loads && running.includes(true)) { watch.disconnect(); resolve(); }
          });
          watch.observe(card, { childList: true, subtree: true, attributes: true });
        });
        button.click();
        await ended;
        return { ran: running.includes(true), least: Math.min(...tops), most: Math.max(...tops) };
      });
      expect(seen.ran).toBe(true);
      expect(seen.most - seen.least).toBeLessThanOrEqual(0.5);
    });
  }, 90_000);
});

describe("Projects", () => {
  it.each([["1440", sized(1440), {}], ["390", sized(390), {}]] as [string, object, Look][])("keeps the storage notice off 60 projects (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      for (let i = 0; i < 60; i += 1) {
        const document = pair();
        document.manifest.title = `Projekt ${i + 1}`;
        await importDocument(page, app.base(), document);
      }
      await page.goto(`${app.base()}/projects`);
      await page.getByTestId("project-card").nth(11).waitFor();
      const notice = page.getByTestId("storage-warning");
      await notice.waitFor();
      // The notice stays; only the steps for a new person are closed.
      const steps = page.locator(".lh-tutorial").getByRole("button", { name: /samouczek|tutorial|Zamknij|Close/i });
      if (await steps.first().isVisible().catch(() => false)) await steps.first().click();
      for (const end of [false, true]) {
        await page.locator("#main").evaluate((main, last) => { main.scrollTop = last ? main.scrollHeight : 0; }, end);
        const [own, list] = [await box(notice), await box(page.locator("#main"))];
        expect(list.y + list.height).toBeLessThanOrEqual(own.y + 0.5);
        // Its words and its actions do not lie on each other.
        const [words, actions] = [await box(notice.locator(".lh-storage-notice-text")), await box(notice.locator(".lh-storage-notice-actions"))];
        expect(words.y + words.height <= actions.y + 0.5 || words.x + words.width <= actions.x + 0.5).toBe(true);
        expect(words.width).toBeGreaterThan(200);
        await shot(page, `projects-60-${name}-${end ? "end" : "top"}`);
      }
      expect(await fits(page)).toBe(true);
    });
  }, 240_000);
});

describe("Deliver", () => {
  it.each(SIZES)("says Add in the caption of a frame, and shows the track of the switch (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), pair());
      await page.goto(`${app.base()}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      const frame = page.locator(".lh-export-frame").first();
      await frame.locator("img").waitFor();
      await quiet(page);
      await shot(page, `deliver-areas-${slug(name)}`, true);
      for (const card of await page.locator(".lh-export-frame").all()) {
        const [picture, mark, own] = [await box(card.locator(".lh-plan-screen-picture")), await box(card.locator(".lh-export-frame-mark")), await box(card)];
        expect(mark.y).toBeGreaterThanOrEqual(picture.y + picture.height);
        expect(mark.y + mark.height).toBeLessThanOrEqual(own.y + own.height);
      }
      expect(await page.locator(".lh-export-areas-how .lh-segmented").evaluate((it) => getComputedStyle(it).boxShadow)).toMatch(/inset/);
      expect(await fits(page)).toBe(true);
    });
  }, 90_000);
});

describe("Plan", () => {
  it.each(SIZES)("names the way to the prototype, and puts the priority under the title on a phone (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await page.goto(`${app.base()}/projects/new`);
      await page.getByLabel(/Nazwa projektu|Project name/).fill("Plan");
      await page.getByTestId("starter-option-example-landing").click();
      await page.locator("form button[type=submit]").first().click();
      await page.waitForURL(/\/p\/[^/]+\/design/);
      await page.goto(`${app.base()}${new URL(page.url()).pathname.replace(/\/design.*/, "/plan")}`);
      await page.getByTestId("plan-read").waitFor();
      await quiet(page);
      // On a wide window the header has the preview and this button gives way to it; where it is shown, it has its word.
      const play = page.getByTestId("plan-open-prototype");
      if (await play.isVisible()) {
        const word = await box(play.locator("span:visible"));
        expect(word.width).toBeGreaterThan(20);
        expect(word.height).toBeGreaterThan(10);
      } else expect(Number.parseInt(name, 10)).toBeGreaterThan(400);
      const rows = page.locator(".lh-plan-row:has(.lh-brief-badge)");
      await rows.first().waitFor();
      await rows.first().scrollIntoViewIfNeeded();
      await shot(page, `plan-${slug(name)}`);
      if (name.startsWith("3")) {
        for (const row of await rows.all()) {
          const [title, badge] = [await box(row.locator("strong")), await box(row.locator(".lh-brief-badge").first())];
          expect(badge.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
        }
      }
      expect(await fits(page)).toBe(true);
    });
  }, 90_000);
});

describe("Explore", () => {
  it.each(SIZES.slice(0, 1))("keeps what stands above a picture low once there are results (%s)", async (name, options, look) => {
    await explored(app, options, look, async (page) => {
      await shot(page, `explore-before-${slug(name)}`);
      await directions(page);
      await quiet(page);
      await shot(page, `explore-results-${slug(name)}`);
      for (const card of await page.locator(".lh-explore-results .lh-explore-card").all()) {
        const [own, picture] = [await box(card), await box(card.locator(".lh-explore-preview"))];
        expect(picture.y - own.y).toBeLessThanOrEqual(42);
      }
    });
  }, 90_000);
});

describe("Connections", () => {
  it.each(SIZES)("says the address and what the model can do in the size of the text (%s)", async (name, options, look) => {
    const stub = await startStub({ propose: () => ({ proposal_id: "p", summary: "", operations: [] }) });
    try {
      await app.on(options, { ...look, preferences: { aiProfiles: { profiles: [{ id: "stub", name: "Atrapa", endpoint: stub.profile.endpoint, model: "stub-model" }], activeId: "stub" } } }, async (page) => {
        await page.goto(`${app.base()}/settings/connections`);
        const card = page.getByTestId("saved-ai-profile-stub");
        await card.getByRole("button", { name: /Sprawdź połączenie|Check connection|Test connection/ }).first().click();
        await page.getByTestId("local-capabilities").waitFor();
        await quiet(page);
        await shot(page, `connections-${slug(name)}`, true);
        const read = await card.evaluate((it) => {
          const style = (selector: string) => { const s = getComputedStyle(it.querySelector(selector)!); return [s.fontSize, s.color]; };
          // The text of a work page is 14 px.
          return { body: ["14px", getComputedStyle(it).color], address: style(".lh-profile-meta"), name: style(".lh-capability-list dt"), value: style(".lh-capability-list dd") };
        });
        for (const part of [read.address, read.name, read.value]) expect(part).toEqual(read.body);
        expect(await fits(page)).toBe(true);
      });
    } finally {
      await stub.close();
    }
  }, 90_000);
});

describe("The product page", () => {
  it.each(SIZES.slice(3))("keeps the dot of a state beside the first line of its words (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await page.goto(`${app.base()}/product`);
      const state = page.getByTestId("product-status");
      await state.waitFor();
      await quiet(page);
      await shot(page, `product-${slug(name)}`);
      const read = await state.evaluate((it) => {
        const [dot, style] = [getComputedStyle(it, "::before"), getComputedStyle(it)];
        const range = document.createRange();
        range.selectNodeContents(it);
        const lines = range.getClientRects();
        const size = parseFloat(dot.height) + parseFloat(dot.borderTopWidth) * 2;
        return { dot: it.getBoundingClientRect().top + parseFloat(dot.marginTop) + size / 2, first: lines[0]!.top + lines[0]!.height / 2, lines: it.getBoundingClientRect().height / parseFloat(style.lineHeight) };
      });
      expect(Math.abs(read.dot - read.first), JSON.stringify(read)).toBeLessThanOrEqual(2);
    });
  }, 60_000);
});
