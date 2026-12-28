/** @vitest-environment node */
// The seventh assessment, Deliver: the format comes first and the button says what will be made, both cards start on one line,
// the names of the files are whole when there is room.
import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { pair } from "./assessment7.shared.ts";

const { on, base } = useApp();

const images = (options: object, look: Look, visit: (page: Page) => Promise<void>) =>
  on(options, look, async (page) => {
    const id = await importDocument(page, base(), pair());
    await page.goto(`${base()}/p/${id}/deliver`);
    await openDeliverPart(page, "export-areas");
    await frames(page).nth(1).waitFor();
    await visit(page);
  });
/** The cards of the frames, each a button that puts its frame on the list; "Export…" by a card is another button. */
const frames = (page: Page) => page.getByTestId("export-area-frames").locator("button.lh-export-frame");

describe("pictures", () => {
  it.each([["1440", {}, {}], ["1024", { viewport: { width: 1024, height: 768 } }, { theme: "dark", locale: "en" }], ["390", PHONE, {}]] as [string, object, Look][])("at %s px the format is first, then the scale and the shadows, the button is last; all names of fields look the same", async (_, options, look) => {
    await images(options, look, async (page) => {
      for (const part of ["format", "shadows", "take"]) await page.getByTestId(`export-area-${part}`).waitFor();
      // All four in one read: what stands above them can still change its height, and boxes asked for one by one
      // then come from different moments.
      const parts = await page.evaluate(() => ['[data-testid="export-area-format"]', "#export-area-scale", '[data-testid="export-area-shadows"]', '[data-testid="export-area-take"]'].map((part) => { const { x, y, height } = document.querySelector(part)!.getBoundingClientRect(); return { x, y, height }; }));
      const order = parts.map((at) => at.y * 10_000 + at.x);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      // The two choices are of one height and their names have one look.
      expect(Math.abs(parts[0]!.height - parts[1]!.height)).toBeLessThanOrEqual(options === PHONE ? 6 : 0.5);
      const looks = await page.locator("#export-area-format, label[for='export-area-scale']").evaluateAll((all) => all.map((it) => { const look = getComputedStyle(it); return `${look.fontWeight} ${look.color} ${Math.max(12, parseFloat(look.fontSize))}`; }));
      expect(looks).toHaveLength(2);
      expect(new Set(looks).size).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 60_000);

  it("the button says how many files there will be, and one press saves them all", async () => {
    await images({ acceptDownloads: true }, {}, async (page) => {
      const take = page.getByTestId("export-area-take");
      expect(await take.isDisabled()).toBe(true);
      await frames(page).nth(0).click();
      await expect.poll(() => take.textContent()).toBe("Pobierz 1 plik PNG");
      await frames(page).nth(1).click();
      await expect.poll(() => take.textContent()).toBe("Pobierz 2 pliki PNG");
      const saved: string[] = [];
      page.on("download", (file) => saved.push(file.suggestedFilename()));
      await take.click();
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBe(2);
      expect(saved.every((name) => name.endsWith(".png"))).toBe(true);
      await expect.poll(() => page.getByTestId("export-area-status").textContent()).toBe("Pobrano 2 pliki PNG (2×).");
      // The list of the files follows what was said at once.
      const [said, list] = [await box(page.getByTestId("export-area-status")), await box(page.getByTestId("export-area-files"))];
      expect(list.y - said.y - said.height).toBeGreaterThanOrEqual(0);
      expect(list.y - said.y - said.height).toBeLessThanOrEqual(16);
    });
  }, 90_000);

  it("a PDF needs no pictures made before: choose it with the keyboard and take it", async () => {
    await images({ acceptDownloads: true }, { locale: "en" }, async (page) => {
      await frames(page).nth(0).click();
      await frames(page).nth(1).click();
      const pdf = page.getByTestId("export-area-format").getByRole("button", { name: "PDF" });
      await pdf.focus();
      await page.keyboard.press("Enter");
      expect(await pdf.getAttribute("aria-pressed")).toBe("true");
      expect(await page.getByTestId("export-area-package").count()).toBe(0);
      const take = page.getByTestId("export-area-take");
      expect(await take.textContent()).toBe("Download a PDF, 2 pages");
      const waiting = page.waitForEvent("download");
      await take.click();
      const file = await waiting;
      expect(file.suggestedFilename()).toBe("export-areas.pdf");
      expect(readFileSync((await file.path())!).toString("latin1")).toContain("/Count 2");
      await expect.poll(() => page.getByTestId("export-area-status").textContent()).toBe("Downloaded a PDF: 2 pages.");
    });
  }, 90_000);
});

it("the titles of both cards stand on one line", async () => {
  await on({}, {}, async (page) => {
    const two = pair();
    two.manifest.pages.push({ ...structuredClone(two.manifest.pages[0]!), id: { ...two.manifest.pages[0]!.id, value: "page-two" }, name: "Druga", nodes: [], ordered_root_ids: [] });
    const id = await importDocument(page, base(), two);
    await page.goto(`${base()}/p/${id}/deliver`);
    await page.locator(".lh-deliver-picture .lh-page-pager").waitFor();
    await page.getByTestId("export-files").waitFor();
    expect(await page.evaluate(() => Math.abs(document.querySelector("#deliver-export-heading")!.getBoundingClientRect().y - document.querySelector("#deliver-picture-heading")!.getBoundingClientRect().y))).toBeLessThan(0.6);
  });
}, 60_000);

describe("the files of the code", () => {
  const code = (width: number, visit: (page: Page) => Promise<void>) =>
    on({ viewport: { width, height: 900 } }, {}, async (page) => {
      const document = pair();
      document.manifest.pages[0]!.name = "Strona sklepu z listą produktów";
      const id = await importDocument(page, base(), document);
      await page.goto(`${base()}/p/${id}/deliver`);
      await openDeliverPart(page, "code");
      await page.getByRole("tab").first().waitFor();
      await visit(page);
    });
  const read = (page: Page) => page.getByRole("tab").evaluateAll((all) => all.map((it) => ({ name: it.getAttribute("aria-label")!, text: it.textContent!.replace(/[\u2066-\u2069]/g, "") })));

  // Since the eleventh assessment no name is cut; since the twelfth the tabs do not go on to a second row either:
  // where one row cannot hold them, the files are a list to choose from.
  it("have whole names in every width, in one row of tabs or in a list", async () => {
    await code(1440, async (page) => {
      const list = page.getByTestId("code-file-select");
      for (const width of [1440, 1024, 760, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(150);
        if (await list.isVisible()) {
          const options = await list.locator("option").evaluateAll((all) => all.map((it) => it.textContent!.replace(/[\u2066-\u2069]/g, "")));
          expect(options.length).toBeGreaterThan(1);
          expect(Math.max(...options.map((name) => name.length)), "one name is longer than the old limit").toBeGreaterThan(30);
        } else {
          const tabs = await read(page);
          for (const tab of tabs) expect(tab.text).toBe(tab.name);
          expect(new Set(await page.getByRole("tab").evaluateAll((all) => all.map((it) => Math.round(it.getBoundingClientRect().top)))).size, `${width}px`).toBe(1);
          expect(await page.locator(".lh-code-tabs").evaluate((it) => it.scrollWidth <= it.clientWidth), `${width}px`).toBe(true);
        }
      }
      // On a phone the names have no row to stand in.
      expect(await list.isVisible()).toBe(true);
      await list.selectOption({ index: 1 });
      expect(await list.evaluate((it: HTMLSelectElement) => it.selectedIndex)).toBe(1);
    });
  }, 60_000);
});
