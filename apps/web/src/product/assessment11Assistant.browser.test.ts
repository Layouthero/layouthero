/** @vitest-environment node */
// Assessment 11, the assistant: the preview of a change shows the changed place larger, the warning about contrast is
// read before the pictures, and what folds under a failed run has the indent of the list it stands in.
import { mkdirSync } from "node:fs";
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument } from "../test/browserApp.ts";
import { openAssistant } from "../test/designBarPage.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { quiet } from "./assessment8.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const { on, base } = useApp();
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 80 });
};

/** A computer frame with a headline and a line under it. */
function landing(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  page.nodes.splice(1);
  const frame = page.nodes[0]!;
  frame.children = [];
  Object.assign(frame, { name: "Landing / Desktop", paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  Object.assign(frame.geometry, { x: 0, y: 0, width: 1440, height: 960 });
  const words = (id: string, characters: string, size: number, [x, y, width, height]: [number, number, number, number]) => {
    const node = makeNode({ id: parseId(id), kind: "text", name: id, geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: 24, g: 24, b: 24, a: 255 } });
    node.text = { characters, font_size: size, font_id: "inter-regular-4.0" };
    node.parent_id = frame.id;
    frame.children.push(node.id);
    page.nodes.push(node);
  };
  words("Nagłówek", "Naczynia z pieca", 48, [96, 200, 440, 64]);
  words("Opis", "Małe serie, szkliwione ręcznie.", 20, [96, 280, 440, 28]);
  return document;
}

/** A proposal that makes the headline pale. */
async function proposed(name: string, options: object, look: Look, visit: (page: Page) => Promise<void>, failed = false): Promise<void> {
  const turned = name.includes("right to left");
  const stub = await startStub({ propose: () => ({ proposal_id: "p1", summary: "Paler", operations: [{ kind: "UpdateNode", id: parseId("Nagłówek"), patch: { paint: { kind: "solid", r: 200, g: 200, b: 200, a: 255 } } }] }) });
  try {
    await on(options, { ...look, preferences: { aiProfiles: { profiles: [{ id: "stub", name: "Stub", endpoint: stub.profile.endpoint, model: "stub-model" }], activeId: "stub" } } }, async (page) => {
      if (failed) await page.route("**/v1/propose", (route) => route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "" }));
      await importDocument(page, base(), landing());
      await openAssistant(page);
      await quiet(page);
      await page.locator(".lh-ai-ask textarea").fill("Rozjaśnij nagłówek");
      await page.locator(".lh-ai-ask-foot button").last().click();
      await page.getByTestId(failed ? "ai-dock-error" : "ai-dock-proposal").waitFor();
      if (turned) await page.evaluate(() => { for (const it of [document.documentElement, ...document.querySelectorAll<HTMLElement>("[dir=ltr]")]) it.dir = "rtl"; });
      await visit(page);
    });
  } finally {
    await stub.close();
  }
}

const SIZES = [
  ["1440", {}, {}],
  ["1024 dark", { viewport: { width: 1024, height: 768 } }, { theme: "dark" }],
  // The long words of the stress mode would hide the buttons the steps are found by: the page is turned after them.
  ["390 right to left", PHONE, { locale: "en" }],
] as [string, object, Look][];

describe("a proposal that changes one layer", () => {
  it.each(SIZES)("shows its place larger than the whole frame, after the warning about contrast (%s)", async (name, options, look) => {
    await proposed(name, options, look, async (page) => {
      const pair = page.getByTestId("ai-render-pair");
      await pair.locator(".lh-ai-diff-crop:visible").first().waitFor();
      await page.getByTestId("ai-reading").waitFor();
      await shot(page, `assistant-${name.replaceAll(" ", "-")}`);
      const window = await box(pair.locator(".lh-ai-diff-crop:visible").first());
      const picture = await box(pair.locator(".lh-ai-diff-crop:visible img").first());
      // The frame is drawn nearly twice as large as it would be if all of it were in the window.
      expect(picture.width).toBeGreaterThan(window.width * 1.8);
      // The headline is wholly in the window: it lies from 96 to 536 of 1440 and from 200 to 264 of 960.
      const scale = picture.width / 1440;
      expect(picture.x + 96 * scale).toBeGreaterThanOrEqual(window.x - 1);
      expect(picture.x + 536 * scale).toBeLessThanOrEqual(window.x + window.width + 1);
      expect(picture.y + 200 * scale).toBeGreaterThanOrEqual(window.y - 1);
      expect(picture.y + 264 * scale).toBeLessThanOrEqual(window.y + window.height + 1);
      expect(await pair.locator(".lh-ai-diff-foot p").innerText()).toMatch(look.locale === "en" ? /changed place/ : /miejsce zmiany/);
      const warning = await box(page.getByTestId("ai-reading"));
      expect(warning.y + warning.height).toBeLessThanOrEqual((await box(pair)).y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      // Thirteenth assessment: with a proposal the prompt is one line, its words kept, and the fixed foot cuts
      // neither the way to enlarge nor the line under the pictures: the dock opens scrolled far enough for both.
      const [ask, under] = [page.locator(".lh-ai-ask textarea"), page.locator(".lh-ai-ask-foot")];
      expect((await box(ask)).height).toBeLessThanOrEqual(46);
      expect(await under.isVisible()).toBe(false);
      expect(await ask.inputValue()).toBe("Rozjaśnij nagłówek");
      const foot = await box(pair.locator(".lh-ai-diff-foot"));
      expect(foot.y + foot.height).toBeLessThanOrEqual((await box(page.locator(".lh-ai-decide"))).y + 1);
      await ask.focus();
      await under.waitFor();
      await ask.blur();
      // The window still shows the whole frame.
      await pair.getByRole("button", { name: /Powiększ|Enlarge/ }).click();
      expect(await page.getByTestId("ai-render-large").locator(".lh-ai-diff-crop").count()).toBe(0);
    });
  }, 90_000);
});

describe("a run that failed", () => {
  it.each(SIZES)("folds its details with the indent of the list under it (%s)", async (name, options, look) => {
    await proposed(name, options, look, async (page) => {
      await page.getByTestId("ai-dock-run-id").waitFor();
      await shot(page, `assistant-error-${name.replaceAll(" ", "-")}`);
      const summaries = page.locator(".lh-ai-more summary:visible");
      expect(await summaries.count()).toBeGreaterThan(3);
      const edges = await summaries.evaluateAll((all) => all.map((it) => { const at = it.getBoundingClientRect(); return Math.round(getComputedStyle(it).direction === "rtl" ? at.right : at.left); }));
      expect(new Set(edges).size, edges.join()).toBe(1);
      expect(await page.getByTestId("ai-dock-error").locator("summary").count()).toBe(0);
    }, true);
  }, 90_000);
});
