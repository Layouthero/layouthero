/** @vitest-environment node */
// The seventh assessment, Connections: one row of tabs, a state under every name, cards like those of the settings, and what a model
// can do beside it, also after a reload.
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";

const { on, base } = useApp();
const saved = (endpoint: string, tested: boolean) => ({ aiProfiles: { profiles: [{ id: "stub", name: "Atrapa", endpoint, model: "atrapa" }], activeId: "stub", ...(tested ? { tests: { stub: { at: "2026-12-22T09:00:00.000Z", ok: true } } } : {}) } });
const page56 = (options: object, look: Look, visit: (page: Page) => Promise<void>, tested = true) =>
  on(options, { ...look, preferences: { ...saved("http://127.0.0.1:9", tested), ...look.preferences } }, async (page) => {
    await page.goto(`${base()}/settings/connections`);
    await page.locator(".lh-connection-entry").first().waitFor();
    await visit(page);
  });

describe("the way through the page", () => {
  it("at 1024 px one row of tabs is left: the switch of the two pages stands beside the title, on both", async () => {
    await page56({ viewport: { width: 1024, height: 768 } }, {}, async (page) => {
      for (const name of ["Połączenia", "Ogólne"]) {
        const nav = page.locator(".lh-settings-nav");
        await nav.getByRole("link", { name }).click();
        await expect.poll(() => nav.locator("[aria-current]").innerText().catch(() => "")).toBe(name);
        await page.getByRole("heading", { level: 1 }).waitFor();
        const [title, pages] = [await box(page.getByRole("heading", { level: 1 })), await box(nav)];
        expect(pages.y).toBeLessThan(title.y + title.height);
        expect(pages.x).toBeGreaterThan(title.x + title.width / 2);
        // The look of every other switch.
        expect(await nav.evaluate((it) => it.classList.contains("lh-segmented"))).toBe(true);
      }
    });
  }, 60_000);

  it.each([390, 320])("on a phone of %i px every name keeps its state beside it, in even places", async (width) => {
    await page56({ ...PHONE, viewport: { width, height: 700 } }, {}, async (page) => {
      const entries = page.locator(".lh-connection-entry");
      const at = await entries.evaluateAll((all) => all.map((it) => { const [name, state] = [it.querySelector(".lh-connection-name")!.getBoundingClientRect(), it.querySelector(".lh-connection-state")!.getBoundingClientRect()]; return { beside: state.left >= name.right && Math.abs(state.top + state.height / 2 - name.top - name.height / 2) <= 2, seen: state.width > 20 && state.height > 10, height: it.getBoundingClientRect().height }; }));
      expect(at).toHaveLength(5);
      // At 390 px the switch of the two pages stands beside the title here too.
      if (width === 390) {
        const [title, pages] = [await box(page.getByRole("heading", { level: 1 })), await box(page.locator(".lh-settings-nav"))];
        expect(Math.abs(title.y + title.height / 2 - pages.y - pages.height / 2)).toBeLessThan(2);
      }
      expect(at.every((it) => it.beside && it.seen && it.height >= 44)).toBe(true);
      expect(await page.locator(".lh-main").evaluate((main) => main.scrollWidth <= main.clientWidth)).toBe(true);
    });
  }, 60_000);
});

describe("the cards", () => {
  it.each([["pl", {}], ["en", { theme: "dark" }]] as [("pl" | "en"), Look][])("states begin with a capital, a name is said once, buttons are 34 px, and to delete is not the loudest (%s)", async (locale, look) => {
    await page56({}, { ...look, locale }, async (page) => {
      const card = page.getByTestId("saved-ai-profile-stub");
      const states = await card.locator(".lh-dot-state").allInnerTexts();
      expect(states).toEqual(locale === "pl" ? ["Wybrany", "Połączony"] : ["Chosen", "Connected"]);
      expect((await card.locator(".lh-profile-meta").innerText()).toLowerCase()).not.toContain("atrapa");
      expect(await page.getByTestId("connection-entry-model").innerText()).toContain(`${states[1]}: Atrapa`);
      const buttons = page.getByTestId("connection-panel-model").locator("button:visible");
      expect(new Set(await buttons.evaluateAll((all) => all.map((it) => Math.round(it.getBoundingClientRect().height))))).toEqual(new Set([34]));
      const [remove, test] = await Promise.all([card.getByRole("button", { name: /^(Usuń|Remove)/ }), card.getByRole("button", { name: /^(Sprawdź|Test)/ })].map((button) => button.evaluate((it) => getComputedStyle(it).borderTopColor)));
      expect(remove).toBe(test);
      expect(await page.locator(".lh-connections").innerText()).not.toMatch(/terminal|wykryj możliwości|rejestr|detect capabilities|connection log/i);
    });
  }, 60_000);

  it("a card has the title of a card of the settings: the same letters over the same line", async () => {
    await page56({}, {}, async (page) => {
      const look = (selector: string) => page.locator(selector).first().evaluate((it) => {
        const row = it.closest(".lh-setting-card-head") ?? it;
        const [style, own, card] = [getComputedStyle(it), getComputedStyle(row), row.parentElement!.getBoundingClientRect()];
        return [style.fontSize, style.fontWeight, own.borderBottomWidth, Math.round(it.getBoundingClientRect().left + (row === it ? parseFloat(own.paddingLeft) : 0) - card.left), Math.round(row.getBoundingClientRect().width - card.width + 2)];
      });
      const heads = [];
      for (const id of ["model", "mcp", "agents", "keys", "memory"]) {
        await page.getByTestId(`connection-entry-${id}`).click();
        heads.push(await look(`[data-testid="connection-panel-${id}"] h2`));
      }
      await page.goto(`${base()}/settings/preferences`);
      const settings = await look(".lh-settings-section > .lh-settings-section-title");
      for (const head of heads) expect(head).toEqual(settings);
    });
  }, 60_000);

  it("what a model can do fills the second column, and is still there after a reload", async () => {
    const stub = await startStub({ propose: () => ({ proposal_id: "p", summary: "", operations: [] }) });
    try {
      await on({}, { preferences: saved(stub.profile.endpoint, false) }, async (page) => {
        await page.goto(`${base()}/settings/connections`);
        const card = page.getByTestId("saved-ai-profile-stub");
        const can = card.locator(".lh-model-can");
        await can.waitFor();
        expect(await can.innerText()).toContain("Pojawi się tu, gdy serwer odpowie");
        await card.getByRole("button", { name: /^Sprawdź połączenie/ }).click();
        await page.getByTestId("local-capabilities").waitFor();
        const said = await can.innerText();
        await page.reload();
        await page.getByTestId("local-capabilities").waitFor();
        expect(await can.innerText()).toBe(said);
        const [row, column] = [await box(card), await box(can)];
        expect(column.x).toBeGreaterThan(row.x + row.width * 0.45);
        expect(Math.abs(column.y - (await box(card.locator(".lh-model-what"))).y)).toBeLessThan(1);
      });
    } finally {
      await stub.close();
    }
  }, 60_000);
});
