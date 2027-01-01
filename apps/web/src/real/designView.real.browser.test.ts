/**
 * @vitest-environment node
 *
 * The Design view in the built app: which stage is marked (P2-B-11), how much of the window is the
 * canvas and how a keyboard gets there (P1-B-16). The project is a landing page with a desktop
 * and a phone frame and a second page.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, importFile, pack, pointAt, projectIdOf, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp } from "../test/realApp.ts";
import { closeStorageNotice } from "../test/browserApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const landing = () =>
  documentOf("Forma Studio", [
    [
      layer("frame", "Landing / Desktop", [0, 0, 1440, 960], { rgb: [246, 243, 236] }),
      layer("frame", "Hero", [56, 196, 1328, 600], { inside: "Landing / Desktop" }),
      layer("text", "Headline", [80, 240, 560, 220], { inside: "Hero", rgb: [32, 31, 28], ...words("Tactile forms.", 96) }),
      layer("text", "Description", [80, 480, 520, 60], { inside: "Hero", ...words("A study of rhythm, material and the spaces in between.", 22) }),
      layer("rect", "Sculpture", [760, 220, 520, 520], { inside: "Hero", rgb: [214, 92, 44] }),
      layer("frame", "Landing / Mobile", [1520, 0, 390, 844], { rgb: [246, 243, 236] }),
      layer("text", "Mobile headline", [1544, 96, 300, 120], { inside: "Landing / Mobile", ...words("Tactile forms.", 44) }),
    ],
    [layer("frame", "Product", [0, 0, 1440, 900], { rgb: [255, 255, 255] })],
  ]);

/** Opens the project in an empty profile; `run` gets the page with the editor. */
async function open(run: (page: Page) => Promise<void>, viewport = { width: 1440, height: 900 }, project = landing()): Promise<void> {
  const context = await app.context({ viewport });
  const page = await context.newPage();
  try {
    await importFile(page, app.base, await pack(project));
    await run(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const markedStages = (page: Page) =>
  page.locator(".lh-stages a").evaluateAll((links) =>
    links
      .filter((link) => link.getAttribute("aria-current") === "page" && link.classList.contains("lh-stage-button--active"))
      .map((link) => link.getAttribute("data-stage")),
  );

describe("P2-B-11 on the built app", () => {
  it("Design is marked right after an import, after a reload and on another page", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      expect(await markedStages(page)).toEqual(["design"]);
      await page.reload();
      await canvasOf(page).waitFor();
      expect(await markedStages(page)).toEqual(["design"]);
      await page.locator(".lh-page-tab").nth(1).click();
      await page.waitForURL((url) => url.pathname.split("/").length > 4);
      await canvasOf(page).waitFor();
      expect(await markedStages(page)).toEqual(["design"]);
    });
  });
});

describe("the letters of the interface", () => {
  it("come from the app: Inter with its own bold, also for Polish words", { timeout: 60_000 }, async () => {
    await open(async (page) => {
      const loaded = await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(["400 13px", "650 13px"].map((font) => document.fonts.load(`${font} "Inter Variable"`, "Wysokość wiersza")));
        return [...document.fonts].filter((face) => face.family.replace(/"/g, "") === "Inter Variable").map((face) => face.status);
      });
      expect(loaded).toEqual(["loaded", "loaded"]);
      const widths = await page.evaluate(() => {
        const context = document.createElement("canvas").getContext("2d")!;
        return ["400 100px", "600 100px"].map((font) => {
          context.font = `${font} "Inter Variable"`;
          return context.measureText("Wysokość wiersza").width;
        });
      });
      // A bold made up by the browser keeps the widths of the thin letters.
      expect(widths[1]! - widths[0]!).toBeGreaterThan(5);
    });
  });
});

/**
 * What of the window is really the canvas: points on a grid whose topmost element is the canvas or something drawn in
 * it. Whatever lies over the canvas (tools, menus, cards) does not count. In per cent of the window.
 */
const canvasShare = (page: Page) =>
  page.evaluate(() => {
    let seen = 0;
    let all = 0;
    for (let y = 2; y < innerHeight; y += 4) {
      for (let x = 2; x < innerWidth; x += 4) {
        all += 1;
        if (document.elementFromPoint(x, y)?.closest("[data-camera]")) seen += 1;
      }
    }
    return (100 * seen) / all;
  });

const heightOf = (page: Page, selector: string) => page.locator(selector).evaluate((element) => element.getBoundingClientRect().height);

/** Ends the first steps and hides the note about storage, as a person does on the first day. */
async function settle(page: Page): Promise<void> {
  const skip = page.getByRole("button", { name: "Skip tutorial" });
  if (await skip.isVisible()) await skip.click();
  await closeStorageNotice(page);
  await page.waitForTimeout(200);
}

