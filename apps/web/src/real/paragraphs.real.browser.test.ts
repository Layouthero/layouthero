/**
 * @vitest-environment node
 *
 * V5-F03, part 1: paragraphs of a text layer in the built app. The fields are set in the inspector, a line is
 * broken on the canvas, and the editor, Play and the exported page put the text at the same place. The judge is
 * the stored document, the picture of Play and the page the export wrote. `V5F03_WRITE=1` keeps the pictures.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Document, Node } from "@layouthero/core";
import { readZip } from "../export/zip.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { cutOffByNextPage, downloadOf, importFile, nodesOf, pack, pointAt, select, startRealApp, storedWhen, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

const OUT = process.env.V5F03_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F03") : null;
const WIDTH = 480;
const HEIGHT = 440;
const STORY = "Pierwszy akapit opowiada o tym, jak układ strony prowadzi oko czytelnika od nagłówka do szczegółów.\nDrugi akapit jest krótszy i kończy się wcześniej.\nTrzeci.";
const ARABIC = "هذا نص عربي طويل يجب أن يلتف على عدة أسطر ويبقى متصلا دائما في كل سطر من الأسطر";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** One white frame: a text of three paragraphs, an Arabic text, and a text that ends with a line feed. */
function design(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const [frame, first, second] = [page.nodes.find((node) => node.kind === "frame")!, ...page.nodes.filter((node) => node.kind === "text")] as Node[];
  const dark = { kind: "solid" as const, r: 20, g: 20, b: 30, a: 255 };
  Object.assign(frame!, { geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, layout: { kind: "none" } });
  const text = (node: Node, name: string, y: number, height: number, fields: object) =>
    Object.assign(node, {
      name,
      paint: dark,
      geometry: { x: 20, y, width: 440, height, rotation: 0 },
      size_mode: ["fixed", "fixed"],
      semantic_role: null,
      text: { font_id: "inter-regular-4.0", font_size: 18, line_height: 26, ...fields },
    });
  text(first!, "Story", 16, 250, { characters: STORY });
  text(second!, "Arabic", 280, 90, { characters: ARABIC });
  const ends = structuredClone(first!);
  ends.id = { value: "v5f03-ends" };
  text(ends, "Ends", 380, 50, { characters: "Ala\n", paragraph_spacing: 4 });
  frame!.children = [first!.id, second!.id, ends.id];
  page.nodes = [frame!, first!, second!, ends];
  page.ordered_root_ids = [frame!.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

/** The picture Play shows of the only frame, by its own pixels, after the sharp one has arrived. */
async function playPicture(page: Page, id: string): Promise<Buffer> {
  await page.goto(`${app.base}/p/${id}/play`);
  const picture = page.getByTestId("play-frame-img").first();
  await picture.waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector<HTMLImageElement>('[data-testid="play-frame-img"]');
    return image?.complete === true && Math.abs(image.naturalWidth - image.getBoundingClientRect().width * devicePixelRatio) < 1;
  });
  const png = await picture.evaluate((element) => {
    const image = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(png.slice(png.indexOf(",") + 1), "base64");
}

/** Which pixels of a picture of the frame are ink. One read of the whole picture: WebKit is slow at one per pixel. */
async function inkOf(page: Page, png: Buffer): Promise<boolean[]> {
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return Array.from({ length: bytes.length / 4 }, (_, i) => bytes[i * 4]! + bytes[i * 4 + 1]! + bytes[i * 4 + 2]! < 450);
  }, png.toString("base64"));
}

/** The share of the ink of `a` that has no ink of `b` within one pixel, between two rows of the frame. */
async function unmatched(page: Page, a: Buffer, b: Buffer, rows: readonly [number, number]): Promise<number> {
  const [first, second] = [await inkOf(page, a), await inkOf(page, b)];
  let found = 0;
  let missing = 0;
  first.forEach((dot, i) => {
    if (!dot || i < rows[0] * WIDTH || i >= rows[1] * WIDTH) return;
    found += 1;
    const near = [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => second[i + dy * WIDTH + dx]));
    if (!near) missing += 1;
  });
  expect(found).toBeGreaterThan(100);
  return missing / found;
}

