/** @vitest-environment node */
// Assessment 12, the round before release. SHOTS=<folder> keeps a picture of each state.
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { PHONE, useApp } from "./assessment6.shared.ts";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { directions, explored, pair } from "./assessment7.shared.ts";
import { quiet } from "./assessment8.shared.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

const app = useApp();
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.jpg`, type: "jpeg", quality: 80 });
};
/** A phone frame lower than the computer frame beside it. */
function uneven(): ReturnType<typeof pair> {
  const document = pair();
  document.manifest.pages[0]!.nodes.find((node) => node.name === "Landing / Mobile")!.geometry.height = 500;
  return document;
}

describe("Explore: one place for the decision", () => {
  it.each([["1440", {}], ["390", PHONE]] as const)("at %s px the chosen direction, apply and discard stand together at the foot", async (name, options) => {
    await explored(app, options, {}, async (page) => {
      await directions(page);
      await quiet(page);
      await shot(page, `explore-decision-${name}-none`);
      const bar = page.getByTestId("explore-decision");
      const apply = bar.getByTestId("explore-apply");
      // The disabled button says what is missing, in sight and to a screen reader.
      expect(await apply.isDisabled()).toBe(true);
      expect(await bar.innerText()).toContain("Wybierz jeden kierunek");
      const described = await apply.getAttribute("aria-describedby");
      expect(await page.locator(`[id="${described}"]`).innerText()).toContain("Wybierz jeden kierunek");
      // Discarding all is not a part of the card of the document.
      expect(await page.locator(".lh-explore-card").getByTestId("explore-discard-all").count()).toBe(0);
      expect(await bar.getByTestId("explore-discard-all").count()).toBe(1);

      await page.getByTestId("explore-pick-direction-1").check({ force: true });
      expect(await bar.innerText()).toContain("Wybrany: Kierunek 1");
      expect(await apply.isEnabled()).toBe(true);
      expect(await page.getByRole("button", { name: "Zastosuj kierunek" }).count()).toBe(1);
      // The bar stays in the window while the cards go by under it.
      const window_ = await page.locator("#main").evaluate((main) => { const at = main.getBoundingClientRect(); return { top: at.top, bottom: at.bottom }; });
      const at = (await apply.boundingBox())!;
      expect(at.y).toBeGreaterThanOrEqual(window_.top);
      expect(at.y + at.height).toBeLessThanOrEqual(window_.bottom + 1);
      await shot(page, `explore-decision-${name}-picked`);

      // Taking the choice back leaves the focus on a control of the cards, not on the page.
      await bar.getByTestId("explore-unpick").focus();
      await page.keyboard.press("Enter");
      expect(await apply.isDisabled()).toBe(true);
      expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    });
  }, 120_000);

  it("draws frames of different heights centred on one another, with even ground", async () => {
    await explored(app, {}, {}, async (page) => {
      await directions(page);
      await quiet(page);
      await shot(page, "explore-uneven-frames");
      const margins = await page.getByTestId("explore-card-base").getByTestId("explore-preview-image").evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        // The column of pixels near the right edge goes through the phone frame, which is red.
        const column = context.getImageData(canvas.width - 8, 0, 1, canvas.height).data;
        const red = Array.from({ length: canvas.height }, (_, y) => column[y * 4]! > 150 && column[y * 4 + 1]! < 60);
        return { above: red.indexOf(true), below: red.length - 1 - red.lastIndexOf(true) };
      });
      expect(margins.above).toBeGreaterThan(10);
      expect(Math.abs(margins.above - margins.below)).toBeLessThanOrEqual(2);
    }, false, uneven());
  }, 120_000);
});

describe("Deliver: files of one width", () => {
  it.each(["pl", "en"] as const)("says beside each of the three that all frames stand side by side in it (%s)", async (locale) => {
    await app.on({}, { locale }, async (page) => {
      const id = await importDocument(page, app.base(), pair());
      await page.goto(`${app.base()}/p/${id}/deliver`);
      await openDeliverPart(page, "export");
      await quiet(page);
      await shot(page, `deliver-frames-${locale}`);
      const said = locale === "pl" ? /Wszystkie ramki obok siebie, 1\s?690 px szerokości/ : /All frames side by side, 1,?690 px wide/;
      for (const role of ["web", "react", "tailwind"]) {
        const row = page.locator(`.lh-export-packages > [data-role='${role}']`);
        expect((await row.innerText()).replace(/[\u2066-\u2069]/g, ""), role).toMatch(said);
        // What the file is stays one press away.
        await row.locator("summary").click();
        expect(await row.locator(".lh-export-more").innerText(), role).not.toBe("");
      }
    });
  }, 90_000);
});

describe("Projects: the picture of a project", () => {
  const shaped = (title: string, width: number, height: number) => {
    const document = makeDocument();
    document.manifest.title = title;
    Object.assign(document.manifest.pages[0]!.nodes[0]!.geometry, { x: 0, y: 0, width, height });
    return document;
  };
  it.each([["1440", {}], ["390", PHONE]] as const)("shows the top of the frame with nothing drawn over it, also where the frame is taller than its place (%s)", async (name, options) => {
    await app.on(options, {}, async (page) => {
      await importDocument(page, app.base(), shaped("Wysoka", 1440, 960));
      await importDocument(page, app.base(), shaped("Niska", 1440, 700));
      await page.goto(`${app.base()}/projects`);
      await page.locator(".lh-project-thumbnail-image").nth(1).waitFor();
      await quiet(page);
      await shot(page, `projects-picture-${name}`);
      const pictures = await page.getByTestId("project-thumbnail").evaluateAll((places) => places.map((place) => {
        const image = place.querySelector("img")!;
        const [outer, inner] = [place.getBoundingClientRect(), image.getBoundingClientRect()];
        return { fills: Math.abs(outer.width - inner.width) <= 2 && Math.abs(outer.height - inner.height) <= 2, veil: getComputedStyle(place, "::after").content !== "none", from: getComputedStyle(image).objectPosition };
      }));
      expect(pictures).toEqual(Array.from({ length: 2 }, () => ({ fills: true, veil: false, from: "50% 0%" })));
    });
  }, 90_000);
});

describe("History", () => {
  it.each(["pl", "en"] as const)("does not say that a project has no changes above an entry (%s)", async (locale) => {
    await app.on({}, { locale }, async (page) => {
      const id = await importDocument(page, app.base(), pair());
      await page.goto(`${app.base()}/p/${id}/design`);
      await page.getByRole("application").waitFor();
      await quiet(page);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("dialog").getByRole("option", { name: locale === "pl" ? /^Historia/ : /^History/ }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.locator(".lh-history-entry").first().waitFor();
      await shot(page, `history-${locale}`);
      expect(await dialog.innerText()).not.toMatch(/nie ma jeszcze zmian|no changes yet/);
      const more = dialog.getByTestId("history-more");
      expect(await more.innerText()).toBe(locale === "pl" ? "Tu pojawią się kolejne zmiany." : "Further changes will show up here.");
      expect((await more.boundingBox())!.y).toBeGreaterThan((await dialog.locator(".lh-history-entry").last().boundingBox())!.y);
    });
  }, 90_000);
});
