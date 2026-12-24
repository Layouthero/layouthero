// Assessment 10, the pages around the editor, in the production build in headless Chromium. SHOTS=<folder> keeps a
// picture of each state.
import { mkdirSync } from "node:fs";
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { quiet } from "./assessment8.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const app = useApp();
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 80 });
};

/** Positions are within the parent. A computer page whose drawing sticks out to the right of its first screen, its words beside it and a phone frame to the right. */
function landing(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  page.nodes.splice(1);
  const computer = page.nodes[0]!;
  computer.children = [];
  Object.assign(computer, { name: "Landing / Desktop", paint: { kind: "solid", r: 246, g: 243, b: 236, a: 255 } });
  Object.assign(computer.geometry, { x: 0, y: 0, width: 1440, height: 960 });
  const layer = (id: string, kind: "frame" | "rect" | "text", name: string, [x, y, width, height]: [number, number, number, number], parent: string | null, tone: number, words?: [string, number]) => {
    const node = makeNode({ id: parseId(id), kind, name, geometry: { x, y, width, height, rotation: 0 }, paint: kind === "rect" ? { kind: "solid", r: 214, g: 92, b: 44, a: 255 } : { kind: "solid", r: tone, g: tone, b: tone, a: 255 } });
    if (words) node.text = { characters: words[0], font_size: words[1], font_id: "inter-regular-4.0" };
    if (parent) {
      node.parent_id = parseId(parent);
      page.nodes.find((it) => it.id.value === parent)!.children.push(node.id);
    } else page.ordered_root_ids.push(node.id);
    page.nodes.push(node);
  };
  layer("hero", "frame", "Hero", [56, 196, 1328, 600], "frame-1", 246);
  layer("headline", "text", "Headline", [24, 64, 560, 120], "hero", 32, ["Tactile forms.", 72]);
  layer("description", "text", "Description", [24, 284, 560, 60], "hero", 32, ["A study of rhythm and the spaces in between.", 24]);
  layer("sculpture", "rect", "Sculpture", [840, 24, 520, 520], "hero", 0);
  // A shape that leaves its frame is a finding when it is something to press.
  page.nodes.find((node) => node.id.value === "sculpture")!.semantic_role = "button";
  layer("phone", "frame", "Landing / Mobile", [1520, 0, 390, 844], null, 246);
  layer("mobile", "text", "Mobile headline", [24, 96, 300, 60], "phone", 32, ["Tactile forms.", 40]);
  return document;
}

describe("Review", () => {
  it("shows the place of a finding within its own frame and cuts no words", async () => {
    await app.on({}, {}, async (page) => {
      const id = await importDocument(page, app.base(), landing());
      await page.goto(`${app.base()}/p/${id}/review`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt/ }).first().click();
      const picture = page.getByTestId("quality-audit").getByTestId("page-picture");
      await page.getByTestId("review-picture-range").waitFor();
      await page.waitForTimeout(600);
      await picture.getByTestId("page-mark").first().waitFor();
      await quiet(page);
      await shot(page, "review-place-1440");
      expect(await picture.getByTestId("page-mark").first().getAttribute("data-node-id")).toBe("sculpture");
      const seen = await box(picture.locator(".lh-page-place"));
      // The edges of the two frames, drawn over the picture, in the order of the page.
      const computer = await box(picture.getByTestId("page-frame-edge").nth(0));
      const phone = await box(picture.getByTestId("page-frame-edge").nth(1));
      expect(computer.width, "the edge of a frame is drawn").toBeGreaterThan(100);
      expect(seen.x).toBeGreaterThanOrEqual(computer.x - 1);
      expect(seen.x + seen.width).toBeLessThanOrEqual(computer.x + computer.width + 1);
      expect(phone.x).toBeGreaterThanOrEqual(seen.x + seen.width - 1);
      // The description stands wholly inside what is seen, or wholly outside it.
      const scale = computer.width / 1440;
      const words = { left: computer.x + 80 * scale, right: computer.x + 640 * scale };
      expect(words.right <= seen.x + 1 || words.left >= seen.x - 1).toBe(true);
    });
  }, 90_000);
});