describe("P1-B-16 on the built app", () => {
  it("one bar and one status line: the canvas has more than half of the window with both panels open", { timeout: 90_000 }, async () => {
    for (const [width, height, first, work, focus] of [
      [1440, 900, 48, 55, 90],
      [1280, 800, 40, 49, 88],
    ] as const) {
      await open(async (page) => {
        const start = await canvasShare(page);
        expect(start, `first run at ${width}`).toBeGreaterThan(first);
        await settle(page);
        await select(page, "Hero");
        expect(await page.locator('aside[data-panel="layers"]').isVisible()).toBe(true);
        expect(await page.locator('aside[data-panel="inspector"]').isVisible()).toBe(true);
        expect(await canvasShare(page), `both panels at ${width}`).toBeGreaterThan(work);
        expect([await heightOf(page, ".lh-header"), await heightOf(page, ".lh-statusbar")]).toEqual([56, 28]);
        // Nothing lies between the header, the canvas and the status bar.
        const canvas = (await canvasOf(page).boundingBox())!;
        expect([canvas.y, canvas.y + canvas.height]).toEqual([56, height - 28]);

        await canvasOf(page).focus();
        await page.keyboard.press("ControlOrMeta+\\");
        await page.locator('aside[data-panel="layers"]').waitFor({ state: "hidden" });
        expect(await canvasShare(page), `focus mode at ${width}`).toBeGreaterThan(focus);
        await page.getByRole("button", { name: "Exit focus mode" }).click();
        await page.locator('aside[data-panel="layers"]').waitFor();
      }, { width, height });
    }
  });

  it("a long project name gives way: the bar stays one row and no button leaves it", { timeout: 120_000 }, async () => {
    const project = landing();
    project.manifest.title = "The website of the pottery studio by the river, autumn edition";
    for (const width of [1440, 1280, 1100]) {
      await open(async (page) => {
        const bar = (await page.locator(".lh-header").boundingBox())!;
        const outside = await page.locator(".lh-header :is(button, a, select):visible").evaluateAll((all, edge) =>
          all.filter((el) => { const box = el.getBoundingClientRect(); return box.top < edge.y - 0.5 || box.bottom > edge.y + edge.height + 0.5 || box.right > innerWidth; }).map((el) => el.getAttribute("aria-label") ?? el.textContent), bar);
        expect(outside, `${width} px`).toEqual([]);
        expect(bar.height).toBeLessThanOrEqual(57);
        // The whole name is still at hand.
        expect(await page.locator(".lh-header-project").getAttribute("title")).toBe(project.manifest.title);
      }, { width, height: 900 }, project);
    }
  });

  it("the stages stand in one place on every stage, whatever the name of the project", { timeout: 180_000 }, async () => {
    const places: Record<number, number[]> = {};
    for (const title of ["Forma", "The website of the pottery studio by the river, autumn edition"]) {
      const project = landing();
      project.manifest.title = title;
      for (const width of [1440, 1280, 1100]) {
        await open(async (page) => {
          for (const stage of ["design", "plan", "explore", "review", "deliver"]) {
            await page.locator(`.lh-stages a[data-stage=${stage}]`).click();
            await page.locator(`.lh-stages a[data-stage=${stage}][aria-current=page]`).waitFor();
            if (stage === "design") await page.locator(".lh-header .lh-design-bar").first().waitFor();
            // Only the frame around the open stage may move the edge by a point.
            (places[width] ??= []).push(Math.round((await page.locator(".lh-stages").boundingBox())!.x));
          }
        }, { width, height: 900 }, project);
      }
    }
    for (const [width, all] of Object.entries(places)) expect(Math.max(...all) - Math.min(...all), `${width} px: ${all.join()}`).toBeLessThanOrEqual(2);
  });

  it("a page that was whole in sight takes the room that a bar gives back; one moved by hand and a smaller window leave it", { timeout: 60_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const camera = () => canvasOf(page).getAttribute("data-camera");
      await page.setViewportSize({ width: 390, height: 520 });
      await page.waitForTimeout(400);
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+1");
      await page.waitForTimeout(200);
      const small = await camera();
      await page.setViewportSize({ width: 390, height: 844 });
      await until(camera, (now) => now !== small, "fitted to the higher window");
      const fitted = await camera();
      // The keyboard of a phone takes the lower half for a while.
      await page.setViewportSize({ width: 390, height: 500 });
      await page.waitForTimeout(400);
      expect(await camera()).toBe(fitted);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      expect(await camera()).toBe(fitted);
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+=");
      await until(camera, (now) => now !== fitted, "zoomed by hand");
      const own = await camera();
      await page.setViewportSize({ width: 390, height: 900 });
      await page.waitForTimeout(400);
      expect(await camera()).toBe(own);
    });
  });

  it("a tall frame that was fitted keeps its size in sight above the tools", { timeout: 60_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      await select(page, "Phone");
      const chip = page.getByTestId("selection-chip");
      for (const keys of ["Shift+1", "Shift+2"]) {
        await canvasOf(page).focus();
        await page.keyboard.press(keys);
        await page.waitForTimeout(200);
        const [label, tools] = [(await chip.boundingBox())!, (await page.locator(".lh-tool-pill").boundingBox())!];
        expect(await chip.textContent()).toBe("390 × 844");
        expect(label.y + label.height, `${keys}: the size and the tools`).toBeLessThanOrEqual(tools.y - 4);
      }
    }, undefined, documentOf("Phone", [[layer("frame", "Phone", [0, 0, 390, 844], { rgb: [246, 243, 236] })]]));
  });

  it("a page that was whole in sight stays so when the panels go and come back; one moved by hand stays there", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const canvas = canvasOf(page);
      const frame = page.locator(".lh-canvas-view");
      await canvas.focus();
      await page.keyboard.press("Shift+1");
      const [left, right] = [0, 1910];
      // The room left and right of the page on the canvas.
      const sides = async () => {
        const box = (await frame.boundingBox())!;
        const [[from], [to]] = [await pointAt(page, left, 0), await pointAt(page, right, 0)];
        return [from - box.x, box.x + box.width - to];
      };
      const camera = () => canvas.getAttribute("data-camera");
      const whole = await camera();
      await page.keyboard.press("ControlOrMeta+\\");
      await until(camera, (now) => now !== whole, "fitted to the wide canvas");
      const [a, b] = await sides();
      expect(Math.abs(a! - b!), `room beside the page: ${a} and ${b}`).toBeLessThan(4);
      await page.keyboard.press("ControlOrMeta+\\");
      await until(camera, (now) => now === whole, "and back");

      // The assistant takes more room than the inspector.
      const assistant = page.locator(".lh-design-bar").getByRole("button", { name: /^(Asystent AI|AI assistant)/ });
      await assistant.click();
      await until(camera, (now) => now !== whole, "fitted beside the assistant");
      for (const side of await sides()) expect(side).toBeGreaterThan(0);
      await assistant.click();
      await until(camera, (now) => now === whole, "and back without the assistant");

      await page.keyboard.press("Shift+=");
      await until(camera, (now) => now !== whole, "zoomed by hand");
      const own = await camera();
      await page.keyboard.press("ControlOrMeta+\\");
      await page.waitForTimeout(500);
      expect(await camera()).toBe(own);
    });
  });

  it("the canvas is two keys away, and F6 goes around the window", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await page.reload();
      await canvasOf(page).waitFor();
      const inCanvas = () => canvasOf(page).evaluate((element) => element === document.activeElement);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      expect(await inCanvas()).toBe(true);

      const region = () =>
        page.evaluate(() => [".lh-header", 'aside[data-panel="layers"]', ".lh-design-canvas", 'aside[data-panel="inspector"]', ".lh-statusbar"].find((name) => document.activeElement?.closest(name)));
      const seen: Array<string | undefined> = [];
      for (let i = 0; i < 5; i += 1) {
        await page.keyboard.press("F6");
        seen.push(await region());
      }
      expect(seen).toEqual(['aside[data-panel="inspector"]', ".lh-statusbar", ".lh-header", 'aside[data-panel="layers"]', ".lh-design-canvas"]);
      await page.keyboard.press("Shift+F6");
      expect(await region()).toBe('aside[data-panel="layers"]');
      // The second link still leads to the main part, and the header can be reached with Tab as before.
      await page.reload();
      await canvasOf(page).waitFor();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Skip to main content");
      // Safari on a Mac skips buttons with Tab unless the person asks for them; Option+Tab goes to every control.
      await page.keyboard.press(app.engine === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
      expect(await region()).toBe(".lh-header");
    });
  });

  it("the project gets a new name from its own menu: the work is saved first, and the editor comes back with it", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const place = new URL(page.url()).pathname;
      const id = projectIdOf(page);
      await select(page, "Headline");
      await inspector(page).getByLabel("Name", { exact: true }).fill("Just typed");
      const rename = async () => {
        await page.getByRole("button", { name: /^Project: / }).click();
        await page.getByRole("menuitem", { name: "Rename project…" }).click();
        await page.getByRole("dialog", { name: "Rename project" }).waitFor();
        return page.getByTestId("rename-dialog-input");
      };
      expect(await (await rename()).inputValue()).toBe("Forma Studio");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Project: Forma Studio" }).waitFor();
      expect(new URL(page.url()).pathname).toBe(place);

      const field = await rename();
      await field.fill("Forma Objects");
      await field.press("Enter");
      await page.getByRole("button", { name: "Project: Forma Objects" }).waitFor();
      expect(new URL(page.url()).pathname).toBe(place);
      const stored = await storedWhen(page, id, (nodes) => nodes.some((node) => node.name === "Just typed"), "the layer named just before");
      expect(stored).toBeTruthy();
      // The name holds after the next change and a reload.
      await select(page, "Sculpture");
      await inspector(page).getByLabel("Name", { exact: true }).fill("Ring");
      await storedWhen(page, id, (nodes) => nodes.some((node) => node.name === "Ring"), "the next change");
      await page.reload();
      await page.getByRole("button", { name: "Project: Forma Objects" }).waitFor();
    });
  });

  it("the commands that left the bars are in two menus, and both work from the keyboard", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      // The menu carries the name of the project, and the name stands in the bar once.
      const project = page.getByRole("button", { name: /^Project: / });
      expect(await page.locator(".lh-header-project").isVisible()).toBe(false);
      await project.focus();
      await page.keyboard.press("Enter");
      // Only Chromium opens a file on the disk, so only there the menu offers it.
      expect(await page.getByRole("menuitem").evaluateAll((items) => items.map((item) => item.querySelector("span")?.textContent))).toEqual(["Rename project…", "Save", "History…", ...(app.engine === "chromium" ? ["Open file…"] : []), "Save as…", "Import…", "Assets…", "Find & replace…", "Replace a color…", "Check against the design system…", "Site settings", "All projects", "Settings"]);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await page.getByRole("dialog", { name: "History" }).waitFor();
      await page.keyboard.press("Escape");
      await project.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      expect(await project.evaluate((element) => element === document.activeElement)).toBe(true);

      const view = page.getByRole("button", { name: "View", exact: true });
      await view.focus();
      await page.keyboard.press("Enter");
      const names: string[] = [];
      const name = () => page.evaluate(() => {
        const spoken = document.activeElement!.cloneNode(true) as Element;
        for (const hidden of spoken.querySelectorAll("[aria-hidden=true]")) hidden.remove();
        return (spoken.getAttribute("aria-label") ?? spoken.textContent ?? "").trim();
      });
      for (let i = 0; i < 20; i += 1) {
        const now = await name();
        if (names[0] === now) break;
        names.push(now);
        await page.keyboard.press("ArrowDown");
      }
      expect(names).toEqual([
        "Marquee: whole layers only", "Snapping", "Snap to pixels", "Rulers", "Guides", "Grids", "Pixel grid", "Outlines", "Pixel preview: Off", "Pixel preview: 1×", "Pixel preview: 2×",
        "Hide layers panel", "Hide inspector panel", "Focus mode", "Reset panels to the default layout", "Dark artwork", "Canvas hints",
      ]);
      await page.keyboard.press("Escape");
      expect(await view.evaluate((element) => element === document.activeElement)).toBe(true);
      expect(await page.locator(".lh-canvas-toolbar").isVisible()).toBe(false);

      // A switch works, says so in the status bar, and a press outside closes the menu.
      await view.click();
      await page.getByRole("button", { name: "Rulers" }).click();
      expect(await page.getByRole("button", { name: "Rulers" }).getAttribute("aria-pressed")).toBe("true");
      await page.locator(".lh-canvas-rulers").waitFor({ state: "attached" });
      const canvas = (await canvasOf(page).boundingBox())!;
      await page.mouse.click(canvas.x + canvas.width - 60, canvas.y + canvas.height - 40);
      await page.locator(".lh-view-menu").waitFor({ state: "detached" });
      for (const button of ["Save", "Prototype preview", "Export", "AI assistant"]) {
        expect(await page.locator(".lh-header").getByRole("button", { name: button }).isVisible(), button).toBe(true);
      }
    });
  });
});

