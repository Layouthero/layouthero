/**
 * @vitest-environment node
 *
 * A walk through the pages after the seventh assessment of the look: a state of the design and a saved model have one plain
 * name each on every page, in the production build in headless Chromium.
 */
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { PHONE, useApp } from "./assessment6.shared.ts";
import { openAssistant } from "../test/designBarPage.ts";
import { directions, explored, pair } from "./assessment7.shared.ts";

const app = useApp();
const { on, base } = app;
const words = (page: Page) => page.locator("main").innerText();
const JARGON = /rewizj|revision/i;

describe("a version of the design", () => {
  it.each([["pl", {}], ["en", PHONE]] as const)("is called a version in Review and Deliver, not a revision (%s)", async (locale, options) => {
    await on(options, { locale }, async (page) => {
      const project = await importDocument(page, base(), pair());
      await page.goto(`${base()}/p/${project}/review`);
      // A poll gives up after one second by itself, which a busy machine takes to open Review.
      await expect.poll(() => page.getByTestId("quality-summary").innerText(), { timeout: 15_000 }).toMatch(locale === "pl" ? /Wersja 1/ : /Version 1/);
      expect(await words(page)).not.toMatch(JARGON);
      await page.goto(`${base()}/p/${project}/deliver`);
      await page.getByTestId("export-files").waitFor();
      expect(await words(page)).not.toMatch(JARGON);
      for (const part of ["preview", "code", "export-areas", "diagnostics"] as const) {
        await openDeliverPart(page, part);
        expect(await words(page), part).not.toMatch(JARGON);
      }
    });
  }, 60_000);

  it.each(["pl", "en"] as const)("is called a version in Explore too (%s)", async (locale) => {
    await explored(app, {}, { locale }, async (page) => {
      await directions(page);
      expect(await words(page)).not.toMatch(JARGON);
      expect(await page.getByTestId("explore-results").innerText()).toContain(locale === "pl" ? "wersja 1" : "version 1");
    });
  }, 60_000);

  it.each(["pl", "en"] as const)("is called a version in the editor and in its history (%s)", async (locale) => {
    const pl = locale === "pl";
    await on({}, { locale }, async (page) => {
      await importDocument(page, base(), pair());
      await page.getByRole("treeitem").first().click();
      await page.keyboard.press("ControlOrMeta+d");
      // The number of the version waits in the technical details; it is read there too.
      const all = () => page.locator("main").evaluate((main) => main.textContent ?? "");
      await expect.poll(all).toMatch(pl ? /Wersja 2/ : /Version 2/);
      expect(await all()).not.toMatch(JARGON);
      // A person who still knows the old word finds the history by it.
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type(pl ? "rewizja" : "history");
      const found = page.getByRole("dialog").getByRole("option");
      await expect.poll(() => found.count()).toBeLessThan(6);
      await page.getByRole("dialog").getByRole("option", { name: pl ? /^Historia/ : /^History/ }).first().click();
      const history = page.getByRole("dialog");
      await history.getByRole("list", { name: pl ? "Wersje" : "Versions" }).getByRole("button").last().click();
      await history.getByRole("status", { name: pl ? "Porównanie wersji" : "Version comparison" }).waitFor();
      expect(await history.innerText()).toMatch(pl ? /Wersja 2/ : /Version 2/);
      expect(await history.innerText()).not.toMatch(JARGON);
    });
  }, 60_000);
});

describe("a saved model", () => {
  it.each([["pl", {}], ["en", PHONE]] as const)("is called a model everywhere, not a profile (%s)", async (locale, options) => {
    const pl = locale === "pl";
    // One model is saved and none is chosen, so every page has to name it. Nothing is asked of its address.
    await on(options, { locale, preferences: { aiProfiles: { profiles: [{ id: "one", name: "Studio", endpoint: "http://127.0.0.1:9/v1", model: "m" }], activeId: null } } }, async (page) => {
      const project = await importDocument(page, base(), pair());
      await openAssistant(page);
      const state = page.getByTestId("ai-dock-no-provider");
      expect(await state.innerText()).toContain(pl ? "Nie wybrano modelu" : "No model chosen");
      expect(await state.innerText()).not.toMatch(/profil/i);
      await page.goto(`${base()}/p/${project}/explore`);
      await page.getByRole("heading", { name: pl ? "Nie wybrano modelu" : "No model chosen" }).waitFor();
      expect(await words(page)).not.toMatch(/profil/i);
      await page.goto(`${base()}/settings/connections`);
      await page.getByRole("button", { name: pl ? "Dodaj model" : "Add a model" }).click();
      await page.getByLabel(pl ? "Nazwa na liście" : "Name in the list").waitFor();
      expect(await words(page)).not.toMatch(/profil/i);
    });
  }, 60_000);
});
