/**
 * @vitest-environment node
 *
 * V5-W03, "Tags and headings" (B178, E080) in the built app: tags and roles are set in the inspector, seen in the
 * layer list and the page outline, and written into the downloaded web page. The canvas draws the page as before.
 * `LH_ENGINE` chooses the engine, `LH_SHOTS=<folder>` keeps pictures at 1440, 1100 and 390 px, light and dark.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import type { Document, Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { canvasOf, cutOffByNextPage, nodesOf, pack, projectIdOf, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { exportedPage } from "../test/textWalk.ts";

const SHOTS = process.env.LH_SHOTS;
const WIDTH = 480;
const HEIGHT = 640;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** One white frame: a title, a menu of two words, a list of two steps, a line and a form with its button. */
function design(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const [frame, textModel] = [page.nodes[0]!, page.nodes[1]!];
  const paint = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
  const made: Node[] = [];
  const layer = (kind: Node["kind"], name: string, box: [number, number, number, number], parent: Node, extra: Partial<Node> = {}): Node => {
    const node = {
      ...structuredClone(kind === "text" ? textModel : frame),
      id: { value: name.toLowerCase().replaceAll(" ", "-") },
      kind,
      name,
      parent_id: parent.id,
      children: [],
      geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 },
      paint: kind === "text" ? paint(20, 20, 30) : paint(238, 240, 246),
      ...extra,
    } as Node;
    if (kind === "text") node.text = { characters: name, font_id: "inter-regular-4.0", font_size: 16 };
    else delete (node as { text?: unknown }).text;
    parent.children.push(node.id);
    made.push(node);
    return node;
  };
  Object.assign(frame, { name: "Site", geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 }, paint: paint(255, 255, 255), children: [] });
  layer("text", "Welcome", [24, 24, 300, 32], frame);
  const menu = layer("frame", "Menu", [24, 72, 432, 48], frame);
  layer("text", "Home", [12, 12, 80, 24], menu);
  layer("text", "About", [104, 12, 80, 24], menu);
  const steps = layer("frame", "Steps", [24, 140, 432, 96], frame);
  layer("text", "Wash", [12, 12, 200, 24], steps);
  layer("text", "Peel", [12, 52, 200, 24], steps);
  layer("rect", "Line", [24, 256, 432, 4], frame, { paint: paint(90, 60, 220) });
  const signup = layer("frame", "Signup", [24, 280, 432, 120], frame);
  const send = layer("frame", "Send", [12, 40, 120, 44], signup, { paint: paint(225, 220, 255) });
  layer("text", "Join", [16, 10, 80, 24], send);
  page.nodes = [frame, ...made];
  page.ordered_root_ids = [frame.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

const elementOf = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)?.element as Record<string, unknown> | undefined;
const stored = async (page: Page, id: string) => nodesOf((await storedProject(page, id)).document);
const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");
const row = (page: Page, name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) });
const mark = (page: Page, name: string) => row(page, name).locator(".lh-element-mark");

async function elementPart(panel: Locator): Promise<Locator> {
  const part = panel.locator('details[data-section="element"]');
  await part.waitFor();
  if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator(":scope > summary").click();
  return part;
}

/** Selects the layer and gives it the tag in the inspector. */
async function tag(page: Page, id: string, name: string, value: string): Promise<void> {
  await select(page, name);
  await (await elementPart(inspector(page))).locator("[data-element-tag]").selectOption(value);
  await storedWhen(page, id, (nodes) => elementOf(nodes, name)?.tag === value, `${name} is ${value}`);
}

/** The drawing with nothing selected (a press beside the page), without the bars over the canvas. */
const canvasPicture = async (page: Page) => {
  await canvasOf(page).click({ position: { x: 8, y: 80 } });
  await page.mouse.move(0, 0);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  // Two frames, so that what was asked for is on the screen.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const box = (await canvasOf(page).boundingBox())!;
  return page.screenshot({ clip: { x: box.x, y: box.y + 55, width: box.width, height: box.height - 135 } });
};

function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
  page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
  return errors;
}