describe("places on the canvas after the view was moved", () => {
  it("the rulers count from the edge of the frame, and the menu by the keyboard opens at the layer", { timeout: 120_000 }, async () => {
    await open(async (page) => {
      await select(page, "Sculpture");
      await page.getByRole("button", { name: "View", exact: true }).click();
      await page.getByRole("button", { name: "Rulers" }).click();
      await page.keyboard.press("Escape");
      const rulers = page.getByTestId("canvas-rulers");
      await rulers.waitFor({ state: "attached" });
      const canvas = canvasOf(page);
      const box = (await canvas.boundingBox())!;
      const camera = () => canvas.getAttribute("data-camera");

      /** The numbers 0 stand where the frame begins, and the marked parts cover the chosen layer (816, 416, 520 × 520). */
      const check = async (what: string) => {
        const drawn = await rulers.evaluate((svg) => {
          const left = svg.getBoundingClientRect();
          const line = (axis: string) => svg.querySelector(`[data-ruler-${axis}="0"] line`)?.getAttribute(`${axis}1`);
          const part = (axis: string) => svg.querySelector(`[data-ruler-selection="${axis}"]`)!.getBoundingClientRect();
          const zero = { x: line("x"), y: line("y") };
          return { x: zero.x == null ? null : left.x + Number(zero.x), y: zero.y == null ? null : left.y + Number(zero.y), across: [part("x").left, part("x").right], down: [part("y").top, part("y").bottom] };
        });
        const [x0, y0] = await pointAt(page, 0, 0);
        const [left, top] = await pointAt(page, 816, 416);
        const [right, bottom] = await pointAt(page, 1336, 936);
        const near = (now: number | null, wanted: number, name: string) => expect(Math.abs((now ?? Number.NaN) - wanted), `${name}, ${what}: ${now} and ${wanted}`).toBeLessThan(1);
        near(drawn.x, x0, "0 across");
        near(drawn.y, y0, "0 down");
        near(drawn.across[0]!, left, "left");
        near(drawn.across[1]!, right, "right");
        near(drawn.down[0]!, top, "top");
        near(drawn.down[1]!, bottom, "bottom");
      };
      const turn = async (what: string, act: () => Promise<void>) => {
        const before = await camera();
        await act();
        await until(camera, (now) => now !== before, what);
        await check(what);
      };
      const menuAt = async (what: string) => {
        await canvas.focus();
        await page.keyboard.press("Shift+F10");
        const menu = page.getByRole("menu");
        await menu.waitFor();
        const [x] = await pointAt(page, 1076, 676);
        expect(Math.abs((await menu.boundingBox())!.x - x), what).toBeLessThan(2);
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
      };

      await canvas.focus();
      await page.keyboard.press("Shift+1");
      await until(camera, (now) => Number(now!.split(",")[0]) < 0, "the whole page is in view");
      await check("the whole page");
      await menuAt("the whole page");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await turn("moved right and down", () => page.mouse.wheel(-120, -90));
      await turn("moved left and up", () => page.mouse.wheel(60, 40));
      await menuAt("moved");
      await page.keyboard.down("Control");
      await turn("zoomed out", () => page.mouse.wheel(0, 60));
      await turn("zoomed in", () => page.mouse.wheel(0, -40));
      await page.keyboard.up("Control");
    });
  });
});

