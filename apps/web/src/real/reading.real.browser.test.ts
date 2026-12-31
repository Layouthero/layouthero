/**
 * @vitest-environment node
 *
 * V5-W03, "What a screen reader hears" (E081, B172) in the built app: alt text, names and decorative pictures are
 * set in the inspector and the language of the project is chosen; both reach the downloaded web page, a private
 * layer's words do not, and only a chosen language changes the drawing. `LH_ENGINE` chooses the engine,
 * `LH_SHOTS=<folder>` keeps pictures at 1440, 1100 and 390 px, light and dark.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { sha256Hex, type Document, type Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { encodePng } from "../test/pngFixture.ts";
import { canvasOf, cutOffByNextPage, nodesOf, pack, projectIdOf, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { exportedPage } from "../test/textWalk.ts";

const SHOTS = process.env.LH_SHOTS;
const WIDTH = 480;
const HEIGHT = 640;
// Letters with a cedilla, which Romanian draws with a comma below: a chosen "ro" changes them.
const WORDS = "Aşa şi aţă";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const picture = (red: number): Uint8Array => {
  const size = 32;
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([red, 140, 200, 255], i);
  return encodePng(size, size, rgba);
};
const IMAGES = [picture(40), picture(220)];

/** One white frame: two pictures, a line of words, a button without words and a private picture. */
async function design(): Promise<Document> {
  const [photo, ornament] = await Promise.all(IMAGES.map((bytes) => sha256Hex(bytes)));
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const [frame, textModel] = [page.nodes[0]!, page.nodes[1]!];
  const paint = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
  const made: Node[] = [];
  const layer = (kind: Node["kind"], name: string, box: [number, number, number, number], extra: Partial<Node> = {}): Node => {
    const node = {
      ...structuredClone(kind === "text" ? textModel : frame),
      id: { value: name.toLowerCase() },
      kind,
      name,
      parent_id: frame.id,
      children: [],
      geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 },
      paint: kind === "text" ? paint(20, 20, 30) : paint(225, 220, 255),
      ...extra,
    } as Node;
    if (kind === "text") node.text = { characters: WORDS, font_id: "inter-regular-4.0", font_size: 28 };
    else delete (node as { text?: unknown }).text;
    frame.children.push(node.id);
    made.push(node);
    return node;
  };
  Object.assign(frame, { name: "Site", geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 }, paint: paint(255, 255, 255), children: [] });
  layer("image", "Photo", [24, 24, 200, 120], { asset_ref: photo!, paint: { kind: "none" } });
  layer("image", "Ornament", [248, 24, 120, 120], { asset_ref: ornament!, paint: { kind: "none" } });
  layer("text", "Words", [24, 176, 300, 44]);
  layer("frame", "Close", [24, 248, 48, 48], { element: { tag: "button" } });
  layer("image", "Secret", [24, 320, 120, 80], { asset_ref: photo!, paint: { kind: "none" }, semantic_role: "private" });
  page.nodes = [frame, ...made];
  page.ordered_root_ids = [frame.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

const recordOf = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)?.accessibility as Record<string, unknown> | undefined;
const stored = async (page: Page, id: string) => (await storedProject(page, id)).document as unknown as { manifest: { language?: string; pages: { language?: string }[] } };
const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");

async function readingPart(panel: Locator): Promise<Locator> {
  const part = panel.locator('details[data-section="reading"]');
  await part.waitFor();
  if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator(":scope > summary").click();
  return part;
}

/** Selects nothing with a press beside the page; the language is then in the inspector. */
async function nothingSelected(page: Page): Promise<Locator> {
  await canvasOf(page).click({ position: { x: 8, y: 80 } });
  const language = inspector(page).getByTestId("language-field");
  await language.waitFor();
  return language;
}

