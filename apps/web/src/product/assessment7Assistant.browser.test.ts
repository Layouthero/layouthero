/** @vitest-environment node */
// The seventh assessment, the assistant and the preview: what is technical stands in one row under a proposal, what is sent is one
// press away, every pair of pictures can be seen large, and the edge of an overlay has the corners of its picture.
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument } from "../test/browserApp.ts";
import { openAssistant } from "../test/designBarPage.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { pair } from "./assessment7.shared.ts";
import { makeNode } from "./go14.browserFixtures.ts";

const { on, base } = useApp();

/** A proposal that changes the frame `target`. */
async function proposed(target: "frame-1" | "phone", options: object, look: Look, visit: (page: Page) => Promise<void>): Promise<void> {
  const stub = await startStub({ propose: () => ({ proposal_id: "p1", summary: "Warmer", operations: [{ kind: "UpdateNode", id: parseId(target), patch: { paint: { kind: "solid", r: 240, g: 230, b: 210, a: 255 } } }] }) });
  try {
    await on(options, { ...look, preferences: { aiProfiles: { profiles: [{ id: "stub", name: "Stub", endpoint: stub.profile.endpoint, model: "stub-model" }], activeId: "stub" } } }, async (page) => {
      await importDocument(page, base(), pair());
      await openAssistant(page);
      await page.locator(".lh-ai-ask textarea").fill("Zmień tło");
      await page.locator(".lh-ai-ask-foot button").last().click();
      await page.getByTestId("ai-dock-proposal").waitFor();
      await visit(page);
    });
  } finally {
    await stub.close();
  }
}

describe("under a proposal", () => {
  it.each([["pl", {}], ["en", PHONE]] as const)("two rows are left: what is sent, and the rest; nothing is lost in them (%s)", async (locale, options) => {
    await proposed("frame-1", options, { locale }, async (page) => {
      const rows = page.locator(".lh-ai-dock .lh-ai-more summary:visible");
      expect(await rows.allInnerTexts()).toEqual(locale === "pl" ? ["Co dokładnie zostanie wysłane do modelu", "Szczegóły: warstwy, koszt, limit, decyzje"] : ["What exactly will be sent to the model", "Details: layers, cost, limit, decisions"]);
      // One press shows what is sent.
      await rows.first().click();
      await page.getByTestId("ai-request-preview").locator("textarea, pre, .lh-hint, p").first().waitFor();
      await rows.first().click();
      // The keyboard opens the rest, and each part of it is one press further.
      await rows.nth(1).focus();
      await page.keyboard.press("Enter");
      const parts = page.getByTestId("ai-dock-details").locator(":scope > details > summary:visible");
      await expect.poll(() => parts.count()).toBe(4);
      for (const part of await parts.all()) await part.click();
      for (const id of ["ai-layer-diff", "ai-dock-permission", "ai-task-cost", "ai-decisions"]) expect(await page.getByTestId(id).isVisible(), id).toBe(true);
    });
  }, 60_000);

  it("before a proposal the rules and the decisions are still one press away", async () => {
    await on({}, {}, async (page) => {
      await importDocument(page, base(), pair());
      await openAssistant(page);
      const limits = page.getByText("Co wolno asystentowi i limit tokenów");
      await limits.click();
      expect(await page.getByTestId("ai-dock-permission").isVisible()).toBe(true);
      expect(await page.getByTestId("ai-decisions").locator("summary").first().isVisible()).toBe(true);
    });
  }, 60_000);
});

describe("before and after", () => {
  it.each([["frame-1", {}, {}], ["phone", {}, { theme: "dark" }], ["frame-1", PHONE, { theme: "dark" }]] as [("frame-1" | "phone"), object, Look][])("%s has a way to be seen large, and Escape leads back to the button", async (target, options, look) => {
    await proposed(target, options, look, async (page) => {
      const small = page.getByTestId("ai-render-pair").locator("img:visible").first();
      await small.waitFor();
      const was = await box(small);
      const enlarge = page.getByTestId("ai-render-pair").getByRole("button", { name: "Powiększ" });
      await enlarge.focus();
      await page.keyboard.press("Enter");
      const large = page.getByTestId("ai-render-large");
      const picture = large.locator("img:visible");
      await picture.first().waitFor();
      const is = await box(picture.first());
      if (options !== PHONE) expect(is.width * is.height).toBeGreaterThan(was.width * was.height * 1.4);
      expect(await picture.count()).toBe(target === "phone" ? 2 : 1);
      const window = page.viewportSize()!;
      for (const one of await picture.all()) { const at = await box(one); expect(at.x >= 0 && at.x + at.width <= window.width && at.y >= 0 && at.y + at.height <= window.height).toBe(true); }
      // Nothing of the editor lies over the window.
      const covered = await large.evaluate((it) => {
        const window = it.closest("[role='dialog'], dialog")!;
        const at = window.getBoundingClientRect();
        return Array.from({ length: 1000 }, (_, i) => document.elementFromPoint(at.x + 12 + ((at.width - 24) * (i % 20)) / 19, at.y + 12 + ((at.height - 24) * Math.floor(i / 20)) / 49)).filter((hit) => !window.contains(hit)).length;
      });
      expect(covered).toBe(0);
      if (target === "frame-1") {
        await large.getByRole("button", { name: "Przed" }).click();
        expect(await large.locator("figure:visible").getAttribute("data-side")).toBe("before");
        expect(await box(picture.first())).toEqual(is);
      }
      await page.keyboard.press("Escape");
      await expect.poll(() => large.count()).toBe(0);
      expect(await page.getByTestId("ai-dock-proposal").isVisible()).toBe(true);
      expect(await enlarge.evaluate((it) => it === document.activeElement)).toBe(true);
    });
  }, 60_000);
});

describe("Play", () => {
  it.each([["as large as the screen", 390, 700], ["smaller", 300, 200]] as const)("the edge of an overlay %s has the corners of its picture", async (_, width, height) => {
    await on({}, {}, async (page) => {
      const document = pair();
      const main = document.manifest.pages[0]!;
      Object.assign(main.nodes[0]!.geometry, { width: 390, height: 700 });
      const pay = makeNode({ id: parseId("pay"), kind: "rect", name: "Zapłać", geometry: { x: 24, y: 200, width: 200, height: 48, rotation: 0 } });
      pay.parent_id = parseId("frame-1");
      main.nodes[0]!.children.push(pay.id);
      const over = makeNode({ id: parseId("over"), kind: "frame", name: "Szczegóły", geometry: { x: 2000, y: 0, width, height, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
      main.nodes.push(pay, over);
      main.ordered_root_ids.push(over.id);
      main.prototype = { links: [{ id: parseId("l-pay"), source_node_id: pay.id, trigger: "click", target_frame_id: over.id, action: "open_overlay", overlay: { modal: true, position: "center", close_on_outside_click: true } }] };
      const id = await importDocument(page, base(), document);
      await page.goto(`${base()}/p/${id}/play`);
      await page.getByTestId("play-hotspot-l-pay").click();
      await page.getByTestId("play-overlay-img").waitFor();
      const corners = (testId: string) => page.getByTestId(testId).evaluate((it) => getComputedStyle(it).borderRadius);
      expect(await corners("play-overlay")).toBe(await corners("play-overlay-img"));
      // Nothing in the preview is written smaller than 12 px.
      const sizes = await page.evaluate(() => [...document.querySelectorAll(".lh-play *")].filter((it) => [...it.childNodes].some((child) => child.nodeType === 3 && child.textContent!.trim())).map((it) => parseFloat(getComputedStyle(it).fontSize)));
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
    });
  }, 60_000);
});
