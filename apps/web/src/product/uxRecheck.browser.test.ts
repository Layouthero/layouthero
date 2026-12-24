/**
 * @vitest-environment node
 *
 * UX recheck of 2026-12-22 (docs/production-plan/evidence/UX-RECHECK): what a person sees in the built
 * app with the real engine and storage. Each test failed on the build before the recheck.
 */
import { openAssistant, fromPalette, fromProjectMenu, viewSwitch } from "../test/designBarPage.ts";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { formaOverlap } from "../kits/__fixtures__/formaOverlap.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { canvasOf, createBlank, draw, type RealApp, saved, startRealApp } from "../test/realApp.ts";
import type { StarterKitId } from "../kits/starterKits.ts";
import { importKit } from "../test/kitProject.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

type Size = { width: number; height: number };
const DESKTOP: Size = { width: 1440, height: 900 };
const PHONE: Size = { width: 390, height: 844 };

async function on(viewport: Size, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  try {
    const page = await context.newPage();
    await page.setViewportSize(viewport);
    await run(page);
  } finally {
    await context.close();
  }
}

const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error("not drawn");
  return { ...found, right: found.x + found.width, bottom: found.y + found.height };
};
const stages = (page: Page) => page.getByRole("navigation", { name: "Workspace stages" });

async function fromKit(page: Page, title: string, kit: StarterKitId): Promise<string> {
  await importKit(page, app.base, kit, title);
  await canvasOf(page).waitFor();
  return /\/p\/([^/]+)/.exec(page.url())![1]!;
}