/** The drawing with nothing selected, without the bars over the canvas. */
const canvasPicture = async (page: Page) => {
  await nothingSelected(page);
  await page.mouse.move(0, 0);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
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

async function open(page: Page, file: Buffer): Promise<string> {
  await page.goto(`${app.base}/projects`);
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await canvasOf(page).waitFor();
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return projectIdOf(page);
}

describe("what a screen reader hears", () => {
  it("is set in the inspector with the language, and written into the web page", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await open(page, await pack(await design(), IMAGES));
      const note = page.getByTestId("storage-warning");
      if (await note.count()) await note.locator(".lh-storage-notice-close").click();
      const unchosen = await canvasPicture(page);

      // Nothing chosen yet: the guess is said to be one, and nothing of it is stored.
      const language = await nothingSelected(page);
      expect(await language.locator('[data-field="project-language"] option:checked').textContent()).toMatch(/^Guessed: /);
      expect((await stored(page, id)).manifest.language).toBeUndefined();

      // A picture: alt text, kept when the field is left by a press on the canvas.
      await select(page, "Photo");
      const alt = (await readingPart(inspector(page))).locator('[data-field="alt"]');
      await alt.fill("Mountains at dawn");
      await canvasOf(page).click({ position: { x: 8, y: 80 } });
      await storedWhen(page, id, (nodes) => recordOf(nodes, "Photo")?.alt === "Mountains at dawn", "the alt text is stored");

      // One step of undo takes it back.
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => recordOf(nodes, "Photo") === undefined, "undone");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await storedWhen(page, id, (nodes) => recordOf(nodes, "Photo")?.alt === "Mountains at dawn", "done again");

      await select(page, "Ornament");
      await (await readingPart(inspector(page))).locator('[data-field="decorative"]').check();
      await storedWhen(page, id, (nodes) => recordOf(nodes, "Ornament")?.decorative === true, "the ornament is decorative");

      // A button without words: its name, by keyboard.
      await select(page, "Close");
      const name = (await readingPart(inspector(page))).locator('[data-field="label"]');
      await name.fill("Close the window");
      await name.press("Enter");
      await storedWhen(page, id, (nodes) => recordOf(nodes, "Close")?.label === "Close the window", "the button has a name");

      // A private layer says so, and keeps its words.
      await select(page, "Secret");
      const secret = await readingPart(inspector(page));
      expect(await secret.locator("[data-reading-private]").textContent()).toContain("This layer is private");
      await secret.locator('[data-field="alt"]').fill("Our unreleased product");
      await secret.locator('[data-field="alt"]').press("Enter");
      await storedWhen(page, id, (nodes) => recordOf(nodes, "Secret")?.alt === "Our unreleased product", "kept in the project");

      // Alt text draws nothing: the same pixels as before any of it.
      await expect.poll(async () => (await canvasPicture(page)).equals(unchosen), { timeout: 15_000 }).toBe(true);

      // A chosen language reaches the shaper: the letters change.
      await (await nothingSelected(page)).locator('[data-field="project-language"]').selectOption("ro");
      await expect.poll(async () => (await stored(page, id)).manifest.language).toBe("ro");
      await expect.poll(async () => (await canvasPicture(page)).equals(unchosen), { timeout: 15_000 }).toBe(false);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `language-1440-light-${app.engine}.png`) });
      expect((await page.getByTestId("canvas-notes").allTextContents()).join(" ")).not.toMatch(/UNSUPPORTED_FIELD|do not change the drawing/);

      // The field that edits a text takes the same language.
      await select(page, "Words");
      await canvasOf(page).focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => page.locator("[data-inline-editor]").getAttribute("lang")).toBe("ro");
      await page.keyboard.press("Escape");

      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      expect((await stored(page, id)).manifest.language).toBe("ro");

      await exportedPage(app, page, id, { width: WIDTH, height: HEIGHT }, async (site, html) => {
        expect(await site.locator("html").getAttribute("lang")).toBe("ro");
        expect(await site.getByRole("img", { name: "Mountains at dawn" }).count()).toBe(1);
        expect(await site.getByRole("button", { name: "Close the window" }).count()).toBe(1);
        expect(await site.locator('[aria-hidden="true"]').count()).toBeGreaterThan(0);
        expect(html).not.toContain("unreleased");
      });
      await page.getByTestId("export-area-semantics-note").waitFor({ state: "attached" });
      expect(errors.filter((error) => !cutOffByNextPage(app.engine, app.base, error))).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("fits at 1440, 1100 and 390 px, light and dark, with controls for a finger on the phone", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    const file = await pack(await design(), IMAGES);
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const errors = watch(page);
        const where = `${width} ${theme}`;
        try {
          const id = await open(page, file);
          const measure = async (part: Locator, what: string) => {
            const rects = await part.locator(":is(summary, input, button, select, textarea)").evaluateAll((elements) =>
              elements.map((element) => {
                const box = (element.closest("label.lh-element-check") ?? element).getBoundingClientRect();
                return { name: element.getAttribute("data-field") ?? element.textContent ?? "", left: box.left, right: box.right, height: box.height };
              }),
            );
            expect(rects.length, what).toBeGreaterThan(0);
            for (const rect of rects) {
              if (rect.height === 0) continue;
              if (rect.left < 0 || rect.right > width + 0.5) problems.push(`${where} ${what}: ${rect.name} is off the screen`);
              if (touch && rect.height < 43.5) problems.push(`${where} ${what}: ${rect.name} is ${rect.height} px high`);
            }
          };
          const keep = async (name: string) => {
            if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${width}-${theme}-${app.engine}.png`) });
          };
          // On a phone the settings are a sheet of their own.
          const panel = async () => {
            if (!phone) return inspector(page);
            await page.locator(".lh-design-panel-controls button").nth(2).click();
            return page.getByRole("dialog");
          };

          // Nothing is selected on arrival: the language.
          const first = await panel();
          const language = first.getByTestId("language-field");
          await language.scrollIntoViewIfNeeded();
          await measure(language, "language");
          await keep("language-fields");
          await language.locator('[data-field="project-language"]').selectOption("pl");
          await expect.poll(async () => (await stored(page, id)).manifest.language).toBe("pl");
          if (phone) await page.keyboard.press("Escape");

          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "Photo");
          if (phone) await page.keyboard.press("Escape");
          const part = await readingPart(await panel());
          await part.locator('[data-field="alt"]').fill("Góry o świcie nad doliną pełną mgły");
          await part.locator('[data-field="alt"]').press("Enter");
          await storedWhen(page, id, (nodes) => recordOf(nodes, "Photo") !== undefined, "stored");
          await part.scrollIntoViewIfNeeded();
          await measure(part, "picture");
          await keep("reading");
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
