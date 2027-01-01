/**
 * @vitest-environment node
 *
 * V5-F02: part of a text gets its own style and a link in the built app, and the editor, Play and the exported
 * page show the same. The judge is the stored document, the picture of Play and the page the export wrote.
 * `V5F02_WRITE=1` keeps the pictures as evidence.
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
import { coloursOf, cutOffByNextPage, downloadOf, importFile, nodesOf, pack, pointAt, select, startRealApp, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.V5F02_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F02") : null;
const LINK = "https://example.com/terms";
const WIDTH = 480;
const HEIGHT = 200;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** One white frame with a Polish sentence, and an Arabic one that already has two styles. */
function design(terms?: unknown): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const [frame, first, second] = [page.nodes.find((node) => node.kind === "frame")!, ...page.nodes.filter((node) => node.kind === "text")] as Node[];
  const dark = { kind: "solid" as const, r: 20, g: 20, b: 30, a: 255 };
  Object.assign(frame!, { geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, layout: { kind: "none" } });
  const text = (node: Node, name: string, y: number, height: number, characters: string, runs?: unknown) =>
    Object.assign(node, {
      name,
      paint: dark,
      geometry: { x: 20, y, width: 440, height, rotation: 0 },
      size_mode: ["fixed", "fixed"],
      semantic_role: null,
      text: { characters, font_id: "inter-regular-4.0", font_size: 24, ...(runs ? { runs } : {}) },
    });
  text(first!, "Terms", 24, 80, "Zażółć: przeczytaj regulamin i zamów", terms);
  text(second!, "Arabic", 120, 56, "بيت كبير جديد", [
    { start: 4, end: 8, color: { r: 190, g: 30, b: 45, a: 255 }, underline: true },
    { start: 9, end: 13, font_size: 32 },
  ]);
  frame!.children = [first!.id, second!.id];
  page.nodes = [frame!, first!, second!];
  page.ordered_root_ids = [frame!.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

/** Three lines for the second walk: Polish without styles, Arabic with two, and one with emoji and one bold word. */
function second(): Document {
  const document = design();
  const page = document.manifest.pages[0]!;
  const [frame, first, arabic] = page.nodes as [Node, Node, Node];
  const place = (node: Node, name: string, y: number, height: number, characters: string, runs?: unknown) =>
    Object.assign(node, {
      name,
      geometry: { x: 20, y, width: 440, height, rotation: 0 },
      text: { characters, font_id: "inter-regular-4.0", font_size: 24, ...(runs ? { runs } : {}) },
    });
  place(first, "Polish", 16, 48, "Zażółć gęślą jaźń");
  place(arabic, "Arabic", 76, 56, "بيت كبير جديد", arabic.text!.runs);
  const emoji = structuredClone(first);
  emoji.id = { value: "v5f02-emoji" };
  place(emoji, "Emoji", 144, 44, "Gotowe 🎉 na start 👩‍👩‍👧", [{ start: 0, end: 6, font_weight: 700 }]);
  frame.children = [first.id, arabic.id, emoji.id];
  page.nodes = [frame, first, arabic, emoji];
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

/** The share of the ink of `a` that has no ink of `b` within one pixel; `rows`: only between these rows of the frame. */
async function unmatched(page: Page, a: Buffer, b: Buffer, rows: readonly [number, number] = [0, HEIGHT], least = 500): Promise<number> {
  const every = Array.from({ length: WIDTH * HEIGHT }, (_, i): [number, number] => [i % WIDTH, Math.floor(i / WIDTH)]);
  const ink = async (picture: Buffer) => (await coloursOf(page, picture, every)).map(([r, g, blue]) => r! + g! + blue! < 450);
  const [first, second] = [await ink(a), await ink(b)];
  let found = 0;
  let missing = 0;
  first.forEach((dot, i) => {
    if (!dot || i < rows[0] * WIDTH || i >= rows[1] * WIDTH) return;
    found += 1;
    const near = [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => second[i + dy * WIDTH + dx]));
    if (!near) missing += 1;
  });
  expect(found).toBeGreaterThan(least);
  return missing / found;
}

/** The place of an element in the px of the frame, whose own box is `frame`. */
async function placeIn(page: Page, selector: string, frame: string): Promise<{ x: number; y: number; width: number; height: number }> {
  return page.evaluate(
    ([element, box, size]) => {
      const inner = document.querySelector(element as string)!.getBoundingClientRect();
      const outer = document.querySelector(box as string)!.getBoundingClientRect();
      const scale = (size as number) / outer.width;
      return { x: (inner.x - outer.x) * scale, y: (inner.y - outer.y) * scale, width: inner.width * scale, height: inner.height * scale };
    },
    [selector, frame, WIDTH] as const,
  );
}

const editorOf = (page: Page) => page.locator(".lh-canvas-inline-textarea");
const bar = (page: Page) => page.getByRole("toolbar", { name: "Style of the selected text" });
/**
 * The focus back in the text, as a click or Tab gives it. Not `locator.focus()`: that blurs the field of the bar
 * first, which is leaving the editor.
 */
const focusText = (page: Page) => editorOf(page).evaluate((element: HTMLElement) => element.focus());
const press = async (page: Page, key: string, times: number) => {
  for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
};

/**
 * The plain paste of the keyboard, of `copied`. A headless browser has no editing command behind its chord:
 * Chromium is given the command with the keys and Firefox has one. WebKit has none, so the same letters are typed
 * there, and the plain paste is not walked in that engine.
 */
async function pastePlain(page: Page, copied: string): Promise<void> {
  if (app.engine === "webkit") return page.keyboard.type(copied);
  if (app.engine !== "chromium") return page.keyboard.press("ControlOrMeta+Shift+v");
  const cdp = await page.context().newCDPSession(page);
  const key = { modifiers: (process.platform === "darwin" ? 4 : 2) | 8, key: "V", code: "KeyV", windowsVirtualKeyCode: 86 };
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, commands: ["Paste"] });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  await cdp.detach();
}

