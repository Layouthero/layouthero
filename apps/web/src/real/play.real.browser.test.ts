/**
 * @vitest-environment node
 *
 * The prototype preview on the built app: where it starts, how it fits the window, and that looking changes nothing.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursOf, createBlank, cutOffByNextPage, draw, importFile, layerNames, pack, saved, select, startRealApp, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";
import { largestDifference } from "../test/textWalk.ts";

const SHOTS = process.env.LH_SHOTS;
type Rgb = [number, number, number];
const RED: Rgb = [210, 20, 30];
const BLUE: Rgb = [20, 40, 200];
const GREEN: Rgb = [10, 160, 60];

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  const problems: string[] = [];
  const note = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || problems.push(error));
  page.on("pageerror", (error) => note(String(error)));
  page.on("console", (message) => void (message.type() === "error" && note(message.text())));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const link = (id: string, from: string, to: string, extra: object = {}) => ({ id: parseId(id), source_node_id: parseId(from), target_frame_id: parseId(to), trigger: "click" as const, ...extra });
const withLinks = (document: Document, links: ReturnType<typeof link>[], start?: string): Document => {
  document.manifest.pages[0]!.prototype = { links, ...(start ? { start_frame_id: parseId(start) } : {}) } as NonNullable<Document["manifest"]["pages"][number]["prototype"]>;
  return document;
};
const frame = (name: string, box: [number, number, number, number], rgb: Rgb, extra: Partial<Node> & { inside?: string } = {}) => layer("frame", name, box, { rgb, ...extra });

/** The largest difference of one colour channel between two pictures; 255 when their sizes differ. */
const openPreview = async (page: Page) => {
  await saved(page);
  await page.getByTestId("open-prototype-preview").click();
};
const shows = async (page: Page, name: string, colour: Rgb) => {
  await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === `Frame: ${name}`, name);
  await until(async () => (await coloursOf(page, await page.getByTestId("play-frame-img").first().screenshot(), [[4, 4]]))[0]!, (seen) => close(seen, colour, 6), `the picture of ${name}`);
};
const shot = async (page: Page, name: string) => void (SHOTS && fs.writeFileSync(`${SHOTS}/${name}.png`, await page.screenshot()));