describe("New project", () => {
  it.each([390, 320])("shows the size of each frame under its name at %i px", async (width) => {
    await app.on({ ...PHONE, viewport: { width, height: 844 } }, {}, async (page) => {
      await page.goto(`${app.base()}/projects/new`);
      await page.locator(".lh-starter-card img").first().waitFor();
      await shot(page, `new-project-${width}`);
      const tiles = await page.locator(".lh-starter-card--blank").evaluateAll((all) =>
        all.map((tile) => {
          const size = tile.querySelector(".lh-starter-size");
          if (!size) return null;
          const [own, at, name] = [tile.getBoundingClientRect(), size.getBoundingClientRect(), tile.querySelector("strong")!.getBoundingClientRect()];
          return { text: size.textContent, font: Number.parseFloat(getComputedStyle(size).fontSize), inside: at.left >= own.left && at.right <= own.right && at.bottom <= own.bottom, under: at.top >= name.bottom - 1, height: at.height };
        }),
      );
      // The blank project has no frame; the three others say how large theirs is.
      expect(tiles.filter(Boolean)).toHaveLength(3);
      for (const tile of tiles.filter((it) => it !== null)) {
        expect(tile.text).toMatch(/^\d{3,4}\u2009×\u2009\d{3,4}$/);
        expect(tile.font).toBeGreaterThanOrEqual(13);
        expect(tile.height).toBeGreaterThan(10);
        expect(tile.inside).toBe(true);
        expect(tile.under).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

/** The contrast of the words of a part against the ground it is painted on, as WCAG measures it. */
const contrast = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((all) =>
    all.map((part) => {
      const light = (color: string) => {
        const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).map((value) => { const share = value / 255; return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      let faded = 1;
      for (let at: Element | null = part; at; at = at.parentElement) faded *= Number(getComputedStyle(at).opacity);
      const style = getComputedStyle(part);
      const [a, b] = [light(style.color), light(style.backgroundColor)];
      return { words: part.textContent, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), faded, ground: style.backgroundColor, ink: style.color };
    }),
  );

describe("Deliver", () => {
  it.each([["390 light", PHONE, {}], ["390 dark", PHONE, { theme: "dark" }], ["320 long right to left", { ...PHONE, viewport: { width: 320, height: 844 } }, { rtl: true, locale: "en" }], ["1440 dark", {}, { theme: "dark" }]] as const)("keeps the word of a frame off its picture and the switched-off buttons readable (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      const id = await importDocument(page, app.base(), landing());
      await page.goto(`${app.base()}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      await page.locator(".lh-export-frame img").nth(1).waitFor();
      await quiet(page);
      await shot(page, `deliver-${name.replaceAll(" ", "-")}`);
      if (!name.startsWith("1440"))
        for (const frame of await page.locator(".lh-export-frame").all()) {
          const [picture, mark] = [await box(frame.locator(".lh-plan-screen-picture")), await box(frame.locator(".lh-export-frame-mark"))];
          expect(mark.y).toBeGreaterThanOrEqual(picture.y + picture.height);
        }
      const off = await contrast(page, "[data-testid='export-areas-card'] button.lh-button:disabled");
      console.log(name, JSON.stringify(off));
      expect(off.length).toBeGreaterThan(0);
      for (const button of off) {
        expect(button.faded).toBe(1);
        expect(button.ratio).toBeGreaterThanOrEqual(4.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});

describe("Projects", () => {
  it.each([["1440", {}, {}], ["390 dark", PHONE, { theme: "dark" }], ["320 long", { ...PHONE, viewport: { width: 320, height: 844 } }, { locale: "en", rtl: true }]] as const)("says of a damaged project in one line, with room around it (%s)", async (name, options, look) => {
    await app.on(options, look, async (page) => {
      await importDocument(page, app.base(), landing());
      // The saved states of the project are lost, as a fault of the disk would leave them; its entry stays on the list.
      await page.goto(`${app.base()}/projects`);
      await page.evaluate(async () => {
        const asked = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
        for (const { name: database } of await indexedDB.databases()) {
          const db = await asked(indexedDB.open(database!));
          if (db.objectStoreNames.contains("projects")) {
            for (const store of db.objectStoreNames) if (store !== "projects" && store !== "projectMeta") await asked(db.transaction(store, "readwrite").objectStore(store).clear());
            const records = await asked(db.transaction("projects").objectStore("projects").getAll());
            for (const record of records) await asked(db.transaction("projects", "readwrite").objectStore("projects").put({ ...record, documentJson: "{" }));
          }
          db.close();
        }
      });
      await page.reload();
      const preview = page.getByTestId("project-thumbnail").first();
      await preview.getByTestId("project-thumbnail-unavailable").waitFor();
      await quiet(page);
      await shot(page, `damaged-${name.replaceAll(" ", "-")}`);
      const [card, sign, words] = [await box(preview), await box(preview.getByTestId("project-thumbnail-initial")), await box(preview.locator("strong"))];
      expect(sign.y - card.y).toBeGreaterThanOrEqual(12);
      expect(card.y + card.height - (words.y + words.height)).toBeGreaterThanOrEqual(12);
      // Nothing else is drawn, and everything is still said.
      expect(await preview.locator(".lh-project-preview-state > span").evaluateAll((all) => all.filter((part) => part.getBoundingClientRect().width > 1).length)).toBe(0);
      const state = preview.getByTestId("project-thumbnail-unavailable");
      expect((await state.getAttribute("title"))!.length).toBeGreaterThan(20);
      expect(await state.getAttribute("aria-label")).toContain(await state.getAttribute("title").then((title) => title!.slice(0, 20)));
    });
  }, 90_000);
});

describe("Connections", () => {
  const model = { id: "stub", name: "Atrapa", endpoint: "http://127.0.0.1:9/v1", model: "stub-model" };
  const withModel = (look: object) => ({ ...look, preferences: { aiProfiles: { profiles: [model], activeId: "stub" } } });

  it.each([["1440", {}, {}], ["390", PHONE, {}], ["390 dark long", PHONE, { theme: "dark", locale: "en", rtl: true }]] as const)("draws no box inside a box (%s)", async (name, options, look) => {
    await app.on(options, withModel(look), async (page) => {
      await page.goto(`${app.base()}/settings/connections`);
      const card = page.getByTestId("saved-ai-profile-stub");
      await card.waitFor();
      await quiet(page);
      await shot(page, `connections-${name.replaceAll(" ", "-")}`);
      const sides = (selector: string) => page.locator(selector).first().evaluate((part) => ["Left", "Right", "Bottom"].map((side) => getComputedStyle(part)[`border${side}Width` as "borderLeftWidth"]));
      expect(await sides("[data-testid='saved-ai-profile-stub']")).toEqual(["0px", "0px", "0px"]);
      // The word about the cloud ends the card of the model.
      const [outer, cloud] = [await box(page.getByTestId("local-model")), await box(page.locator("#connection-cloud"))];
      expect(cloud.y + cloud.height).toBeLessThanOrEqual(outer.y + outer.height);
      expect(cloud.x).toBeGreaterThanOrEqual(outer.x);
      if (name.startsWith("390")) {
        const entries = await page.locator(".lh-connection-entry").evaluateAll((all) => all.map((it) => { const at = it.getBoundingClientRect(); return { top: at.top, bottom: at.bottom, height: at.height }; }));
        // Touching one another, each still as high as a finger.
        for (const [index, entry] of entries.entries()) {
          expect(entry.height).toBeGreaterThanOrEqual(44);
          if (index > 0) expect(entry.top - entries[index - 1]!.bottom).toBeLessThanOrEqual(0.5);
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 90_000);
});