describe("UX recheck", () => {
  it("pages outside a project offer no stage links, and the header actions sit at the end", async () => {
    await on(DESKTOP, async (page) => {
      for (const path of ["/projects", "/settings/preferences", "/settings/connections", "/starter-materials", "/product"]) {
        await page.goto(app.base + path);
        await page.locator("main h1").first().waitFor();
        expect(await stages(page).count(), path).toBe(0);
        expect(await page.locator('header a[href^="/p/"]').count(), path).toBe(0);
        expect((await box(page.locator(".lh-header-actions"))).right, path).toBeGreaterThan(DESKTOP.width - 40);
      }
      await createBlank(page, app.base, "Stages");
      expect(await stages(page).count()).toBe(1);
      await page.goto(`${app.base}/p/00000000-0000-4000-8000-000000000000/plan`);
      await page.locator("main h1").first().waitFor();
      // The first heading is that of the page that still loads; the stages go when the project turns out not to exist.
      await expect.poll(() => stages(page).count(), { message: "a project that does not exist" }).toBe(0);
    });
  }, 120_000);

  it("the sections of a stage sit in the sidebar, or above the content where it is a drawer", async () => {
    for (const size of [DESKTOP, { width: 1024, height: 768 }, PHONE]) {
      await on(size, async (page) => {
        const id = await fromKit(page, "Sections", "kit-go08-forma");
        await page.goto(`${app.base}/p/${id}/deliver`);
        const nav = page.getByTestId("stage-subnav");
        await nav.waitFor();
        await page.getByTestId("diagnostics-list").waitFor();
        expect(await nav.count()).toBe(1);
        expect(await page.locator(".lh-sidebar").getByTestId("stage-subnav").count()).toBe(size.width > 1024 ? 1 : 0);
        await nav.getByRole("button", { name: size === PHONE ? "PNG and PDF" : "PNG images and PDF" }).focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => document.activeElement?.id === "deliver-export-areas-heading");
        await page.waitForFunction(() => {
          const rect = document.activeElement!.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= innerHeight;
        });
      });
    }
  }, 120_000);

  it("the first run leaves most of the screen to the canvas, with every tutorial button in view", async () => {
    for (const [size, share] of [[DESKTOP, 0.5], [{ width: 1024, height: 768 }, 0.4], [PHONE, 0.35]] as const) {
      await on(size, async (page) => {
        await page.goto(`${app.base}/projects/new`);
        await page.locator("#project-name").fill("First run");
        await page.locator("form button[type=submit]").click();
        await canvasOf(page).waitFor();
        await page.getByTestId("storage-warning").waitFor();
        const canvas = await box(canvasOf(page));
        expect(canvas.height / size.height, `${size.width}`).toBeGreaterThanOrEqual(share);
        for (const name of ["Next", "Skip tutorial"]) {
          const button = await box(page.getByRole("button", { name, exact: true }));
          expect(button.y, name).toBeGreaterThanOrEqual(0);
          expect(button.bottom, name).toBeLessThan(canvas.y);
        }
        const card = page.getByTestId("empty-canvas");
        const title = await box(card.getByRole("heading"));
        expect(title.y, "the card title is not under the bar").toBeGreaterThanOrEqual(canvas.y);
        expect(await card.getByRole("button", { name: "Close", exact: true }).count(), "one way to close the card").toBe(1);
      });
    }
  }, 120_000);

  it("editor dialogs put a label above its field and end with the main action", async () => {
    await on(DESKTOP, async (page) => {
      await fromKit(page, "Dialogs", "kit-go08-forma");
      for (const [open, field, main] of [
        ["Find & replace", "Replace with", "Replace all"],
        ["Rename layers…", "Start index", "Apply rename"],
      ] as const) {
        await fromPalette(page, new RegExp(open));
        const dialog = page.getByRole("dialog");
        const input = dialog.getByLabel(field);
        const [label, control, frame] = [await box(dialog.locator("label", { hasText: field })), await box(input), await box(dialog)];
        expect(control.y - label.y, open).toBeGreaterThan(12);
        // The field fills its place: the whole dialog, or its part of a row of short values.
        expect(control.width, open).toBeGreaterThan(label.width * 0.98);
        expect(label.width, open).toBeGreaterThan(frame.width * 0.25);
        const last = dialog.getByRole("button").last();
        expect(await last.innerText(), open).toContain(main);
        expect(await last.getAttribute("class"), open).toContain("lh-button--primary");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
      }
    });
  }, 120_000);

  it("the assistant stands beside the canvas or in the place of the tools, never on them, and names the selected layer", async () => {
    // Polish has the longer texts: the row under the canvas takes two lines there and lifts the tools.
    for (const [size, locale] of [[DESKTOP, "en"], [DESKTOP, "pl"], [{ width: 1024, height: 768 }, "pl"], [PHONE, "pl"]] as const) {
      await on(size, async (page) => {
        await page.addInitScript((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        const id = await fromKit(page, "Assistant", "kit-go08-forma").catch(() => /\/p\/([^/]+)/.exec(page.url())![1]!);
        expect(id).toBeTruthy();
        const canvas = page.locator(".lh-canvas-view");
        await canvas.waitFor();
        const wide = size.width >= 1000;
        if (wide) await page.getByRole("tree").getByRole("treeitem").nth(1).click();
        await openAssistant(page);
        const dock = await box(page.getByTestId("ai-dock"));
        const where = `${size.width} ${locale}`;
        if (wide) {
          // It takes the column of the inspector: the drawing, the tools and the zoom stay free.
          expect(await page.locator('aside[data-panel="inspector"]').isHidden(), where).toBe(true);
          for (const free of [".lh-canvas-stage", ".lh-tool-pill", ".lh-canvas-zoom-group"]) expect(dock.x, `${where} ${free}`).toBeGreaterThanOrEqual((await box(page.locator(free))).right - 1);
          expect(dock.right, where).toBeCloseTo(size.width, 0);
        } else {
          // On a phone the tools give it their place: nothing of them stays behind it or can be reached.
          expect(await page.locator(".lh-tool-pill").isVisible(), where).toBe(false);
          expect(dock.bottom, where).toBeLessThanOrEqual((await box(page.locator(".lh-canvas-stage"))).bottom);
        }
        expect(dock.y, where).toBeGreaterThanOrEqual((await box(canvas)).y);
        expect(dock.x, where).toBeGreaterThanOrEqual(0);
        expect(dock.height, where).toBeGreaterThan(200);
        const context = await page.getByTestId("ai-dock-selection").innerText();
        if (wide) expect(context).toContain("Nagłówek");
        expect(context).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
        // With a mouse all tools and commands stand in one row, none of them cut at the edge.
        if (!wide) await page.getByTestId("ai-dock").getByRole("button", { name: "Zamknij asystenta" }).click();
        const pill = await box(page.locator(".lh-tool-pill"));
        const buttons = await page.locator(".lh-tool-pill button").evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ top, right }) => ({ top, right })));
        expect(new Set(buttons.map((item) => Math.round(item.top))).size, `${where}: rows of tools`).toBe(1);
        expect(Math.max(...buttons.map((item) => item.right)), `${where}: the last tool`).toBeLessThanOrEqual(pill.right);
        if (wide) {
          // Closed again, the inspector is back in its place.
          await page.getByTestId("ai-dock").getByRole("button", { name: locale === "en" ? "Close assistant" : "Zamknij asystenta" }).click();
          await page.locator('aside[data-panel="inspector"]').waitFor();
        }
        if (wide) expect(await page.locator(".lh-inspector-section:not([open]) > summary").first().evaluate((item) => getComputedStyle(item, "::before").width), "a closed section shows its arrow").toBe("5px");
        if (size.width === 1024) {
          // The assistant would lie over the chosen layer: the canvas moves until it stands clear.
          await page.setViewportSize(PHONE);
          await page.getByTestId("selected-bar").waitFor();
          await openAssistant(page);
          const top = (await box(page.getByTestId("ai-dock"))).y;
          const corner = page.locator('.lh-canvas-stage [data-handle="se"]').first();
          await expect.poll(async () => (await box(corner)).bottom, { message: "the layer above the assistant", timeout: 5000 }).toBeLessThanOrEqual(top);
          expect((await box(corner)).y).toBeGreaterThan((await box(canvas)).y);
        }
      });
    }
  }, 120_000);

  it("a label, a row of controls and a name keep their shape: rename dialog, storage notice, export areas, project rows", async () => {
    await on({ width: 1024, height: 768 }, async (page) => {
      const id = await fromKit(page, "Shapes", "kit-go08-forma");
      const notice = page.getByTestId("storage-warning");
      const details = await box(notice.locator("summary"));
      expect((await box(notice.locator(".lh-storage-notice-close"))).x - details.right, "room before the close button").toBeGreaterThanOrEqual(8);
      await fromPalette(page, "Rename layers…");
      const label = page.getByRole("dialog").locator("label").first();
      expect((await box(label)).height, "the label of the pattern is one line above the field").toBeLessThan(70);
      await page.keyboard.press("Escape");
      await page.goto(`${app.base}/p/${id}/deliver`);
      await page.getByTestId("export-files").waitFor();
      await openDeliverPart(page, "export-areas");
      const scale = await box(page.locator("#export-area-scale"));
      const scaleName = await box(page.locator('label[for="export-area-scale"]'));
      expect(scale.y - scaleName.bottom, "the name stands over its field").toBeGreaterThanOrEqual(2);
      expect((await box(page.getByTestId("export-area-package"))).y - scale.bottom, "the buttons follow the choices").toBeLessThan(24);
    });
    await on(PHONE, async (page) => {
      await fromKit(page, "A shop with a long name", "kit-go08-forma");
      await page.goto(`${app.base}/projects?layout=rows`);
      expect((await box(page.locator(".lh-project-row-name").first())).width).toBeGreaterThanOrEqual(150);
    });
  }, 120_000);

  it("a failed save and an unreadable list say what happened where the person looks, and trying again works", async () => {
    await on(DESKTOP, async (page) => {
      // The two faults of the browser: a full disk for writes, and a blocked database.
      await page.addInitScript(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
          if ((window as { full?: boolean }).full && this.name === "projects") throw new DOMException("full", "QuotaExceededError");
          return put.apply(this, args);
        };
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (...args: Parameters<typeof open>) {
          if (window.sessionStorage.getItem("blocked")) throw new DOMException("denied", "SecurityError");
          return open.apply(this, args);
        };
      });
      await createBlank(page, app.base, "Kept work");
      await page.evaluate(() => void ((window as { full?: boolean }).full = true));
      await draw(page, "r", [100, 400], [200, 460]);
      const failed = page.getByTestId("save-failed");
      await failed.waitFor();
      expect(await failed.innerText()).toMatch(/last changes are not saved/);
      expect(await page.locator(".lh-statusbar-save [role=alert]").innerText()).toMatch(/storage is full/i);
      expect((await box(failed)).y).toBeLessThan((await box(canvasOf(page))).y);
      await page.evaluate(() => void ((window as { full?: boolean }).full = false));
      await failed.getByRole("button", { name: "Retry save" }).click();
      await failed.waitFor({ state: "detached" });
      await saved(page);

      await page.evaluate(() => window.sessionStorage.setItem("blocked", "1"));
      await page.goto(`${app.base}/projects`);
      const unread = page.getByTestId("projects-unread");
      await unread.waitFor();
      expect(await page.getByText("You have no local projects yet.").count()).toBe(0);
      await page.evaluate(() => window.sessionStorage.removeItem("blocked"));
      await unread.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("heading", { name: "Kept work" }).waitFor();
    });
  }, 120_000);

  it("Deliver names layers instead of their ids and speaks the chosen language", async () => {
    await on(DESKTOP, async (page) => {
      // The import field is found by its Polish name; the page is read in English afterwards.
      await page.goto(app.base);
      await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "pl"));
      const id = await importDocument(page, app.base, formaOverlap());
      await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "en"));
      await page.goto(`${app.base}/p/${id}/deliver`);
      const list = page.getByTestId("diagnostics-list");
      await list.getByText("overlap").first().waitFor();
      expect(await list.innerText()).toMatch(/The texts “Nagłówek” and “Opis” overlap/);
      expect(await page.getByTestId("deliver-inspect").innerText()).toContain("Has errors to fix");
      expect(await list.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
      await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.getByText("Są błędy do poprawy").waitFor();
      const polish = await list.innerText();
      expect(polish).toContain("Nagłówek");
      expect(polish).not.toMatch(/overlap|The export names|[0-9a-f]{8}-[0-9a-f]{4}/);
    });
  }, 120_000);

  it("an empty state shows its mark in both themes, a drawer keeps its tools inside, and texts name what is on screen", async () => {
    await on(PHONE, async (page) => {
      for (const theme of ["light", "dark"]) {
        await page.addInitScript((value) => localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value })), theme);
        await page.goto(`${app.base}/projects`);
        expect(await page.locator("html").getAttribute("data-theme")).toBe(theme);
        const mark = page.locator(".lh-empty-mark");
        await mark.waitFor();
        const colours = await mark.evaluate((element) => {
          const probe = document.createElement("i");
          probe.style.color = "var(--accent)";
          element.parentElement!.append(probe);
          const accent = getComputedStyle(probe).color;
          probe.remove();
          return { accent, icon: getComputedStyle(element.querySelector("svg")!).stroke, picture: getComputedStyle(element).backgroundImage };
        });
        // A picture in the background cannot follow the theme: it was black on the dark panel.
        expect(colours.icon, theme).toBe(colours.accent);
        expect(colours.picture, theme).toBe("none");
      }
      await page.goto(`${app.base}/projects/new`);
      const card = page.getByTestId("starter-option-example-first");
      await card.waitFor();
      expect(await card.innerText()).toContain("Page for a phone");

      await fromKit(page, "Drawer", "kit-go08-forma");
      await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await fromProjectMenu(page, "Zasoby…");
      const drawer = page.getByRole("dialog");
      const search = await box(drawer.getByRole("textbox").first());
      const add = await box(drawer.getByRole("button", { name: "Importuj zasób" }).first());
      const edge = (await box(drawer)).right;
      expect(edge - add.right, "room beside the import button").toBeGreaterThanOrEqual(12);
      expect(edge - search.right).toBeGreaterThanOrEqual(12);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Biblioteka", exact: true }).click();
      const hint = await page.getByText(/Biblioteka tokenów jest pusta/).innerText();
      // The names a person reads in the list of sections.
      const sections = await page.getByTestId("library-section").locator("option").allInnerTexts();
      for (const name of ["Kolory", "Typografia", "Odstępy i rogi"]) {
        expect(hint).toContain(`„${name}”`);
        expect(sections).toContain(name);
      }
    });
  }, 120_000);

  it("the menu of the last project opens where all of it can be seen", async () => {
    for (const size of [{ width: 1440, height: 700 }, PHONE]) {
      await on(size, async (page) => {
        for (const title of ["One", "Two", "Three"]) await createBlank(page, app.base, title);
        for (const view of ["", "?layout=rows"]) {
          await page.goto(`${app.base}/projects${view}`);
          const trigger = page.getByTestId("project-menu-button").last();
          await trigger.waitFor();
          // As when a person scrolls down until the button just shows: no room is left below it.
          await trigger.evaluate((el) => el.scrollIntoView({ block: "end" }));
          await trigger.click();
          const [menu, area] = [await box(page.getByRole("menu")), await box(page.locator("#main"))];
          expect(menu.y, view).toBeGreaterThanOrEqual(area.y - 0.5);
          expect(menu.bottom, view).toBeLessThanOrEqual(area.bottom + 0.5);
        }
      });
    }
  }, 120_000);

  it("the snapping hint names the key that really turns snapping off", async () => {
    await on(DESKTOP, async (page) => {
      await createBlank(page, app.base, "Snap");
      expect(await (await viewSwitch(page, "Snapping")).getAttribute("title")).toMatch(/Ctrl or ⌘/);
    });
  }, 60_000);
});