describe("the export of the editor", () => {
  it.each([1440, 820, 390])("at %i px: asks what to take, and leads to the part of Deliver that makes it", { timeout: 90_000 }, async (width) => {
    await open(async (page) => {
      await page.setViewportSize({ width, height: 900 });
      const editor = page.url();
      const button = page.locator(".lh-bar-export");
      await button.click();
      const menu = page.getByRole("menu", { name: "Export" });
      expect((await menu.getByRole("menuitem").allInnerTexts()).map((text) => text.trim())).toEqual(["Website and code…", "Images and PDF…", "LayoutHero project (.lhproj)"]);
      const box = (await menu.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      // The menu hangs at its button.
      const at = (await button.boundingBox())!;
      expect(box.x + box.width).toBeGreaterThan(at.x);
      expect(box.x).toBeLessThan(at.x + at.width);

      await menu.getByRole("menuitem", { name: "Images and PDF…" }).click();
      const images = page.locator("#deliver-export-areas-heading");
      await images.waitFor();
      // The page makes the files right after the press; Firefox answers no question for the first second.
      await expect.poll(() => images.evaluate((heading) => heading === document.activeElement), { timeout: 10_000 }).toBe(true);
      expect(await page.locator("#deliver-export-heading").isVisible()).toBe(false);
      expect(await page.getByTestId("stage-subnav").locator('[aria-current="location"]').getAttribute("data-target")).toBe("deliver-export-areas-heading");

      await page.goto(editor);
      await button.click();
      await page.getByRole("menuitem", { name: "Website and code…" }).click();
      await page.locator("#deliver-export-heading").waitFor();
      expect(await images.isVisible()).toBe(false);
    });
  });
});

describe("the menu of a layer", () => {
  it("makes a component of the layer; the palette begins with what fits the selection and with what was used last", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      const id = projectIdOf(page);
      await select(page, "Hero");
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Create component" }).click();
      await page.getByText("Created component “Hero”.").first().waitFor();
      await until(async () => (await storedProject(page, id)).document as unknown as { components: Array<{ name: string }> }, (document) => document.components.some((component) => component.name === "Hero"), "stored in the library");

      const options = () => page.getByRole("option").evaluateAll((all) => all.slice(0, 5).map((option) => option.getAttribute("aria-label")));
      await page.keyboard.press("ControlOrMeta+k");
      expect((await options()).slice(0, 2)).toEqual(["Add auto layout", "Create component"]);
      await page.getByLabel("Search commands").first().fill("outline");
      await page.keyboard.press("Enter");
      await page.keyboard.press("ControlOrMeta+k");
      const [first, second] = await options();
      expect([first, second]).toEqual([expect.stringMatching(/outline/i), "Add auto layout"]);
    });
  });

  it("on a phone comes from the lower edge, whole on the screen, with room for a finger", { timeout: 90_000 }, async () => {
    // Firefox has no mobile mode; touch and the narrow window are what the menu answers to.
    const context = await app.context({ viewport: { width: 1200, height: 780 }, hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) });
    const page = await context.newPage();
    try {
      await importFile(page, app.base, await pack(landing()));
      await page.setViewportSize({ width: 390, height: 780 });
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Shift+F10");
      const menu = page.getByRole("menu");
      await menu.waitFor();
      if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/phone-menu-${app.engine}.png` });
      const box = (await menu.boundingBox())!;
      expect([box.x, box.width, Math.round(box.y + box.height)]).toEqual([0, 390, 780]);
      expect(box.y).toBeGreaterThan(150);
      const seen = async (name: string) => {
        const item = page.getByRole("menuitem", { name, exact: true });
        await item.scrollIntoViewIfNeeded();
        const at = (await item.boundingBox())!;
        // Nothing lies over it, neither the header nor the tools.
        return [at.height >= 44, await item.evaluate((element) => { const own = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(own.x + 30, own.y + own.height / 2)); })];
      };
      for (const name of ["Cut", "Copy", "Delete selection"]) expect(await seen(name), name).toEqual([true, true]);
      expect(await menu.locator("kbd:visible").count()).toBe(0);
    } finally {
      await context.close();
    }
  });
});

const inspector = (page: Page) => page.locator('aside[data-panel="inspector"]');

/** Which of the fields (by label) can be seen without scrolling the panel. */
const inView = (page: Page, labels: string[]) =>
  Promise.all(
    labels.map(async (label) => {
      const box = await inspector(page).getByLabel(label, { exact: true }).first().boundingBox();
      const panel = (await inspector(page).boundingBox())!;
      return box && box.y >= panel.y && box.y + box.height <= panel.y + panel.height ? label : `${label}: not in view`;
    }),
  );

describe("P1-B-17 on the built app", () => {
  it("the fields used most are on the first screen for every kind of selection, in rows of 28 px", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      expect(await inspector(page).getByText("Nothing selected").or(inspector(page).locator(".lh-inspector-empty")).first().isVisible()).toBe(true);
      const box = ["X", "Y", "Width", "Height"];
      for (const [names, labels] of [
        [["Headline"], ["Name", "Text content", "Font size", ...box, "Rotation (°)", "Fill", "Opacity (%)"]],
        [["Sculpture"], ["Name", ...box, "Rotation (°)", "Width mode", "Corner radius", "Fill", "Opacity (%)"]],
        [["Hero"], ["Name", ...box, "Width mode", "Corner radius", "Fill"]],
        [["Headline", "Sculpture"], box],
      ] as const) {
        await select(page, ...names);
        expect(await inView(page, [...labels])).toEqual([...labels]);
        const heights = await inspector(page).locator("[data-geometry-field]").evaluateAll((fields) => fields.map((field) => field.getBoundingClientRect().height));
        expect(new Set(heights), names.join()).toEqual(new Set([28]));
      }
      // Before: 14 sections of the same weight, over 3000 px of form for one layer.
      await select(page, "Sculpture");
      const [length, seen] = await inspector(page).locator(".lh-design-panel-scroll").evaluate((panel) => [panel.scrollHeight, panel.clientHeight]);
      expect(length! / seen!).toBeLessThan(1.5);
    });
  });

  it("sections remember what the user opened, the panel keeps its place, and each tab holds a tool", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      await select(page, "Sculpture");
      const section = (id: string) => inspector(page).locator(`details[data-section="${id}"]`);
      const isOpen = (id: string) => section(id).evaluate((element) => (element as HTMLDetailsElement).open);
      expect([await isOpen("position"), await isOpen("shadows"), await isOpen("bounds")]).toEqual([true, false, false]);
      await section("shadows").locator("summary").first().click();
      await section("shadows").getByRole("button", { name: "Add shadow" }).or(section("shadows").getByRole("button").first()).first().click();
      await until(() => section("shadows").locator("li").count(), (count) => count === 1, "one shadow");
      const scroller = inspector(page).locator(".lh-design-panel-scroll");
      // With the mouse: on a slow computer Playwright's click() first scrolls the panel to its tabs, which a person does not do.
      const press = async (name: string) => {
        const at = (await inspector(page).getByRole("tab", { name }).boundingBox())!;
        await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      };
      // A line about the change goes away again: the panel has its height when it stays the same for a while.
      let height = 0;
      await until(async () => {
        const last = height;
        await page.waitForTimeout(400);
        height = await scroller.evaluate((element) => element.scrollHeight);
        return height === last;
      }, (same) => same, "the panel has its height");
      // The panel is short now: 200 px down, or its end.
      const place = await scroller.evaluate((element) => {
        element.scrollTo(0, 200);
        return element.scrollTop;
      });
      expect(place).toBeGreaterThan(20);
      await page.waitForTimeout(100);
      await page.getByRole("treeitem", { name: /^Hero/ }).first().click();
      expect(await isOpen("shadows"), "stays open for another layer").toBe(true);
      expect(await scroller.evaluate((element) => element.scrollTop)).toBe(place);

      // Prototype: the link tools are here at once and the canvas shows links while they are.
      await press("Prototype");
      await page.getByTestId("prototype-start-toggle").or(page.getByTestId("prototype-section")).first().waitFor();
      await inspector(page).getByRole("tab", { name: "Prototype" }).press("ArrowRight");
      // Code: the rule is the one the export writes.
      const code = await inspector(page).getByTestId("inspect-css-code").innerText();
      expect(code).toMatch(/width: 1328px;/);
      expect(code).toMatch(/height: 600px;/);
      await page.getByRole("treeitem", { name: /^Description/ }).first().click();
      await until(() => inspector(page).getByTestId("inspect-css-code").innerText(), (text) => /width: 520px;/.test(text), "the code of the next layer");
      // Back in the first tab the place is the one that was left.
      await press("Properties");
      const away = () => scroller.evaluate((element, kept) => Math.abs(element.scrollTop - Math.min(kept, element.scrollHeight - element.clientHeight)), place);
      await until(away, (distance) => distance < 1, "the place that was left");

      // Also when the parts of the panel come a moment after the tab.
      await press("Code");
      const late = await page.addStyleTag({ content: ".lh-design-panel-scroll details[data-section] { display: none; }" });
      await press("Properties");
      await page.waitForTimeout(100);
      expect(await scroller.evaluate((element) => element.scrollTop)).toBeLessThan(place);
      await late.evaluate((element) => element.remove());
      await until(away, (distance) => distance < 1, "the place, when the late parts are there");
    });
  });

  it("opacity is one step in the history, and a new colour keeps it", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const id = projectIdOf(page);
      await select(page, "Sculpture");
      const field = inspector(page).getByLabel("Opacity (%)");
      await field.fill("40");
      await field.press("Enter");
      const paintIs = (test: (paint: { r: number; a: number }) => boolean, what: string) =>
        storedWhen(page, id, (nodes) => test(nodes.find((node) => node.name === "Sculpture")!.paint as unknown as { r: number; a: number }), what);
      await paintIs((paint) => paint.a === 102 && paint.r === 214, "40%");
      const fill = inspector(page).getByLabel("Fill", { exact: true });
      await fill.fill("#0000ff");
      await fill.press("Enter");
      await paintIs((paint) => paint.a === 102 && paint.r === 0, "blue, still 40%");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      await paintIs((paint) => paint.a === 255 && paint.r === 214, "as it was, after two undos");
    });
  });
});

const LONG = "Landing / Desktop / Hero / Navigation with a very long name that does not fit";
const named = () =>
  documentOf("Forma Names", [
    [
      layer("frame", "Landing / Desktop", [0, 0, 1440, 960], { rgb: [246, 243, 236] }),
      layer("frame", LONG, [56, 40, 1328, 100], { inside: "Landing / Desktop" }),
      layer("text", "Headline", [80, 240, 560, 220], { inside: "Landing / Desktop", rgb: [32, 31, 28], ...words("Tactile forms.", 96) }),
      layer("ellipse", "Dot", [760, 220, 520, 520], { inside: "Landing / Desktop", rgb: [214, 92, 44] }),
      layer("frame", "Landing / Mobile", [1520, 0, 390, 844], { rgb: [246, 243, 236] }),
    ],
  ]);

describe("P2-B-09 on the built app", () => {
  it("every frame has its name over its upper edge; a click or a few keys select it", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const name = (text: string) => page.getByRole("group", { name: "Frame names on the canvas" }).getByRole("button", { name: text });
      const selected = () => page.locator('.lh-layer-row[aria-selected="true"]').evaluateAll((rows) => rows.map((row) => row.querySelector("[data-layer-name]")!.getAttribute("data-layer-name")));
      await name("Landing / Mobile").click();
      await until(selected, (names) => names.join() === "Landing / Mobile", "the phone frame is selected by its name");
      const outline = (await page.locator(".lh-canvas-selection").first().boundingBox())!;
      const label = (await name("Landing / Mobile").boundingBox())!;
      expect(Math.abs(label.y + label.height - outline.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(label.x - outline.x)).toBeLessThanOrEqual(2);
      expect(label.width).toBeLessThanOrEqual(outline.width + 1);
      // Nothing lies over a name.
      expect(await name("Landing / Desktop").evaluate((button) => { const at = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(at.x + 20, at.y + at.height / 2)); })).toBe(true);

      // Before: 54 presses to the first frame. Now: skip link (2), the names (1), Enter (1).
      await page.reload();
      await name("Landing / Desktop").waitFor();
      for (const key of ["Tab", "Enter", "Tab"]) await page.keyboard.press(key);
      expect(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300))).toContain("data-frame-name");
      await page.keyboard.press("Enter");
      await until(selected, (names) => names.join() === "Landing / Desktop", "the first frame is selected with four keys");
      expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("application");
    }, undefined, named());
  });

  it("after a click on the name of a frame, or with the focus on it, the first drag and the first key work", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const id = projectIdOf(page);
      const name = page.getByRole("group", { name: "Frame names on the canvas" }).getByRole("button", { name: "Landing / Mobile" });
      const pull = async (side: "e" | "s") => {
        const at = (await page.locator(`.lh-canvas-stage [data-handle="${side}"]`).first().boundingBox())!;
        const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 20, y - 20, { steps: 4 });
        await page.mouse.move(x - 40, y - 40, { steps: 4 });
        await page.mouse.up();
      };
      const phone = (nodes: { name: string; geometry: { x: number; width: number; height: number } }[]) => nodes.find((node) => node.name === "Landing / Mobile")!.geometry;
      await name.click();
      await pull("e");
      await storedWhen(page, id, (nodes) => phone(nodes).width < 390, "narrower with the first drag");
      // The keys belong to the frame, not to the list of names.
      await name.click();
      await page.keyboard.press("ArrowRight");
      await storedWhen(page, id, (nodes) => phone(nodes).x === 1521, "one px to the right");
      // The focus can stand on the name without a click.
      await name.focus();
      await pull("s");
      await storedWhen(page, id, (nodes) => phone(nodes).height < 844, "lower with the first drag");
    }, undefined, named());
  });

  it("a layer shows its kind, and a name that does not fit is read by pointer and keyboard", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const row = (text: string) => page.locator(".lh-layer-row").filter({ has: page.locator(`[data-layer-name="${text}"]`) });
      const kinds = await page.locator(".lh-layer-row > .lh-kind-icon").evaluateAll((icons) => icons.map((icon) => icon.getAttribute("data-kind")));
      expect([...kinds].sort()).toEqual(["ellipse", "frame", "frame", "frame", "text"]);
      const long = row(LONG).locator("[data-layer-name]");
      expect(await long.evaluate((name) => name.scrollWidth > name.clientWidth)).toBe(true);
      expect(await long.getAttribute("title")).toBe(LONG);
      // The buttons that are not shown leave their room to the name.
      const [rowBox, nameBox] = [(await row(LONG).boundingBox())!, (await long.boundingBox())!];
      expect(rowBox.x + rowBox.width - (nameBox.x + nameBox.width)).toBeLessThanOrEqual(8);

      const full = page.getByTestId("full-layer-name");
      expect(await full.count()).toBe(0);
      await row("Landing / Desktop").click();
      // The list begins with the layer on top; the long name is the lowest one.
      await page.getByRole("tree").first().press("End");
      await until(() => full.innerText({ timeout: 1_000 }).catch(() => ""), (text) => text === LONG, "the whole name lies over the row");
      expect(await full.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
      await page.keyboard.press("F6");
      await until(() => full.count(), (count) => count === 0, "the full name goes when the tree is left");
      // A page without sections says nothing about them.
      expect(await page.getByText(/^Sections/).count()).toBe(0);
    }, undefined, named());
  });
});

describe("P2-B-07 on the built app", () => {
  it("a failed import is an error to see and to hear, a good one is done", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      const choose = async (name: string, buffer: Buffer) => {
        await page.getByRole("button", { name: /^Project: / }).click();
        await page.getByRole("menuitem", { name: "Import…", exact: true }).click();
        await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({ name, mimeType: "application/octet-stream", buffer });
      };
      const look = (text: RegExp) =>
        page.getByText(text).last().evaluate((note) => {
          const icon = getComputedStyle(note.closest(".lh-toast")!, "::before");
          const probe = document.createElement("i");
          note.append(probe);
          const colour = (name: string) => ((probe.style.color = `var(${name})`), getComputedStyle(probe).color);
          const kinds = { danger: colour("--danger"), success: colour("--success") };
          probe.remove();
          return { role: note.getAttribute("role"), colour: Object.entries(kinds).find(([, value]) => value === icon.backgroundColor)?.[0] };
        });
      const address = page.url();
      const broken = Buffer.from(await pack(landing()));
      broken.fill(7, 60, Math.floor(broken.length / 2));
      await choose("broken.lhproj", broken);
      await page.getByRole("dialog").getByRole("button", { name: "Confirm import" }).click();
      await page.getByText(/file is damaged or is not a project/).last().waitFor();
      expect(await look(/file is damaged or is not a project/)).toEqual({ role: "alert", colour: "danger" });
      expect(page.url()).toBe(address);

      await choose("good.lhproj", Buffer.from(await pack(named())));
      await page.getByRole("dialog").getByRole("button", { name: "Confirm import" }).click();
      await page.waitForURL((url) => url.href !== address);
      await page.getByText(/^Imported .lhproj/).last().waitFor();
      expect(await look(/^Imported .lhproj/)).toEqual({ role: "status", colour: "success" });
    });
  });
});

describe("P2-B-08 on the built app", () => {
  it("the history gives the time, the kind of change and the layer, also after a reload", { timeout: 90_000 }, async () => {
    await open(async (page) => {
      await settle(page);
      const id = projectIdOf(page);
      await select(page, "Sculpture");
      const x = inspector(page).getByLabel("X", { exact: true }).first();
      await x.fill("40");
      await x.press("Enter");
      await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Sculpture")!.geometry.x === 40, "the move is stored");
      await select(page, "Headline");
      const name = inspector(page).getByLabel("Name", { exact: true });
      await name.fill("Big words");
      await name.press("Enter");
      await storedWhen(page, id, (nodes) => nodes.some((node) => node.name === "Big words"), "the name is stored");

      const entries = async () => {
        await page.getByRole("button", { name: "History", exact: true }).click();
        const rows = await page.getByRole("dialog").locator(".lh-history-entry").evaluateAll((items) =>
          items.map((item) => [item.querySelector("time")!.textContent, item.querySelector(".lh-history-entry-title")!.textContent]),
        );
        await page.getByRole("button", { name: "Close history" }).click();
        return rows;
      };
      const time = await page.evaluate(() => [0, 60_000].map((ago) => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.now() - ago)));
      const check = (rows: (string | null)[][]) => {
        expect(rows.slice(0, 2).map(([, title]) => title)).toEqual(["Renamed: Big words", "Moved: Sculpture"]);
        for (const [shown] of rows.slice(0, 2)) expect(time).toContain(shown);
      };
      check(await entries());
      await page.reload();
      await canvasOf(page).waitFor();
      check(await entries());
    });
  });
});

describe("a long name of a section", () => {
  it("is cut in the layer list and in the list of sections, and covers nothing", { timeout: 90_000 }, async () => {
    const long = "A very long section name that keeps going and going";
    const project = landing();
    const first = project.manifest.pages[0]!;
    const [desktop, mobile] = first.ordered_root_ids;
    first.nodes.find((node) => node.id.value === mobile!.value)!.name = "Landing on a phone, with a name that is long too";
    first.sections = [{ id: { value: "section-long" }, name: long, frame_ids: [desktop!, mobile!] }];
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
      await open(async (page) => {
        const badge = page.locator(".lh-layer-row .lh-component-group-badge");
        await badge.first().waitFor();
        const found = await page.evaluate(() => {
          const box = (element: Element) => element.getBoundingClientRect();
          const wide = (element: Element) => box(element).right - box(element.closest(".lh-page-section-card, .lh-layer-row")!).right;
          return {
            tall: [...document.querySelectorAll(".lh-layer-row .lh-component-group-badge")].filter((item) => box(item).height > box(item.closest(".lh-layer-row")!).height).length,
            out: [...document.querySelectorAll(".lh-layer-row .lh-component-group-badge, .lh-page-section-card button")].filter((item) => wide(item) > 0.5).length,
            names: [...document.querySelectorAll(".lh-layer-row:has(.lh-component-group-badge) .lh-layer-name")].filter((item) => box(item).width < 30).length,
            count: document.querySelector(".lh-page-section-row .lh-page-section-count")?.textContent,
          };
        });
        expect(found).toEqual({ tall: 0, out: 0, names: 0, count: " (2)" });
        expect(await badge.first().getAttribute("title")).toBe(long);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sections-${viewport.width}-${process.env.LH_ENGINE ?? "chromium"}.png` });
      }, viewport, project);
    }
  });
});

