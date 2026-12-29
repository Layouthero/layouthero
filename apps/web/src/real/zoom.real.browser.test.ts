/**
 * @vitest-environment node
 *
 * V5-F08, 0.4.8, zoom and precise moves, in the built app: the menu behind the percent takes a value, the zoom tool
 * fills the view with a drawn area and steps in and out, N and Shift+N go through the frames of a page as they are
 * read. Then the controls at 1440, 1100 and 390 px, light and dark.
 * `V5F08_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, pointAt, startRealApp, storedProject, tempDir, until, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.SHOTS ?? (process.env.V5F08_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F08") : null);

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const screen = (name: string, x: number, y: number, tone: number, children: string[] = [], over: Partial<Node> = {}): Node =>
  boxNode(name, null, children, { geometry: { x, y, width: 360, height: 640, rotation: 0 }, paint: { kind: "solid", r: 226 - tone, g: 232 - tone, b: 244, a: 255 }, ...over });
const card = (name: string, parent: string, x: number, y: number, width: number, height: number, tone: number, over: Partial<Node> = {}): Node =>
  boxNode(name, parent, [], { kind: "rect", geometry: { x, y, width, height, rotation: 0 }, paint: { kind: "solid", r: 40 + tone, g: 90, b: 200 - tone, a: 255 }, ...over });

/** Six screens in two rows of three, listed in the layers in another order than they are read. */
const SCREENS: Array<[string, number, number]> = [["Checkout", 960, 0], ["Home", 0, 0], ["Profile", 480, 760], ["Search", 480, 0], ["Orders", 0, 760], ["Help", 960, 760]];
const READ = ["Home", "Search", "Checkout", "Orders", "Profile", "Help"];

async function screens(id: string): Promise<Buffer> {
  const nodes = [
    ...SCREENS.map(([name, x, y], index) => screen(name, x, y, index * 6, name === "Home" ? ["title", "hero"] : [])),
    card("title", "Home", 24, 32, 240, 40, 0),
    card("hero", "Home", 24, 96, 312, 200, 60),
  ];
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  document.manifest.pages[0]!.ordered_root_ids = SCREENS.map(([name]) => parseId(name));
  return pack(document);
}