/** The boxes of words inside an element, in the px of the page. */
async function wordBoxes(page: Page, root: string, words: readonly string[]): Promise<{ x: number; y: number; width: number; height: number }[]> {
  return page.evaluate(
    ([selector, wanted]) => {
      const element = document.querySelector(selector as string)!;
      return (wanted as string[]).map((word) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(word);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + word.length);
          const { x, y, width, height } = range.getBoundingClientRect();
          return { x, y, width, height };
        }
        throw new Error(`no word ${word} in ${selector}`);
      });
    },
    [root, words] as const,
  );
}

/** Downloads the web bundle of the project and opens its page at a width. */
async function exportedPage<T>(page: Page, id: string, read: (site: Page, html: string) => Promise<T>, width = WIDTH): Promise<T> {
  await page.goto(`${app.base}/p/${id}/deliver`);
  await page.getByTestId("export-files").waitFor();
  const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-paragraphs-"));
  for (const entry of readZip(new Uint8Array(zip.bytes))) {
    fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
    fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
  }
  const viewer = await app.browser.newContext({ viewport: { width, height: HEIGHT } });
  try {
    const site = await viewer.newPage();
    const file = path.join(folder, fs.readdirSync(folder).find((name) => name.endsWith(".html"))!);
    await site.goto(pathToFileURL(file).href);
    await site.evaluate(() => document.fonts.ready);
    return await read(site, fs.readFileSync(file, "utf8"));
  } finally {
    await viewer.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const textOf = (nodes: StoredNode[], name: string) => (nodes.find((node) => node.name === name)?.text ?? {}) as Record<string, unknown>;
const editorOf = (page: Page) => page.locator(".lh-canvas-inline-textarea");
const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");
const designUrl = async (page: Page, id: string) => {
  await page.goto(`${app.base}/p/${id}/design/page-1`);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
};
async function openEditor(page: Page, name: string): Promise<void> {
  await select(page, name);
  await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
  await page.keyboard.press("Enter");
  await editorOf(page).waitFor();
}
async function openParagraph(page: Page): Promise<void> {
  const part = page.locator("[data-text-paragraph-more]");
  if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator("summary").click();
}
async function fill(page: Page, label: string, value: string): Promise<void> {
  await inspector(page).getByLabel(label, { exact: true }).fill(value);
  await inspector(page).getByLabel(label, { exact: true }).press("Enter");
}

describe("paragraphs of a text", () => {
  it("are set in the inspector, take a forced line and look the same in the editor, in Play and in the export", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      await select(page, "Story");
      await inspector(page).getByRole("radio", { name: "Justify" }).click();
      await openParagraph(page);
      await inspector(page).getByRole("radio", { name: "Middle" }).click();
      await fill(page, "Paragraph spacing", "12");
      await fill(page, "First line indent", "24");
      await inspector(page).getByLabel("Trim to cap height").check();
      const set = { justify: true, vertical_align: "middle", paragraph_spacing: 12, paragraph_indent: 24, trim: "cap" };
      await storedWhen(page, id, (nodes) => Object.entries(set).every(([key, value]) => textOf(nodes, "Story")[key] === value), "the fields are stored");

      // Shift+Enter breaks a line of the last paragraph without starting a new one.
      await openEditor(page, "Story");
      for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("End");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("Czwarta linia.");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Story").characters === `${STORY}\u2028Czwarta linia.`, "the forced line is stored");
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Story").characters === STORY, "undone");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await storedWhen(page, id, (nodes) => String(textOf(nodes, "Story").characters).endsWith("Czwarta linia."), "redone");

      // One value for two layers at once, and one undo.
      await select(page, "Story", "Arabic");
      await openParagraph(page);
      await fill(page, "Paragraph spacing", "14");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Story").paragraph_spacing === 14 && textOf(nodes, "Arabic").paragraph_spacing === 14, "both take it");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Story").paragraph_spacing === 12 && textOf(nodes, "Arabic").paragraph_spacing === undefined, "one undo");
      await select(page, "Arabic");
      await inspector(page).getByRole("radio", { name: "Justify" }).click();
      await storedWhen(page, id, (nodes) => textOf(nodes, "Arabic").justify === true, "the Arabic text is justified");

      // Where the editor writes words, in the px of the document.
      const words = ["Pierwszy", "czytelnika", "Drugi", "wcześniej.", "Trzeci.", "Czwarta", "linia."];
      await openEditor(page, "Story");
      await page.evaluate(() => document.fonts.ready);
      const written = await wordBoxes(page, ".lh-canvas-inline-textarea", words);
      const [originX, originY] = await pointAt(page, 0, 0);
      const zoom = Number((await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').getAttribute("data-camera"))!.split(",")[2]);
      if (OUT) await page.screenshot({ path: path.join(OUT, "part1-editor-1440.png") });
      await page.keyboard.press("Escape");

      const picture = await playPicture(page, id);
      if (OUT) fs.writeFileSync(path.join(OUT, "part1-play.png"), picture);

      await exportedPage(page, id, async (site, html) => {
        // One element per paragraph, the forced line inside the third, and an empty last paragraph of the third text.
        expect(await site.locator("p").count()).toBe(3 + 1 + 2);
        expect((await site.locator("p").nth(2).innerHTML()).replace(/ class="[^"]*"| dir="auto"/g, "")).toBe("<span>Trzeci.<br>Czwarta linia.</span>");
        expect((await site.locator("p").last().innerHTML())).toBe("<br>");
        expect(html).toContain("text-align: justify;");
        const inPage = await wordBoxes(site, "body", words);
        const frame = (await site.locator(".lh-document > *").first().boundingBox())!;
        words.forEach((word, index) => {
          const editor = written[index]!;
          const exported = inPage[index]!;
          expect(Math.abs((editor.x - originX) / zoom - (exported.x - frame.x)), `${word}: x`).toBeLessThan(2.5);
          expect(Math.abs((editor.y + editor.height / 2 - originY) / zoom - (exported.y + exported.height / 2 - frame.y)), `${word}: y`).toBeLessThan(3);
        });
        // Justified text: the last line of a paragraph and the line before a forced break keep their own width.
        // The box of the layer runs from 20 to 460 px of the frame; a stretched line would end at 460.
        const ends = (boxes: { x: number; width: number }[], origin: number, scale: number) =>
          ["wcześniej.", "Trzeci.", "linia."].map((word) => {
            const box = boxes[words.indexOf(word)]!;
            return (box.x + box.width - origin) / scale;
          });
        for (const [where, [paragraph, broken, last]] of [["editor", ends(written, originX, zoom)], ["page", ends(inPage, frame.x, 1)]] as const) {
          expect(paragraph, `${where}: the last line of the second paragraph`).toBeLessThan(458);
          expect(broken, `${where}: the line before the forced break`).toBeLessThan(120);
          expect(last, `${where}: the last line`).toBeLessThan(180);
        }
        const exported = await site.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
        if (OUT) fs.writeFileSync(path.join(OUT, "part1-export-html.png"), exported);
        for (const [name, rows] of [["Story", [0, 272]], ["Arabic", [276, 376]], ["Ends", [378, HEIGHT]]] as const) {
          expect(await unmatched(page, picture, exported, rows), `${name}: ink of Play missing in the page`).toBeLessThan(0.08);
          expect(await unmatched(page, exported, picture, rows), `${name}: ink of the page missing in Play`).toBeLessThan(0.08);
        }
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("show their fields at 1440, 1100 and 390 px, light and dark, without a control off the screen", { timeout: 400_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(phone && app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        try {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(design()) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "Story");
          if (phone) {
            await page.keyboard.press("Escape");
            await page.locator(".lh-design-panel-controls button").nth(2).click();
          }
          const panel = phone ? page.getByRole("dialog") : inspector(page);
          const part = panel.locator("[data-text-paragraph-more]");
          await part.locator("summary").click();
          await part.getByLabel("Trim to cap height").scrollIntoViewIfNeeded();
          const rects = await panel.locator("[data-text-paragraph-more] :is(summary, input, button), [role=radiogroup] [role=radio]").evaluateAll((elements) =>
            elements.map((element) => {
              const box = (element.closest("label") ?? element).getBoundingClientRect();
              return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: box.left, right: box.right, height: box.height };
            }),
          );
          for (const rect of rects) {
            if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme}: ${rect.name} is off the screen`);
            if (phone && app.engine !== "firefox" && rect.height > 0 && rect.height < 43.5) problems.push(`${width} ${theme}: ${rect.name} is ${rect.height} px high`);
          }
          if (OUT) await page.screenshot({ path: path.join(OUT, `part1-inspector-${width}-${theme}.png`) });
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