describe("the prototype preview on the real path", () => {
  it("P1-B-11: without a start frame every frame can be chosen, its links work at any distance, and the texts tell the truth", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(withLinks(documentOf("No start", [
        [
          frame("Home", [0, 0, 390, 700], RED),
          layer("rect", "Button", [40, 300, 200, 60], { inside: "Home", rgb: GREEN }),
          frame("Card", [40, 400, 200, 100], GREEN, { inside: "Home" }),
          // The page is wider than one engine surface (4096 px).
          frame("Details", [6000, 0, 390, 700], BLUE),
          layer("rect", "Back button", [40, 300, 200, 60], { inside: "Details", rgb: GREEN }),
          frame("Done", [6500, 0, 390, 700], GREEN),
          frame("Hidden", [500, 0, 390, 700], BLUE, { visible: false }),
        ],
        [frame("About", [0, 0, 390, 700], GREEN)],
      ]), [link("l1", "Button", "Details"), link("l2", "Back button", "Done")])));
      const before = JSON.stringify((await storedProject(page, id)).document);
      await openPreview(page);
      // It begins at the first frame and says so; the pictures of the others are one press away.
      await page.getByTestId("play-start").waitFor();
      await shot(page, "play-start");
      await page.getByTestId("play-start-choose").click();
      const chooser = page.getByTestId("play-chooser");
      await chooser.waitFor();
      await shot(page, "play-chooser");
      expect((await chooser.getByRole("link").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim())).toEqual(["Home Page 1", "Details Page 1", "Done Page 1", "About Page 2"]);
      expect(await page.getByTestId("play-chooser-note").innerText()).toContain("The project has no start frame.");
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="play-chooser"] [data-picture="ready"] img').length === 4);

      // The whole frame is in its picture: nothing of it is cut.
      expect(await chooser.locator("img").evaluateAll((images) => images.map((image) => getComputedStyle(image).objectFit))).toEqual(["contain", "contain", "contain", "contain"]);
      const wide = page.viewportSize()!;
      await page.setViewportSize({ width: 320, height: 640 });
      const [brand, first] = await Promise.all([page.locator(".lh-brand"), page.locator(".lh-header-actions > .lh-icon-btn").first()].map((part) => part.boundingBox()));
      expect(brand!.x + brand!.width).toBeLessThanOrEqual(first!.x);
      expect(await page.locator(".lh-brand").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      await page.setViewportSize(wide);
      await chooser.getByRole("link", { name: /Home/ }).click();
      await shows(page, "Home", RED);
      // A start frame that was never set is a choice, not a problem.
      await page.getByTestId("play-list-toggle").click();
      expect(await page.getByTestId("play-diagnostics").count()).toBe(0);
      await page.getByTestId("play-hotspot-l1").click();
      await shows(page, "Details", BLUE);
      await page.getByTestId("play-hotspot-l2").focus();
      await page.keyboard.press("Enter");
      await shows(page, "Done", GREEN);
      expect(await page.getByTestId("play-transitions").innerText()).toContain("No link leaves this frame. You can go back or restart.");
      await page.getByTestId("play-back").click();
      await shows(page, "Details", BLUE);
      await page.keyboard.press("Escape");
      await canvasOf(page).waitFor();
      expect(JSON.stringify((await storedProject(page, id)).document)).toBe(before);
    }));

  it("P1-B-11: a project without a frame leads to the canvas, and the first frame can be played", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "Empty");
      await page.goto(`${app.base}/p/${id}/play`);
      const empty = page.getByTestId("play-empty");
      await empty.waitFor();
      expect(await empty.innerText()).toContain("This project has no frames yet");
      await empty.getByRole("link", { name: "Create the first frame" }).click();
      await canvasOf(page).waitFor();
      await draw(page, "f", [200, 200], [500, 500]);
      await saved(page);
      await page.goto(`${app.base}/p/${id}/play`);
      // One frame leaves nothing to choose: it plays at once.
      await page.getByTestId("play-frame-img").waitFor();
      // Without any link the text says how to add one.
      await page.getByTestId("play-list-toggle").click();
      expect(await page.getByTestId("play-transitions").innerText()).toContain("Select a layer and add a link in the inspector");
    }));

  const boxOf = async (page: Page, id: string) => (await page.getByTestId(id).first().boundingBox())!;
  const insideWindow = (page: Page, box: { x: number; y: number; width: number; height: number }) => {
    const { width, height } = page.viewportSize()!;
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height;
  };

  it("P1-B-12: a phone frame fits the window without the app around it, 100% scrolls, and full screen ends with Escape", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const id = await importFile(page, app.base, await pack(withLinks(documentOf("Phone", [[
        frame("Home", [0, 0, 390, 844], RED),
        layer("rect", "Button", [40, 740, 200, 60], { inside: "Home", rgb: GREEN }),
        frame("Details", [500, 0, 390, 844], BLUE),
      ]]), [link("l1", "Button", "Details")], "Home")));
      const before = JSON.stringify((await storedProject(page, id)).document);
      await openPreview(page);
      await shows(page, "Home", RED);
      await shot(page, "play-fit");
      for (const part of [".lh-header", ".lh-sidebar", ".lh-statusbar"]) expect(await page.locator(part).first().isVisible(), part).toBe(false);
      const fitted = await boxOf(page, "play-frame-img");
      expect(insideWindow(page, fitted)).toBe(true);
      expect(fitted.height).toBeGreaterThan(700);
      expect(fitted.width / fitted.height).toBeCloseTo(390 / 844, 2);
      expect(Math.abs(parseInt(await page.getByTestId("play-scale").innerText(), 10) - (fitted.width / 390) * 100)).toBeLessThan(1);

      await page.getByTestId("play-size").selectOption("actual");
      await until(async () => Math.round((await boxOf(page, "play-frame-img")).width), (width) => width === 390, "the frame at 100%");
      expect(await page.getByTestId("play-scale").innerText()).toBe("100%");
      expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
      await page.getByTestId("play-size").selectOption("fit");

      await page.getByTestId("play-fullscreen").click();
      await until(() => page.evaluate(() => document.fullscreenElement?.getAttribute("data-testid") ?? ""), (what) => what === "play", "full screen");
      await until(() => page.locator("#play-side").count(), (count) => count === 0, "no list in full screen");
      await shot(page, "play-full");
      expect(insideWindow(page, await boxOf(page, "play-frame-img"))).toBe(true);
      await page.getByTestId("play-hotspot-l1").click();
      await shows(page, "Details", BLUE);
      await page.keyboard.press("Escape");
      await until(() => page.evaluate(() => document.fullscreenElement === null), Boolean, "full screen ends");
      // Escape left full screen only: the preview and its place stay.
      await shows(page, "Details", BLUE);
      expect(await page.getByTestId("play-fullscreen").getAttribute("aria-pressed")).toBe("false");
      await page.waitForTimeout(400);
      await page.keyboard.press("Escape");
      await canvasOf(page).waitFor();
      expect(await page.locator(".lh-header").first().isVisible()).toBe(true);
      expect(JSON.stringify((await storedProject(page, id)).document)).toBe(before);

      // A phone-sized window gives the frame the room; the list opens on request.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${app.base}/p/${id}/play`);
      // It has room for the name alone.
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === "Home", "the name of the frame");
      await until(async () => (await coloursOf(page, await page.getByTestId("play-frame-img").first().screenshot(), [[4, 4]]))[0]!, (seen) => close(seen, RED, 6), "the picture of Home");
      await shot(page, "play-narrow");
      expect(insideWindow(page, await boxOf(page, "play-frame-img"))).toBe(true);
      expect(insideWindow(page, await boxOf(page, "play-end"))).toBe(true);
      expect(await page.getByTestId("play-hotspot-list").count()).toBe(0);
      // One row above the frame, also in the narrowest window.
      const bar = () => page.locator(".lh-play-head").evaluate((element) => element.getBoundingClientRect().height);
      expect(await bar()).toBeLessThanOrEqual(50);
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await bar()).toBeLessThanOrEqual(50);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByTestId("play-more").click();
      await shot(page, "play-more");
      for (const part of ["play-size", "play-fullscreen", "play-list-toggle"]) expect(insideWindow(page, await boxOf(page, part)), part).toBe(true);
      await page.getByTestId("play-list-toggle").click();
      expect(insideWindow(page, await boxOf(page, "play-hotspot-item-l1"))).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }));

  it("P1-B-12: a tall frame scrolls by keyboard, an overlay opens where the person looks, and the next frame starts at its top", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await importFile(page, app.base, await pack(withLinks(documentOf("Tall", [[
        frame("Long", [0, 0, 390, 4000], RED),
        layer("rect", "Low button", [40, 3800, 150, 60], { inside: "Long", rgb: GREEN }),
        layer("rect", "Next button", [200, 3800, 150, 60], { inside: "Long", rgb: GREEN }),
        frame("Sheet", [500, 0, 300, 400], BLUE),
        frame("Other", [900, 0, 390, 4000], GREEN),
      ]]), [link("l1", "Low button", "Sheet", { action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } }), link("l2", "Next button", "Other")], "Long")));
      await openPreview(page);
      await shows(page, "Long", RED);
      expect(await page.getByTestId("play-size").inputValue()).toBe("width");
      expect(Math.round((await boxOf(page, "play-frame-img")).width)).toBe(390);
      const viewport = page.getByTestId("play-viewport");
      await viewport.focus();
      await page.keyboard.press("End");
      const scrolled = () => viewport.evaluate((element) => element.scrollTop);
      await until(scrolled, (top) => top > 3000, "scrolled to the end");
      await page.getByTestId("play-hotspot-l1").click();
      const dialog = page.getByTestId("play-overlay");
      await page.getByTestId("play-overlay-img").waitFor();
      await shot(page, "play-tall-overlay");
      const overlay = (await dialog.boundingBox())!;
      expect(insideWindow(page, overlay)).toBe(true);
      const window = (await viewport.boundingBox())!;
      // The frame touches the lower edge of the scroll area, so the overlay is in the middle of the window.
      expect(Math.abs(overlay.y + overlay.height / 2 - (window.y + window.height / 2))).toBeLessThan(20);
      expect(Math.round(overlay.width)).toBe(300);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      expect(await scrolled()).toBeGreaterThan(3000);
      await page.getByTestId("play-hotspot-l2").click();
      await shows(page, "Other", GREEN);
      expect(await scrolled()).toBe(0);
    }));

  it("Back returns to the scroll place the frame was left at", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(withLinks(documentOf("Scroll back", [[
        frame("Home", [0, 0, 390, 4000], RED),
        layer("rect", "Next button", [40, 100, 200, 60], { inside: "Home", rgb: GREEN }),
        frame("Other", [900, 0, 390, 4000], GREEN),
      ]]), [link("l1", "Next button", "Other")], "Home")));
      await openPreview(page);
      await shows(page, "Home", RED);
      const viewport = page.getByTestId("play-viewport");
      const scrolled = () => viewport.evaluate((element) => element.scrollTop);
      await viewport.evaluate((element) => { element.scrollTop = 3000; });
      await until(scrolled, (top) => top === 3000, "scrolled down Home");
      // A real click scrolls the hotspot into view first; press it where it stands instead.
      await page.getByTestId("play-hotspot-l1").evaluate((element) => (element as HTMLElement).click());
      await shows(page, "Other", GREEN);
      expect(await scrolled()).toBe(0);
      await page.getByTestId("play-back").click();
      // The picture check samples the top corner, which a restored scroll puts off screen.
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === "Frame: Home", "Home");
      await until(scrolled, (top) => Math.abs(top - 3000) <= 2, "Back restores the scroll place");
    }));

  it("a link is pressed where its layer is seen: not past the frame that cuts it, and turned as the layer is", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(withLinks(documentOf("Where to press", [
        [
          frame("Home", [0, 0, 390, 700], RED),
          frame("Window", [40, 100, 200, 100], [240, 240, 240], { inside: "Home" }),
          layer("rect", "Wide", [100, 20, 230, 60], { inside: "Window", rgb: GREEN }),
          layer("rect", "Gone", [20, 120, 60, 40], { inside: "Window", rgb: GREEN }),
          layer("rect", "Turned", [40, 400, 200, 40], { inside: "Home", rgb: GREEN, geometry: { x: 40, y: 400, width: 200, height: 40, rotation: 90 } }),
          frame("Details", [600, 0, 390, 700], BLUE),
          frame("Done", [1200, 0, 390, 700], GREEN),
        ],
      ]), [link("wide", "Wide", "Details"), link("gone", "Gone", "Done"), link("turned", "Turned", "Done")], "Home")));
      await openPreview(page);
      await shows(page, "Home", RED);
      await shot(page, "play-where-to-press");
      const press = async (x: number, y: number) => {
        const box = (await page.getByTestId("play-frame-img").first().boundingBox())!;
        await page.mouse.click(box.x + (x / 390) * box.width, box.y + (y / 700) * box.height);
      };
      expect(await page.getByTestId("play-hotspot-gone").count()).toBe(0);
      // Beside the frame that cuts it, and beside the turned layer, there is nothing to press.
      for (const [x, y] of [[300, 150], [60, 420], [220, 420]] as const) {
        await press(x, y);
        await page.waitForTimeout(250);
        expect(await page.getByTestId("play-frame-name").innerText(), `${x}, ${y}`).toBe("Frame: Home");
      }
      await press(200, 150);
      await shows(page, "Details", BLUE);
      await page.getByTestId("play-back").click();
      await shows(page, "Home", RED);
      await press(140, 335);
      await shows(page, "Done", GREEN);
    }));

  it("the picture of a frame and of an overlay has one pixel for every pixel of the screen, also after the window changes", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      // Lines of one pixel: a picture that the browser makes smaller mixes them into grey.
      const lines = Array.from({ length: 40 }, (_, index) => layer("rect", `Line ${index}`, [100 + index * 20, 300, 10, 200], { inside: "Wide", rgb: RED }));
      await importFile(page, app.base, await pack(withLinks(documentOf("Sharp", [[
        frame("Wide", [0, 0, 1440, 960], GREEN),
        ...lines,
        layer("rect", "Button", [40, 40, 200, 60], { inside: "Wide", rgb: BLUE }),
        frame("Sheet", [2000, 0, 700, 500], BLUE),
      ]]), [link("l1", "Button", "Sheet", { action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } })], "Wide")));
      await openPreview(page);
      await shows(page, "Wide", GREEN);
      const pixels = (testId: string) =>
        page.getByTestId(testId).evaluate((image: HTMLImageElement) => {
          const box = image.getBoundingClientRect();
          return { sharp: image.dataset.sharp !== undefined && image.complete, off: [image.naturalWidth - box.width * devicePixelRatio, image.naturalHeight - box.height * devicePixelRatio].map((part) => Math.abs(part)) };
        });
      const exact = async (testId: string) => {
        await until(async () => (await pixels(testId)).sharp, Boolean, `the exact picture of ${testId}`);
        for (const off of (await pixels(testId)).off) expect(off).toBeLessThan(0.02);
      };
      await exact("play-frame-img");
      await shot(page, "play-sharp");
      const first = await page.getByTestId("play-frame-img").evaluate((image: HTMLImageElement) => image.naturalWidth);
      await page.setViewportSize({ width: 1100, height: 700 });
      await until(() => page.getByTestId("play-frame-img").evaluate((image: HTMLImageElement) => image.dataset.sharp !== undefined ? image.naturalWidth : 0), (width) => width > 0 && width < first, "a new picture for the smaller window");
      await exact("play-frame-img");
      // The colours are those of the first picture, in the frame and in the overlay above it.
      await shows(page, "Wide", GREEN);
      await page.getByTestId("play-hotspot-l1").click();
      await exact("play-overlay-img");
      expect(close((await coloursOf(page, await page.getByTestId("play-overlay-img").screenshot(), [[20, 20]]))[0]!, BLUE, 6)).toBe(true);
      // WebKit of macOS 27 ends the text of the block with a line break.
      expect((await page.getByTestId("play-frame-name").innerText()).trim()).toMatch(/^Overlay\s+Sheet\s+over “Wide”$/);
      await shot(page, "play-overlay-named");
    }));

  it("P1-B-12: a link removed with its frame is told, and leaving returns to the same view of the canvas", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(withLinks(documentOf("Broken", [[
        frame("Home", [0, 0, 390, 700], RED),
        layer("rect", "Button", [40, 300, 200, 60], { inside: "Home", rgb: GREEN }),
        frame("Gone", [500, 0, 390, 700], BLUE),
      ]]), [link("l1", "Button", "Gone")], "Home")));
      await select(page, "Gone");
      await page.keyboard.press("Delete");
      await until(() => layerNames(page), (names) => !names.some((name) => name.includes("Gone")), "Gone is deleted");
      await page.getByTestId("editor-notice").getByText("1 link removed with it.").waitFor();
      await saved(page);
      const links = (await storedProject(page, id)).document.manifest.pages[0] as unknown as { prototype?: { links: unknown[] } };
      await canvasOf(page).hover();
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -200);
      await page.keyboard.up("Control");
      await page.mouse.wheel(60, 90);
      await page.waitForTimeout(500);
      // The overview shows only while the view moves; it is no part of the view that has to come back.
      const overview = page.locator(".lh-minimap");
      await until(() => overview.evaluateAll((all) => Math.max(0, ...all.map((map) => Number(getComputedStyle(map).opacity)))), (most) => most === 0, "the overview is gone");
      // Nor is the message about the link: it leaves by itself, so it is left out of the first picture. Waiting for that
      // would let the notice about storage go too, which makes the canvas taller.
      const seen = await canvasOf(page).screenshot({ style: ".lh-toast { visibility: hidden }" });
      const before = JSON.stringify((await storedProject(page, id)).document);

      await page.getByTestId("open-prototype-preview").focus();
      await page.keyboard.press("Enter");
      await shows(page, "Home", RED);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("play-frame-name");
      await shot(page, "play-broken");
      // Either the link went with its frame, or it is shown as blocked: never as a working one.
      if (links.prototype?.links.length) {
        expect(await page.getByTestId("play-hotspot-l1").getAttribute("data-blocked")).toBe("true");
        // In a low window the frame is small: the sentence still lies inside it, whole.
        const size = page.viewportSize()!;
        await page.setViewportSize({ width: size.width, height: 360 });
        await page.getByTestId("play-size").selectOption("fit");
        const words = page.locator(".lh-play-note-text, .lh-play-broken").first();
        await until(async () => {
          const [text, frame] = [await words.boundingBox(), await page.getByTestId("play-frame-img").boundingBox()];
          return [frame!.width, text!.x - frame!.x, frame!.x + frame!.width - text!.x - text!.width, frame!.y + frame!.height - text!.y - text!.height].map(Math.round);
        }, ([width, ...room]) => width! < 240 && room.every((side) => side >= 0), "the sentence lies inside the small frame");
        await shot(page, "play-broken-small");
        await page.setViewportSize(size);
        await page.getByTestId("play-list-toggle").click();
        expect(await page.getByTestId("play-hotspot-item-l1").isDisabled()).toBe(true);
      } else expect(await page.getByTestId("play-hotspot-l1").count()).toBe(0);

      await page.getByTestId("play-end").click();
      await canvasOf(page).waitFor();
      // The soft edge of a shadow may differ by one step of a colour; anything that moved differs by far more.
      await until(async () => largestDifference(page, seen, await canvasOf(page).screenshot()), (most) => most <= 2, "the same view of the canvas");
      expect(JSON.stringify((await storedProject(page, id)).document)).toBe(before);
      // The focus comes back to the canvas, by the button and by Escape.
      const onCanvas = () => page.evaluate(() => document.activeElement?.matches("[role=application][data-camera]") === true);
      expect(await onCanvas()).toBe(true);
      await page.getByTestId("open-prototype-preview").click();
      await shows(page, "Home", RED);
      await page.keyboard.press("Escape");
      await canvasOf(page).waitFor();
      await until(onCanvas, (there) => there, "the focus on the canvas");
    }));
});