/** What the page reports as an error. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first().waitFor();
const cameraOf = async (page: Page) => {
  const [x, y, zoom] = (await canvasOf(page).getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
  return { x, y, zoom };
};
const zoomIs = (page: Page, zoom: number) => until(() => cameraOf(page), (camera) => Math.abs(camera.zoom - zoom) < 0.002, `zoom ${zoom}`);

describe("the card: zoom", () => {
  it("takes a value, fills the view with a drawn area, steps in and out, and goes through the frames", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await screens("zoom"));
      const revision = (await storedProject(page, id)).document.manifest.revision;
      const percent = page.locator(".lh-canvas-zoom");
      const menu = page.getByRole("dialog", { name: "Zoom" });

      // A value of one's own.
      await percent.click();
      await menu.getByRole("textbox", { name: "Zoom" }).fill("73");
      await page.keyboard.press("Enter");
      await zoomIs(page, 0.73);
      expect(await percent.innerText()).toMatch(/73%$/);
      await percent.click();
      await menu.getByRole("button", { name: /^200%/ }).click();
      await zoomIs(page, 2);
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+1");

      // The zoom tool: a drawn area, then a click and Alt with a click.
      await page.getByRole("button", { name: /^Zoom tool/ }).click();
      expect(await canvasOf(page).evaluate((node) => getComputedStyle(node).cursor)).toBe("zoom-in");
      const from = await pointAt(page, 8, 64);
      const to = await pointAt(page, 352, 328);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 6 });
      await page.getByTestId("canvas-zoom-area").waitFor();
      if (OUT) await page.screenshot({ path: path.join(OUT, `zoom-area-${app.engine}.png`) });
      await page.mouse.up();
      const filled = await until(() => cameraOf(page), (camera) => camera.zoom > 2, "the area fills the view");
      const view = (await canvasOf(page).boundingBox())!;
      // The area stands in the middle and as large as the view allows.
      expect(Math.abs(filled.x + view.width / filled.zoom / 2 - 180)).toBeLessThan(2);
      expect(344 * filled.zoom).toBeLessThanOrEqual(view.width + 1);
      expect(await page.locator("[data-handle]").count()).toBe(0);
      const middle: [number, number] = [view.x + view.width / 2, view.y + view.height / 2];
      await page.mouse.click(...middle);
      const stepped = await until(() => cameraOf(page), (camera) => camera.zoom > filled.zoom, "a click steps in");
      await page.keyboard.down("Alt");
      await page.mouse.click(...middle);
      await page.keyboard.up("Alt");
      await until(() => cameraOf(page), (camera) => camera.zoom < stepped.zoom, "Alt steps out");
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      expect(await page.getByRole("button", { name: /^Select/ }).first().getAttribute("aria-pressed")).toBe("true");

      // A held Z goes back to the tool before.
      await page.keyboard.press("r");
      await page.keyboard.down("z");
      await page.mouse.click(...middle);
      await page.keyboard.up("z");
      expect(await page.getByRole("button", { name: /^Rectangle/ }).first().getAttribute("aria-pressed")).toBe("true");
      await page.keyboard.press("Escape");

      // The frames, row by row, from the menu and by the keys.
      await page.keyboard.press("Shift+1");
      await page.keyboard.press("Shift+0");
      await zoomIs(page, 1);
      await page.keyboard.press("n");
      await said(page, " of 6");
      const first = READ.indexOf((await page.getByRole("treeitem", { selected: true }).getAttribute("aria-label"))!.split(",")[0]!);
      for (let step = 1; step <= 6; step += 1) {
        const at = (first + step) % 6;
        await page.keyboard.press("n");
        await said(page, `${READ[at]}, ${at + 1} of 6`);
      }
      await page.keyboard.press("Shift+N");
      await said(page, `${READ[(first + 5) % 6]}, ${((first + 5) % 6) + 1} of 6`);
      // A screen of 640 px fits at 100 %, so the zoom stayed.
      expect((await cameraOf(page)).zoom).toBeCloseTo(1, 2);
      await percent.click();
      await menu.getByRole("button", { name: /^Next frame/ }).click();
      await said(page, `${READ[first]}, ${first + 1} of 6`);

      // Nothing of this is a change of the project.
      expect((await storedProject(page, id)).document.manifest.revision).toBe(revision);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  /** `V5F08_MEASURE=1`, on a quiet machine: from the key to the frame after the camera moved, on a page of 500 frames. */
  it.runIf(process.env.V5F08_MEASURE === "1")("goes to the next of 500 frames", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const nodes = Array.from({ length: 500 }, (_, index) => screen(`Screen ${index + 1}`, (index % 25) * 480, Math.floor(index / 25) * 760, index % 36));
      const document = boxDocument(nodes);
      document.manifest.document_id = parseId("doc-500");
      document.manifest.project_id = parseId("proj-500");
      document.manifest.pages[0]!.ordered_root_ids = nodes.map((node) => node.id);
      await importFile(page, app.base, await pack(document));
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+0");
      await page.keyboard.press("n");
      await said(page, " of 500");
      const times: number[] = [];
      for (let step = 0; step < 21; step += 1) {
        await page.waitForTimeout(400);
        times.push(
          await canvasOf(page).evaluate(
            (view) =>
              new Promise<number>((resolve) => {
                const started = performance.now();
                const observer = new MutationObserver(() => {
                  observer.disconnect();
                  requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - started), 0));
                });
                observer.observe(view, { attributes: true, attributeFilter: ["data-camera"] });
                view.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
              }),
          ),
        );
      }
      const sorted = [...times].sort((a, b) => a - b);
      process.stdout.write(`V5-F08 next frame of 500, ${app.engine}: median ${sorted[10]!.toFixed(1)} ms, slowest ${sorted.at(-1)!.toFixed(1)} ms\n`);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows its controls at 1440, 1100 and 390 px in both languages and themes without clipping", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const [locale, archive, zoomTitle] of [
        ["en", ".lhproj archive file", "Zoom"],
        ["pl", "Plik archiwum .lhproj", "Powiększenie"],
      ]) {
        for (const theme of ["light", "dark"] as const) {
          const phone = width < 1000;
          const touch = phone && app.engine !== "firefox";
          const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
          const page = await context.newPage();
          const errors = errorsOf(page);
          try {
            await page.addInitScript((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
            await page.goto(`${app.base}/projects`);
            await page.getByLabel(archive).setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await screens(`view-${width}-${locale}-${theme}`) });
            await page.waitForURL(/\/p\/[^/]+\/design\//);
            await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
            await page.locator(".lh-canvas-zoom").click();
            const menu = page.getByRole("dialog", { name: zoomTitle });
            await menu.waitFor();
            const rects = await page.locator(".lh-zoom-menu :is(input, button), .lh-canvas-zoom, .lh-tool-pill button:visible").evaluateAll((elements) =>
              elements.map((element) => {
                const rect = element.getBoundingClientRect();
                return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height, cut: element.scrollWidth > element.clientWidth + 1 };
              }),
            );
            for (const rect of rects) {
              if (rect.left < 0 || rect.right > width) problems.push(`${width} ${locale} ${theme}: ${rect.name} is off the screen (${rect.left} to ${rect.right})`);
              if (rect.bottom > (phone ? 780 : 900)) problems.push(`${width} ${locale} ${theme}: ${rect.name} ends under the screen`);
              if (rect.cut) problems.push(`${width} ${locale} ${theme}: ${rect.name} is cut`);
              if (touch && rect.height < 43.5) problems.push(`${width} ${locale} ${theme}: ${rect.name} is ${rect.height} px high`);
            }
            if (OUT) await page.screenshot({ path: path.join(OUT, `zoom-menu-${width}-${locale}-${theme}.png`) });
            expect(errors).toEqual([]);
          } catch (error) {
            throw await withScreen(page, error);
          } finally {
            await context.close();
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
