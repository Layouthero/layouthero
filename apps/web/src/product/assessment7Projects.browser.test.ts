/**
 * @vitest-environment node
 *
 * What the seventh assessment of the look found in the project list and in "New project", in the production build in
 * headless Chromium.
 */
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument } from "../test/browserApp.ts";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

const { on, base } = useApp();

/** A project with one frame of the given size. */
function called(title: string, width = 1200, height = 800): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  document.manifest.title = title;
  const frame = document.manifest.pages[0]!.nodes[0]!;
  Object.assign(frame, { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  Object.assign(frame.geometry, { x: 0, y: 0, width, height });
  return document;
}

const LONG = "Kampania jesienna dla sklepu z ceramiką, wersja na trzy rynki";
const card = (page: Page, title: string) => page.getByTestId("project-card").filter({ hasText: title });

async function inFolder(page: Page, title: string, folder: string): Promise<void> {
  await page.getByRole("complementary").getByTestId("folder-new").click();
  await page.getByRole("complementary").getByTestId("folder-name-input").fill(folder);
  await page.keyboard.press("Enter");
  await page.getByRole("complementary").getByTestId("folder-link").waitFor();
  await card(page, title).getByTestId("project-menu-button").click();
  await page.getByTestId("move-project-button").click();
  await page.getByRole("dialog").getByText(folder, { exact: true }).click();
  await page.getByRole("dialog").locator(".lh-button--primary").click();
  await card(page, title).getByTestId("project-folder").waitFor();
}

describe("Projects", () => {
  it.each([[1440, {}], [390, PHONE]] as const)("the star and the menu stand at one height beside a short and a long name (%i)", async (width, options) => {
    await on(options, {}, async (page) => {
      await importDocument(page, base(), called("Sklep"));
      await importDocument(page, base(), called(LONG));
      await page.goto(`${base()}/projects`);
      await page.getByTestId("project-card").nth(1).waitFor();
      const below = await page.getByTestId("project-card").evaluateAll((cards) =>
        cards.map((it) => {
          const top = it.querySelector(".lh-project-body")!.getBoundingClientRect().top;
          return [...it.querySelectorAll(".lh-project-tool")].map((tool) => Math.round((tool.getBoundingClientRect().top - top) * 2) / 2);
        }));
      expect(below[0]).toHaveLength(2);
      expect(new Set(below.flat()).size, `${width}: ${JSON.stringify(below)}`).toBe(1);
      const heights = await page.locator(".lh-two-lines").evaluateAll((all) => all.map((it) => Math.round(it.getBoundingClientRect().height / parseFloat(getComputedStyle(it).lineHeight))));
      expect([...heights].sort()).toEqual([1, 2]);
    });
  });

  it.each([["pl", "Klienci zagraniczni"], ["en", "Foreign customers"]] as const)("the folder of a card has its whole name (%s)", async (locale, folder) => {
    await on({}, { locale }, async (page) => {
      await importDocument(page, base(), called("Sklep"));
      await page.goto(`${base()}/projects`);
      await inFolder(page, "Sklep", folder);
      const shown = card(page, "Sklep").getByTestId("project-folder");
      const cut = await shown.evaluate((it) => [it, ...it.querySelectorAll(":not(.lh-sr-only)")].concat(it.closest("p")!).some((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== "visible"));
      expect(cut).toBe(false);
      expect((await shown.innerText()).trim().endsWith(folder)).toBe(true);
      const [name, body] = [await box(shown), await box(card(page, "Sklep"))];
      expect(name.x + name.width).toBeLessThan(body.x + body.width);
    });
  });

  it("the bin says when a project was deleted, without a number of the revision; the sums have no full stop", async () => {
    await on({}, {}, async (page) => {
      await importDocument(page, base(), called("Sklep"));
      await importDocument(page, base(), called("Blog"));
      await page.goto(`${base()}/projects`);
      expect(await page.getByTestId("projects-result-count").innerText()).toBe("Liczba projektów: 2");
      await card(page, "Sklep").getByTestId("project-menu-button").click();
      await page.getByTestId("delete-project-button").click();
      await page.getByTestId("delete-confirm").click();
      await expect.poll(() => page.getByTestId("project-card").count()).toBe(1);
      await page.goto(`${base()}/projects?view=trash`);
      const item = page.getByTestId("trash-item");
      expect(await item.locator(".lh-project-meta").innerText()).toMatch(/^Usunięty \d/);
      expect(await item.innerText()).not.toMatch(/rewizja/);
      expect(await page.locator(".lh-projects-count").innerText()).toBe("Liczba projektów: 1");
    });
  });

  it.each([["pl", "Nic nie znaleziono"], ["en", "Nothing found"]] as const)("a search without a result has a heading and one way back (%s)", async (locale, heading) => {
    await on({}, { locale }, async (page) => {
      await importDocument(page, base(), called("Sklep"));
      await page.goto(`${base()}/projects`);
      await page.getByTestId("projects-search").fill("zzz");
      const panel = page.getByTestId("projects-no-results");
      const title = panel.getByRole("heading", { name: heading });
      await title.waitFor();
      const look = (it: Element) => { const { color, fontSize } = getComputedStyle(it); return { color, fontSize: parseFloat(fontSize) }; };
      const [head, words] = [await title.evaluate(look), await panel.locator("p").first().evaluate(look)];
      expect(head.fontSize).toBeGreaterThan(words.fontSize);
      expect(head.color).not.toBe(words.color);
      expect(await panel.locator("p").first().innerText()).toContain("zzz");
      await panel.getByRole("button").click();
      await card(page, "Sklep").waitFor();
    });
  });

  it.each([[1440, "light", {}], [390, "dark", PHONE]] as const)("a file that is not a project: the message can be closed, leads to another file, and goes away with the next try (%i, %s)", async (_width, theme, options) => {
    await on(options, { theme }, async (page) => {
      await page.goto(`${base()}/projects`);
      const alert = page.locator(".lh-projects-banner[role=alert]");
      const broken = { name: "notes.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from("this is not a project") };
      const choose = async (press: () => Promise<void>) => {
        const [picker] = await Promise.all([page.waitForEvent("filechooser"), press()]);
        return picker;
      };
      await page.getByTestId("projects-import").click();
      await (await choose(() => page.getByTestId("projects-import-archive").click())).setFiles(broken);
      await alert.waitFor();

      // The next try starts without the old message, also when no file is chosen in the end.
      const again = await choose(() => alert.getByRole("button", { name: "Wybierz inny plik" }).click());
      expect(await alert.count()).toBe(0);
      await again.setFiles(broken);
      await alert.waitFor();

      // The keyboard: the close button takes the message away and the focus goes on from the name of the page.
      const words = await box(alert.locator(".lh-notice-text"));
      expect(words.width).toBeGreaterThan(230);
      const close = alert.getByRole("button", { name: "Zamknij wiadomość" });
      const [side, whole] = [await box(close), await box(alert)];
      expect(side.x + side.width).toBeLessThanOrEqual(whole.x + whole.width);
      await close.focus();
      await page.keyboard.press("Enter");
      expect(await alert.count()).toBe(0);
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");

      // A copy that cannot be read leads to another copy, not to a project file.
      await page.getByTestId("projects-import").click();
      await (await choose(() => page.getByTestId("projects-import-copy").click())).setFiles({ ...broken, name: "copy.json" });
      await alert.waitFor();
      await choose(() => alert.getByRole("button", { name: "Wybierz inny plik" }).click());
    });
  });

  it("with no projects every count of the side menu is a nought, also after a file that was not taken and in the bin", async () => {
    await on({}, {}, async (page) => {
      await page.goto(`${base()}/projects`);
      await page.getByTestId("library-trash").waitFor();
      const counts = () => page.locator(".lh-sidebar .lh-library-count").allInnerTexts();
      expect(await counts()).toEqual(["0", "0", "0", "0"]);
      await page.locator("input[type=file][accept='.lhproj']").setInputFiles({ name: "notes.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from("no") });
      await page.locator(".lh-projects-banner[role=alert]").waitFor();
      expect(await counts()).toEqual(["0", "0", "0", "0"]);
      await page.getByTestId("library-trash").click();
      await page.getByTestId("projects-trash-empty").waitFor();
      expect(await counts()).toEqual(["0", "0", "0", "0"]);
    });
  });

  it("from right to left the name and the time of a card begin on one side", async () => {
    await on({}, { rtl: true }, async (page) => {
      await importDocument(page, base(), called("Sklep"));
      await importDocument(page, base(), called("Kampania jesienna dla sklepu z ceramiką"));
      await page.goto(`${base()}/projects`);
      await page.getByTestId("project-card").nth(1).waitFor();
      const starts = await page.getByTestId("project-card").evaluateAll((cards) =>
        cards.map((it) => [...it.querySelectorAll(".lh-two-lines-whole, .lh-project-meta time")].map((part) => {
          const range = document.createRange();
          range.selectNodeContents(part);
          return Math.max(...[...range.getClientRects()].map((line) => Math.round(line.right)));
        })));
      for (const [name, time] of starts) expect(Math.abs(name! - time!), JSON.stringify(starts)).toBeLessThanOrEqual(1);
    });
  });

  // Since the eleventh assessment no grey stays beside a picture: the frame fills it from the top.
  it.each([[1440, {}], [390, PHONE]] as const)("the picture of a phone and of a wide frame fill the card from their top (%i)", async (_width, options) => {
    await on(options, {}, async (page) => {
      await importDocument(page, base(), called("Telefon", 390, 844));
      await importDocument(page, base(), called("Komputer"));
      await page.goto(`${base()}/projects`);
      for (const title of ["Telefon", "Komputer"]) {
        const image = card(page, title).getByTestId("project-thumbnail-image");
        await image.waitFor();
        const [picture, ground] = [await box(image), await box(card(page, title).getByTestId("project-thumbnail"))];
        for (const side of ["x", "y", "width", "height"] as const) expect(Math.abs(picture[side] - ground[side]), `${title} ${side}`).toBeLessThanOrEqual(1.5);
        expect(await image.evaluate((el) => [getComputedStyle(el).objectFit, getComputedStyle(el).objectPosition])).toEqual(["cover", "50% 0%"]);
      }
    });
  });

  it("on a phone the time stands under the name in the list of rows", async () => {
    await on(PHONE, {}, async (page) => {
      await importDocument(page, base(), called(LONG));
      await importDocument(page, base(), called("Sklep"));
      await page.goto(`${base()}/projects?layout=rows`);
      await page.getByTestId("project-row").nth(1).waitFor();
      const room = await page.getByTestId("open-project-link").evaluateAll((links) =>
        links.map((link) => {
          const style = getComputedStyle(link, "::after");
          const name = link.firstElementChild!.getBoundingClientRect();
          return { under: link.getBoundingClientRect().bottom - name.bottom >= parseFloat(style.fontSize), direction: getComputedStyle(link).flexDirection };
        }));
      expect(room).toEqual([1, 2].map(() => ({ under: true, direction: "column" })));
    });
  });
});

describe("New project", () => {
  it.each([[1440, "light", "pl", {}], [1024, "dark", "en", { viewport: { width: 1024, height: 768 } }], [390, "light", "pl", PHONE]] as const)("every card has a ring, the chosen one a tick, and the button says what will be made (%i, %s, %s)", async (_width, theme, locale, options) => {
    await on(options, { theme, locale }, async (page) => {
      await page.goto(`${base()}/projects/new`);
      const create = page.locator("form button[type=submit]");
      await create.waitFor();
      const says = locale === "pl"
        ? { blank: "Utwórz pusty projekt", "frame-phone": "Utwórz projekt na telefon", "frame-tablet": "Utwórz projekt na tablet", "frame-desktop": "Utwórz projekt na komputer", "example-landing": "Utwórz projekt z przykładu" }
        : { blank: "Create empty project", "frame-phone": "Create project for a phone", "frame-tablet": "Create project for a tablet", "frame-desktop": "Create project for a computer", "example-landing": "Create project from the example" };
      for (const [id, words] of Object.entries(says)) {
        await page.getByTestId(`starter-option-${id}`).click();
        expect(await create.innerText()).toBe(words);
        // A press on a card only chooses it.
        expect(page.url()).toContain("/projects/new");
        const rings = await page.getByRole("radio").evaluateAll((cards) =>
          cards.map((it) => {
            const ring = it.querySelector(".lh-starter-check")!;
            const [part, whole] = [ring.getBoundingClientRect(), it.getBoundingClientRect()];
            return { chosen: it.getAttribute("aria-checked") === "true", tick: getComputedStyle(ring, "::after").content !== "none", inside: part.width === 18 && part.right < whole.right && part.top > whole.top && part.bottom < whole.bottom };
          }));
        expect(rings).toHaveLength(8);
        expect(rings.every((ring) => ring.inside)).toBe(true);
        expect(rings.map((ring) => ring.tick)).toEqual(rings.map((ring) => ring.chosen));
      }
      // The chosen example looks as the chosen empty page, also under the pointer.
      const ground = () => page.locator(".lh-starter-card[aria-checked=true]").evaluate((it) => { const { backgroundColor, borderTopColor } = getComputedStyle(it); return [backgroundColor, borderTopColor]; });
      await page.waitForTimeout(250);
      const example = await ground();
      await page.getByTestId("starter-option-blank").click();
      await page.mouse.move(0, 0);
      await page.waitForTimeout(250);
      expect(example).toEqual(await ground());
      // No name is cut by the ring.
      expect(await page.locator(".lh-starter-card strong").evaluateAll((all) => all.every((it) => it.scrollWidth <= it.clientWidth))).toBe(true);
    });
  });

  it("what the button said is what is made", async () => {
    await on({}, {}, async (page) => {
      await page.goto(`${base()}/projects/new`);
      await page.getByTestId("starter-option-frame-tablet").click();
      await page.getByRole("button", { name: "Utwórz projekt na tablet" }).click();
      await page.waitForURL(/\/p\/[^/]+\/design/);
      await page.getByRole("treeitem", { name: /Tablet/ }).first().waitFor();
    });
  });
});
