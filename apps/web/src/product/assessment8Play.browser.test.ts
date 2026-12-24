/** @vitest-environment node */
// The eighth assessment, Play on a phone: one control names the start frame and opens what can be done about it,
// and no violet line lies around the design unless the keyboard is in use.
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { pair } from "./assessment7.shared.ts";

const { on, base } = useApp();

/** The two frames, and a button that opens the phone frame over the computer one. */
function shop() {
  const document = pair(1);
  const page = document.manifest.pages[0]!;
  page.prototype = { start_frame_id: parseId("frame-1"), links: [{ id: parseId("l-over"), source_node_id: parseId("row-0"), trigger: "click", target_frame_id: parseId("phone"), action: "open_overlay", overlay: { modal: true, position: "center", close_on_outside_click: true } }] };
  return document;
}

const played = (look: Look, visit: (page: Page) => Promise<void>, document = pair()) =>
  on(PHONE, look, async (page) => {
    const id = await importDocument(page, base(), document);
    await page.goto(`${base()}/p/${id}/play`);
    await page.getByTestId("play-frame-img").waitFor();
    await visit(page);
  });

describe("the start frame on a phone", () => {
  it.each(["pl", "en"] as const)("is named by one control that opens both answers (%s)", async (locale) => {
    await played({ locale }, async (page) => {
      const control = page.getByTestId("play-start-menu");
      expect((await control.innerText()).replace(/[\u2066-\u2069]/g, "")).toBe(locale === "pl" ? "Zaczyna od: Landing / Mobile" : "Starts at: Landing / Mobile");
      expect((await box(control)).height).toBeGreaterThanOrEqual(44);
      expect((await box(control)).width).toBeGreaterThan(300);
      await control.focus();
      await page.keyboard.press("Enter");
      expect(await page.getByRole("menuitem").allInnerTexts()).toEqual(locale === "pl" ? ["Zawsze zaczynaj od tej", "Wybierz inną"] : ["Always start here", "Choose another"]);
      const menu = await box(page.getByRole("menu"));
      expect(menu.x).toBeGreaterThanOrEqual(0);
      expect(menu.x + menu.width).toBeLessThanOrEqual(390);
      await page.getByTestId("play-start-keep").click();
      await expect.poll(() => page.getByTestId("play-start").count()).toBe(0);
    });
  }, 90_000);

  it("leads to the chooser", async () => {
    await played({}, async (page) => {
      await page.getByTestId("play-start-menu").click();
      await page.getByTestId("play-start-choose").click();
      await page.getByTestId("play-chooser").waitFor();
    });
  }, 60_000);
});

describe("an overlay", () => {
  const drawn = (page: Page) => page.getByTestId("play-overlay").evaluate((it) => {
    const probe = document.createElement("i");
    probe.style.color = "var(--accent)";
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    const css = getComputedStyle(it);
    return { shadow: css.boxShadow.includes(color), outline: css.outlineStyle !== "none" && css.outlineColor === color };
  });

  it("has no violet line after a touch, and has one for the keyboard", async () => {
    await played({}, async (page) => {
      await page.getByTestId("play-hotspot-l-over").tap();
      await page.getByTestId("play-overlay-img").waitFor();
      expect(await drawn(page)).toEqual({ shadow: false, outline: false });
      // The place that was pressed lies under the overlay now and keeps no edge of its own.
      await expect.poll(() => page.getByTestId("play-hotspot-l-over").evaluate((place) => getComputedStyle(place).boxShadow), { timeout: 10_000 }).toBe("none");
      await page.keyboard.press("Escape");
      await expect.poll(() => page.getByTestId("play-overlay").count()).toBe(0);
      await page.getByTestId("play-hotspot-l-over").focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("play-overlay-img").waitFor();
      expect((await drawn(page)).outline).toBe(true);
    }, shop());
  }, 90_000);
});