/** Selects characters of a one-line text with the keyboard, from its start. */
async function selectCharacters(page: Page, start: number, length: number): Promise<void> {
  await focusText(page);
  await press(page, "ArrowUp", 2);
  await page.keyboard.press("Home");
  await press(page, "ArrowRight", start);
  await press(page, "Shift+ArrowRight", length);
  await bar(page).waitFor();
}

/** Downloads the web bundle of the project and opens its page at the size of the frame. */
async function exportedPage<T>(page: Page, id: string, read: (site: Page) => Promise<T>): Promise<T> {
  await page.goto(`${app.base}/p/${id}/deliver`);
  await page.getByTestId("export-files").waitFor();
  const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-runs-"));
  for (const entry of readZip(new Uint8Array(zip.bytes))) {
    fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
    fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
  }
  const viewer = await app.browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
  try {
    const site = await viewer.newPage();
    await site.goto(pathToFileURL(path.join(folder, fs.readdirSync(folder).find((name) => name.endsWith(".html"))!)).href);
    await site.evaluate(() => document.fonts.ready);
    return await read(site);
  } finally {
    await viewer.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

const shotOfPage = (site: Page) => site.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });

const runsOfStored = (name: string, nodes: Array<{ name: string; text?: unknown }>) => (nodes.find((node) => node.name === name)?.text as { runs?: unknown[] } | undefined)?.runs;