describe("tags and roles of layers", () => {
  it("are set in the inspector, listed in the page outline and written into the web page", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = watch(page);
    try {
      await page.goto(`${app.base}/projects`);
      await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(design()) });
      await page.waitForURL(/\/p\/[^/]+\/design\//);
      await canvasOf(page).waitFor();
      const id = projectIdOf(page);
      await row(page, "Welcome").waitFor();
      // The note about storage closes by itself after a while and the canvas grows: closed now, both pictures
      // are of the same canvas.
      const note = page.getByTestId("storage-warning");
      if (await note.count()) await note.locator(".lh-storage-notice-close").click();
      const before = await canvasPicture(page);

      // Automatic is shown with what it gives, before anything is chosen.
      await select(page, "Welcome");
      const part = inspector(page).locator('details[data-section="element"]');
      expect(await part.evaluate((element: HTMLDetailsElement) => element.open)).toBe(false);
      expect(await part.locator(".lh-inspector-note").count()).toBe(0);
      expect(await part.locator("[data-element-tag] option:checked").textContent()).toBe("Automatic: Paragraph");

      await tag(page, id, "Welcome", "h1");
      await tag(page, id, "Menu", "nav");
      await tag(page, id, "Steps", "ul");
      await select(page, "Wash");
      expect(await inspector(page).locator('details[data-section="element"] [data-element-tag] option:checked').textContent()).toBe("Automatic: List item");
      await select(page, "Line");
      await (await elementPart(inspector(page))).locator("[data-element-role]").selectOption("img");
      await storedWhen(page, id, (nodes) => elementOf(nodes, "Line")?.role === "img", "the line is a picture");
      await tag(page, id, "Signup", "form");
      await tag(page, id, "Send", "button");
      await inspector(page).locator("[data-element-submit]").check();
      await storedWhen(page, id, (nodes) => elementOf(nodes, "Send")?.submit === true, "the button sends its form");

      expect(await mark(page, "Welcome").textContent()).toBe("H1");
      expect(await mark(page, "Menu").textContent()).toBe("nav");

      // The canvas draws the page as it did: the same pixels with nothing selected.
      await expect.poll(async () => (await canvasPicture(page)).equals(before), { timeout: 15_000 }).toBe(true);
      expect((await page.getByTestId("canvas-notes").allTextContents()).join(" ")).not.toMatch(/UNSUPPORTED_FIELD|do not change the drawing/);

      // The outline: headings and landmarks in the order of the page; choosing one selects the layer.
      const outline = page.getByTestId("page-outline").locator("visible=true");
      await outline.locator(":scope > summary").click();
      const entries = outline.locator("[data-outline-layer]");
      await expect.poll(() => entries.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")))).toEqual(["Heading 1: Welcome", "Navigation: Menu", "Form: Signup"]);
      await entries.nth(1).click();
      expect(await row(page, "Menu").getAttribute("aria-selected")).toBe("true");
      expect(await inspector(page).locator("[data-element-tag]").inputValue()).toBe("nav");

      // A level changed there is one step of undo.
      const level = outline.locator("select[data-outline-level]");
      await level.selectOption("2");
      await storedWhen(page, id, (nodes) => elementOf(nodes, "Welcome")?.tag === "h2", "a second level heading");
      expect(await mark(page, "Welcome").textContent()).toBe("H2");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => elementOf(nodes, "Welcome")?.tag === "h1", "undone");

      // By keyboard: from the summary of the outline to an entry, which Enter chooses, and on to its level.
      await outline.locator(":scope > summary").focus();
      // Safari on macOS goes to buttons with Option+Tab only, unless the system is set otherwise.
      const tab = app.engine === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
      await page.keyboard.press(tab);
      await page.keyboard.press("Enter");
      expect(await row(page, "Welcome").getAttribute("aria-selected")).toBe("true");
      await page.keyboard.press(tab);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("data-outline-level"))).toBe("welcome");
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `outline-1440-light-${app.engine}.png`) });

      await page.reload();
      await row(page, "Welcome").waitFor();
      // The engine has to have arrived before the next page: Firefox reports a cut off load as an error.
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      expect(await mark(page, "Welcome").textContent()).toBe("H1");
      expect(elementOf(await stored(page, id), "Send")).toEqual({ tag: "button", submit: true });

      await exportedPage(app, page, id, { width: WIDTH, height: HEIGHT }, async (site) => {
        expect(await site.locator("h1").allTextContents()).toEqual(["Welcome"]);
        expect(await site.locator("nav").count()).toBe(1);
        expect(await site.locator("ul > li").allTextContents()).toEqual(["Wash", "Peel"]);
        expect(await site.locator('[role="img"]').count()).toBe(1);
        expect(await site.locator("form button[type=submit]").textContent()).toBe("Join");
        // What the outline said is what a screen reader meets.
        expect(await site.getByRole("heading", { level: 1, name: "Welcome" }).count()).toBe(1);
        expect(await site.getByRole("navigation").count()).toBe(1);
        expect(await site.getByRole("list").getByRole("listitem").count()).toBe(2);
      });
      expect(errors.filter((error) => !cutOffByNextPage(app.engine, app.base, error))).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("fit at 1440, 1100 and 390 px, light and dark, with a control for a finger on the phone", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    const ready = design();
    const named = (name: string, element: object) => Object.assign(ready.manifest.pages[0]!.nodes.find((node) => node.name === name)!, { element });
    named("Welcome", { tag: "h1" });
    named("Menu", { tag: "nav" });
    named("Steps", { tag: "ul" });
    named("Send", { tag: "button", submit: true });
    const file = await pack(ready);
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const errors = watch(page);
        const where = `${width} ${theme}`;
        try {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          const id = projectIdOf(page);
          const measure = async (part: Locator, what: string) => {
            const rects = await part.locator(":is(summary, input, button, select)").evaluateAll((elements) =>
              elements.map((element) => {
                const box = (element.closest("label.lh-element-check") ?? element).getBoundingClientRect();
                return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: box.left, right: box.right, height: box.height };
              }),
            );
            expect(rects.length, what).toBeGreaterThan(1);
            for (const rect of rects) {
              if (rect.height === 0) continue;
              if (rect.left < 0 || rect.right > width + 0.5) problems.push(`${where} ${what}: ${rect.name} is off the screen`);
              if (touch && rect.height < 43.5) problems.push(`${where} ${what}: ${rect.name} is ${rect.height} px high`);
            }
          };
          const keep = async (name: string) => {
            if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${width}-${theme}-${app.engine}.png`) });
          };

          // On a phone the layers and the settings are sheets that open one at a time.
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          const outline = page.getByTestId("page-outline").locator("visible=true");
          await outline.locator(":scope > summary").click();
          await outline.locator("[data-outline-layer]").nth(1).waitFor();
          await outline.scrollIntoViewIfNeeded();
          await measure(outline, "outline");
          // The filter of the layers below paints this far above itself: it once covered the last row of the outline.
          const room = await outline.evaluate((root) => {
            const last = [...root.querySelectorAll("[data-outline-layer]")].at(-1)!.closest("li")!;
            const filter = root.parentElement!.querySelector(".lh-layer-filter")!;
            const spread = Number(/(\d+(?:\.\d+)?)px$/.exec(getComputedStyle(filter).boxShadow)?.[1] ?? 0);
            return filter.getBoundingClientRect().top - spread - last.getBoundingClientRect().bottom;
          });
          expect(room, `${where}: room under the outline`).toBeGreaterThan(-0.5);
          await keep("outline");
          await select(page, "Send");
          if (phone) {
            await page.keyboard.press("Escape");
            await page.locator(".lh-design-panel-controls button").nth(2).click();
          }
          const panel = phone ? page.getByRole("dialog") : page.locator(".lh-inspector");
          const part = await elementPart(panel);
          await part.scrollIntoViewIfNeeded();
          await measure(part, "element of a button");
          await keep("element");
          await part.locator("[data-element-submit]").uncheck();
          await storedWhen(page, id, (nodes) => elementOf(nodes, "Send")?.submit === undefined, "the button sends nothing");
          expect(errors.filter((error) => !cutOffByNextPage(app.engine, app.base, error)), where).toEqual([]);
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

/** A frame of sixty lines, every fourth a heading: the outline and the list of layers are both longer than the panel. */
function longDesign(): Document {
  const document = design();
  const page = document.manifest.pages[0]!;
  const frame = page.nodes[0]!;
  const textModel = page.nodes.find((node) => node.name === "Welcome")!;
  const made: Node[] = Array.from({ length: 60 }, (_, index) => {
    const name = index % 4 === 0 ? `Chapter ${index / 4 + 1} of the long story of how the vegetables are washed` : `Line ${index}`;
    return { ...structuredClone(textModel), id: { value: `line-${index}` }, name, parent_id: frame.id, geometry: { x: 24, y: 8 + index * 10, width: 300, height: 10, rotation: 0 }, text: { characters: name, font_id: "inter-regular-4.0", font_size: 8 }, ...(index % 4 === 0 ? { element: { tag: "h2" as const } } : {}) } as Node;
  });
  frame.children = made.map((node) => node.id);
  page.nodes = [frame, ...made];
  return document;
}

describe("a long page outline", () => {
  it("stays where it is while a layer is chosen in it: only the layer list scrolls", { timeout: 600_000 }, async () => {
    const file = await pack(longDesign());
    for (const [width, height] of [[1440, 900], [1280, 720], [390, 780]] as const) {
      const phone = width < 1000;
      const where = `${width}x${height}`;
      const context = await app.context({ viewport: { width, height }, ...(phone && app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      const errors = watch(page);
      try {
        await page.goto(`${app.base}/projects`);
        await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        await page.locator(`[data-scene-revision]:not([data-scene-revision="none"])`).first().waitFor();
        if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
        const outline = page.getByTestId("page-outline").locator("visible=true");
        const summary = outline.locator(":scope > summary");
        await summary.click();
        const entries = outline.locator("[data-outline-layer]");
        await expect.poll(() => entries.count()).toBe(15);
        const list = outline.locator("ul");
        const place = async () => Math.round((await summary.boundingBox())!.y);
        const before = await place();
        for (const index of [0, 14, 7]) {
          const entry = entries.nth(index);
          await entry.scrollIntoViewIfNeeded();
          const at = (await entry.boundingBox())!;
          const id = (await entry.getAttribute("data-outline-layer"))!;
          await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
          await expect.poll(() => entry.getAttribute("aria-current")).toBe("true");
          const chosen = page.locator(`[role="treeitem"][aria-selected="true"]`).locator("visible=true");
          await chosen.waitFor();
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          expect(await place(), `${where}: the outline after entry ${index}`).toBe(before);
          // The same place is the same entry: a second press chooses it again and hides nothing.
          expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("[data-outline-layer]")?.getAttribute("data-outline-layer"), [at.x + at.width / 2, at.y + at.height / 2])).toBe(id);
          // And the chosen layer is in sight in the list below.
          const room = await chosen.evaluate((row) => {
            const box = row.closest(".lh-layer-tree-wrap")!.getBoundingClientRect();
            const line = row.getBoundingClientRect();
            // The half screen of a phone does not hold the pages, the outline and the list at once: there the row is in
            // sight within the list, and the sheet is scrolled by hand.
            return Math.min(line.top - box.top, box.bottom - line.bottom);
          });
          expect(room, `${where}: the chosen layer is in sight after entry ${index}`).toBeGreaterThan(-1);
          if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `outline-long-${width}-${index}-${app.engine}.png`) });
        }

        // The list is high enough to choose in, a title shows more than its first words, and rows are whole.
        const shown = await list.evaluate((element) => ({ high: element.clientHeight, all: element.scrollHeight, shadow: getComputedStyle(element).backgroundImage }));
        expect(shown.all, `${where}: the list scrolls`).toBeGreaterThan(shown.high);
        expect(shown.high, `${where}: height of the list`).toBeGreaterThanOrEqual(phone ? 100 : height > 800 ? 240 : 180);
        expect(shown.shadow, `${where}: a sign that there is more`).toContain("gradient");
        const title = await entries.first().locator(".lh-outline-title").evaluate((element) => ({ lines: element.clientHeight / parseFloat(getComputedStyle(element).lineHeight), hint: element.closest("button")!.title }));
        expect(title.lines, `${where}: lines of a long title`).toBeGreaterThan(1.5);
        expect(title.hint).toContain("vegetables are washed");

        // The list draws a part of its rows: scrolled to its end, the last rows are there.
        const wrap = page.locator(".lh-layer-tree-wrap").locator("visible=true");
        // Scrolled again and again, as by a wheel: one jump of WebKit may stop on the way while rows are swapped.
        await expect.poll(async () => {
          // On a phone the sheet is scrolled to the list first: rows that nobody sees are not drawn.
          await wrap.evaluate((element) => { element.scrollIntoView({ block: "end" }); element.scrollTop = element.scrollHeight; });
          return page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Chapter 1 / }).count();
        }).toBe(1);

        // Closed again, the panel scrolls as one and the filter stays at its top.
        await summary.click();
        const scroller = page.locator(phone ? ".lh-drawer-content" : ".lh-design-panel-scroll:has(.lh-outline)").locator("visible=true");
        await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
        await expect.poll(async () => Math.round((await page.locator(".lh-layer-filter").locator("visible=true").boundingBox())!.y - (await scroller.boundingBox())!.y)).toBeLessThan(20);
        expect(errors.filter((error) => !cutOffByNextPage(app.engine, app.base, error))).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });
});
