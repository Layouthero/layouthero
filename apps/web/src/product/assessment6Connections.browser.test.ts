/**
 * @vitest-environment node
 *
 * What the sixth assessment of the look found in Connections, Preferences and Explore, in the production build in headless Chromium.
 */
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const { on, base } = useApp();
const SAVED = { aiProfiles: { profiles: [{ id: "one", name: "Studio", endpoint: "http://127.0.0.1:9", model: "llama3.2:3b" }], activeId: "one" } };

describe("Connections", () => {
  it.each([[1440, 900], [1024, 768]] as const)("at %i px the five parts stand in one row over the card, which has the whole width", async (width, height) => {
    await on({ viewport: { width, height } }, { preferences: SAVED }, async (page) => {
      await page.goto(`${base()}/settings/connections`);
      const entries = page.locator(".lh-connection-entry");
      await entries.first().waitFor();
      const at = await entries.evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map((it) => ({ top: Math.round(it.top), height: it.height, bottom: it.bottom })));
      expect(at).toHaveLength(5);
      expect(new Set(at.map((it) => it.top)).size).toBe(1);
      expect(Math.max(...at.map((it) => it.height))).toBeLessThanOrEqual(60);
      const [list, card] = [await box(page.locator(".lh-connection-list")), await box(page.getByTestId("connection-panel-model"))];
      expect(card.y).toBeGreaterThan(at[0]!.bottom);
      expect(Math.abs(card.width - list.width)).toBeLessThanOrEqual(1);
      expect(await page.locator('.lh-connection-entry[aria-current="true"]').count()).toBe(1);
    });
  }, 60_000);

  it("on a phone the five places stay inside the window, one in a row, a press and the keyboard open a part", async () => {
    await on(PHONE, {}, async (page) => {
      await page.goto(`${base()}/settings/connections`);
      const entries = page.locator(".lh-connection-entry");
      await entries.first().waitFor();
      expect(new Set(await entries.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)))).size).toBe(5);
      expect(await page.evaluate(() => document.querySelector(".lh-main")!.scrollWidth <= document.querySelector(".lh-main")!.clientWidth)).toBe(true);
      await page.getByTestId("connection-entry-memory").click();
      await page.getByTestId("connection-panel-memory").waitFor();
      await page.getByTestId("connection-entry-keys").focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("connection-panel-keys").waitFor();
      expect(await page.getByTestId("connection-panel-memory").isVisible()).toBe(false);
    });
  }, 60_000);
});

describe("Preferences", () => {
  it.each(["pl", "en"] as const)("no description is squeezed by its choice (%s), and the header has the language like the pages beside it", async (locale) => {
    await on({}, { locale }, async (page) => {
      const header = page.locator(".lh-header select");
      await page.goto(`${base()}/settings/connections`);
      await page.locator(".lh-connection-entry").first().waitFor();
      expect(await header.count()).toBe(1);
      await page.goto(`${base()}/settings/preferences`);
      const words = page.locator(".lh-settings-list--wide .lh-setting-card:first-child .lh-setting-row-text p");
      await words.first().waitFor();
      expect(await header.count()).toBe(1);
      const lines = await words.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().height / parseFloat(getComputedStyle(item).lineHeight))));
      expect(Math.max(...lines)).toBeLessThanOrEqual(2);
    });
  }, 60_000);
});

/** A computer frame and the phone frame of the same page. The directions change only the first. */
function pair(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  Object.assign(page.nodes[0]!, { name: "Landing / Desktop", paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  Object.assign(page.nodes[0]!.geometry, { x: 0, y: 0, width: 1200, height: 800 });
  page.nodes.push(makeNode({ id: parseId("phone"), kind: "frame", name: "Landing / Mobile", geometry: { x: 1300, y: 0, width: 390, height: 800, rotation: 0 }, paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 } }));
  page.nodes.push(makeNode({ id: parseId("far"), kind: "frame", name: "Inna", geometry: { x: 4000, y: 0, width: 1200, height: 800, rotation: 0 }, paint: { kind: "solid", r: 0, g: 0, b: 200, a: 255 } }));
  page.ordered_root_ids.push(parseId("phone"), parseId("far"));
  return document;
}

async function explored(viewport: { width: number; height: number }, visit: (page: Page) => Promise<void>): Promise<void> {
  const id = parseId("frame-1");
  const stub = await startStub({
    propose: ({ prompt }) => {
      const n = Number(/(?:Wariant|Variant) (\d)/.exec(prompt)?.[1] ?? 2);
      const tone = [240, 235, 225][(n - 1) % 3]!;
      return { proposal_id: `p${n}`, summary: `Wariant ${n} z dłuższym opisem, który zajmuje na karcie kilka wierszy tekstu`, operations: [{ kind: "UpdateNode", id, patch: { paint: { kind: "solid", r: tone, g: tone, b: tone, a: 255 } } }] };
    },
  });
  try {
    await on({ viewport }, { preferences: { aiProfiles: { profiles: [{ id: "stub", name: "Stub", endpoint: stub.profile.endpoint, model: "stub-model" }], activeId: "stub" } } }, async (page) => {
      const project = await importDocument(page, base(), pair());
      await page.goto(`${base()}/p/${project}/explore`);
      await page.getByLabel("Opis zadania").fill("Trzy kierunki");
      await visit(page);
    });
  } finally {
    await stub.close();
  }
}

describe("Explore", () => {
  it.each([[1440, 900], [1024, 768]] as const)("at %i px a direction shows the computer and the phone, titles have one line", async (width, height) => {
    await explored({ width, height }, async (page) => {
      await page.getByTestId("explore-generate").click();
      await page.getByTestId("explore-results").waitFor();
      await page.waitForFunction(() => document.querySelectorAll("[data-testid='explore-preview-image']").length >= 4);
      const shape = await page.getByTestId("explore-card-direction-2").getByTestId("explore-preview-image").evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight);
      expect(shape).toBeCloseTo(1690 / 800, 1);
      const titles = await page.locator(".lh-explore-card h3").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
      expect(Math.max(...titles)).toBeLessThan(26);
      // Whole at both widths. How high the card of the present document is, assessment7Explore checks.
      expect(await page.locator(".lh-explore-card h3").evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth).map((item) => item.textContent))).toEqual([]);
      expect(await page.getByTestId("explore-card-direction-1").locator("h3").evaluate((item) => item.getAttribute("title") === item.textContent)).toBe(true);
    });
  }, 90_000);

  it("the way to change the model is on the form", async () => {
    await explored({ width: 1440, height: 900 }, async (page) => {
      expect(await page.getByRole("link", { name: "Zmień model w Połączeniach" }).evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(["/settings/connections"]);
    });
  }, 60_000);
});