describe("styles of a part of a text", () => {
  it("are set in the editor and look the same in the editor, in Play and in the exported page", { timeout: 300_000 }, async () => {
    const context = await app.context();
    const errors: string[] = [];
    const page = await context.newPage();
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      await select(page, "Terms");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("Enter");
      await editorOf(page).waitFor();

      // "regulamin": bold, then a link; "zamów": larger and red.
      await selectCharacters(page, 19, 9);
      await bar(page).getByRole("button", { name: "Italic" }).click();
      await expect.poll(() => bar(page).getByRole("status").innerText()).toContain("Inter has no italic");
      await bar(page).getByRole("button", { name: "Bold" }).click();
      await bar(page).getByRole("button", { name: "Underline", exact: true }).click();
      await bar(page).getByRole("button", { name: "Link" }).click();
      await page.getByRole("textbox", { name: "Address" }).fill(LINK);
      await page.getByRole("textbox", { name: "Address" }).press("Enter");
      await selectCharacters(page, 31, 5);
      await bar(page).getByLabel("Size").fill("32");
      await bar(page).getByLabel("Size").press("Enter");
      await bar(page).getByLabel("Color").fill("#be1e2d");
      expect(await editorOf(page).innerText()).toBe("Zażółć: przeczytaj regulamin i zamów");
      if (OUT) await page.screenshot({ path: path.join(OUT, "editor-bar-1440.png") });

      // Where the editor writes the linked word, in the px of the document.
      const written = await editorOf(page).locator("span", { hasText: "regulamin" }).boundingBox();
      await focusText(page);
      await page.keyboard.press("ControlOrMeta+Enter");
      const stored = await storedWhen(page, id, (nodes) => runsOfStored("Terms", nodes) !== undefined, "the styles are stored");
      expect(runsOfStored("Terms", nodesOf(stored))).toEqual([
        { start: 19, end: 28, font_weight: 700, underline: true, link: LINK },
        { start: 31, end: 36, font_size: 32, color: { r: 190, g: 30, b: 45, a: 255 } },
      ]);

      // One undo takes the whole edit back, one redo brings it again.
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => runsOfStored("Terms", nodes) === undefined, "undone");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await storedWhen(page, id, (nodes) => runsOfStored("Terms", nodes)?.length === 2, "redone");

      const picture = await playPicture(page, id);
      const link = page.getByRole("link", { name: new RegExp(LINK) });
      expect(await link.getAttribute("href")).toBe(LINK);
      expect(await link.getAttribute("target")).toBe("_blank");
      const inPlay = await placeIn(page, ".lh-play-textlink", '[data-testid="play-frame-img"]');
      if (OUT) fs.writeFileSync(path.join(OUT, "play.png"), picture);
      // The list of Play counts the link of the text and leads to it as well.
      const list = page.getByTestId("play-list-toggle");
      expect(await list.locator(".lh-play-count").innerText()).toBe("1");
      await list.click();
      expect(await page.getByTestId("play-weblink-list").getByRole("link").getAttribute("href")).toBe(LINK);
      expect(await page.getByTestId("play-transitions").count()).toBe(0);

      // The editor put the word where the engine draws it.
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      const [wordX, wordY] = await pointAt(page, inPlay.x, inPlay.y);
      const zoom = Number((await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').getAttribute("data-camera"))!.split(",")[2]);
      expect(Math.abs(written!.x - wordX)).toBeLessThan(2 * zoom);
      expect(Math.abs(written!.width - inPlay.width * zoom)).toBeLessThan(2 * zoom);
      expect(Math.abs(written!.y + written!.height / 2 - (wordY + (inPlay.height * zoom) / 2))).toBeLessThan(4 * zoom);

      // The exported page: a real link at the same place, and the same letters.
      await exportedPage(page, id, async (site) => {
        expect(await site.locator(`a[href="${LINK}"]`).getAttribute("rel")).toBe("noopener noreferrer");
        const inPage = await placeIn(site, `a[href="${LINK}"]`, ".lh-document");
        expect(Math.abs(inPage.x - inPlay.x)).toBeLessThan(2);
        expect(Math.abs(inPage.width - inPlay.width)).toBeLessThan(2);
        const exported = await shotOfPage(site);
        if (OUT) fs.writeFileSync(path.join(OUT, "export-html.png"), exported);
        expect(await unmatched(page, picture, exported)).toBeLessThan(0.05);
        expect(await unmatched(page, exported, picture)).toBeLessThan(0.05);
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("take letter case, superscript and the look of an underline, keep them over a paste, and go to many layers", { timeout: 300_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(second()));
      await select(page, "Polish");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("Enter");
      await editorOf(page).waitFor();

      // "Zażółć" in capitals, "gęślą" raised, "jaźń" struck and underlined in red.
      await selectCharacters(page, 0, 6);
      await bar(page).getByLabel("Letter case").selectOption("upper");
      await selectCharacters(page, 7, 5);
      await bar(page).getByRole("button", { name: "Superscript" }).click();
      await selectCharacters(page, 13, 4);
      await bar(page).getByRole("button", { name: "Underline", exact: true }).click();
      await bar(page).getByRole("button", { name: "Strikethrough" }).click();
      await bar(page).getByRole("button", { name: "Underline options" }).click();
      await bar(page).getByLabel("Thickness").fill("3");
      await bar(page).getByLabel("Thickness").press("Enter");
      await bar(page).getByLabel("Offset").fill("4");
      await bar(page).getByLabel("Offset").press("Enter");
      await bar(page).getByLabel("Underline color").fill("#be1e2d");

      // The first word is copied: pasted at the end without its style, which takes that of the place, and with it.
      await selectCharacters(page, 0, 6);
      await page.keyboard.press("ControlOrMeta+c");
      await focusText(page);
      // To the end; on macOS the End key does not move a caret.
      await press(page, "ArrowDown", 2);
      await page.keyboard.type(" ");
      await pastePlain(page, "Zażółć");
      await page.keyboard.type(" ");
      await page.keyboard.press("ControlOrMeta+v");
      expect(await editorOf(page).textContent()).toBe("Zażółć gęślą jaźń Zażółć Zażółć");
      if (OUT) await page.screenshot({ path: path.join(OUT, "editor-part2.png") });
      await page.keyboard.press("ControlOrMeta+Enter");
      const red = { r: 190, g: 30, b: 45, a: 255 };
      const stored = await storedWhen(page, id, (nodes) => runsOfStored("Polish", nodes) !== undefined, "the styles are stored");
      const polish = [
        { start: 0, end: 6, case: "upper" },
        { start: 7, end: 12, position: "super" },
        { start: 13, end: 25, underline: true, strikethrough: true, underline_thickness: 3, underline_offset: 4, underline_color: red },
        { start: 25, end: 31, case: "upper" },
      ];
      expect(runsOfStored("Polish", nodesOf(stored))).toEqual(polish);
      // The pasted letters went into the text, not onto the canvas as layers of their own.
      expect(nodesOf(stored).map((node) => node.name)).toEqual(["Karta główna", "Polish", "Arabic", "Emoji"]);

      // Two layers at once: an italic there is none of says so, an underline goes to all their letters in one step.
      await select(page, "Arabic");
      const [x, y] = await pointAt(page, 30, 165);
      await page.keyboard.down("Shift");
      await page.mouse.click(x, y);
      await page.keyboard.up("Shift");
      const inspector = page.locator(".lh-inspector--multi");
      await inspector.getByRole("button", { name: "Italic" }).click();
      await expect.poll(() => inspector.getByRole("alert").innerText()).toContain("Inter has no italic");
      await inspector.getByRole("button", { name: "Underline" }).click();
      const many = await storedWhen(page, id, (nodes) => (runsOfStored("Emoji", nodes)?.[0] as { underline?: boolean } | undefined)?.underline === true, "both layers are underlined");
      expect(runsOfStored("Arabic", nodesOf(many))?.every((run) => (run as { underline?: boolean }).underline)).toBe(true);
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => (runsOfStored("Emoji", nodes)?.length ?? 0) === 1 && !(runsOfStored("Emoji", nodes)![0] as { underline?: boolean }).underline, "one step back");

      // The same three lines in Play and in the exported page.
      const picture = await playPicture(page, id);
      if (OUT) fs.writeFileSync(path.join(OUT, "part2-play.png"), picture);
      await exportedPage(page, id, async (site) => {
        const exported = await shotOfPage(site);
        if (OUT) fs.writeFileSync(path.join(OUT, "part2-export-html.png"), exported);
        const lines = { polish: [0, 68], arabic: [68, 136], emoji: [136, HEIGHT] } as const;
        const share: Record<string, [number, number]> = {};
        for (const [name, rows] of Object.entries(lines)) {
          share[name] = [await unmatched(page, picture, exported, rows, 100), await unmatched(page, exported, picture, rows, 100)];
        }
        // Per line: the share of the ink of Play that the exported page lacks, and the other way round.
        if (OUT) fs.writeFileSync(path.join(OUT, `part2-unmatched-${app.engine}.json`), `${JSON.stringify(share, (_, value: unknown) => (typeof value === "number" ? Math.round(value * 1000) / 1000 : value), 2)}\n`);
        for (const value of [...share.polish!, ...share.arabic!]) expect(value).toBeLessThan(0.05);
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keep to their letters when a fragment is deleted and more is typed", { timeout: 300_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    try {
      const red = { r: 190, g: 30, b: 45, a: 255 };
      const id = await importFile(page, app.base, await pack(design([
        { start: 8, end: 18, underline: true },
        { start: 19, end: 28, font_weight: 700 },
        { start: 31, end: 36, color: red },
      ])));
      await select(page, "Terms");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("Enter");
      await editorOf(page).waitFor();

      // " regulamin" goes from the middle, and a mark is typed where it was.
      await focusText(page);
      await press(page, "ArrowUp", 2);
      await page.keyboard.press("Home");
      await press(page, "ArrowRight", 18);
      await press(page, "Shift+ArrowRight", 10);
      await page.keyboard.press("Backspace");
      await page.keyboard.type("!");
      expect(await editorOf(page).innerText()).toBe("Zażółć: przeczytaj! i zamów");

      await selectCharacters(page, 22, 5);
      await bar(page).getByLabel("Typeface").selectOption("Amiri");
      await selectCharacters(page, 22, 5);
      await bar(page).getByRole("button", { name: "Strikethrough" }).click();
      await selectCharacters(page, 0, 6);
      await bar(page).getByLabel("Weight").selectOption("600");

      await focusText(page);
      await page.keyboard.press("ControlOrMeta+Enter");
      const stored = await storedWhen(page, id, (nodes) => runsOfStored("Terms", nodes)?.some((run) => (run as { strikethrough?: boolean }).strikethrough) === true, "the styles are stored");
      expect(runsOfStored("Terms", nodesOf(stored))).toEqual([
        { start: 0, end: 6, font_weight: 600 },
        { start: 8, end: 19, underline: true },
        { start: 22, end: 27, font_family: "Amiri", color: red, strikethrough: true },
      ]);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