describe("a phone held in the hand", () => {
  it("cuts scrolled fields by one line under the tabs, and the note about missing characters stands clear of the bar over it", { timeout: 90_000 }, async () => {
    const context = await app.context({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    try {
      const project = documentOf("Letters", [[
        layer("frame", "Landing", [0, 0, 1440, 960], { rgb: [246, 243, 236] }),
        layer("text", "Runes", [80, 240, 560, 220], { inside: "Landing", rgb: [32, 31, 28], ...words("Tactile \u1200\u1208\u1210 forms.", 96) }),
      ]]);
      await page.goto(`${app.base}/projects`);
      await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(project) });
      await page.waitForURL(/\/p\/[^/]+\/design\//);
      const note = page.getByTestId("canvas-missing-glyphs");
      await note.waitFor();
      const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
      const bar = await box(".lh-canvas-topbar > :last-child");
      expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height + 4);
      await page.locator(".lh-design-panel-controls button").nth(0).click();
      await select(page, "Runes");
      await page.keyboard.press("Escape");
      await page.locator(".lh-design-panel-controls button").nth(2).click();
      await page.locator(".lh-drawer--sheet .lh-inspector-tabs").waitFor();
      const [tabs, head] = [await box(".lh-drawer--sheet .lh-inspector-tabs"), await box(".lh-drawer--sheet > .lh-drawer-header")];
      // The ground of the tabs reaches 4 px under them.
      expect(Math.abs(head.y + head.height - (tabs.y + tabs.height + 4))).toBeLessThanOrEqual(1);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
