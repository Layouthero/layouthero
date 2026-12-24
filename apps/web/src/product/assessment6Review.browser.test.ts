/**
 * @vitest-environment node
 *
 * What the sixth assessment of the look found in Review, in the production build in headless Chromium.
 */
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const { on, base } = useApp();
const LONG = "Zablokowany podpis pod formularzem kontaktowym na telefonie";

function faulty(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  Object.assign(page.nodes[0]!.geometry, { x: 0, y: 0, width: 600, height: 500 });
  page.nodes[0]!.paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
  Object.assign(page.nodes[1]!, { name: LONG, paint: { kind: "solid", r: 170, g: 170, b: 170, a: 255 } });
  Object.assign(page.nodes[1]!.geometry, { x: 20, y: 20, width: 500, height: 30 });
  page.nodes[1]!.text = { characters: "Regulamin", font_size: 16, font_id: "inter-regular-4.0" };
  const outside = makeNode({ id: parseId("text-out"), kind: "text", name: "Poza ramką", geometry: { x: 575.05, y: 200, width: 300, height: 40, rotation: 0 }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } });
  outside.text = { characters: "Wystaje", font_size: 16, font_id: "inter-regular-4.0" };
  outside.parent_id = parseId("frame-1");
  page.nodes.push(outside);
  page.nodes[0]!.children.push(parseId("text-out"));
  return document;
}

async function audited(look: Look, options: object, visit: (page: Page) => Promise<void>): Promise<void> {
  await on(options, look, async (page) => {
    const id = await importDocument(page, base(), faulty());
    await page.goto(`${base()}/p/${id}/review`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt|Run audit|Run the audit/ }).first().click();
    await page.locator(".lh-finding-row").first().waitFor();
    await visit(page);
  });
}

describe("the findings", () => {
  it("numbers have the decimal sign of the language, and the name of a layer is not cut", async () => {
    for (const [locale, own, foreign] of [["pl", /\d,\d/, /\d\.\d/], ["en", /\d\.\d/, /\d,\d/]] as const)
      await audited({ locale }, {}, async (page) => {
        const said = await page.getByTestId("finding-clipped-edges").innerText();
        expect(said).toMatch(own);
        expect(said).not.toMatch(foreign);
        for (const name of await page.locator(".lh-finding-layer-list .lh-layer-name").all()) expect(await name.evaluate((it) => it.scrollWidth <= it.clientWidth + 1), await name.innerText()).toBe(true);
      });
  }, 60_000);

  it("the words of a row of the preview of the fixes stand in one line", async () => {
    await audited({}, {}, async (page) => {
      await page.getByRole("button", { name: /Popraw automatycznie/ }).click();
      const middles = await page.getByTestId("fix-row").first().evaluate((row) => {
        const lines = [...row.querySelectorAll("td")].slice(1).map((cell) => {
          const words = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.selectNodeContents(words);
          const [line] = range.getClientRects();
          return line!.top + line!.height / 2;
        });
        const tick = row.querySelector("input")!.getBoundingClientRect();
        return [...lines, tick.top + tick.height / 2];
      });
      expect(Math.max(...middles) - Math.min(...middles), String(middles)).toBeLessThan(0.8);
    });
  });
});

describe("the extension that comes with the app", () => {
  it.each([["pl", "Przykładowy panel projektu"], ["en", "Sample design panel"]] as const)("has a name in the language of the app (%s)", async (locale, name) => {
    await audited({ locale }, PHONE, async (page) => {
      const part = page.getByTestId("extensions");
      await part.locator("summary").first().click();
      expect(await part.getByRole("heading", { level: 3 }).innerText()).toBe(name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
  });

  it.each([1440, 1024])("fills its card at %i px: what may be done beside what it is", async (width) => {
    await audited({}, { viewport: { width, height: 900 } }, async (page) => {
      const part = page.getByTestId("extensions");
      await part.locator("summary").first().click();
      const card = await part.locator(".lh-review-panel").boundingBox();
      const rights = await part.locator("fieldset").boundingBox();
      const what = await part.getByRole("heading", { level: 3 }).boundingBox();
      expect(rights!.x).toBeGreaterThan(card!.x + card!.width * 0.4);
      expect(Math.abs(rights!.y - what!.y)).toBeLessThan(14);
    });
  });
});
