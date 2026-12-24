/**
 * @vitest-environment node
 *
 * What the sixth assessment of the look found in the assistant of the editor, in the production build in headless
 * Chromium, with a server of the test on this machine as the model.
 */
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument } from "../test/browserApp.ts";
import { openAssistant } from "../test/designBarPage.ts";
import { PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

const { on, base } = useApp();

async function asked(look: Look, budget: object | undefined, visit: (page: Page, calls: () => number) => Promise<void>, options = {}): Promise<void> {
  let calls = 0;
  const stub = await startStub({
    propose: () => {
      calls += 1;
      return { proposal_id: "p1", summary: "Warmer", operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { paint: { kind: "solid", r: 240, g: 230, b: 210, a: 255 } } }] };
    },
  });
  try {
    const preferences = { aiProfiles: { profiles: [{ id: "stub", name: "Stub", endpoint: stub.profile.endpoint, model: "stub-model" }], activeId: "stub" }, ...(budget ? { aiBudget: budget } : {}) };
    await on(options, { ...look, preferences }, async (page) => {
      await importDocument(page, base(), makeDocument());
      await openAssistant(page);
      await page.locator(".lh-ai-ask textarea").fill("Zmień tło");
      await page.locator(".lh-ai-ask-foot button").last().click();
      await visit(page, () => calls);
    });
  } finally {
    await stub.close();
  }
}

describe("the limit of tokens", () => {
  it.each([["pl", {}], ["en", PHONE]] as const)("one sentence gives the reason, and only what helps is offered (%s)", async (locale, options) => {
    await asked({ locale }, { limit: 10, reported: 0, estimated: 0 }, async (page, calls) => {
      const error = page.getByTestId("ai-dock-error");
      await error.waitFor();
      const said = await error.locator(":scope > p").innerText();
      expect(said).toMatch(locale === "pl" ? /^Nic nie wysłano: to polecenie potrzebuje około \d+ tokenów, a limit to 10\.$/ : /^Nothing was sent: this command needs about \d+ tokens and the limit is 10\.$/);
      // Nothing was counted, so there is nothing to reset, and to repeat under the same limit would fail the same way.
      expect(await error.innerText()).not.toMatch(/Policzone|counted/);
      expect(await error.getByRole("button").count()).toBe(0);
      expect(await error.locator("button:disabled").count()).toBe(0);
      await error.getByLabel(/Limit tokenów|Token limit/).fill("100000");
      expect(calls()).toBe(0);
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(locale === "pl" ? /Ponów/ : /again|same/i);
      await page.keyboard.press("Enter");
      await page.getByTestId("ai-dock-proposal").waitFor();
      expect(calls()).toBe(1);
    }, options);
  });

  it("with tokens already counted it says how many are left, and counting from zero lets the command through", async () => {
    await asked({}, { limit: 90_000, reported: 89_990, estimated: 0 }, async (page) => {
      const error = page.getByTestId("ai-dock-error");
      await error.waitFor();
      expect(await error.locator(":scope > p").innerText()).toMatch(/a z limitu 90000 zostało 10\.$/);
      await error.getByRole("button", { name: "Wyzeruj licznik" }).click();
      expect(await error.getByRole("button", { name: "Wyzeruj licznik" }).count()).toBe(0);
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("INPUT");
      await error.getByRole("button", { name: /Ponów/ }).click();
      await page.getByTestId("ai-dock-proposal").waitFor();
    });
  });
});

describe("under a proposal", () => {
  it.each([["pl", {}], ["en", PHONE]] as const)("the folded rows are equally high (%s)", async (locale, options) => {
    await asked({ locale }, undefined, async (page) => {
      await page.getByTestId("ai-dock-proposal").waitFor();
      // Opened, the row of the rest shows its parts; they are measured without the two that hold them.
      await page.getByTestId("ai-dock-details").locator(":scope > summary").click();
      const rows = page.locator(".lh-ai-details > details:visible");
      const heights = await rows.evaluateAll((all) => all.map((row) => ({ name: row.querySelector("summary")!.textContent, height: Math.round(row.querySelector("summary")!.getBoundingClientRect().height), size: getComputedStyle(row.querySelector("summary")!).fontSize })));
      expect(heights.length).toBeGreaterThanOrEqual(4);
      const tops = await rows.evaluateAll((all) => all.map((row) => row.querySelector("summary")!.getBoundingClientRect().top));
      expect(new Set(tops.slice(1).map((top, i) => Math.round(top - tops[i]!))).size, String(tops)).toBe(1);
      expect(new Set(heights.map((row) => `${row.height} ${row.size}`)).size, JSON.stringify(heights)).toBe(1);
    }, options);
  });
});
